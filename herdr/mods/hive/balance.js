// The Test balance tile of the layout hive-v3: whether there were too many machines
// for the test runs, or too few, in the last 30 minutes, hour or 2 hours with a bar for
// each minute, or in the last 8 hours with one for each 5 minutes. Its bars go up from
// the middle for the machines that were up: first the runs that were shards in blue, then
// all other runs in the accent colour, on your own machines and rented ones alike, then
// your own idle machines in grey, and at the top the rented idle ones in a pale yellow.
// All the runs of a line from before the shards were counted are in the accent colour.
// Under the chart is a key of these four colours. The bars go down for all the runs that
// waited, in orange, also while a machine was idle. There is no bar for a minute, or 5
// minutes, with no line, or when no machine was up and no run waited. The scale is the
// same up and down, and goes to the most machines up or the most runs that waited,
// whichever is more, rounded up to an even number, and to 4 at least. Whose machines were
// idle is an estimate, which is mostly so: balance-chart.js has why. Over the chart is how
// many machines are rented, by the newest line, and were on average, for how long runs
// waited, and how many percent of the runs were shards, or a dash when no line that counts
// the shards has a run. Pointing at a bar says its figures.
//
// At the right end of the top row, in every state of the tile, is the switch between
// the views, 30 m, 1 h, 2 h and 8 h. The average, the time that runs waited, the share
// of the shards and the words where there is no chart are of the time of the view that
// shows. A click on another shows it at once, since each read gives them all. The choice
// is kept only here, as v3-view.js keeps its own, so it lasts while Herdr runs, and 2 h
// shows when it starts.
//
// At the right of the chart is the Scaler column: a dropdown that says the level at
// which hive rents machines, over until when it holds, if it was set for a while. A
// click on it opens the menu of level-menu.js, which hands a pick over through seen.js.
// This tile, which stays, looks for one and sets that level from now on, or Max for 10
// minutes, through level.ts, as hive rent level does, and then reads again at once. Why
// a set was refused shows in red under the dropdown, until a later read of the level.
//
// Under that, as wide, is a line for each of three figures of the level that holds: how
// many machines it rents at most, how long one has no run before it is given back, and
// as how many shards a run goes at most. A dash stands for one that can't be told, and
// for all three when the level can't be read.
//
// balance.ts reads that from the lines that the dispatcher keeps, a line a minute, and
// from its files of the level and of the figures that are set, and balance-chart.js
// works out the charts. The tile reads once a minute, and after each set. Its frame is
// that of the other tiles, from tile.js.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec } from "herdr";
import { VIEWS, balanceChart } from "./balance-chart.js";
import { momentOf, timeOf } from "./chart.js";
import { WAITING, control, face } from "./dropdown.js";
import { CHOICES, openLevelMenu } from "./level-menu.js";
import { pickedLevel, tellPickedLevel } from "./seen.js";

const MINUTE = 60_000;
/** How often it looks for what was picked in the menu. */
const PICK_MS = 300;
const MONO = "JetBrains Mono";
/** How round the corners are, as the layout cuts them. */
const CORNER = 8;
/** The room between the figures and the chart, and again over the chart's highest line, where half of its mark is. */
const GAP = 8;
/** The chart's height, the width of its marks and the gap after them, and the height of a mark, of a time and of the key. */
const PLOT = 108;
const MARKS = 26;
const MARKS_GAP = 6;
const TEXT = 14;
/** The colours of the idle rented machines and of the shards, which the theme has no key for. */
const RENTED_IDLE = "#ffd787";
const SHARDS = "#5fafff";
/** The width of the Scaler column and of the figures under it, in which "Aggressive" fits beside the chevron, and the gap between the chart and them. */
const SCALER = 110;
const SCALER_GAP = 12;
/** The gap between two lines beside the chart. */
const LINES_GAP = 4;
/** The line height, by the size of the text, at which a line beside the chart fits in TEXT. */
const LOW = 1.25;
/** The room over the words where there is no chart, so that they are level with those of the switch. */
const WORDS_TOP = 4;
/** How setting a level stands at first: level.ts doesn't run, and there is no reason why it failed. */
const AT_REST = { busy: false, why: null };
/** The figures under the Scaler column, each by its name in what balance.ts says of the level, with its word. */
const FIGURES = [["most", "Most"], ["idle", "Idle for"], ["shards", "Shards"]];

/** The view that shows, by its name in VIEWS. */
let chosen = "2h";

/** Shows `view` from now on. It looks here too whether it shows already, since a click can come before the switch is drawn anew. */
function choose(view, cx) {
  if (view === chosen) return;
  chosen = view;
  cx.notify();
}

/** Has `script` do what it is for, such as level.ts with a level and a time or none, and gives back why it couldn't, or null. runs-tile.js has cancel-run.ts cancel a run with it too, and autoscaler-tile.js has the like for level.ts. */
export async function have(script, ...args) {
  try {
    const { code, stderr } = await exec("node", [`${appHome()}/mods/hive/${script}`, ...args]);
    return code === 0 ? null : stderr.trim() || `node ended with ${code}`;
  } catch (error) {
    return error.message;
  }
}

/** What `script` says, such as balance.ts, when it is run with those arguments, or `{ problem }` when it couldn't be run. Old figures would pass for those now. scaling-tile.js, fleet-runs.js, flow-tile.js, pipeline-tile.js and card-timeline-tile.js have it too. */
export async function take(script, ...args) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/${script}`, ...args]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class BalanceTile {
  /** What balance.ts last said: the chart of each view, or null for one with no line of its time, and the level with its figures. It is null as a whole when there is no line of the 8 hours, `{ problem }` when they can't be read, and undefined before the first read. */
  data = undefined;
  busy = false;
  /** How setting a level stands: whether level.ts runs, and why the last set failed, or null. */
  set = AT_REST;
  /** How many sets have ended. A read that began before the last of them did may have the level that held before. */
  sets = 0;

  constructor(cx) {
    if (checking()) return;
    if (pickedLevel() !== null) tellPickedLevel(null); // Herdr keeps it over a restart, when it would set what was picked long ago.
    cx.timer.every(MINUTE, (cx) => this.read(cx));
    cx.timer.every(PICK_MS, (cx) => this.takePick(cx));
    this.read(cx);
  }

  /** Gives the level that was picked in the menu since it last looked, if one was, to `apply`, which drops it while level.ts runs, or when it is the one that the tile last read. */
  takePick(cx) {
    const picked = pickedLevel();
    if (picked === null) return;
    tellPickedLevel(null);
    const choice = CHOICES.find(([level]) => level === picked);
    if (choice === undefined) return;
    const [level, , ...time] = choice;
    this.apply(cx, level, ...time);
  }

  /** One that `follows` a set leaves why that failed, which would else be gone before anyone could read it. Any other takes that away once it has the level. */
  read(cx, follows = false) {
    if (this.busy) return;
    this.busy = true;
    const { sets } = this;
    cx.spawn(async (cx) => {
      const data = await take("balance.ts");
      if (sets !== this.sets) return; // The read that the last set started goes on in its place.
      const isOver = !follows && this.set.why !== null && Boolean(data?.level);
      const isNew = JSON.stringify(data) !== JSON.stringify(this.data);
      this.data = data;
      this.busy = false;
      if (isOver) this.set = AT_REST; // level.ts doesn't run then, since its start takes away why the last set failed.
      if (isNew || isOver) cx.notify(); // A redraw draws the whole window again.
    });
  }

  /** Sets that level, for that time or with none from now on, once at a time, and then reads again at once, in place of a read that goes on. It looks here too whether it may, since a pick can come from a menu that was opened before the level changed or level.ts began. */
  apply(cx, level, ...time) {
    if (this.set.busy || level === this.data?.level?.level) return;
    this.set = { busy: true, why: null };
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await have("level.ts", level, ...time);
      this.set = { busy: false, why };
      this.sets += 1;
      this.busy = false;
      this.read(cx, true);
      cx.notify();
    });
  }

  /** Opens the menu of the levels, but not while level.ts runs. It looks here too, since a click can come before the dropdown is drawn as dimmed. */
  openMenu() {
    if (!this.set.busy) openLevelMenu(this.data?.level?.level ?? null);
  }

  draw(t) {
    return tile(t, "balance", chosen, this.data, this.set, () => this.openMenu());
  }
}

/** The moment at which the samples are drawn. */
const SAMPLED = 1000 * MINUTE;
/** Levels as balance.ts has them: one with no end, one of whose figures only the most can be told, and Max for a while. */
const HELD = { level: "moderate", ends: null, most: "8", idle: "1 min", shards: "Auto" };
const HALF_TOLD = { level: "aggressive", ends: null, most: "32", idle: "–", shards: "–" };
const MAX_HELD = { level: "max", ends: SAMPLED + 120 * MINUTE, most: "32", idle: "never", shards: "12" };
/** That level and the chart of that view alone at SAMPLED, in the form in which `take` gives every view's, with a line for each bar for which `isKept`, counted back from now: machines that come and go, idle at times, with rented ones among them, and too few at others, and runs that wait in most. Some of the runs are shards, or with `isOld` the lines don't say so. */
function sampleOf(view, isKept, level, isOld = false) {
  const { period, count } = VIEWS[view];
  const lines = Array.from({ length: count }, (_, i) => i).filter(isKept).map((i) => ({ time: new Date(SAMPLED - i * period).toISOString(), own: 3, rented: i % 7, running: i % 5, waiting: i % 11, ...(isOld ? {} : { shards: Math.min(i % 3, i % 5) }) }));
  return { [view]: balanceChart(lines, SAMPLED, view), level };
}
/** One sample, of `data` in that view, as wide as the layout has the tile. `set` is how setting a level stands. */
const sample = (t, name, view, data, set = AT_REST) => div().id(`balance-sample-${name}`).w(480).h(232).flex_none().child(tile(t, `balance-sample-${name}-tile`, view, data, set, () => {}));
/** What `herdr-app check` draws, each with its view, so that a mistake in any of the states fails it: before the first read, a full chart with a level that has no end, two with few bars, while Max holds and with no level that can be read, the second of lines that lack the shards, no line at all, and lines that can't be read. Then with how setting a level stands, where that isn't as at first: while level.ts runs, at a level with two figures that can't be told, and after it failed. Last no line in the 2 hours while there is one in the 8. The charts of the other views, and one with gaps, are in `moreSamples`. */
const SAMPLES = [
  ["2h", undefined],
  ["8h", sampleOf("8h", () => true, HELD)],
  ["8h", sampleOf("8h", (i) => i < 5, MAX_HELD)],
  ["8h", sampleOf("8h", (i) => i < 5, null, true)],
  ["8h", null],
  ["2h", { problem: "EACCES: permission denied, open '/Users/you/.hive/dispatcher/load.jsonl'" }],
  ["8h", sampleOf("8h", (i) => i < 5, HALF_TOLD), { busy: true, why: null }],
  ["8h", sampleOf("8h", (i) => i < 5, { level: "off", ends: null, most: "0", idle: "at once", shards: "Off" }), { busy: false, why: "The level can't be saved to /Users/you/.hive/dispatcher/rent-level: EACCES: permission denied" }],
  ["2h", { ...sampleOf("8h", (i) => i > 30, HELD), "2h": null }],
];

export function samples(t) {
  return SAMPLES.map(([view, data, set], i) => sample(t, i, view, data, set));
}

/** A chart of each of the views: a full one of the shorter two, one with few bars of the 2 hours, since a full one is too much for the check, and one of the 8 hours with gaps and a level for a while. They are apart from the other samples, since one more chart there would go over what a check may draw. */
export function moreSamples(t) {
  const charts = [
    ["30m", () => true, HELD],
    ["1h", () => true, HELD],
    ["2h", (i) => i > 0 && i < 12, HELD],
    ["8h", (i) => i < 20 || i === 35 || i > 50, { level: "low", ends: SAMPLED + 60 * MINUTE, most: "5", idle: "1 min", shards: "4" }],
  ];
  return charts.map(([view, isKept, holds]) => sample(t, view, view, sampleOf(view, isKept, holds)));
}

/** `view` is the one that shows, and `data` what `take` gives, or undefined before the first read. `set` is how setting a level stands, and `open` what a click on the dropdown of the Scaler column does. */
function tile(t, id, view, data, set, open) {
  const { span } = VIEWS[view];
  const chart = data?.[view];
  const top = (left) => h_flex().id(`${id}-head`).flex_none().w_full().gap(SCALER_GAP).items_start().child(left.flex_1().min_w(0)).child(viewSwitch(t, `${id}-view`, view));
  const words = (text, color) => top(div().pt(WORDS_TOP).text_color(color).child(text));
  const box = v_flex().id(id).size_full().overflow_hidden().rounded(CORNER).border_1().border_color(t.border).px(12).py(10).gap(GAP).bg(t.background).text_size(12).text_color(t.muted);
  if (data === undefined) return box.child(words("Looking…", t.muted));
  if (data?.problem !== undefined) return box.child(words(`Couldn't read the last ${span}: ${data.problem}`, t.ansi1));
  if (!chart) return box.child(words(`No dispatcher ran in the last ${span}.`, t.muted));
  const side = v_flex().id(`${id}-side`).flex_none().gap(LINES_GAP).child(scaler(t, `${id}-scaler`, data.level, set, open)).child(levelFigures(t, `${id}-figures`, data.level));
  return box.child(top(figures(t, view, chart)))
    .child(h_flex().id(`${id}-body`).flex_none().w_full().gap(SCALER_GAP).items_start().child(plot(t, id, chart)).child(side))
    .child(key(t, `${id}-key`));
}

/** The switch between the views, with the one that shows marked. Only the others take a click. */
function viewSwitch(t, id, shown) {
  return h_flex().id(id).flex_none().p(2).gap(2).rounded(7).border_1().border_color(t.input).children(Object.entries(VIEWS).map(([view, { word }]) => {
    const choice = h_flex().id(`${id}-${view}`).flex_none().px(9).py(2).rounded(5).text_size(11).child(word);
    if (view === shown) return choice.bg(t.foreground).text_color(t.background).font_semibold();
    return choice.text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => choose(view, cx));
  }));
}

/** The three figures over the chart, each with its words under it. */
function figures(t, view, { rented, mean, waited, inShards }) {
  const number = (text, color) => div().flex_none().text_color(color).child(text);
  const figure = (words, ...numbers) => v_flex().flex_none().gap(1)
    .child(h_flex().gap(5).font_family(MONO).font_semibold().text_size(18).line_height(1).children(numbers))
    .child(div().text_size(11).child(words));
  return h_flex().gap(20).items_end()
    .child(figure(`rented · ${VIEWS[view].word} avg`, number(String(rented), t.foreground), number(`/ ${mean}`, t.dim)))
    .child(figure("runs spent waiting", number(`${waited} min`, t.blocked)))
    .child(figure("in shards", number(inShards === null ? "–" : `${inShards}%`, SHARDS)));
}

/** The bars over their lines, with the marks at the left and the times below. It has no label for screen readers, as the design has, since Herdr's elements take none. */
function plot(t, id, { bars, marks, times }) {
  const at = (i) => `${(100 * i) / (marks.length - 1)}%`;
  /** One half of the chart, with a part of each bar for each key and its colour, in the order from the middle. */
  const half = (name, top, parts) => div().id(`${id}-${name}`).absolute().left(0).top(top).w_full().h("50%").flex().children(bars.map((bar) => column(bar, name === "up", parts)));
  return h_flex().id(`${id}-chart`).flex_1().min_w(0).pt(GAP).gap(MARKS_GAP).items_start().font_family(MONO).text_size(11).text_color(t.dim)
    .child(div().id(`${id}-marks`).relative().flex_none().w(MARKS).h(PLOT)
      .children(marks.map((mark, i) => h_flex().absolute().right(0).top(at(i)).mt(-TEXT / 2).h(TEXT).items_center().child(mark))))
    .child(v_flex().flex_1().min_w(0).gap(4)
      .child(div().relative().flex_none().w_full().h(PLOT)
        .child(div().id(`${id}-lines`).absolute().left(0).top(0).size_full()
          .children(marks.map((mark, i) => div().absolute().left(0).top(at(i)).w_full().h(1).bg(mark === "0" ? t.input : t.border))))
        .child(half("up", 0, [["shards", SHARDS], ["others", t.accent], ["ownIdle", t.dim], ["rentedIdle", RENTED_IDLE]]))
        .child(half("down", "50%", [["waiting", t.blocked]]))
        // It is the last, so that nothing keeps the pointer from it.
        .child(div().id(`${id}-places`).absolute().left(0).top(0).size_full().flex().children(bars.map((bar, i) => place(t, `${id}-bar-${i}`, bar)))))
      // Each of the times has its middle where its bar starts, but for the first and the last, which are at the edges.
      .child(div().id(`${id}-times`).relative().flex_none().w_full().h(TEXT).children(times.map((time, i) => {
        const apart = 100 / (times.length - 1);
        const box = h_flex().absolute().top(0).h(TEXT).items_center();
        const placed = i === 0 ? box.left(0) : i === times.length - 1 ? box.right(0) : box.left(`${(i - 0.5) * apart}%`).w(`${apart}%`).justify_center();
        return placed.child(time);
      }))));
}

/** The key under the chart: what each colour of a bar is, in the order from the middle up. The runs that wait have no entry, as in the design. */
function key(t, id) {
  const entries = [["shards", SHARDS], ["other runs", t.accent], ["yours, idle", t.dim], ["rented, idle", RENTED_IDLE]];
  return h_flex().id(id).flex_none().h(TEXT).gap(13).items_center().text_size(9).children(entries.map(([words, color]) =>
    h_flex().flex_none().gap(4).items_center().child(div().flex_none().size(7).bg(color)).child(words)));
}

/** The dropdown of the Scaler column, with that word on it, which a click opens the menu of, as `open` does. While level.ts runs, as `busy` says, it is dimmed and takes no click. */
function dropdown(t, id, word, busy, open) {
  return control(t, id).w_full().text_size(11)
    .when(busy, (el) => el.opacity(WAITING))
    .when(!busy, (el) => el.cursor_pointer().on_click(() => open()))
    .child(face(id).w_full().when(!busy, (el) => el.hover((s) => s.bg(t.hover)))
      .child(div().flex_1().min_w(0).font_medium().child(word))
      .child(svg("mods/hive/chevron.svg").flex_none().size(10).text_color(t.muted)));
}

/** The Scaler column: the dropdown with the level that holds, or a dash, over its caption, when there is one. `holds` is that level as balance.ts has it, or null when it can't be read. While level.ts runs, the dropdown takes no click. */
function scaler(t, id, holds, { busy, why }, open) {
  const word = CHOICES.find(([level]) => level === holds?.level)?.[1] ?? "–";
  const under = captionOf(t, `${id}-caption`, holds, why);
  return v_flex().id(id).flex_none().w(SCALER).gap(LINES_GAP)
    .child(low(div().text_size(11).text_color(t.muted).child("Scaler")))
    .child(dropdown(t, `${id}-level`, word, busy, open))
    .when(under !== null, (el) => el.child(low(under)));
}

/** What is under the dropdown of the Scaler column: why the last set failed, that no level can be read, or until when one that was set for a while holds, or null for a level with no end. The first is cut to one line, with all of it in the tooltip. The last is only the time, with the day too in the tooltip, since that can be another one. */
function captionOf(t, id, holds, why) {
  const caption = (text) => div().id(id).text_size(10).text_color(t.dim).child(text);
  if (why !== null) return caption(why).w_full().truncate().text_color(t.ansi1).tooltip(why);
  if (holds === null) return caption("No level set");
  return holds.ends === null ? null : caption(`until ${timeOf(holds.ends)}`).tooltip(`until ${momentOf(holds.ends)}`);
}

/** The figures of the level that holds, under the Scaler column and as wide: a line for each, with its word at the left and what balance.ts says of it at the right, or a dash when no level can be read, for which `holds` is null. */
function levelFigures(t, id, holds) {
  return v_flex().id(id).flex_none().w(SCALER).gap(LINES_GAP).children(FIGURES.map(([figure, word]) =>
    low(h_flex().id(`${id}-${figure}`).w_full().items_center().text_size(11)
      .child(div().flex_1().min_w(0).text_color(t.muted).child(word))
      .child(div().flex_none().text_color(t.foreground).child(holds?.[figure] ?? "–")))));
}

/** A line of text of the Scaler column or under it, only as high as TEXT, so that all of them together are no higher than the chart. */
const low = (line) => line.flex_none().h(TEXT).line_height(LOW);

/**
 * The part of a bar in one half of the chart, from the middle up or down. It is as
 * wide as its share of the chart, and empty for one with no line, or with nothing on
 * that side. Each of its parts leaves 1 free on the side of the middle, so that the
 * line at zero shows and the parts don't touch, but always shows. `parts` has the key,
 * the colour and, for one that isn't opaque, the opacity of each. scaling-tile.js has
 * it too, as it has `place`.
 */
export function column(bar, isUp, parts) {
  const box = div().flex_1().min_w(0);
  const its = bar === null ? [] : parts.filter(([key]) => bar[key] > 0);
  if (its.length === 0) return box;
  return box.h_full().pr(1).flex().when(isUp, (el) => el.flex_col_reverse()).when(!isUp, (el) => el.flex_col()).overflow_hidden()
    .children(its.map(([key, color, alpha = 1]) => {
      const part = v_flex().flex_none().w_full().h(`${bar[key]}%`);
      return (isUp ? part.pb(1) : part.pt(1)).child(div().flex_1().min_h(1).w_full().bg(color).opacity(alpha));
    }));
}

/** The place of a bar, which takes the pointer over the whole height of the chart, also at zero. One with no line says nothing. */
export function place(t, id, bar) {
  const box = div().id(id).flex_1().min_w(0);
  return bar === null ? box : box.h("100%").hover((s) => s.bg(t.hover)).tooltip(bar.tip);
}
