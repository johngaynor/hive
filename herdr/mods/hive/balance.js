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
// which hive rents machines, over how many it rents at most or until when it holds. A
// click on it opens the menu of level-menu.js, which hands a pick over through seen.js.
// This tile, which stays, looks for one and sets that level from now on, or Max for 10
// minutes, through level.ts, as hive rent level does. Under the dropdown is Spike,
// which rents machines once, up to as many as are rented at most at max, through
// spike.ts, as hive rent spike does, and leaves the level as it is. It is dimmed at a
// level at which that is of no use. Why a set or a spike was refused shows in red under
// Spike, until a later read of the level, and that a spike worked shows there until a
// later read. A dash stands for how many machines are rented at most when that can't be
// told.
//
// At the right of that column is Shards: a dropdown that says into how many shards hive
// rent shards has a long run of all the tests go, or Off, over until when a number that
// was set for a while holds. A dash stands for a setting that can't be told, over why
// in red. A click on it opens the menu of shards-menu.js, which hands a pick over as
// the other menu does. The tile saves that from now on through rent-shards.ts, with the
// time that hive rent shards --over had set. Why that couldn't be saved shows in red
// under the dropdown, until a later read of the setting. In a tile that is too narrow
// for both columns beside the chart, Shards is under the Scaler column.
//
// Only one of level.ts, spike.ts and rent-shards.ts runs at a time, and the tile then
// reads again at once. The start of any of them takes away what the last one left.
//
// balance.ts reads that from the lines that the dispatcher keeps, a line a minute, and
// from its files of the level, of the figures that are set and of hive rent shards, and
// balance-chart.js works out the charts. The tile reads once a minute, and after each
// set, spike and pick of a number of shards. Its frame is that of the other tiles, from
// tile.js.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, window } from "herdr";
import { VIEWS, balanceChart } from "./balance-chart.js";
import { momentOf, timeOf } from "./chart.js";
import { BLINK_MS, WAITING, button, control, face } from "./dropdown.js";
import { CHOICES, openLevelMenu } from "./level-menu.js";
import { pickedLevel, pickedShards, tellPickedLevel, tellPickedShards } from "./seen.js";
import { nameOf, openShardsMenu } from "./shards-menu.js";
import { v3Shows } from "./v3-view.js";

const MINUTE = 60_000;
/** How often it looks for what was picked in either menu. */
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
/** The width of the Scaler column, in which "Aggressive" fits beside the chevron, and the gap between the chart and it, which is also the one between it and Shards beside it. */
const SCALER = 110;
const SCALER_GAP = 12;
/** From this width of the tile on, Shards is beside the Scaler column, as wide as its dropdown is. In a narrower one it is under it, as wide as that column, with the dropdown at the right. */
const BESIDE = 440;
const SHARDS_WIDE = 64;
/** The gap between two lines of those columns. */
const LINES_GAP = 4;
/** How high a dropdown is, and so the line that the one of the shards shares with its word. */
const CONTROL = 24;
/** The line height, by the size of the text, at which one of theirs fits in TEXT. */
const LOW = 1.25;
/** The room over the words where there is no chart, so that they are level with those of the switch. */
const WORDS_TOP = 4;
/** How setting a level and saving a number of shards stand at first: its script doesn't run, and there is no reason why it failed. */
const AT_REST = { busy: false, why: null };
/** How a spike stands at first: spike.ts doesn't run, and there is neither a reason why the last one was refused nor one that has just `worked`. While it runs, the square of Spike is `faint` for half of each blink. */
const NO_SPIKE = { busy: false, faint: false, why: null, worked: false };
/** Why a spike is of no use at a level, by its name, from that level as balance.ts has it. Any other takes one. */
const USELESS = {
  off: () => "Off gives each machine back at once. Set a level first.",
  max: ({ most }) => `Max holds ${most ?? "–"} ${most === 1 ? "machine" : "machines"} already.`,
};
/** What the dropdown under Shards says in its tooltip at the level off, by when that ends, or null for one with no end. The level before one that ends holds again by itself then. */
const levelOff = (ends) => (ends === null
  ? "The level is off, so nothing is rented until you set another."
  : `The level is off until ${momentOf(ends)}, so nothing is rented before that, unless you set another.`);

/** The view that shows, by its name in VIEWS. */
let chosen = "2h";

/** Shows `view` from now on. It looks here too whether it shows already, since a click can come before the switch is drawn anew. */
function choose(view, cx) {
  if (view === chosen) return;
  chosen = view;
  cx.notify();
}

/** Why a spike can't be asked for while that level holds, as balance.ts has it, or null when it can. */
const whyNoSpike = (holds) => (holds ? USELESS[holds.level]?.(holds) ?? null : "The level can't be read.");

/** What hive rent shards is set to, from that as balance.ts has it, as one word: off, or the number, such as "12". It is null when that can't be told, which isn't the same as off. */
const wordOf = (shards) => (!shards || shards.problem !== undefined ? null : shards.number === null ? "off" : String(shards.number));

/** Whether level.ts, spike.ts or rent-shards.ts runs, from how a set, a spike and a pick of a number of shards stand. None of the three is started then. */
const isAtWork = ({ set, spike, shards }) => set.busy || spike.busy || shards.busy;

/** Has `script` do what it is for, level.ts with a level and a time or none, spike.ts, or rent-shards.ts with a number or off, and gives back why it couldn't, or null. runs-tile.js has cancel-run.ts cancel a run with it too, and autoscaler-tile.js has the like for level.ts. */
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
  /** What balance.ts last said: the chart of each view, or null for one with no line of its time, the level, how many machines are rented at most at max, and what hive rent shards is set to. It is null as a whole when there is no line of the 8 hours, `{ problem }` when they can't be read, and undefined before the first read. */
  data = undefined;
  busy = false;
  /** How setting a level stands: whether level.ts runs, and why the last set failed, or null. */
  set = AT_REST;
  /** How a spike stands, as NO_SPIKE has it. */
  spike = NO_SPIKE;
  /** How a pick of a number of shards stands: whether rent-shards.ts runs, and why the last pick wasn't saved, or null. */
  shards = AT_REST;
  /** How many sets, spikes and picks of a number of shards have ended. A read that began before the last of them did may have what held before. */
  sets = 0;

  constructor(cx) {
    if (checking()) return;
    // Herdr keeps both over a restart, when it would set what was picked long ago.
    if (pickedLevel() !== null) tellPickedLevel(null);
    if (pickedShards() !== null) tellPickedShards(null);
    cx.timer.every(MINUTE, (cx) => this.read(cx));
    cx.timer.every(PICK_MS, (cx) => this.takePick(cx));
    cx.timer.every(BLINK_MS, (cx) => this.blink(cx));
    this.read(cx);
  }

  /** Turns the square of Spike faint or back, only while spike.ts runs and the tile can be seen, since a redraw draws the whole window again. */
  blink(cx) {
    if (!this.spike.busy || !v3Shows("overview") || window()?.visible === false) return;
    this.spike = { ...this.spike, faint: !this.spike.faint };
    cx.notify();
  }

  /** Gives what was picked in the menus since it last looked, if anything was, to `apply` and `applyShards`. Each drops its pick when it finds a script running, or when that pick is what the tile last read. The level goes first. When that starts level.ts, a number that was picked too is dropped. When it starts nothing, `applyShards` goes by the same two rules for the number. */
  takePick(cx) {
    const [picked, word] = [pickedLevel(), pickedShards()];
    if (picked !== null) {
      tellPickedLevel(null);
      const choice = CHOICES.find(([level]) => level === picked);
      if (choice !== undefined) {
        const [level, , ...time] = choice;
        this.apply(cx, level, ...time);
      }
    }
    if (word !== null) {
      tellPickedShards(null);
      this.applyShards(cx, word);
    }
  }

  /** One that `follows` a set, a spike or a pick of a number of shards leaves why that failed, or that the spike worked, which would else be gone before anyone could read it. Any other takes away that it worked, and why it failed once it has the level, or what hive rent shards is set to for such a pick. */
  read(cx, follows = false) {
    if (this.busy) return;
    this.busy = true;
    const { sets } = this;
    cx.spawn(async (cx) => {
      const data = await take("balance.ts");
      if (sets !== this.sets) return; // The read that the last script to end started goes on in its place.
      const hasFailed = this.set.why !== null || this.spike.why !== null;
      const isOver = !follows && (this.spike.worked || (hasFailed && Boolean(data?.level)) || (this.shards.why !== null && wordOf(data?.shards) !== null));
      const isNew = JSON.stringify(data) !== JSON.stringify(this.data);
      this.data = data;
      this.busy = false;
      if (isOver) this.begin(); // None runs, since the start of each takes away what the last one left, so only one has left anything.
      if (isNew || isOver) cx.notify(); // A redraw draws the whole window again.
    });
  }

  /** Puts a set, a spike and a pick of a number of shards back to how they stand at first, but for those that `stands` gives. */
  begin(stands = {}) {
    Object.assign(this, { set: AT_REST, spike: NO_SPIKE, shards: AT_REST }, stands);
  }

  /** Sets that level, for that time or with none from now on, once at a time, and then reads again at once. It looks here too whether it may, since a pick can come from a menu that was opened before the level changed or one of the scripts began. */
  apply(cx, level, ...time) {
    if (isAtWork(this) || level === this.data?.level?.level) return;
    this.begin({ set: { busy: true, why: null } });
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await have("level.ts", level, ...time);
      this.set = { busy: false, why };
      this.readAfter(cx);
    });
  }

  /** Asks for a spike, once at a time, and then reads again at once. It looks here too whether it may, since a click can come before Spike is drawn as dimmed. */
  askForSpike(cx) {
    if (isAtWork(this) || whyNoSpike(this.data?.level) !== null) return;
    this.begin({ spike: { ...NO_SPIKE, busy: true } });
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await have("spike.ts");
      this.spike = { ...NO_SPIKE, why, worked: why === null };
      this.readAfter(cx);
    });
  }

  /** Saves that number of shards, or off, from now on, once at a time, and then reads again at once. It looks here too whether it may, as `apply` does. */
  applyShards(cx, word) {
    if (isAtWork(this) || word === wordOf(this.data?.shards)) return;
    this.begin({ shards: { busy: true, why: null } });
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await have("rent-shards.ts", word);
      this.shards = { busy: false, why };
      this.readAfter(cx);
    });
  }

  /** Reads at once after a set, a spike or a pick of a number of shards, in place of a read that goes on. */
  readAfter(cx) {
    this.sets += 1;
    this.busy = false;
    this.read(cx, true);
    cx.notify();
  }

  /** Opens the menu of the levels, but not while one of the scripts runs. It looks here too, since a click can come before the dropdown is drawn as dimmed. */
  openMenu() {
    if (!isAtWork(this)) openLevelMenu(this.data?.level?.level ?? null);
  }

  /** The same for the menu of the numbers of shards. */
  openShards() {
    if (!isAtWork(this)) openShardsMenu(wordOf(this.data?.shards));
  }

  draw(t, _narrow, width) {
    return tile(t, "balance", chosen, this.data, width, this, { open: () => this.openMenu(), spike: (cx) => this.askForSpike(cx), openShards: () => this.openShards() });
  }
}

/** The moment at which the samples are drawn. */
const SAMPLED = 1000 * MINUTE;
/** What hive rent shards is set to in the samples but those of `shardsSamples`, as balance.ts has it. */
const SHARDS_OFF = { number: null, ends: null };
/** That level and the chart of that view alone at SAMPLED, in the form in which `take` gives every view's, with a line for each bar for which `isKept`, counted back from now: machines that come and go, idle at times, with rented ones among them, and too few at others, and runs that wait in most. Some of the runs are shards, or with `isOld` the lines don't say so. How many machines are rented at most at max can't be told where that can't be told of the level either. */
function sampleOf(view, isKept, level, isOld = false) {
  const { period, count } = VIEWS[view];
  const lines = Array.from({ length: count }, (_, i) => i).filter(isKept).map((i) => ({ time: new Date(SAMPLED - i * period).toISOString(), own: 3, rented: i % 7, running: i % 5, waiting: i % 11, ...(isOld ? {} : { shards: Math.min(i % 3, i % 5) }) }));
  return { [view]: balanceChart(lines, SAMPLED, view), level, max: level?.most === null ? null : 32, shards: SHARDS_OFF };
}
/** One sample, of `data` in that view, as wide as the layout has the tile or as `width`. `stands` has how setting a level stands, as `set`, how a spike does, as `spike`, and how a pick of a number of shards does, as `shards`, each where that isn't as at first. */
const sample = (t, name, view, data, stands = {}, width = 480) => div().id(`balance-sample-${name}`).w(width).h(232).flex_none().child(tile(t, `balance-sample-${name}-tile`, view, data, width, { set: AT_REST, spike: NO_SPIKE, shards: AT_REST, ...stands }, { open: () => {}, spike: () => {}, openShards: () => {} }));
/** What `herdr-app check` draws, each with its view, so that a mistake in any of the states fails it: before the first read, a full chart with a level that has no end, two with few bars, while Max holds and with no level that can be read, the second of lines that lack the shards, no line at all, and lines that can't be read. Then with how setting a level stands, where that isn't as at first: while level.ts runs, and after it failed. Last no line in the 2 hours while there is one in the 8. The charts of the other views, and one with gaps, are in `moreSamples`. */
const SAMPLES = [
  ["2h", undefined],
  ["8h", sampleOf("8h", () => true, { level: "moderate", most: 8, ends: null })],
  ["8h", sampleOf("8h", (i) => i < 5, { level: "max", most: 32, ends: SAMPLED + 120 * MINUTE })],
  ["8h", sampleOf("8h", (i) => i < 5, null, true)],
  ["8h", null],
  ["2h", { problem: "EACCES: permission denied, open '/Users/you/.hive/dispatcher/load.jsonl'" }],
  ["8h", sampleOf("8h", (i) => i < 5, { level: "moderate", most: 8, ends: null }), { set: { busy: true, why: null } }],
  ["8h", sampleOf("8h", (i) => i < 5, { level: "off", most: 0, ends: null }), { set: { busy: false, why: "The level can't be saved to /Users/you/.hive/dispatcher/rent-level: EACCES: permission denied" } }],
  ["2h", { ...sampleOf("8h", (i) => i > 30, { level: "moderate", most: 8, ends: null }), "2h": null }],
];

export function samples(t) {
  return SAMPLES.map(([view, data, stands], i) => sample(t, i, view, data, stands));
}

/** A chart of each of the views: a full one of the shorter two, one with few bars of the 2 hours, since a full one is too much for the check, and one of the 8 hours with gaps and a level for a while. They are apart from the other samples, since one more chart there would go over what a check may draw. */
export function moreSamples(t) {
  const level = { level: "moderate", most: 8, ends: null };
  const charts = [
    ["30m", () => true, level],
    ["1h", () => true, level],
    ["2h", (i) => i > 0 && i < 12, level],
    ["8h", (i) => i < 20 || i === 35 || i > 50, { level: "low", most: 5, ends: SAMPLED + 60 * MINUTE }],
  ];
  return charts.map(([view, isKept, holds]) => sample(t, view, view, sampleOf(view, isKept, holds)));
}

/** Spike in each of its states, each as the level that holds, or null for none, and how a spike stands: at rest, while spike.ts runs, after it was refused and after it worked, where how many machines are rented at most can't be told, and dimmed for each of the three reasons. They are apart from the other samples too, which have no room for them. */
export function spikeSamples(t) {
  const [low, off, max] = [{ level: "low", most: 5, ends: null }, { level: "off", most: 0, ends: null }, { level: "max", most: 32, ends: SAMPLED + 10 * MINUTE }];
  return [
    [low, {}],
    [low, { busy: true, faint: true }],
    [low, { why: "No dispatcher is running, so nothing was rented. Start it, then spike again." }],
    [{ ...low, most: null }, { worked: true }],
    [off, {}],
    [max, {}],
    [null, {}],
  ].map(([level, spike], i) => sample(t, `spike-${i}`, "30m", sampleOf("30m", (i) => i < 5, level), { spike: { ...NO_SPIKE, ...spike } }));
}

/** Shards in each of its states: off, a number, one for a while, and a setting that can't be read, and the last two also in a tile that is too narrow for it beside the Scaler column. Then a number after a pick of another couldn't be saved, in both widths too. They are apart from `samples` and `moreSamples` too, which have no room for as many charts. */
export function shardsSamples(t) {
  const forGood = { number: 12, ends: null };
  const aWhile = { number: 12, ends: SAMPLED + 60 * MINUTE };
  const why = "What hive rent shards is to be set to can't be saved to /Users/you/.hive/dispatcher/rent-shards: EACCES: permission denied, open '/Users/you/.hive/dispatcher/rent-shards.new'";
  const unread = { problem: "What hive rent shards is set to can't be read from /Users/you/.hive/dispatcher/rent-shards: EACCES: permission denied, open '/Users/you/.hive/dispatcher/rent-shards'" };
  return [
    [SHARDS_OFF],
    [forGood],
    [aWhile],
    [unread],
    [aWhile, 400],
    [unread, 400],
    [forGood, 480, why],
    [forGood, 400, why],
  ].map(([shards, width, why = null], i) => sample(t, `shards-${i}`, "30m", { ...sampleOf("30m", (i) => i < 5, { level: "aggressive", most: 32, ends: null }), shards }, { shards: { busy: false, why } }, width));
}

/** `view` is the one that shows, `data` what `take` gives, or undefined before the first read, and `width` how wide the tile is. `stands` has how setting a level stands, as `set`, how a spike does, as `spike`, and how a pick of a number of shards does, as `shards`. `on` has what a click on the dropdown of the Scaler column does, as `open`, one on Spike, as `spike`, and one on the dropdown under Shards, as `openShards`. */
function tile(t, id, view, data, width, stands, on) {
  const { span } = VIEWS[view];
  const chart = data?.[view];
  const top = (left) => h_flex().id(`${id}-head`).flex_none().w_full().gap(SCALER_GAP).items_start().child(left.flex_1().min_w(0)).child(viewSwitch(t, `${id}-view`, view));
  const words = (text, color) => top(div().pt(WORDS_TOP).text_color(color).child(text));
  const box = v_flex().id(id).size_full().overflow_hidden().rounded(CORNER).border_1().border_color(t.border).px(12).py(10).gap(GAP).bg(t.background).text_size(12).text_color(t.muted);
  if (data === undefined) return box.child(words("Looking…", t.muted));
  if (data?.problem !== undefined) return box.child(words(`Couldn't read the last ${span}: ${data.problem}`, t.ansi1));
  if (!chart) return box.child(words(`No dispatcher ran in the last ${span}.`, t.muted));
  const isBeside = width >= BESIDE;
  const columns = [scaler(t, `${id}-scaler`, data, stands, on, isBeside), shardsSet(t, `${id}-shards`, data, stands, on, isBeside)];
  return box.child(top(figures(t, view, chart)))
    .child(h_flex().id(`${id}-body`).flex_none().w_full().gap(SCALER_GAP).items_start().child(plot(t, id, chart))
      .children(isBeside ? columns : [v_flex().id(`${id}-side`).flex_none().gap(LINES_GAP).children(columns)]))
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

/** A dropdown of the two columns, with that word on it, which a click opens the menu of, as `open` does. While one of the scripts runs, as `busy` says, it is dimmed and takes no click. Whoever calls this gives it its width. */
function dropdown(t, id, word, busy, open) {
  return control(t, id).text_size(11)
    .when(busy, (el) => el.opacity(WAITING))
    .when(!busy, (el) => el.cursor_pointer().on_click(() => open()))
    .child(face(id).w_full().when(!busy, (el) => el.hover((s) => s.bg(t.hover)))
      .child(div().flex_1().min_w(0).font_medium().child(word))
      .child(svg("mods/hive/chevron.svg").flex_none().size(10).text_color(t.muted)));
}

/** The Scaler column: the dropdown with the level that holds, or a dash, over Spike, over what that level does, why the last set or spike failed, or that a spike worked. `holds` is that level as balance.ts has it, or null when it can't be read, and `max` how many machines are rented at most at max. While one of the scripts runs, neither the dropdown nor Spike takes a click. `isBeside` says whether Shards is beside it, and not under it. */
function scaler(t, id, { level: holds, max }, stands, on, isBeside) {
  const { set, spike } = stands;
  const busy = isAtWork(stands);
  const why = set.why ?? spike.why;
  const useless = whyNoSpike(holds);
  const word = CHOICES.find(([level]) => level === holds?.level)?.[1] ?? "–";
  const rents = button(t, `${id}-spike`, spike.busy ? "Spiking…" : "Spike", { busy: spike.busy, faint: spike.faint, fills: true }, busy || useless !== null ? undefined : on.spike).text_size(11)
    .when(useless !== null && !spike.busy, (el) => el.tooltip(useless));
  return v_flex().id(id).flex_none().w(SCALER).gap(LINES_GAP)
    .child(low(isBeside, div().text_size(11).text_color(t.muted).child("Scaler")))
    .child(dropdown(t, `${id}-level`, word, busy, on.open).w_full())
    .child(rents)
    .child(low(isBeside, why !== null ? whyNot(t, id, why) : spike.worked ? caption(t, id, `Spiked to ${max ?? "–"}`) : captionOf(t, id, holds)));
}

/** Shards: the dropdown with into how many shards hive rent shards has a long run of all the tests go, Off, or a dash when that can't be told. Under it is one line at most: why the last pick couldn't be saved, why the setting can't be told, or until when it holds, if it ends. `shards` is that setting as balance.ts has it, and `holds` the level, at which the dropdown says that nothing is rented while it is off. With `isBeside`, it is a column beside the Scaler column, and else it is under that, with the word and the dropdown in one line. */
function shardsSet(t, id, { level: holds, shards }, stands, on, isBeside) {
  const why = stands.shards.why ?? shards.problem;
  const word = div().text_size(11).text_color(t.muted).child("Shards");
  const shown = dropdown(t, `${id}-number`, nameOf(wordOf(shards)), isAtWork(stands), on.openShards).w(SHARDS_WIDE)
    .when(holds?.level === "off", (el) => el.tooltip(levelOff(holds.ends)));
  return v_flex().id(id).flex_none().w(isBeside ? SHARDS_WIDE : SCALER).gap(LINES_GAP)
    .children(isBeside ? [word, shown] : [h_flex().flex_none().w_full().h(CONTROL).items_center().child(word.flex_1().min_w(0)).child(shown)])
    .when(why !== undefined, (el) => el.child(low(isBeside, whyNot(t, id, why))))
    .when(why === undefined && typeof shards.ends === "number", (el) => el.child(low(isBeside, until(t, id, shards.ends))));
}

/** What is at the bottom of a column. Until when something holds is only the time, with the day too in the tooltip, since that can be another one. Why something there failed or can't be told is cut to one line, with all of it in the tooltip. */
const caption = (t, id, text) => div().id(`${id}-caption`).text_size(10).text_color(t.dim).child(text);
const until = (t, id, ends) => caption(t, id, `until ${timeOf(ends)}`).tooltip(`until ${momentOf(ends)}`);
const whyNot = (t, id, why) => caption(t, id, why).w_full().truncate().text_color(t.ansi1).tooltip(why);

/** A line of text of the two columns. Where they are over each other, it is only as high as TEXT, so that both together are no higher than the chart. */
const low = (isBeside, line) => (isBeside ? line : line.flex_none().h(TEXT).line_height(LOW));

/** What is under Spike, but for how a set or a spike ended. */
function captionOf(t, id, holds) {
  if (holds === null) return caption(t, id, "No level set");
  return holds.ends === null ? caption(t, id, `up to ${holds.most ?? "–"} rented`) : until(t, id, holds.ends);
}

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
