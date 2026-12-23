// The tile Test runs of the layout hive-v3: how many machines run tests, how many
// runs wait and how many machines are idle, then a row for each machine that runs
// tests, with how far its run is, and under those how many wait, and for which
// machine when hive.yaml pins them to one. A machine that
// can't be reached, or that is switched off and has no run, is in none of it.
//
// It draws what tests.ts prints. The tile is always there in hive-v3, whether or not
// the bar along the bottom shows, so there it alone reads tests.ts, every two
// seconds, as the Tests section does in Vibe. The bar, the head row and the tile Fleet go by what that
// read shares, so as the tile starts, it clears what Herdr kept of it from its last run.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { isV3 } from "./layout.js";
import { short } from "./readings.js";
import { bar, forgetMachines, readTests } from "./tests.js";
import { frame } from "./tile.js";

const READ_MS = 2000;
const MONO = "JetBrains Mono";
/** The size of the figures in its head row. */
const FIGURE = 18;
/** From this width of the tile on, a run's row is one line, which then has some room for its bar. */
const ONE_LINE = 600;

export class RunsTile {
  /** What tests.ts last said, or null before that, and what of it was last drawn. */
  at = null;
  drawn = "";
  busy = false;

  constructor(cx) {
    if (checking()) return;
    if (isV3()) forgetMachines(); // In Vibe the Tests section has them.
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  read(cx) {
    if (!isV3()) {
      this.at = null; // Old figures would pass for the ones now once hive-v3 is on again.
      this.drawn = ""; // So that the next read is drawn, also when it says what the last one said.
      return;
    }
    const hidden = this.drawn !== "" && window()?.visible === false; // The first look is never put off.
    if (this.busy || hidden) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const at = await readTests();
      this.busy = false;
      if (!isV3()) return;
      this.at = at;
      const now = JSON.stringify([at, busyOf(at.rows ?? []).map(({ since }) => ranFor(since, Date.now()))]); // Only a busy machine's time shows.
      if (now === this.drawn) return;
      this.drawn = now;
      cx.notify();
    });
  }

  draw(t, _narrow, width) {
    return tile(t, this.at, width, Date.now());
  }
}

/** The machines that run tests, which are those with a row. */
const busyOf = (rows) => rows.filter(({ state }) => state === "busy");

/** How long a run has run, such as 0m 35s, 5m 08s or 1h 05m, and nothing when no one knows since when. The pane of the tile Fleet has it too. */
export function ranFor(since, now) {
  if (since === null || since === undefined) return "";
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const two = (figure) => String(figure).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${two(seconds % 60)}s` : `${Math.floor(minutes / 60)}h ${two(minutes % 60)}m`;
}

function tile(t, at, width, now) {
  const box = frame(t).gap(8);
  const title = div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Test runs");
  if (at === null) return box.child(title).child("Looking…");
  if (at.problem !== undefined) return box.child(title).child(div().id("runs-problem").flex_none().truncate().text_color(t.ansi1).tooltip(at.problem).child(at.problem));
  const runs = busyOf(at.rows);
  const idle = at.rows.filter(({ state }) => state === "idle").length;
  // The names share a column that the longest one fits in, up to a limit.
  const nameWidth = Math.min(84, Math.max(54, ...runs.map(({ name }) => 7 * short(name).length)));
  const row = width < ONE_LINE ? twoLines : oneLine;
  return box
    .child(h_flex().id("runs-head").flex_none().flex_wrap().gap_x(14).gap_y(4).items_baseline()
      .child(title)
      .child(figure(t, FIGURE, "running / machines", [runs.length, t.accent], [`/${runs.length + idle}`, t.dim]))
      .child(figure(t, FIGURE, "in the queue", [at.waiting, t.blocked]))
      .child(figure(t, FIGURE, "idle", [idle, t.foreground])))
    .child(runs.length === 0
      ? div().flex_1().min_h(0).child("No tests are running.")
      : v_flex().id("runs-list").flex_1().min_h(0).pr(8).overflow_y_scrollbar().children(runs.map((run, i) => row(t, partsOf(t, run, i, nameWidth, now), i))))
    .when(at.waiting > 0, (el) => el.child(h_flex().id("runs-waiting").flex_none().flex_wrap().gap_x(8).gap_y(2).pt(6).items_center().border_t(1).border_color(t.border).text_size(11).text_color(t.blocked)
      .child(div().flex_none().size(7).rounded(4).border_1().border_color(t.blocked))
      .children(waitingParts(at).flatMap((part, i) => (i === 0 ? [part] : [div().flex_none().child("·"), part])))));
}

/** The parts of the line under the rows: how many of the runs that wait may go to any machine, and how many wait for each machine that they are pinned to, with why in a tooltip. A dispatcher of an older hive doesn't say that of any, so then all are in the first part. */
function waitingParts({ waiting, waitingFor = [] }) {
  const anywhere = waiting - waitingFor.reduce((sum, { runs }) => sum + runs, 0);
  const why = (name, runs) => (runs === 1 ? `test-on in hive.yaml pins this run to ${name}, so no other machine takes it.` : `test-on in hive.yaml pins these runs to ${name}, so no other machine takes them.`);
  return [
    ...(anywhere > 0 ? [div().font_semibold().child(`${anywhere} waiting`)] : []),
    ...waitingFor.map(({ name, runs }, i) => div().id(`runs-waiting-${i}`).font_semibold().tooltip(why(name, runs)).child(`${runs} waiting for ${short(name)}`)),
  ];
}

/** Large figures of the head row, in that size and each with its colour, and the words after them. The tile Fleet draws its own with it too. */
export function figure(t, size, words, ...figures) {
  return h_flex().flex_none().gap(5).items_baseline()
    .children(figures.map(([text, color]) => div().flex_none().font_family(MONO).text_size(size).line_height(1).font_semibold().text_color(color).child(String(text))))
    .child(div().flex_none().text_size(11).text_color(t.muted).child(words));
}

/** What a run's row has, each part by itself, for either form of the row to place. The shard and what failed are null when there is none. */
function partsOf(t, { name, text, since, tests, shard = "" }, i, nameWidth, now) {
  const failed = tests?.failed ?? 0;
  const count = tests === null ? "" : tests.all === null ? String(tests.ended) : `${tests.ended}/${tests.all}`;
  return {
    text: div().id(`run-${i}-text`).truncate().font_semibold().text_color(t.foreground).tooltip(text).child(text),
    shard: shard === "" ? null : div().id(`run-${i}-shard`).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).tooltip(`Shard ${shard.replace("/", " of ")}`).child(shard),
    name: div().id(`run-${i}-name`).flex_none().w(nameWidth).truncate().text_size(11).text_color(t.muted).tooltip(name).child(short(name)),
    bar: h_flex().id(`run-${i}-bar`).flex_1().min_w(24).child(bar(t, "busy", tests)),
    failed: failed === 0 ? null : div().flex_none().font_semibold().text_color(t.ansi1).child(`${failed} failed`),
    count: h_flex().flex_none().min_w(50).justify_end().font_family(MONO).text_size(11).text_color(t.muted).child(count),
    time: h_flex().flex_none().min_w(48).justify_end().font_family(MONO).text_size(11).text_color(t.foreground).child(ranFor(since, now)),
  };
}

const present = (...parts) => parts.filter((part) => part !== null);

/** A run on one line, as the design has it. A run of no shard keeps the room for one, so that the columns are in line. */
function oneLine(t, { text, shard, name, bar, failed, count, time }, i) {
  return h_flex().id(`run-${i}`).flex_none().w_full().h(26).gap(8).items_center().border_t(1).border_color(t.border)
    .child(text.flex_none().w(190))
    .child(h_flex().flex_none().min_w(32).children(present(shard)))
    .children(present(name, bar, failed, count, time));
}

/** A run on two lines, in a tile that is too narrow for one. Each wraps where even that doesn't fit. */
function twoLines(t, { text, shard, name, bar, failed, count, time }, i) {
  const line = () => h_flex().w_full().flex_wrap().gap_x(8).items_center();
  return v_flex().id(`run-${i}`).flex_none().w_full().py(4).gap(2).border_t(1).border_color(t.border)
    .child(line().child(text.flex_1().min_w(80)).children(present(shard, failed, time)))
    .child(line().children(present(bar, name, count)));
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: nothing read, a problem, no run, every kind of run, wide and narrow, and runs that wait for a machine that they are pinned to. */
const NOW = 1_000_000_000;
const busy = (name, text, more = {}) => ({ name, state: "busy", text, since: NOW - 35_000, tests: { ended: 11, failed: 0, all: 93 }, ...more });
const RUNS = {
  waiting: 9,
  rows: [
    busy("you@rent-8", "rate-limit-the-export · build", { shard: "1/2", tests: { ended: 11, failed: 3, all: 93 } }),
    busy("john-ms-m5m", "merge-two-orders-that-one-customer-made · review", { since: NOW - 359_000 }),
    busy("mini-1", "fix-the-order-totals · build", { shard: "", tests: { ended: 87, failed: 0, all: null } }),
    busy("mini-2", "running tests", { since: null, tests: null }),
    { name: "mini-3", state: "idle", text: "idle", since: null, tests: null },
    { name: "mini-4", state: "unreachable", text: "unreachable", since: null, tests: null },
    { name: "mini-5", state: "off", text: "off", since: null, tests: null },
  ],
};
const SAMPLES = [
  [null, 640],
  [{ problem: "The dispatcher gave no answer in 5 seconds." }, 640],
  [{ waiting: 0, rows: RUNS.rows.slice(4) }, 640],
  [RUNS, 640],
  [RUNS, 200],
  [{ waiting: 4, waitingFor: [{ name: "this Mac", runs: 1 }, { name: "you@mini-1", runs: 2 }], rows: RUNS.rows.slice(2) }, 640],
];

export function samples(t) {
  return SAMPLES.map(([at, width], i) => div().id(`runs-tile-sample-${i}`).w(width).h(220).flex_none().child(tile(t, at, width, NOW)));
}
