// The Tests tab, over the side that your terminals are on: the vCPU-hours that
// the tests used since the first run that was counted, what they would cost to
// rent, and a row for each machine. The sidebar's Tests section is another
// thing, which tests.js draws.
//
// runs.ts reads the runs, every few seconds while the tab shows. used.js says
// what they come to. This only draws it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { closedHere } from "./tabs.js";
import { otherNames } from "./tests.js";
import { usedOf } from "./used.js";
import { asked, show, shown } from "./views.js";

const READ_MS = 5000;
const MONO = "JetBrains Mono";
const NO_RUNS = "No run of the tests has been counted yet. From now on, each hive test is.";
/** The columns after the machine's name and its bar, each with its key in a row and its width. */
const COLUMNS = [["Total", "total", 68], ["Last 24h", "day", 60], ["Runs", "runs", 52], ["CPU a run", "cpu", 56]];
const GAP = 20;
/** The least that a bar is wide. In a narrower tab, the table scrolls. */
const BAR = 60;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const SINCE = "2026-12-14T12:00:00.000Z";
const OTHERS = ["m6b", "you@older-mini", "m6a"];
const machine = (on, hours, day, runs, cpu) => ({ on, hours, day, runs, cpu });
const DAY = {
  since: SINCE, hours: 6.05, runs: 170, rent: 0.242,
  machines: [machine(null, 3.09, 3, 84, 134), machine("m6b", 0.95, 0.9, 34, 110), machine("you@older-mini", 1.12, 1.07, 21, 201), machine("m6a", 0.9, 0.87, 31, 115)],
};
const BUSY = {
  since: SINCE, hours: 205.37, runs: 5122, rent: 8.2148,
  machines: [machine(null, 94.17, 19.21, 2374, 143), machine("m6b", 31.36, 6.53, 962, 117), machine("you@older-mini", 49.41, 10.66, 847, 210), machine("m6a", 30.43, 6.78, 939, 117)],
};
const MANY = { ...BUSY, machines: [...BUSY.machines, ...[1, 2, 3, 4].map((i) => machine(`you@a-mini-with-a-long-name-${i}.local`, i, 0, i, 3600))] };
// Each is what was read, and how wide the tab is.
const SAMPLES = [
  [null, 890],
  [{ since: null, hours: 0, runs: 0, rent: 0, machines: [] }, 890],
  [{ problem: "EACCES: permission denied, open '/Users/you/.hive/compute.jsonl'" }, 890],
  [DAY, 890],
  [BUSY, 890],
  [MANY, 890],
  [BUSY, 300],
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
      if (JSON.stringify(this.data) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over, open } = this;
    this.over = now;
    this.open = shown() === "runs"; // It is also drawn while it doesn't show.
    if (this.open && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked) this.read(cx);
    return page(t, "runs", this.data, otherNames());
  }
}

export function samples(t) {
  return SAMPLES.map(([data, width], i) => div().id(`runs-sample-${i}`).w(width).h(360).flex_none().child(page(t, `runs-sample-${i}-view`, data, OTHERS)));
}

function page(t, id, data, others) {
  const used = data?.runs > 0 ? usedOf(data, others) : null;
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16)
    .child(v_flex().flex_none().w_full().px(16).py(14).gap(12).rounded(4).border_1().border_color(t.border).bg(t.chrome).text_size(12).text_color(t.muted)
      .child(h_flex().gap(8).items_baseline()
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child("vCPU-hours used"))
        .child(div().flex_none().text_color(t.dim).child(used === null ? "by the tests" : `by the tests, ${used.since}`)))
      .when(used === null, (el) => el.child(note(t, data)))
      .when(used !== null, (el) => el
        .child(h_flex().flex_wrap().gap(8).items_baseline()
          .child(div().flex_none().font_family(MONO).text_size(32).line_height(1).font_semibold().text_color(t.foreground).child(used.total))
          .child(div().flex_none().child(used.about)))
        .child(table(t, id, used.rows))));
}

/** What the tab says with no figures to show. */
function note(t, data) {
  if (data?.problem !== undefined) return div().text_color(t.ansi1).child(`Couldn't read the runs: ${data.problem}`);
  return div().child(data === null ? "Looking…" : NO_RUNS);
}

function table(t, id, rows) {
  // The names share a column that the longest one fits in, up to a limit.
  const names = Math.min(200, Math.max(84, ...rows.map(({ name }) => 18 + 7 * name.length)));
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
        .child(h_flex().id(`${id}-${row.full}`).flex_none().w(names).gap(8).items_center().when(row.full !== row.name, (el) => el.tooltip(row.full))
          .child(div().flex_none().size(10).bg(row.color))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(row.name)))
        .child(div().flex_1().min_w(0).h(8).bg(t.surface).child(div().h_full().w(`${row.share}%`).bg(row.color)))
        .children(COLUMNS.map(([, key, width]) => cell(width).font_family(MONO).text_color(t.foreground).when(key === "total", (el) => el.font_semibold()).child(row[key]))))));
}
