// The Test balance tile of the layout hive-v3: whether there were too many machines
// for the test runs of the last 8 hours, or too few. Its bars go up from the middle
// for the machines that were up: your own, in brown with a run and in grey when idle,
// and on them the rented ones, which cost more, in the accent colour with a run and
// in a pale yellow when idle. So the light top of a bar is the idle ones. They go down
// for the runs beyond the machines, so one can go up and down at once while runs
// wait. There is no bar for 5 minutes with no line, or when no machine was up and no
// run waited. The scale is the same up and down, and goes to the most machines up or
// the most runs beyond the machines, whichever is more, rounded up to an even number,
// and to 4 at least. How many machines had a run, how many were idle and how many runs
// waited is an estimate in a bar, which is mostly so: balance-chart.js has when it
// isn't. Over the chart is how many machines are rented, by the newest line, and were
// on average, and for how long runs waited. Pointing at a bar says its figures.
//
// At the right of the chart is the Scaler column, with the level at which hive rents
// machines marked, and how many it rents at most or until when it holds. It takes no
// click.
//
// balance.ts reads that from the lines that the dispatcher keeps, a line a minute,
// and from its file of the level, and balance-chart.js works out the chart. The tile reads once a minute, only while
// hive-v3 is on. Its frame is that of the other tiles, from tile.js.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec } from "herdr";
import { balanceChart } from "./balance-chart.js";
import { timeOf } from "./chart.js";
import { isV3 } from "./layout.js";

const MINUTE = 60_000;
const NONE_RAN = "No dispatcher ran in the last 8 hours.";
const MONO = "JetBrains Mono";
/** How round the corners are, as the layout cuts them. */
const CORNER = 8;
/** The room between the figures and the chart, and again over the chart's highest line, where half of its mark is. */
const GAP = 8;
/** The chart's height, the width of its marks and the gap after them, and the height of a mark and of a time. */
const PLOT = 108;
const MARKS = 26;
const MARKS_GAP = 6;
const TEXT = 14;
/** The colours of your own machines with a run and of the idle rented ones, which the theme has no key for. */
const OWN_BUSY = "#5a5342";
const RENTED_IDLE = "#ffd787";
/** The width of the Scaler column, and the gap between the chart and it. */
const SCALER = 82;
const SCALER_GAP = 12;
/** The levels that the Scaler column has a choice for, each with its word. Max has none, since it needs a time. */
const CHOICES = [["off", "Off"], ["low", "Low"], ["moderate", "Moderate"], ["aggressive", "Aggressive"]];

/** What `script` says, such as balance.ts, or `{ problem }` when it couldn't be run. Old figures would pass for those now. scaling-tile.js has it too. */
export async function take(script) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/${script}`]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class BalanceTile {
  /** What balance.ts last said, which is null when there is no line of the 8 hours, and undefined before the first read. */
  data = undefined;
  busy = false;
  /** Whether hive-v3 was on when last looked. */
  on = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(MINUTE, (cx) => this.look(cx, true));
    this.look(cx, false);
  }

  /** Reads while hive-v3 is on: on the timer, or else at once when it has just come on. */
  look(cx, timed) {
    const wasOn = this.on;
    this.on = isV3();
    if (this.on && (timed || !wasOn)) this.read(cx);
  }

  read(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const before = JSON.stringify(this.data);
      this.data = await take("balance.ts");
      this.busy = false;
      if (JSON.stringify(this.data) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    this.look(cx, false);
    return tile(t, "balance", this.data);
  }
}

/** The moment at which the samples are drawn. */
const SAMPLED = 1000 * MINUTE;
/** The chart at SAMPLED with a line for each 5 minutes in which `isKept`, counted back from now: machines that come and go, idle at times, with rented ones among them, and too few at others. */
const chartWhere = (isKept) => balanceChart(Array.from({ length: 96 }, (_, i) => i).filter(isKept).map((i) => ({ time: new Date(SAMPLED - i * 5 * MINUTE).toISOString(), own: 3, rented: i % 7, running: i % 5, waiting: i % 11 })), SAMPLED);
/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, a full chart with a level that has no end, one with gaps and a level for a while, two with few bars, while Max holds and with no level that can be read, no line at all, and lines that can't be read. */
const SAMPLES = [
  undefined,
  { ...chartWhere(() => true), level: { level: "moderate", most: 8, ends: null } },
  { ...chartWhere((i) => i < 20 || i === 35 || i > 50), level: { level: "low", most: 5, ends: SAMPLED + 60 * MINUTE } },
  { ...chartWhere((i) => i < 5), level: { level: "max", most: 32, ends: SAMPLED + 120 * MINUTE } },
  { ...chartWhere((i) => i < 5), level: null },
  null,
  { problem: "EACCES: permission denied, open '/Users/you/.hive/dispatcher/load.jsonl'" },
];

export function samples(t) {
  return SAMPLES.map((data, i) => div().id(`balance-sample-${i}`).w(480).h(220).flex_none().child(tile(t, `balance-sample-${i}-tile`, data)));
}

/** `data` is what `take` gives, or undefined before the first read. */
function tile(t, id, data) {
  const box = v_flex().id(id).size_full().overflow_hidden().rounded(CORNER).border_1().border_color(t.border).px(12).py(10).gap(GAP).bg(t.background).text_size(12).text_color(t.muted);
  if (data === undefined) return box.child("Looking…");
  if (data === null) return box.child(NONE_RAN);
  if (data.problem !== undefined) return box.child(div().text_color(t.ansi1).child(`Couldn't read the last 8 hours: ${data.problem}`));
  return box.child(head(t, data))
    .child(h_flex().id(`${id}-body`).flex_none().w_full().gap(SCALER_GAP).items_start().child(plot(t, id, data)).child(scaler(t, `${id}-scaler`, data.level)));
}

/** The two figures over the chart, each with its words under it. */
function head(t, { rented, mean, waited }) {
  const number = (text, color) => div().flex_none().text_color(color).child(text);
  const figure = (words, ...numbers) => v_flex().flex_none().gap(1)
    .child(h_flex().gap(5).font_family(MONO).font_semibold().text_size(18).line_height(1).children(numbers))
    .child(div().text_size(11).child(words));
  return h_flex().flex_none().gap(20).items_end()
    .child(figure("rented · 8 h avg", number(String(rented), t.foreground), number(`/ ${mean}`, t.dim)))
    .child(figure("runs spent waiting", number(`${waited} min`, t.blocked)));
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
        .child(half("up", 0, [["ownBusy", OWN_BUSY], ["ownIdle", t.dim], ["rentedBusy", t.accent], ["rentedIdle", RENTED_IDLE]]))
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

/** The Scaler column: the choices, with the one for the level that holds marked, over what that level does. `holds` is that level as balance.ts has it, or null when it can't be read. The choices take no click, so nothing about them looks as if they did. */
function scaler(t, id, holds) {
  const choice = ([level, word]) => h_flex().id(`${id}-${level}`).h(21).px(8).items_center().rounded(4).text_size(11)
    .when(level === holds?.level, (el) => el.bg(t.foreground).text_color(t.background).font_semibold())
    .when(level !== holds?.level, (el) => el.text_color(t.muted))
    .child(word);
  return v_flex().id(id).flex_none().w(SCALER).gap(4)
    .child(div().text_size(11).text_color(t.muted).child("Scaler"))
    .child(v_flex().w_full().p(2).gap(1).rounded(6).border_1().border_color(t.input).children(CHOICES.map(choice)))
    .child(div().id(`${id}-caption`).text_size(10).text_color(t.dim).child(captionOf(holds)));
}

/** What is under the choices. Max is named there, since it has no choice that could be marked, and it always has an end. */
function captionOf(holds) {
  if (holds === null) return "No level set";
  if (holds.ends === null) return `up to ${holds.most} rented`;
  return `${holds.level === "max" ? "Max until" : "until"} ${timeOf(holds.ends)}`;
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
