// The grid of Machines in the sidebar: a grid with a cell for each machine that runs tests,
// this computer first, two to a row. A cell has the machine's state light and
// name, how busy its processors are now, a chart of that over time with the
// newest at the right, and a meter for its memory. A figure or a bar turns
// orange, then red, as the machine runs high, and one that can't be reached
// keeps its last readings, greyed. Hovering a cell says what the machine does.
//
// reading.ts reads this computer every two seconds. The others, which are the
// dispatcher's, are read over SSH. tests.js asks for that, and shares what they
// gave. cells.js works out what to draw, and this only draws it. The
// section is as high as its rows, as the Usage section is: Herdr is asked to
// resize its block when that changes. It shows four machines at a time, so
// no more than two rows: with more, arrows at the right of the heading page
// through them, and it stays two rows high on every page. In Work, which hides the grid, it reads
// nothing, and work.js draws this computer's cell as this does. While the bar
// along the bottom shows Machines, what it reads of this computer is shared for
// that, which bar.js draws.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run, window } from "herdr";
import { GAP, HEAD, HERE, KEPT, NARROW_ROW, PAD, PAGE, SIDE, cellSide, cellsOf, headingOf, heightOf, pageOf } from "./cells.js";
import { isWork } from "./layout.js";
import { workingCount } from "./pieces.js";
import { seen, sent } from "./seen.js";
import { here, hereName, light, machines, readings, tellHereReadings } from "./tests.js";
import { showsMachines } from "./bar.js";

const READ_MS = 2000;
/** The width of a bar in a cell's chart, and the gap between two. */
const BAR = 3;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. They are few, with few bars, since the check stops a drawing that takes too long. */
const reading = (cpu, memory = 40, pressure = null) => ({ cpu, memory, pressure });
const gauge = (history, now = history.at(-1) ?? null) => ({ history, now });
const CALM = [12, 18, 9, 30, 44, 38, 21, 15, 27, 33].map((cpu) => reading(cpu));
const HIGH = [20, 55, 74, 75, 80, 89, 90, 96, 100, 60].map((cpu) => reading(cpu, 60));
const SAMPLES = [
  { rows: [], gauges: {}, agents: 0 },
  { rows: [], gauges: { [HERE]: gauge(CALM) }, agents: 0 },
  { rows: [{ name: HERE, state: "idle", text: "idle", since: null }], gauges: { [HERE]: gauge(CALM) }, agents: 1, problem: "macOS didn't say its memory pressure" },
  {
    rows: [
      { name: HERE, state: "busy", text: "add-a-json-flag · build", since: -4, id: "LAB-718" },
      { name: "you@mini-1", state: "busy", text: "running tests", since: -90 },
      { name: "mini-2", state: "idle", text: "idle", since: -9 },
      { name: "mini-3", state: "unreachable", text: "unreachable", more: "can't run the tests: the connection to its worker broke", since: -2 },
    ],
    gauges: { [HERE]: gauge(HIGH), "you@mini-1": gauge(CALM.slice(-3)), "mini-2": gauge(CALM.slice(-3), null), "mini-3": gauge(CALM.slice(-3), null) },
    agents: 3,
  },
  // More than four, on the last page, which has three: the section is still two rows high, and the one that can't be reached is counted in the heading.
  {
    rows: ["john-ms-m5m", "mini-1", "mini-2", "mini-3", "mini-4", "mini-5", "mini-6"].map((name) => (name === "mini-2"
      ? { name, state: "unreachable", text: "unreachable", more: "can't run the tests: the connection to its worker broke", since: -2 }
      : { name, state: "idle", text: "idle", since: -9 })),
    gauges: { "john-ms-m5m": gauge(CALM.slice(-3)), "mini-4": gauge(HIGH.slice(-3)), "mini-5": gauge(CALM.slice(-3)) },
    agents: 0,
    page: 1,
  },
  {
    rows: [
      { name: "john-ms-m5m", state: "idle", text: "idle", since: -9 },
      { name: "mini-1", state: "idle", text: "idle", since: null },
      { name: "mini-2", state: "unreachable", text: "unreachable", more: "can't run the tests: just isn't installed", since: -5 },
      { name: "mini-3", state: "idle", text: "idle", since: -9 },
      { name: "mini-4", state: "idle", text: "idle", since: -9 },
    ],
    // The last one has none yet.
    gauges: { "john-ms-m5m": gauge([reading(10, 50, "normal"), reading(30, 80, "warning")]), "mini-1": gauge([reading(80, 95), reading(92, 95)]), "mini-2": gauge([]), "mini-3": gauge([reading(10, 50, "critical")]) },
    agents: 0,
  },
];

export class MachinesGrid {
  /** This computer's readings, and the last one, or null when it couldn't be read. */
  history = [];
  now = null;
  problem = null;
  busy = false;
  height = null; // What the layout was last asked for, so that the first draw always asks.
  page = 0; // The page of the wide grid that shows, from 0. It is kept while the sidebar is open.

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  read(cx) {
    if (this.busy || window()?.visible === false || isWork()) return; // Work hides the grid, and its block reads this computer then.
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/reading.ts`]);
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        this.now = JSON.parse(stdout);
        this.history = [...this.history, this.now].slice(-KEPT);
        this.problem = null;
      } catch (error) {
        this.now = null; // An old figure would pass for the one now.
        this.problem = error.message;
      }
      if (showsMachines()) tellHereReadings({ history: this.history, now: this.now, problem: this.problem }); // For the bar's Machines widget.
      this.busy = false;
      cx.notify();
    });
  }

  draw(t, narrow, width) {
    const agents = workingCount(seen().cards ?? [], new Set(Object.keys(sent())));
    const name = hereName() ?? HERE;
    // While the dispatcher can't say how its machines stand, there is this computer as it last stood. It may have got another name since.
    const rows = machines().length > 0 ? machines() : [here()].filter(Boolean).map((row) => ({ ...row, name }));
    const gauges = { ...readings(), [rows[0]?.name ?? name]: { history: this.history, now: this.now } };
    const cells = cellsOf(rows, gauges, agents, this.problem, Date.now(), name);
    this.page = pageOf(cells, this.page).page; // The last, once the page it showed is gone.
    this.fit(heightOf(cells.length, width, narrow));
    return section(t, narrow, cells, width, this.page, (to, cx) => {
      this.page = to;
      cx.notify();
    });
  }

  /** Herdr is asked to resize the block when its rows change, and not before it knows how wide it is. */
  fit(height) {
    if (height === null || height === this.height) return;
    this.height = height;
    if (!checking()) run("layout.resize", { id: "hive-load", px: height });
  }
}

/** Folded, only the last one is drawn: the check stops a drawing that takes too long. */
export function samples(t) {
  const sample = ({ rows, gauges, agents, problem = null, page = 0 }, narrow, name) => {
    const now = Date.now();
    const at = rows.map((row) => ({ ...row, since: row.since === null ? null : now + row.since * 60_000 })); // In minutes before now.
    const cells = cellsOf(at, gauges, agents, problem, now);
    const width = narrow ? 44 : 320;
    return div().id(`grid-sample-${name}`).w(width).h(heightOf(cells.length, width, narrow)).flex_none().child(section(t, narrow, cells, width, page));
  };
  return [...SAMPLES.map((each, i) => sample(each, false, i)), sample(SAMPLES.at(-1), true, "narrow")];
}

/** Herdr has no name of its own for a warning. The colour of what needs you is the same orange. */
export const fill = (t, level) => ({ normal: t.accent, warning: t.blocked, critical: t.ansi1, off: t.dim })[level];
export const ink = (t, level) => ({ normal: t.foreground, warning: t.blocked, critical: t.ansi1, off: t.dim })[level];
const faded = (level) => (level === "off" ? 0.5 : 1);

/**
 * The section. The wide grid shows `page` of its cells, four at a time, and with
 * more than one page, the heading has arrows that `turn` to another, given its
 * number and the `cx` of the click. The narrow form has every machine.
 */
function section(t, narrow, cells, width, page = 0, turn = () => {}) {
  const box = v_flex().id("machines").size_full().overflow_hidden().bg(t.chrome).border_t(1).border_color(t.border).text_size(11).line_height(1.25).text_color(t.muted);
  if (narrow) {
    return box.items_center().py(PAD).children(cells.map((cell, i) => h_flex().id(`machine-${i}`).flex_none().h(NARROW_ROW).gap(4).items_center().tooltip(`${cell.name}: ${cell.tip}`)
      .child(light(t, { state: cell.light }))
      .child(div().text_color(ink(t, cell.cpuLevel)).child(cell.cpu))));
  }
  const side = cellSide(width);
  const shown = pageOf(cells, page);
  const first = shown.page * PAGE;
  const pairs = Array.from({ length: Math.ceil(shown.cells.length / 2) }, (_, row) => shown.cells.slice(2 * row, 2 * row + 2).map((cell, i) => ({ cell, at: first + 2 * row + i })));
  return box.px(SIDE).py(PAD)
    .child(h_flex().id("machines-head").flex_none().h(HEAD).gap(8).items_center()
      .child(div().flex_1().child("Machines"))
      .child(div().flex_none().text_color(t.ansi1).child(headingOf(cells)))
      .when(shown.pages > 1, (el) => el.child(pager(t, shown, turn))))
    .child(v_flex().flex_none().gap(GAP).children(pairs.map((pair) => h_flex().flex_none().gap(GAP).children(pair.map(({ cell, at }) => square(t, cell, at, side))))));
}

/** The arrows at the right of the heading, with the page between them, such as 1/2. One at an end is greyed, and does nothing. */
function pager(t, { page, pages }, turn) {
  const arrow = (id, file, tip, to) => {
    const acts = to >= 0 && to < pages;
    return h_flex().id(id).flex_none().size(16).items_center().justify_center().rounded(4).text_color(acts ? t.muted : t.dim)
      .when(acts, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip(tip).on_click((_event, cx) => turn(to, cx)))
      .child(svg(`mods/hive/${file}.svg`).size(12));
  };
  return h_flex().flex_none().gap(2).items_center()
    .child(arrow("machines-back", "chevron-left", "The machines before these", page - 1))
    .child(div().id("machines-page").flex_none().text_color(t.muted).child(`${page + 1}/${pages}`))
    .child(arrow("machines-next", "chevron-right", "The machines after these", page + 1));
}

/** One machine, as high as it is wide. The Work block draws this computer's with it too. */
export function square(t, cell, at, side) {
  // The newest bar is the last, so only as many as fit are kept.
  const fits = Math.max(1, Math.floor((side - 2 * PAD - 2 + 1) / (BAR + 1)));
  return v_flex().id(`machine-${at}`).flex_none().w(side).h(side).p(PAD).gap(6).overflow_hidden().rounded(6).border_1().border_color(t.border).tooltip(cell.tip)
    .child(h_flex().flex_none().gap(6).items_center()
      .child(light(t, { state: cell.light }))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(cell.name))
      .child(div().flex_none().font_family("JetBrains Mono").text_size(16).line_height(1.1).font_semibold().text_color(ink(t, cell.cpuLevel)).child(cell.cpu)))
    .child(h_flex().flex_1().min_h(0).overflow_hidden().items_end().justify_end().gap(1).rounded(4).bg(t.surface)
      .children(cell.bars.slice(-fits).map(({ percent, level }) => div().flex_none().w(BAR).h(`${percent}%`).bg(fill(t, level)).opacity(faded(level)))))
    .child(h_flex().flex_none().gap(6).items_center()
      .child(div().flex_1().h(4).rounded(2).overflow_hidden().bg(t.surface)
        .child(div().h_full().w(`${cell.memoryShare}%`).rounded(2).bg(fill(t, cell.memoryLevel)).opacity(faded(cell.memoryLevel))))
      .child(div().flex_none().text_color(ink(t, cell.memoryLevel)).child(cell.memory)));
}
