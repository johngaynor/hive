// The Tests tab, over the side that your terminals are on: charts of when each
// machine ran tests in the last 24 hours and in the last 5 days, and the
// vCPU-hours that the tests used since the first run that was counted, what they
// would cost to rent, and a row for each machine. Below that are the last runs.
// The sidebar's Tests section is another thing, which tests.js draws.
//
// runs.ts reads the runs, every few seconds while the tab shows. chart.js works
// out the charts, and used.js says what the runs come to. This only draws it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { chartOf } from "./chart.js";
import { closedHere } from "./tabs.js";
import { otherNames } from "./tests.js";
import { NONE, machinesOf, usedOf } from "./used.js";
import { asked, show, shown } from "./views.js";

const READ_MS = 5000;
/** How often the charts go on to now when no run has ended. */
const MOVE_MS = 60_000;
const MONO = "JetBrains Mono";
const NO_RUNS = "No run of the tests has been counted yet. From now on, each hive test is.";
/** The columns after the machine's name and its bar, each with its key in a row and its width. */
const COLUMNS = [["Total", "total", 68], ["Last 24h", "day", 60], ["Runs", "runs", 52], ["CPU a run", "cpu", 56]];
const GAP = 20;
/** The least that a bar is wide. In a narrower tab, the table scrolls. */
const BAR = 60;
/** The most that a column of machines is wide, and one of cards' IDs. A longer name is cut off. */
const MOST_NAME = 200;
const MOST_ID = 120;

/**
 * The columns of the last runs, each with its key in a row and its width. Those
 * of the card's ID and the machine have the width that theirs need. The title's,
 * which has the repo for a run with no card, takes what is left, but no less
 * than `least`. Those with `right` are figures.
 */
const RUN_COLUMNS = [
  { head: "Ended", key: "ended", width: 40 },
  { head: "Card", key: "id" },
  { head: "", key: "title", least: 240 },
  { head: "Machine", key: "machine" },
  { head: "Waited", key: "waited", width: 56, right: true },
  { head: "Took", key: "took", width: 56, right: true },
  { head: "CPU", key: "cpu", width: 56, right: true },
  { head: "Tests", key: "tests", width: 48, right: true },
  { head: "Result", key: "result", width: 64 },
];
const RUN_GAP = 16;
/** The sides of the tab and of the cards in it, and the gap between the cards. */
const PAD = 16;
const BETWEEN = 12;
/** The charts, each with what its ids end in, its heading, what it says beside that, and its period as chart.js takes it. */
const CHARTS = [
  { suffix: "", title: "Last 24 hours", about: "minutes in each half hour", period: { hours: 24, bars: 48 } },
  { suffix: "-days", title: "Last 5 days", about: "minutes in each 2½ hours", period: { hours: 5 * 24, bars: 48, byDay: true } },
];
/** The least that a chart's card is wide beside the other. In a tab with less room, one is above the other. */
const CHART = 340;
/** The sides of a chart's card. */
const CHART_PAD = 12;
/** A chart's height, the width of its figures and the gap after them, and the least that its bars are wide together, so that the labels below them fit. In a narrower tab, it scrolls. */
const PLOT = 190;
const FIGURES = 24;
const FIGURES_GAP = 8;
const LEAST = 260;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const NOW = Date.parse("2026-12-15T02:07:00.000Z");
const OTHERS = ["m6b", "you@older-mini", "m6a"];
const ALL = [null, ...OTHERS];
const machine = (on, hours, day, runs, cpu) => ({ on, hours, day, runs, cpu });
const run = (on, ago, minutes) => ({ on, ended: new Date(NOW - ago * 60_000).toISOString(), seconds: minutes * 60 });
const LONG = [1, 2, 3, 4].map((i) => `you@a-mini-with-a-long-name-${i}.local`);
// One of a card from an issue, one of a card from none, whose title and machine are both long, and one from before hive kept more of a run, whose repo is long.
const LAST = [
  [null, { waited: 0, passed: true, tests: 668, card: { id: "LAB-764", title: "A test that fails partway leaves nothing running, so the suite ends" } }],
  [LONG[0], { waited: 1012, waitedLong: true, passed: false, tests: 1670, card: { id: null, title: "Tell a stuck card what to do differently, from the Dashboard in Herdr or with hive answer, and see what it says" } }],
  [null, { waited: null, passed: null, tests: null, card: null, repo: "a-repo-with-a-name-that-is-far-too-long-for-a-narrow-tab-to-show-all-of-it-in-one-line" }],
].map(([on, more], i) => ({ time: new Date(NOW - i * 60_000).toISOString(), repo: "hive", on, waitedLong: false, seconds: 70 + i, cpu: 126 + 4000 * i, ...more }));
// Herdr's check gives all the samples together little time, so two have all the states with runs: BUSY has bars all along its charts, though not in each place, and many machines, and FEW has the note of since when runs are counted and more than one run in its list.
const BUSY = {
  since: "2026-12-09T12:00:00.000Z", hours: 205.37, runs: 5122, waited: 460, rent: 8.2148, name: "john-ms-m5m", last: LAST.slice(1, 2),
  machines: [
    machine(null, 94.17, 19.21, 2374, 143), machine("m6b", 31.36, 6.53, 962, 117), machine("you@older-mini", 49.41, 10.66, 847, 210), machine("m6a", 30.43, 6.78, 939, 117),
    ...LONG.map((on, i) => machine(on, i + 1, 0, i + 1, 3600)),
  ],
  ran: [
    ...Array.from({ length: 12 }, (_, i) => run(ALL[i % 4], 120 * i, 5 + ((7 * i) % 24))),
    ...Array.from({ length: 10 }, (_, i) => [run(ALL[i % 4], 24 * 60 + 600 * i, 10 + ((17 * i) % 90)), run(ALL[(i + 1) % 4], 24 * 60 + 600 * i, 40)]),
  ].flat(),
};
const FEW = {
  ...BUSY, since: "2026-12-14T12:00:00.000Z", name: null, last: LAST, machines: BUSY.machines.slice(1, 5),
  ran: [run(null, 847, 2), run("m6b", 500, 0.2), ...ALL.flatMap((on, i) => [run(on, 80, 40 - 8 * i), run(on, 3 * i, 20 - 4 * i)])],
};
// Each is what was read, and how wide the tab is.
const SAMPLES = [
  [null, 890],
  [{ since: null, hours: 0, runs: 0, waited: 0, rent: 0, name: null, machines: [], last: [], ran: [] }, 890],
  [{ problem: "EACCES: permission denied, open '/Users/you/.hive/compute.jsonl'" }, 890],
  [BUSY, 890],
  [FEW, 300],
];

/** What runs.ts says, or `{ problem }` when the runs couldn't be read. Old figures would pass for the ones now. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/runs.ts`]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class RunsView {
  /** What runs.ts last said, and null before it has. */
  data = null;
  /** The time that the charts go up to. */
  now = 0;
  busy = false;
  /** Whether the tab showed when last looked. */
  open = false;
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => {
      this.open = shown() === "runs";
      this.read(cx);
    });
  }

  read(cx) {
    if (this.busy || !this.open || window()?.visible === false) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const before = JSON.stringify(this.data);
      this.data = await take();
      this.busy = false;
      if (JSON.stringify(this.data) === before && Date.now() - this.now < MOVE_MS) return; // A redraw draws the whole window again.
      this.now = Date.now();
      cx.notify();
    });
  }

  draw(t, _narrow, width, _height, cx) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over, open } = this;
    this.over = now;
    this.open = shown() === "runs"; // It is also drawn while it doesn't show.
    if (this.open && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked) this.read(cx);
    return page(t, "runs", this.data, otherNames(), this.now, width);
  }
}

export function samples(t) {
  return SAMPLES.map(([data, width], i) => div().id(`runs-sample-${i}`).w(width).h(1100).flex_none().child(page(t, `runs-sample-${i}-view`, data, OTHERS, NOW, width)));
}

function page(t, id, data, others, now, width) {
  const used = data?.runs > 0 ? usedOf(data, others) : null;
  // With no answer there are no charts, since empty ones would pass for machines that stood idle.
  const read = data !== null && data.problem === undefined;
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(PAD).gap(BETWEEN)
    .when(read, (el) => el.children(charts(t, id, data, machinesOf(others, data.machines.map(({ on }) => on), data.name), now, width - 2 * PAD)))
    .child(card(t, "vCPU-hours used", used === null ? "by the tests" : `by the tests, ${used.since}`)
      .when(used === null, (el) => el.child(note(t, data)))
      .when(used !== null, (el) => el
        .child(h_flex().flex_wrap().gap(8).items_baseline()
          .child(div().flex_none().font_family(MONO).text_size(32).line_height(1).font_semibold().text_color(t.foreground).child(used.total))
          .child(div().flex_none().child(used.about)))
        .child(table(t, id, used.rows))))
    .when(used !== null, (el) => el.child(card(t, "Test runs", used.count).gap(8).child(runsTable(t, id, used.last))));
}

/** A card with its heading. What it says beside the title goes on a line below it when there isn't room for both. */
function card(t, title, about, x = PAD, y = 14) {
  return v_flex().flex_none().w_full().px(x).py(y).gap(12).rounded(4).border_1().border_color(t.border).bg(t.chrome).text_size(12).text_color(t.muted)
    .child(h_flex().w_full().flex_wrap().gap_x(8).gap_y(2).items_baseline()
      .child(div().flex_auto().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(title))
      .child(div().min_w(0).text_color(t.dim).child(about)));
}

/** The heading with the key to the machines' colours, and the charts, side by side or one above the other. `width` is what they have together. */
function charts(t, id, { ran, since }, machines, now, width) {
  const across = width >= 2 * CHART + BETWEEN ? 2 : 1;
  const each = (width - (across - 1) * BETWEEN) / across;
  const room = Math.max(LEAST, each - 2 * CHART_PAD - 2 - FIGURES - FIGURES_GAP); // 2 for the card's border.
  const rows = across === 2 ? [CHARTS] : CHARTS.map((chart) => [chart]);
  return [
    h_flex().flex_none().w_full().flex_wrap().justify_between().items_center().gap(8).text_size(12)
      .child(div().flex_none().font_semibold().text_color(t.foreground).child("When each machine was running tests"))
      .child(h_flex().flex_wrap().gap(PAD).text_color(t.muted).children(machines.map(({ name, full, color }) => h_flex().id(`${id}-key-${full}`).flex_none().gap(6).items_center().when(full !== name, (el) => el.tooltip(full))
        .child(div().flex_none().size(10).bg(color))
        .child(div().flex_none().child(name))))),
    ...rows.map((row, i) => div().id(`${id}-charts-${i}`).flex().flex_row().flex_none().w_full().gap(BETWEEN)
      .children(row.map(({ suffix, title, about, period }) => div().flex_1().min_w(0)
        .child(card(t, title, about, CHART_PAD, CHART_PAD).child(plot(t, `${id}${suffix}`, chartOf(ran, machines, { since, now, width: room, ...period }))))))),
  ];
}

/** A chart that chart.js has worked out. */
function plot(t, id, { bars, scale, labels, note }) {
  const part = (i) => (100 * i) / (scale.length - 1);
  const apart = 100 / (labels.length - 1); // Not the steps of the scale, since 5 days are five periods.
  return div().id(`${id}-plot`).w_full().overflow_x_scroll()
    .child(h_flex().w_full().min_w(FIGURES + FIGURES_GAP + LEAST).pt(7).gap(FIGURES_GAP).items_start().text_size(11).text_color(t.dim)
      .child(div().relative().flex_none().w(FIGURES).h(PLOT)
        .children(scale.map((figure, i) => h_flex().absolute().right(0).top(`${100 - part(i)}%`).mt(-7).h(14).items_center().child(String(figure)))))
      .child(v_flex().flex_1().min_w(0).gap(6)
        .child(div().relative().w_full().h(PLOT).bg(t.surface)
          .children(scale.slice(1).map((_, i) => div().absolute().left(0).top(`${part(i)}%`).w_full().h(1).bg(t.border)))
          .when(note !== null, (el) => el.child(h_flex().absolute().left(0).top("37.5%").mt(-7).w(`${note.share}%`).h(14).items_center().justify_center().child(note.text)))
          .child(div().absolute().left(0).top(0).size_full().flex().children(bars.map((each, i) => bar(t, `${id}-bar-${i}`, each)))))
        // Each is under its line in the chart, and the first and the last are at the edges.
        .child(div().relative().w_full().h(28).children(labels.map(({ ago, at }, i) => {
          const box = v_flex().absolute().top(0);
          const placed = i === 0 ? box.left(0) : i === labels.length - 1 ? box.right(0).items_end() : box.left(`${(i - 0.5) * apart}%`).w(`${apart}%`).items_center();
          return placed.child(div().when(i === labels.length - 1, (el) => el.font_semibold().text_color(t.foreground)).child(ago)).child(div().child(at));
        })))));
}

/** A bar is as wide as its share of the chart, and the parts are from the bottom up. */
function bar(t, id, { parts, tip }) {
  const box = div().id(id).flex_1().min_w(0);
  if (tip === null) return box;
  return box.h_full().px(1).flex().flex_col_reverse().overflow_hidden().hover((s) => s.bg(t.hover)).tooltip(tip)
    .children(parts.map(({ color, percent }, i) => div().flex_none().w_full().h(`${percent}%`).bg(color)
      .when(i < parts.length - 1, (el) => el.border_t(1).border_color(t.surface)))); // The gap to the part above it.
}

/** What the tab says with no figures to show. */
function note(t, data) {
  if (data?.problem !== undefined) return div().text_color(t.ansi1).child(`Couldn't read the runs: ${data.problem}`);
  return div().child(data === null ? "Looking…" : NO_RUNS);
}

/** How wide a machine's name is, with its colour. */
const nameWidth = ({ name }) => 18 + 7 * name.length;

/** The width of a column that the longest name of the rows' machines fits in, up to a limit. */
const namesWidth = (rows) => Math.min(MOST_NAME, Math.max(84, ...rows.map(nameWidth)));

/** The colour and the name of a row's machine, with its full name on hover when not all of it shows. */
function machineCell(t, id, row, width) {
  return h_flex().id(id).flex_none().w(width).gap(8).items_center().when(row.full !== row.name || nameWidth(row) > width, (el) => el.tooltip(row.full))
    .child(div().flex_none().size(10).bg(row.color))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(row.name));
}

function table(t, id, rows) {
  const names = namesWidth(rows);
  const least = names + BAR + COLUMNS.reduce((sum, [, , width]) => sum + GAP + width, GAP);
  const line = () => h_flex().w_full().gap(GAP).items_center();
  const cell = (width) => h_flex().flex_none().w(width).justify_end();
  return div().id(`${id}-table`).w_full().overflow_x_scroll()
    .child(v_flex().w_full().min_w(least).gap(8)
      .child(line().text_size(11).text_color(t.dim)
        .child(div().flex_none().w(names).child("Machine"))
        .child(div().flex_1())
        .children(COLUMNS.map(([name, , width]) => cell(width).child(name))))
      .children(rows.map((row) => line()
        .child(machineCell(t, `${id}-${row.full}`, row, names))
        .child(div().flex_1().min_w(0).h(8).bg(t.surface).child(div().h_full().w(`${row.share}%`).bg(row.color)))
        .children(COLUMNS.map(([, key, width]) => cell(width).font_family(MONO).text_color(t.foreground).when(key === "total", (el) => el.font_semibold()).child(row[key]))))));
}

/** Filled when the tests passed, and empty when they failed. The light in tests.js is another, whose empty one is grey, for a machine that is idle. */
function resultLight(t, id, passed) {
  const light = div().id(id).flex_none().size(6);
  return passed ? light.bg(t.accent) : light.border_1().border_color(t.accent);
}

/** The last runs, in the order that they come in. */
function runsTable(t, id, rows) {
  const names = namesWidth(rows);
  const ids = Math.min(MOST_ID, Math.max(56, ...rows.map((row) => 8 * row.id.length)));
  const widthOf = ({ key, width }) => ({ machine: names, id: ids })[key] ?? width;
  const least = RUN_COLUMNS.reduce((sum, column) => sum + (column.least ?? widthOf(column)), RUN_GAP * (RUN_COLUMNS.length - 1));
  const line = () => h_flex().flex_none().w_full().gap(RUN_GAP).items_center();
  /** A cell with the column's width and side. */
  const cell = (column) => {
    if (column.least !== undefined) return h_flex().flex_1().min_w(0);
    const el = h_flex().flex_none().w(widthOf(column));
    return column.right ? el.justify_end() : el;
  };
  const cellOf = (row, i, column) => {
    if (column.key === "machine") return machineCell(t, `${id}-run-${i}-machine`, row, names);
    const text = row[column.key];
    if (column.key === "id" || column.key === "title") {
      return cell(column).child(div().id(`${id}-run-${i}-${column.key}`).flex_1().min_w(0).truncate().text_color(column.key === "id" ? t.dim : t.foreground).when(text !== "", (el) => el.tooltip(text)).child(text));
    }
    if (column.key === "waited") {
      return cell(column).id(`${id}-run-${i}-waited`).when(text !== NONE, (el) => el.font_family(MONO)).text_color(row.waitedLong ? t.foreground : t.dim).when(row.waitedLong, (el) => el.font_semibold()).child(text);
    }
    if (text === NONE) return cell(column).text_color(t.dim).child(text);
    if (column.key === "result") return cell(column).gap(6).child(resultLight(t, `${id}-run-${i}-light`, text === "passed")).child(text);
    return cell(column).font_family(MONO).text_color(t.foreground).child(text);
  };
  return div().id(`${id}-runs`).w_full().overflow_x_scroll()
    .child(v_flex().w_full().min_w(least)
      .child(line().h(24).text_size(11).text_color(t.dim).border_b(1).border_color(t.border).children(RUN_COLUMNS.map((column) => cell(column).child(column.head))))
      .children(rows.map((row, i) => line().h(29).when(i < rows.length - 1, (el) => el.border_b(1).border_color(t.border))
        .children(RUN_COLUMNS.map((column) => cellOf(row, i, column))))));
}
