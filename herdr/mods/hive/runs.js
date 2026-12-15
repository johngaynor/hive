// The Tests tab, over the side that your terminals are on: the vCPU-hours that
// the tests used since the first run that was counted, what they would cost to
// rent, and a row for each machine. Below that are the last runs. The sidebar's
// Tests section is another thing, which tests.js draws.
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
/** The most that a column of machines is wide. A longer name is cut off. */
const MOST_NAME = 200;

/**
 * The columns of the last runs, each with its key in a row and its width. The
 * machine's has the width that its names need, and the repo's takes what is
 * left, but no less than `least`. Those with `right` are figures.
 */
const RUN_COLUMNS = [
  { head: "Ended", key: "ended", width: 40 },
  { head: "Repo", key: "repo", least: 120 },
  { head: "Machine", key: "machine" },
  { head: "Took", key: "took", width: 56, right: true },
  { head: "CPU", key: "cpu", width: 56, right: true },
];
const RUN_GAP = 16;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const SINCE = "2026-12-14T12:00:00.000Z";
const OTHERS = ["m6b", "you@older-mini", "m6a"];
const machine = (on, hours, day, runs, cpu) => ({ on, hours, day, runs, cpu });
const LAST = Array.from({ length: 15 }, (_, i) => ({
  time: new Date(Date.parse(SINCE) - i * 60_000).toISOString(),
  repo: ["hive", "api", "a-repo-with-a-name-that-is-far-too-long-for-a-narrow-tab-to-show-all-of-it-in-one-line"][i % 3],
  on: [null, ...OTHERS][i % 4], seconds: 70 + i, cpu: 126 + 400 * i,
}));
const DAY = {
  since: SINCE, hours: 6.05, runs: 170, rent: 0.242, last: LAST,
  machines: [machine(null, 3.09, 3, 84, 134), machine("m6b", 0.95, 0.9, 34, 110), machine("you@older-mini", 1.12, 1.07, 21, 201), machine("m6a", 0.9, 0.87, 31, 115)],
};
const FEW = { since: SINCE, hours: 0.04, runs: 1, rent: 0.0016, last: LAST.slice(0, 1), machines: [machine(null, 0.04, 0.04, 1, 126)] };
const BUSY = {
  since: SINCE, hours: 205.37, runs: 5122, rent: 8.2148, last: LAST,
  machines: [machine(null, 94.17, 19.21, 2374, 143), machine("m6b", 31.36, 6.53, 962, 117), machine("you@older-mini", 49.41, 10.66, 847, 210), machine("m6a", 30.43, 6.78, 939, 117)],
};
const LONG = [1, 2, 3, 4].map((i) => `you@a-mini-with-a-long-name-${i}.local`);
const MANY = {
  ...BUSY,
  machines: [...BUSY.machines, ...LONG.map((on, i) => machine(on, i + 1, 0, i + 1, 3600))],
  last: LAST.map((run, i) => ({ ...run, on: LONG[i] ?? run.on })),
};
// Each is what was read, and how wide the tab is.
const SAMPLES = [
  [null, 890],
  [{ since: null, hours: 0, runs: 0, rent: 0, machines: [], last: [] }, 890],
  [{ problem: "EACCES: permission denied, open '/Users/you/.hive/compute.jsonl'" }, 890],
  [FEW, 890],
  [DAY, 890],
  [BUSY, 890],
  [MANY, 890],
  [MANY, 300],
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
  return SAMPLES.map(([data, width], i) => div().id(`runs-sample-${i}`).w(width).h(860).flex_none().child(page(t, `runs-sample-${i}-view`, data, OTHERS)));
}

function page(t, id, data, others) {
  const used = data?.runs > 0 ? usedOf(data, others) : null;
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12)
    .child(box(t, "vCPU-hours used", used === null ? "by the tests" : `by the tests, ${used.since}`).gap(12)
      .when(used === null, (el) => el.child(note(t, data)))
      .when(used !== null, (el) => el
        .child(h_flex().flex_wrap().gap(8).items_baseline()
          .child(div().flex_none().font_family(MONO).text_size(32).line_height(1).font_semibold().text_color(t.foreground).child(used.total))
          .child(div().flex_none().child(used.about)))
        .child(table(t, id, used.rows))))
    .when(used !== null, (el) => el.child(box(t, "Test runs", used.count).gap(8).child(runsTable(t, id, used.last))));
}

/** One of the tab's boxes, with its title, and what it is about on the right. */
function box(t, title, about) {
  return v_flex().flex_none().w_full().px(16).py(14).rounded(4).border_1().border_color(t.border).bg(t.chrome).text_size(12).text_color(t.muted)
    .child(h_flex().gap(8).items_baseline()
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(title))
      .child(div().flex_none().text_color(t.dim).child(about)));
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

/** The last runs, in the order that they come in. */
function runsTable(t, id, rows) {
  const names = namesWidth(rows);
  const widthOf = ({ key, width }) => (key === "machine" ? names : width);
  const least = RUN_COLUMNS.reduce((sum, column) => sum + (column.least ?? widthOf(column)), RUN_GAP * (RUN_COLUMNS.length - 1));
  const line = () => h_flex().flex_none().w_full().gap(RUN_GAP).items_center();
  /** A cell with the column's width and side. */
  const cell = (column) => h_flex().when(column.least !== undefined, (el) => el.flex_1().min_w(0)).when(column.least === undefined, (el) => el.flex_none().w(widthOf(column))).when(column.right, (el) => el.justify_end());
  const cellOf = (row, i, column) => {
    if (column.key === "machine") return machineCell(t, `${id}-run-${i}-machine`, row, names);
    if (column.key === "repo") return cell(column).child(div().id(`${id}-run-${i}-repo`).flex_1().min_w(0).truncate().text_color(t.foreground).tooltip(row.repo).child(row.repo));
    return cell(column).font_family(MONO).text_color(t.foreground).child(row[column.key]);
  };
  return div().id(`${id}-runs`).w_full().overflow_x_scroll()
    .child(v_flex().w_full().min_w(least)
      .child(line().h(24).text_size(11).text_color(t.dim).border_b(1).border_color(t.border).children(RUN_COLUMNS.map((column) => cell(column).child(column.head))))
      .children(rows.map((row, i) => line().h(29).when(i < rows.length - 1, (el) => el.border_b(1).border_color(t.border))
        .children(RUN_COLUMNS.map((column) => cellOf(row, i, column))))));
}
