// The tile Scaling trends of the layout hive-v3, at the bottom right of its view
// Compute, under Fleet and beside Autoscaler: whether the machines were used over the
// last 24 hours, 7 days or 30 days, and when runs had to wait. Which of these it is you
// choose at the right of its title. The choice lasts while Herdr runs, also over a visit
// to another view or layout.
//
// Its chart has a bar for each 10 minutes, hour or 4 hours, by the means over that
// time. It goes up from the middle for the machines that were up, your own and the
// rented ones together, with the idle ones in a fainter colour at the top, and down
// for the runs that waited. Each side has a scale of its own. There is no bar for a
// time with no line, or when no machine was up and no run waited. Pointing at a bar
// says its figures. The chart has the tile's whole width, and so has what is said in its
// place when there is none.
//
// In the row of the title are five figures over the range: how much of the rented
// machines' time had a run, what the rest of it cost, how long runs usually waited for a
// machine, how many machines hive rented and how many rents were refused. Why any of
// these can't be read, also what the machines cost, is a red line under that row.
//
// scaling.ts reads all that from the lines that hive keeps, such as the dispatcher's
// counts, a line a minute, and one line for each time that a rented machine was up, and
// scaling-chart.js works it out, for all the ranges at once, so that a click on one only
// draws. The tile reads as Compute comes on and once a minute while that shows. What runs
// the script and draws a bar is Test balance's, in balance.js.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking } from "herdr";
import { column, place, take } from "./balance.js";
import { DASH, RANGES, rentedCost, scalingChart } from "./scaling-chart.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";

const MINUTE = 60_000;
const MONO = "JetBrains Mono";
/** The room between the rows, and again over the chart's highest line, where half of its mark is. */
const GAP = 8;
/** The height of the bars, the width of the marks and the gap after them, and the height of a mark at the left and of one of the time. With these bars, all of the tile fits in the 250 that the layout gives it. While the red line shows, the bars are lower by that line and its gap. */
const PLOT = 136;
const MARKS = 20;
const MARKS_GAP = 6;
const TEXT = 14;
/** The line height with which text of 11 fits in TEXT. */
const LINE = 1.25;
/** How much of the bars' height is above the middle, in percent, as in the design. */
const UP = 500 / 9;
/** How faint the idle machines are: the design system's opacity of a second series. */
const IDLE = 0.5;
/** How far a time's name is to the right of the line where it starts, as in the design. */
const TICK_GAP = 4;
/** A time that starts after this much of the chart's width, in percent, has its name end at the right edge, or that would be cut off. */
const LATE = 95;
/** The room between the figures in the title's row, as in the design. */
const FIGURES_GAP = 18;
/** The size of a figure, the gap under it, and how high it is with its words. */
const FIGURE = 16;
const FIGURE_GAP = 1;
const FIGURE_HIGH = FIGURE + FIGURE_GAP + TEXT;

/** The range that is picked, by its key in RANGES. */
const kept = { range: "7 days" };

export class ScalingTile {
  /** What scaling.ts last said, with a key for each part of the tile, or `{ problem }` when it couldn't be run, and undefined before the first read. */
  data = undefined;
  busy = false;
  /** Whether Compute showed when last looked. */
  on = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(MINUTE, (cx) => this.look(cx, true));
    this.look(cx, false);
  }

  /** Reads while Compute shows: on the timer, or else at once when it has just come on. */
  look(cx, timed) {
    const wasOn = this.on;
    this.on = v3View() === "compute";
    if (this.on && (timed || !wasOn)) this.read(cx);
  }

  read(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const before = JSON.stringify(this.data);
      this.data = await take("scaling.ts");
      this.busy = false;
      if (JSON.stringify(this.data) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    this.look(cx, false);
    return tile(t, "scaling", this.data, kept.range, (range, cx) => {
      kept.range = range;
      cx.notify();
    });
  }
}

/** The moment at which the samples are drawn. */
const SAMPLED = 1000 * 60 * MINUTE;
/** What scaling.ts gives of that range alone: a chart with machines that come and go, runs that wait at times, and a stretch with no line, a machine rented for 4 hours, 3 of them with a run, and these figures. */
function sampled(range, median, rents, refused) {
  const lines = RANGES[range].starts(SAMPLED).filter((_, i) => i < 60 || i > 70).map((at, i) => ({ time: new Date(at).toISOString(), own: 3, rented: i % 7, running: i % 8, waiting: i % 5 }));
  const stretch = { from: new Date(SAMPLED - 4 * 60 * MINUTE).toISOString(), to: new Date(SAMPLED).toISOString(), price: 1.7, busy: 3 * 3600 };
  return { chart: { [range]: scalingChart(lines, SAMPLED, range) }, cost: { [range]: rentedCost([stretch], SAMPLED, range) }, median: { [range]: median }, scaled: { [range]: { rents, refused } } };
}
/** What scaling.ts gives of a file that can't be read. */
const denied = (file) => ({ problem: `EACCES: permission denied, open '/Users/you/.hive/${file}'` });
const UNREAD = denied("dispatcher/load.jsonl");
const UNREAD_COST = { problem: "What the rented machines cost can't be read from /Users/you/.hive/rented.jsonl: EACCES: permission denied, open '/Users/you/.hive/rented.jsonl'" };
/** What scaling.ts gives with no line at all, and nothing rented. */
const NO_LINES = { chart: { "7 days": null }, cost: { "7 days": rentedCost([], SAMPLED, "7 days") }, median: { "7 days": null }, scaled: { "7 days": null } };
/** One sample, of `data` at that range. */
const sample = (t, name, data, range) => div().id(`scaling-sample-${name}`).w(1200).h(250).flex_none().child(tile(t, `scaling-sample-${name}-tile`, data, range, () => {}));
/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, a chart with all the figures, no line at all and nothing rented, files that can't be read, and a script that fails. */
const SAMPLES = [
  undefined,
  sampled("7 days", "48s", 74, 3),
  NO_LINES,
  { chart: UNREAD, cost: UNREAD_COST, median: denied("compute.jsonl"), scaled: denied("dispatcher/scaler.jsonl") },
  { problem: "node ended with 1" },
];

export function samples(t) {
  return SAMPLES.map((data, i) => sample(t, i, data, "7 days"));
}

/** The tile at 24 hours. It and that of 30 days are apart from the other samples, since one more would go over what a check may draw. */
export function daySamples(t) {
  return [sample(t, "day", sampled("24 hours", "0s", 5, 0), "24 hours")];
}

export function monthSamples(t) {
  return [sample(t, "month", sampled("30 days", "2m 05s", 310, 9), "30 days")];
}

/** `data` is what `take` gives, or undefined before the first read. `range` is the one that is picked, and `pick` what a click on another does with that. */
function tile(t, id, data, range, pick) {
  const why = unread(t, id, data);
  const high = why.length === 0 ? PLOT : PLOT - TEXT - GAP;
  return frame(t, id).gap(GAP)
    .child(h_flex().flex_none().w_full().gap(10).items_center()
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Scaling trends"))
      .child(div().flex_none().text_size(11).child(range))
      .child(div().flex_1())
      .child(figures(t, id, data, range))
      .child(choices(t, id, Object.keys(RANGES), range, pick)))
    .children(why)
    .child(v_flex().id(`${id}-machines`).flex_1().min_h(0).w_full().gap(GAP).children(chartPart(t, id, data, range, high)));
}

/** The figures of that range, each over its words. One with nothing to count from, or that isn't read, is a dash. In a narrow tile they give up their room to the choice of range: those that don't fit go to a second line, which is cut off, so that none is cut to look like another number. */
function figures(t, id, data, range) {
  const { share = DASH, idle = DASH } = data?.cost?.[range] ?? {};
  const median = data?.median?.[range] ?? DASH;
  const { rents = DASH, refused = DASH } = data?.scaled?.[range] ?? {};
  return h_flex().id(`${id}-figures`).min_w(0).h(FIGURE_HIGH).flex_wrap().overflow_hidden().gap(FIGURES_GAP).items_end()
    .child(figure(t, share, t.accent, "rented time with a run"))
    .child(figure(t, idle, t.dim, "idle cost"))
    .child(figure(t, median, t.blocked, "median wait"))
    .child(figure(t, rents, t.foreground, "rents"))
    .child(figure(t, refused, refused > 0 ? t.ansi1 : t.foreground, "refused"));
}

/** A figure in that colour over its words, or a faint dash. card-timeline-tile.js draws its own in another `size`. */
export function figure(t, value, color, words, size = FIGURE) {
  return v_flex().flex_none().gap(FIGURE_GAP)
    .child(div().flex_none().font_family(MONO).text_size(size).line_height(1).font_semibold().text_color(value === DASH ? t.dim : color).child(String(value)))
    .child(div().flex_none().h(TEXT).text_size(11).line_height(LINE).child(words));
}

/** Why figures can't be read, on one line as low as the tile has room for over the chart, or nothing when they can. The problem of the cost says itself what can't be read. When scaling.ts itself failed, what is in the chart's place says so. */
function unread(t, id, data) {
  const named = [["median wait", data?.median?.problem], ["rents", data?.scaled?.problem]].filter(([, problem]) => problem !== undefined).map(([what, problem]) => `Couldn't read the ${what}: ${problem}`);
  const why = [data?.cost?.problem ?? [], named].flat().join(" · ");
  if (why === "") return [];
  return [div().id(`${id}-unread`).flex_none().w_full().h(TEXT).truncate().text_size(11).line_height(LINE).text_color(t.ansi1).tooltip(why).child(why.replace(/\s+/g, " "))];
}

/** The choice of range, one of `names`, with the picked one filled, in a thin border as the design has it. Only the others take a click. flow-tile.js has it too, as it has `figure` and `heading`. */
export function choices(t, id, names, range, pick) {
  return h_flex().id(`${id}-ranges`).flex_none().p(2).gap(2).rounded(7).border_1().border_color(t.input).children(names.map((name) => {
    const choice = h_flex().id(`${id}-ranges-${name}`).flex_none().h(20).px(9).items_center().rounded(5).text_size(11).child(name);
    if (name === range) return choice.bg(t.foreground).text_color(t.background).font_semibold();
    return choice.text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => pick(name, cx));
  }));
}

/** The rows of the chart of that range, with bars that are `high`, or the one that says why there is none. */
function chartPart(t, id, data, range, high) {
  if (data === undefined) return [div().child("Looking…")];
  const problem = data.problem ?? data.chart.problem;
  if (problem !== undefined) return [div().text_color(t.ansi1).child(`Couldn't read the last ${range}: ${problem}`)];
  if (data.chart[range] === null) return [div().child(`No dispatcher ran in the last ${range}.`)];
  return [heading(t, `Machines and waiting runs, ${RANGES[range].each}`).child(keys(t, id, [["with a run", t.accent], ["idle", t.accent, IDLE], ["waiting", t.blocked]])), plot(t, id, data.chart[range], high)];
}

/** What a part of a tile is of, with a line after it, up to what is put in next, if anything. */
export function heading(t, words) {
  return h_flex().flex_none().w_full().gap(GAP).items_center().text_size(11)
    .child(div().flex_none().text_size(10).text_color(t.dim).child(words))
    .child(div().flex_1().h(1).bg(t.border));
}

/** A key of colours, each with its words, its colour and, when it isn't opaque, its opacity. */
function keys(t, id, list) {
  return h_flex().id(`${id}-key`).flex_none().gap(12).children(list.map(([words, color, alpha = 1]) =>
    h_flex().flex_none().gap(5).items_center().child(div().size(9).rounded(2).bg(color).opacity(alpha)).child(words)));
}

/** The bars over their lines, `plotHigh` in all, with the marks at the left and the times below. */
function plot(t, id, { bars, up, down, ticks }, plotHigh) {
  /** Each mark and how far down it is, in percent of the bars' height. The 0 is that of both sides. */
  const marks = [...up.map((mark, i) => [mark, (UP * i) / 2]), ...down.slice(1).map((mark, i) => [mark, UP + ((100 - UP) * (i + 1)) / 2])];
  /** One side of the chart, with a part of each bar for each key, its colour and its opacity, in the order from the middle. */
  const side = (name, top, high, parts) => div().id(`${id}-${name}`).absolute().left(0).top(top).w_full().h(`${high}%`).flex().children(bars.map((bar) => column(bar, name === "up", parts)));
  const layer = (name) => div().id(`${id}-${name}`).absolute().left(0).top(0).size_full();
  return h_flex().flex_none().w_full().pt(GAP).gap(MARKS_GAP).items_start().font_family(MONO).text_size(11).text_color(t.dim)
    .child(div().id(`${id}-marks`).relative().flex_none().w(MARKS).h(plotHigh)
      .children(marks.map(([mark, at]) => h_flex().absolute().right(0).top(`${at}%`).mt(-TEXT / 2).h(TEXT).items_center().child(String(mark)))))
    .child(v_flex().flex_1().min_w(0).gap(4)
      .child(div().relative().flex_none().w_full().h(plotHigh)
        .child(layer("lines").children(marks.map(([mark, at]) => div().absolute().left(0).top(`${at}%`).w_full().h(1).bg(mark === 0 ? t.input : t.border))))
        .child(layer("tick-lines").children(ticks.map(({ at }) => div().absolute().left(`${at}%`).top(0).w(1).h_full().bg(t.border))))
        .child(side("up", 0, UP, [["running", t.accent], ["idle", t.accent, IDLE]]))
        .child(side("down", `${UP}%`, 100 - UP, [["waiting", t.blocked]]))
        // It is the last, so that nothing keeps the pointer from it.
        .child(layer("places").flex().children(bars.map((bar, i) => place(t, `${id}-bar-${i}`, bar)))))
      .child(div().id(`${id}-ticks`).relative().flex_none().w_full().h(TEXT).text_color(t.muted).children(ticks.map(({ name, at }) => {
        const box = h_flex().absolute().top(0).h(TEXT).items_center();
        return (at > LATE ? box.right(0) : box.left(`${at}%`).pl(TICK_GAP)).child(name);
      }))));
}
