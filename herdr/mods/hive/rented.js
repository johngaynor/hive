// The Rented tab, over the side that your terminals are on: at its top the level at
// which the dispatcher rents machines by itself, in the words of hive rent level,
// and then one line with how many rented machines are up, what they cost together
// for an hour, and what all rented machines cost today and in the last 7 days.
// Below it is a table with a row for each one that is up, with what it is doing,
// its price, since when it is up and what it has cost since then. A narrow tab
// leaves out the price and since when. The light is that of the Tests section, and
// readings.js has the words for what a machine is doing. Under the table is a chart of how many
// machines there were in the last 24 hours, the human's own and the rented ones,
// with a line over them for how many runs there were, which rented-chart.js works
// out. Pointing at a bar says its figures, and how many runs there were.
//
// rented.ts reads that from the dispatcher, and the level from its file, and asks
// AWS where the dispatcher can't say, as the tab is opened and every 15
// seconds while it shows. It isn't in what the Tests section shares, since the
// costs go up all the time, and each change there has all of Herdr drawn again.
//
// Under the level are two dropdowns, for a level and for how long, and a button
// Set, which sets it through level.ts, as hive rent level does. The tab then reads
// again at once. Why it was refused shows until the next Set or until the tab is
// closed. Nothing else in the tab can be clicked.
import { PathBuilder, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { BLINK_MS, button, dropdown } from "./dropdown.js";
import { otherMac, short } from "./readings.js";
import { machinesChart } from "./rented-chart.js";
import { closedHere } from "./tabs.js";
import { light } from "./tests.js";
import { asked, show, shown } from "./views.js";

const READ_MS = 15_000;
/** How long rented.ts gets, in milliseconds. It gives the dispatcher 5 seconds and then AWS 30, and then has to say so. Herdr's own limit would end it at 30. */
const TAKES_MS = 40_000;
const MINUTE = 60_000;
const CANT_SAY = "The dispatcher doesn't say what rented machines cost. Start it, or start it again.";
const NONE_UP = "No rented machine is up.";
/** From this wide the table has all its columns, and below it not those that are `wide`. */
const ALL_COLUMNS = 600;
/** The table's columns, each with its key in a row and its width. Machine has the width that the names need. Doing takes what is left, but no less than `least`. */
const COLUMNS = [
  { head: "Machine", key: "name" },
  { head: "Doing", key: "about", least: 60 },
  { head: "An hour", key: "price", width: 60, wide: true },
  { head: "Up since", key: "since", width: 184, wide: true },
  { head: "Cost", key: "cost", width: 128 },
];
const GAP = 12;
/** The least and the most that the column of the names is wide. A longer name is cut off. */
const LEAST_NAME = 84;
const MOST_NAME = 200;
const MONO = "JetBrains Mono";
/** How wide a character of that is at size 12. */
const MONO_WIDTH = 7.2;

const CHART_HEAD = "Runs and machines, last 24 hours";
const NOTHING_KEPT = "Nothing is kept of the last 24 hours yet.";
/** What a bar of the chart stacks, from the bottom up, each with its key in what rented-chart.js gives, its name in the legend and its colour in the theme. */
const SERIES = [["own", "own machines", "muted"], ["rented", "rented machines", "accent"]];
/** The line over the bars: its name in the legend and its colour in the theme, how thick it is, and the side of the square for a point with none beside it. */
const RUNS = { name: "runs, running and waiting", color: "foreground", thick: 1.5, alone: 4 };
/** The chart's height, the width of its figures and the gap after them, and the least that its 96 bars are wide together, each 3 with a gap of 1. In a narrower tab, it scrolls. */
const PLOT = 190;
const FIGURES = 24;
const FIGURES_GAP = 8;
const LEAST_BARS = 96 * 4;

/** The choices of the two dropdowns, each with its key and its words. That of a time is what level.ts takes, but for the first, which is none. LEVELS in src/runner/level.ts has the levels too. */
const LEVELS = ["off", "low", "moderate", "aggressive", "max"].map((level) => [level, level]);
const FOREVER = "forever";
const TIMES = [[FOREVER, "until I change it"], ["30m", "30 minutes"], ["1h", "1 hour"], ["2h", "2 hours"], ["4h", "4 hours"]];
/** How the dropdowns and Set stand at first: nothing picked, no menu open, no Set that runs, whose square is `faint` for half of each blink, and none that was refused. */
const AT_REST = { picked: {}, menu: null, busy: false, faint: false, why: null };

const COST = { today: 4.2, week: 11.05 };
/** The moment at which the samples are drawn. */
const SAMPLED = 130 * MINUTE;
const SINCE = SAMPLED - 9 * MINUTE;
/** A machine in each state, the first with a long name and more to say of what it does than fits. */
const SEVERAL = [
  { name: "you@ip-172-31-20-158", state: "busy", text: "export-the-orders-on-screen-as-a-csv-file-that-opens-in-any-spreadsheet-with-its-filters · build", more: "export-the-orders · build, in /code/export-the-orders", since: SINCE, rented: { price: 0.16, since: 0, cost: 12345.67 } },
  { name: "rent-1", state: "idle", text: "idle", more: null, since: SINCE, rented: { price: 0.357, since: 0, cost: 0.77 } },
  { name: "rent-2", state: "off", text: "off", more: "switched off for test runs", since: SINCE, rented: { price: 2, since: SAMPLED - 10 * MINUTE, cost: 0.33 } },
  { name: "rent-11", state: "unreachable", text: "unreachable", more: "can't run the tests: just isn't installed", since: SINCE, rented: { price: 0.0125, since: SAMPLED - 3005 * MINUTE, cost: 0.63 } },
];
/** The level in the words of hive rent level: at off with no dispatcher, set for a while, and with a reason from AWS. */
const LEVEL_OFF = { level: "off", text: "The level is off: the dispatcher rents no machines, and gives each one that is rented back once it has no run and no run waits for it.\nNo machine is rented.\nNo dispatcher is running, so this counts once one runs." };
const LEVEL_FOR_A_WHILE = { level: "low", text: "The level is low until 22 Dec 16:02, and then off: the dispatcher rents a machine for each run that has waited 10 minutes, 5 at most, and gives each back after 3 minutes with no run. A run that no busy machine could take doesn't wait.\n1 machine is rented." };
const LEVEL_NO_AWS = { level: "low", text: "The level is low: the dispatcher rents a machine for each run that has waited 10 minutes, 5 at most, and gives each back after 3 minutes with no run. A run that no busy machine could take doesn't wait.\nHow many machines are rented can't be told.\nhive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again." };
/** The chart at SAMPLED of a day with a line in each quarter hour in which `isKept`, counted back from now: 4 own machines, rented ones that come and go, and runs that wait until they have come, so that there are more runs than machines at times and fewer at others. */
const chartWhere = (isKept) => machinesChart(Array.from({ length: 96 }, (_, i) => i).filter(isKept).map((i) => ({ time: new Date(SAMPLED - i * 15 * MINUTE).toISOString(), own: i % 40 < 30 ? 4 : 3, rented: Math.max(0, 12 - (i % 32)), running: 4, waiting: i % 32 })), SAMPLED);
/** What `herdr-app check` draws, so that a mistake in any of the states fails it, each with its width and height: before the first read, with several machines up in a wide tab and in a narrow one, with none, and a dispatcher that doesn't say, without a reason and with one. Then with the level: at off, set for a while, also in a narrow tab, and with a reason from AWS. Last with how the dropdowns and Set stand, where that isn't as at first: with each menu open, while Set runs, with a refusal, and with a level that can't be read. After those, with the chart: of a full day, of a day with a gap in a narrow tab, with one quarter hour alone in the gap, with no line at all, and with lines that can't be read. */
const SAMPLES = [
  [null, 1000, 80],
  [{ machines: SEVERAL, cost: COST }, 1000, 220],
  [{ machines: SEVERAL, cost: COST }, 420, 240],
  [{ machines: [], cost: COST }, 1000, 80],
  [{ machines: [], cost: null }, 1000, 80],
  [{ problem: "The dispatcher gave no answer in 5 seconds." }, 1000, 80],
  [{ level: LEVEL_OFF, machines: [], cost: null }, 1000, 216],
  [{ level: LEVEL_FOR_A_WHILE, machines: SEVERAL.slice(-1), cost: COST }, 1000, 396],
  [{ level: LEVEL_FOR_A_WHILE, machines: SEVERAL.slice(-1), cost: COST }, 420, 496],
  [{ level: LEVEL_NO_AWS, machines: [], cost: COST }, 1000, 276],
  [{ level: LEVEL_OFF, machines: [], cost: null }, 1000, 350, { ...AT_REST, menu: "level" }],
  [{ level: LEVEL_OFF, machines: [], cost: null }, 420, 420, { ...AT_REST, picked: { level: "low", time: "30m" }, menu: "time" }],
  [{ level: LEVEL_OFF, machines: [], cost: null }, 1000, 216, { ...AT_REST, picked: { level: "low" }, busy: true }],
  [{ level: LEVEL_FOR_A_WHILE, machines: [], cost: COST }, 1000, 260, { ...AT_REST, why: "Max holds 32 machines, at about $4.20 an hour, so it needs a time." }],
  [{ level: { level: null, text: "~/.hive/dispatcher/rent-level has no level that hive knows." }, machines: [], cost: null }, 1000, 180],
  [{ machines: SEVERAL.slice(-1), cost: COST, chart: chartWhere(() => true) }, 1000, 400],
  [{ machines: [], cost: COST, chart: chartWhere((i) => i < 20 || i === 35 || i > 50) }, 420, 360],
  [{ machines: [], cost: COST, chart: null }, 1000, 140],
  [{ machines: [], cost: null, chart: { problem: "EACCES: permission denied, open '/Users/you/.hive/dispatcher/load.jsonl'" } }, 1000, 120],
];

/** Has level.ts set the level, for that time or with none from now on, and gives back why it couldn't, or null. autoscaler-tile.js has it too. */
export async function setTo(level, ...time) {
  try {
    const { code, stderr } = await exec("node", [`${appHome()}/mods/hive/level.ts`, level, ...time]);
    return code === 0 ? null : stderr.trim() || `node ended with ${code}`;
  } catch (error) {
    return error.message;
  }
}

/** What rented.ts says, or `{ problem }` when that couldn't be read. Old figures would pass for those now. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/rented.ts`], { timeout: TAKES_MS });
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class RentedView {
  /** What rented.ts last said, and null before it has. */
  data = null;
  busy = false;
  /** Whether the tab showed when last looked. */
  open = false;
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};
  /** How the dropdowns and Set stand: what is picked, by `level` and `time`, which of the two is open, or null, whether level.ts runs, whether the square of Set is faint then, and why the last Set was refused, or null. */
  set = AT_REST;
  /** How many Sets have ended. A read that began before the last of them did may have the old level. */
  sets = 0;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => {
      this.look();
      this.read(cx);
    });
    cx.timer.every(BLINK_MS, (cx) => this.blink(cx));
  }

  /** Turns the square of Set faint or back, only while level.ts runs and the tab can be seen, since a redraw draws the whole window again. */
  blink(cx) {
    if (!this.set.busy || shown() !== "rented" || window()?.visible === false) return;
    this.set = { ...this.set, faint: !this.set.faint };
    cx.notify();
  }

  /** Notes whether the tab shows. Once it is closed, what was picked and why Set was refused are forgotten, but not that level.ts runs. */
  look() {
    this.open = shown() === "rented";
    if (!this.open) this.set = { ...AT_REST, busy: this.set.busy };
  }

  read(cx) {
    if (this.busy || !this.open || window()?.visible === false) return;
    this.busy = true;
    const { sets } = this;
    cx.spawn(async (cx) => {
      const data = await take();
      if (sets !== this.sets) return; // Another read goes on in its place, or the next one is to come.
      const before = JSON.stringify(this.data);
      this.data = data;
      this.busy = false;
      if (JSON.stringify(data) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  /** Changes how the dropdowns stand, but not while level.ts runs, since a click can come before they are drawn as dimmed. */
  change(more, cx) {
    if (this.set.busy) return;
    this.set = { ...this.set, ...more };
    cx.notify();
  }

  /** Sets the level that the dropdowns say, once at a time, and then reads again at once. */
  apply(cx) {
    const { busy, picked } = this.set;
    const level = picked.level ?? this.data?.level?.level;
    if (busy || !level) return;
    const time = picked.time ?? FOREVER;
    this.set = { ...AT_REST, picked, busy: true };
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await setTo(level, ...(time === FOREVER ? [] : [time]));
      this.set = { ...AT_REST, why };
      this.sets += 1;
      this.busy = false;
      this.look();
      this.read(cx);
      cx.notify();
    });
  }

  draw(t, _narrow, width, _height, cx) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over, open } = this;
    this.over = now;
    this.look(); // It is also drawn while it doesn't show.
    if (this.open && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked) this.read(cx);
    return page(t, "rented", this.data, width, Date.now(), this.set, {
      toggle: (which, cx) => this.change({ menu: this.set.menu === which ? null : which }, cx),
      pick: (which, key, cx) => this.change({ menu: null, picked: { ...this.set.picked, [which]: key } }, cx),
      apply: (cx) => this.apply(cx),
    });
  }
}

export function samples(t) {
  return SAMPLES.map(([data, width, height, set = AT_REST], i) => div().id(`rented-sample-${i}`).h(height).flex_none().child(page(t, `rented-sample-${i}-view`, data, width, SAMPLED, set, {})));
}

/** The two dropdowns and the button Set, in a row that wraps in a narrow tab. `level` is the one that holds, or null for none that can be read. */
function controls(t, id, level, { picked, menu, busy, faint }, { toggle, pick, apply }) {
  const one = (which, choices, value, width) => dropdown(t, `${id}-${which}`, { choices, value, width, open: menu === which, waits: busy }, (cx) => toggle(which, cx), (key, cx) => pick(which, key, cx));
  const chosen = picked.level ?? level;
  return h_flex().flex_none().flex_wrap().items_start().gap(8)
    .child(one("level", LEVELS, chosen, 120))
    .child(one("time", TIMES, picked.time ?? FOREVER, 150))
    .child(button(t, id, busy ? "Setting…" : "Set", { busy, faint }, chosen === null ? undefined : apply));
}

/** `data` is what `take` gives, or null before the first read. It has no level when rented.ts couldn't be run. `set` is how the dropdowns and Set stand, and `on` what a click on them does. */
function page(t, id, data, width, now, set, on) {
  const line = (text) => div().id(`${id}-line`).child(text);
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(12).text_color(t.muted)
    .children(data?.level === undefined ? [] : [div().id(`${id}-level`).child(data.level.text), controls(t, `${id}-set`, data.level.level, set, on)]) // The text has several lines, and wraps.
    .children(set.why === null ? [] : [div().id(`${id}-why`).text_color(t.ansi1).child(set.why)])
    .children(data === null ? [line("Looking…")]
      : data.problem !== undefined ? [line(CANT_SAY).tooltip(data.problem)]
      : data.cost === null ? [line(CANT_SAY)]
      : [line(totals(data)), ...(data.machines.length === 0 ? [div().child(NONE_UP)] : [table(t, id, data.machines, width, now)])])
    .children(data?.chart === undefined ? [] : [chart(t, `${id}-chart`, data.chart)]);
}

/** The chart of the last 24 hours under its head, or what there is to say in its place. `its` is what rented.ts gives of it. */
function chart(t, id, its) {
  const box = v_flex().id(id).flex_none().w_full().gap(8)
    .child(div().font_semibold().text_color(t.foreground).child(CHART_HEAD));
  if (its === null) return box.child(div().child(NOTHING_KEPT));
  if (its.problem !== undefined) return box.child(div().text_color(t.ansi1).child(`Couldn't read the last 24 hours: ${its.problem}`));
  return box.child(plot(t, id, its))
    .child(h_flex().id(`${id}-legend`).flex_none().flex_wrap().gap(10)
      .children([...SERIES, [null, RUNS.name, RUNS.color]].map(([, name, color]) => h_flex().flex_none().gap(6).items_center()
        .child(div().flex_none().size(6).bg(t[color]))
        .child(div().flex_none().child(name)))));
}

/** The bars and the scale that rented-chart.js has worked out, and its line over the bars. */
function plot(t, id, { bars, line, scale }) {
  const part = (i) => (100 * i) / (scale.length - 1);
  return div().id(`${id}-plot`).flex_none().w_full().overflow_x_scroll()
    // Above and below is room for half of the highest and of the lowest figure.
    .child(h_flex().w_full().min_w(FIGURES + FIGURES_GAP + LEAST_BARS).py(7).gap(FIGURES_GAP).items_start().text_size(11).text_color(t.dim)
      .child(div().id(`${id}-scale`).relative().flex_none().w(FIGURES).h(PLOT)
        .children(scale.map((figure, i) => h_flex().absolute().right(0).top(`${100 - part(i)}%`).mt(-7).h(14).items_center().child(String(figure)))))
      .child(div().relative().flex_1().min_w(0).h(PLOT)
        .child(div().id(`${id}-well`).absolute().left(0).top(0).size_full().overflow_hidden().rounded(4).bg(t.surface)
          .children(scale.slice(1).map((_, i) => div().absolute().left(0).top(`${part(i)}%`).w_full().h(1).bg(t.border)))
          .child(div().id(`${id}-bars`).absolute().left(0).top(0).size_full().flex().children(bars.map((each) => bar(t, each)))))
        // It isn't in the well, which would cut off half of its width at 0 and at the top.
        .child(div().id(`${id}-line`).absolute().left(0).top(0).size_full().children(line.map((points) => stretch(t, points))))
        // It is the last, so that the line doesn't keep the pointer from it.
        .child(div().id(`${id}-places`).absolute().left(0).top(0).size_full().overflow_hidden().rounded(4).flex().children(bars.map((each, i) => place(t, `${id}-bar-${i}`, each))))));
}

/** A stretch of the line for the runs, or a square for a point alone, which has no line to draw. */
function stretch(t, points) {
  const [[x, y], ...rest] = points.map((point) => point.map((part) => `${part}%`));
  const { color, thick, alone } = RUNS;
  if (rest.length === 0) return div().absolute().left(x).top(y).ml(-alone / 2).mt(-alone / 2).size(alone).bg(t[color]);
  const path = rest.reduce((path, [x, y]) => path.line_to(x, y), PathBuilder.stroke(thick).move_to(x, y)).build();
  return div().absolute().left(0).top(0).size_full().child(globalThis.window.paint_path(path, t[color]).size_full());
}

/** A bar is as wide as its share of the chart, and its parts are from the bottom up. One with no line kept, or with no machine, is empty. */
function bar(t, each) {
  const box = div().flex_1().min_w(0);
  const parts = each === null ? [] : SERIES.filter(([key]) => each[key] > 0);
  if (parts.length === 0) return box;
  return box.h_full().pr(1).flex().flex_col_reverse().overflow_hidden()
    .children(parts.map(([key, , color]) => div().flex_none().w_full().h(`${each[key]}%`).bg(t[color])));
}

/** The place of a bar, as wide as the bar's own, which takes the pointer over the whole height of the chart, also with no machine. It has no colour until then, and `t.hover` lets what is under it show. One with no line kept says nothing. */
function place(t, id, each) {
  const box = div().id(id).flex_1().min_w(0);
  return each === null ? box : box.h("100%").hover((s) => s.bg(t.hover)).tooltip(each.tip);
}

/** The width of the column that the longest name fits in beside its light, up to a limit. */
const namesWidth = (machines) => Math.min(MOST_NAME, Math.max(LEAST_NAME, ...machines.map(({ name }) => 14 + 8 * short(name).length)));

/** The rented machines in the order that they come in, under the heads of the columns that a tab of this width has room for. In a tab too narrow even for those, it scrolls sideways. */
function table(t, id, machines, width, now) {
  const names = namesWidth(machines);
  const columns = COLUMNS.filter(({ wide }) => !wide || width >= ALL_COLUMNS).map((column) => (column.key === "name" ? { ...column, width: names } : column));
  const least = columns.reduce((sum, column) => sum + (column.least ?? column.width), GAP * (columns.length - 1));
  const line = () => h_flex().flex_none().w_full().gap(GAP).items_center();
  /** Gives a cell its column's width. */
  const sized = (el, { width }) => (width === undefined ? el.flex_1().min_w(0) : el.flex_none().w(width));
  return div().id(`${id}-table`).flex_none().w_full().overflow_x_scroll()
    .child(v_flex().w_full().min_w(least)
      .child(line().h(24).text_size(11).text_color(t.dim).border_b(1).border_color(t.border).children(columns.map((column) => sized(div(), column).child(column.head))))
      .children(machines.map((machine, i) => {
        const cells = cellsOf(t, `${id}-${machine.name}`, machine, now);
        return line().id(`${id}-${machine.name}`).h(29).when(i < machines.length - 1, (el) => el.border_b(1).border_color(t.border))
          .children(columns.map((column) => sized(cells[column.key], column)));
      })));
}

/** A machine's light and its name, which is whole in the tooltip, since it can be cut off or lack the user in front. */
function head(t, id, { name, full, state }) {
  return h_flex().gap(8).items_center()
    .child(light(t, { state }))
    .child(div().id(`${id}-name`).flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).tooltip(full).child(name));
}

/** The line of what a machine is doing, in red for one that is unreachable. */
function about(t, id, { state, about, tip }) {
  return div().id(`${id}-about`).truncate().when(state === "unreachable", (el) => el.text_color(t.ansi1)).when(tip !== "", (el) => el.tooltip(tip)).child(about);
}

/** The cells of a rented machine, as rented.ts has it, by the keys of their columns: its light and its name, what it is doing, its price, since when it is up and its cost since then, which is the least it could be. */
function cellsOf(t, id, machine, now) {
  const { price, since, cost } = machine.rented;
  const stands = otherMac(machine, now);
  // The line can be cut off here, so its tooltip starts with all of it.
  const tip = stands.tip === stands.about ? stands.about : `${stands.about}. ${stands.tip}`;
  const figure = (key, text) => div().id(`${id}-${key}`).truncate().font_family(MONO).text_color(t.foreground)
    .when(text.length * MONO_WIDTH > COLUMNS.find((column) => column.key === key).width, (el) => el.tooltip(text)).child(text);
  return {
    name: head(t, id, stands),
    about: about(t, id, { ...stands, tip }),
    price: figure("price", `$${price}`),
    since: figure("since", `since ${new Date(since).toTimeString().slice(0, 5)}, ${lasted(now - since)}`),
    cost: figure("cost", `at least ${dollars(cost)}`),
  };
}

/** 10 min, 2 h 10 min, 50 h 5 min. The dispatcher's clock is this computer's, but one that was set back gives 0 min. */
function lasted(ms) {
  const minutes = Math.max(0, Math.floor(ms / MINUTE));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** How many rented machines are up, what they cost together for an hour, and what all cost today and in the last 7 days, which is the least it could be. */
function totals({ machines, cost }) {
  const hour = machines.reduce((sum, { rented }) => sum + rented.price, 0);
  return `${machines.length} up · ${dollars(hour)} an hour · today at least ${dollars(cost.today)} · 7 days at least ${dollars(cost.week)}`;
}

const dollars = (amount) => `$${amount.toFixed(2)}`;
