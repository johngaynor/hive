// The tile Scaling trends of the layout hive-v3, along the bottom of its view
// Compute: whether the machines were used over the last 24 hours, 7 days or 30 days,
// and when runs had to wait. Which of these it is you choose at the right of its title.
// The choice lasts while Herdr runs, also over a visit to another view or layout.
//
// Its chart has a bar for each 10 minutes, hour or 4 hours, by the means over that
// time. It goes up from the middle for the machines that were up, your own and the
// rented ones together, with the idle ones in a fainter colour at the top, and down
// for the runs that waited. Each side has a scale of its own. There is no bar for a
// time with no line, or when no machine was up and no run waited. Pointing at a bar
// says its figures.
//
// Its head row also has figures over that time: how long runs usually waited for a
// machine, how many machines hive rented and how many rents were refused. Why one of
// them can't be read is a red line under that row.
//
// scaling.ts reads all that from the lines that hive keeps, those of the chart being
// the dispatcher's, one a minute, and scaling-chart.js works it out, for all the ranges at once, so that a click on one
// only draws. The tile reads as Compute comes on and once a minute while that shows.
// What runs the script and draws a bar is Test balance's, in balance.js.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking } from "herdr";
import { column, place, take } from "./balance.js";
import { RANGES, scalingChart } from "./scaling-chart.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";

const MINUTE = 60_000;
const MONO = "JetBrains Mono";
/** The room between the rows, and again over the chart's highest line, where half of its mark is. */
const GAP = 8;
/** The height of the bars, the width of the marks and the gap after them, and the height of a mark at the left and of one of the time. With the room over the bars and the times under them, the chart is 210 high, as in the design. */
const PLOT = 184;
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

/** The range that is picked, by its key in RANGES. */
const kept = { range: "7 days" };

export class ScalingTile {
  /** What scaling.ts last said, with a key for each file that it reads, or `{ problem }` when it couldn't be run, and undefined before the first read. */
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
/** What scaling.ts gives of that range alone: a chart with machines that come and go, runs that wait at times, and a stretch with no line, and these figures. */
function sampled(range, wait, rents, refused) {
  const lines = RANGES[range].starts(SAMPLED).filter((_, i) => i < 60 || i > 70).map((at, i) => ({ time: new Date(at).toISOString(), own: 3, rented: i % 7, running: i % 8, waiting: i % 5 }));
  return { chart: { [range]: scalingChart(lines, SAMPLED, range) }, waits: { [range]: wait }, scaled: { [range]: { rents, refused } } };
}
/** What scaling.ts gives of a file that can't be read. */
const denied = (file) => ({ problem: `EACCES: permission denied, open '/Users/you/.hive/${file}'` });
/** One sample, of `data` at that range. */
const sample = (t, name, data, range) => div().id(`scaling-sample-${name}`).w(1200).h(320).flex_none().child(tile(t, `scaling-sample-${name}-tile`, data, range, () => {}));
/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, a chart with its figures, no line at all, files that can't be read, and a script that failed. */
const SAMPLES = [
  undefined,
  sampled("7 days", "48s", 74, 3),
  { chart: { "7 days": null }, waits: { "7 days": null }, scaled: { "7 days": null } },
  { chart: denied("dispatcher/load.jsonl"), waits: denied("compute.jsonl"), scaled: denied("dispatcher/scaler.jsonl") },
  { problem: "node ended with 1" },
];

export function samples(t) {
  return SAMPLES.map((data, i) => sample(t, i, data, "7 days"));
}

/** The chart of 24 hours. It and that of 30 days are apart from the other samples, since one more chart would go over what a check may draw. */
export function daySamples(t) {
  return [sample(t, "day", sampled("24 hours", "0s", 5, 0), "24 hours")];
}

export function monthSamples(t) {
  return [sample(t, "month", sampled("30 days", "2m 05s", 310, 9), "30 days")];
}

/** `data` is what `take` gives, or undefined before the first read. `range` is the one that is picked, and `pick` what a click on another does with that. */
function tile(t, id, data, range, pick) {
  return frame(t, id).gap(GAP)
    .child(h_flex().flex_none().w_full().gap(10).items_center()
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Scaling trends"))
      .child(div().flex_none().text_size(11).child(range))
      .child(div().flex_1())
      .child(figures(t, id, data, range))
      .child(choices(t, id, range, pick)))
    .children(unread(t, id, data))
    .children(chartPart(t, id, data, range));
}

/** The figures of that range, each over its words. One with nothing to count from, or that isn't read, is a dash. */
function figures(t, id, data, range) {
  const wait = data?.waits?.[range];
  const { rents, refused } = data?.scaled?.[range] ?? {};
  const figure = (value, color, words) => v_flex().flex_none().gap(1)
    .child(div().flex_none().font_family(MONO).text_size(16).line_height(1).font_semibold().text_color(value === undefined || value === null ? t.muted : color).child(String(value ?? "–")))
    .child(div().flex_none().h(TEXT).text_size(11).line_height(LINE).child(words));
  return h_flex().id(`${id}-figures`).flex_none().gap(18).items_end()
    .child(figure(wait, t.blocked, "median wait"))
    .child(figure(rents, t.foreground, "rents"))
    .child(figure(refused, refused > 0 ? t.ansi1 : t.foreground, "refused"));
}

/** Why figures can't be read, on one line as low as the tile has room for over the chart, or nothing when they can. When scaling.ts itself failed, the chart's part says so. */
function unread(t, id, data) {
  const why = [["waits", data?.waits?.problem], ["rents", data?.scaled?.problem]].filter(([, problem]) => problem !== undefined).map(([what, problem]) => `Couldn't read the ${what}: ${problem}`).join(" · ");
  if (why === "") return [];
  return [div().id(`${id}-unread`).flex_none().w_full().h(TEXT).truncate().text_size(11).line_height(LINE).text_color(t.ansi1).tooltip(why).child(why.replace(/\s+/g, " "))];
}

/** The choice of range, with the picked one filled, in a thin border as the design has it. Only the others take a click. */
function choices(t, id, range, pick) {
  return h_flex().id(`${id}-ranges`).flex_none().p(2).gap(2).rounded(7).border_1().border_color(t.input).children(Object.keys(RANGES).map((name) => {
    const choice = h_flex().id(`${id}-ranges-${name}`).flex_none().h(20).px(9).items_center().rounded(5).text_size(11).child(name);
    if (name === range) return choice.bg(t.foreground).text_color(t.background).font_semibold();
    return choice.text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => pick(name, cx));
  }));
}

/** The rows of the chart of that range, or the one that says why there is none. */
function chartPart(t, id, data, range) {
  if (data === undefined) return [div().child("Looking…")];
  const problem = data.problem ?? data.chart.problem;
  if (problem !== undefined) return [div().text_color(t.ansi1).child(`Couldn't read the last ${range}: ${problem}`)];
  const chart = data.chart[range];
  if (chart === null) return [div().child(`No dispatcher ran in the last ${range}.`)];
  return [heading(t, id, RANGES[range].each), plot(t, id, chart)];
}

/** What the chart is of, with how long `each` bar is, and its key, with a line between them. */
function heading(t, id, each) {
  const key = (words, color, alpha) => h_flex().flex_none().gap(5).items_center().child(div().size(9).rounded(2).bg(color).opacity(alpha)).child(words);
  return h_flex().flex_none().w_full().gap(GAP).items_center().text_size(11)
    .child(div().flex_none().text_size(10).text_color(t.dim).child(`Machines and waiting runs, ${each}`))
    .child(div().flex_1().h(1).bg(t.border))
    .child(h_flex().id(`${id}-key`).flex_none().gap(12)
      .child(key("with a run", t.accent, 1))
      .child(key("idle", t.accent, IDLE))
      .child(key("waiting", t.blocked, 1)));
}

/** The bars over their lines, with the marks at the left and the times below. */
function plot(t, id, { bars, up, down, ticks }) {
  /** Each mark and how far down it is, in percent of the bars' height. The 0 is that of both sides. */
  const marks = [...up.map((mark, i) => [mark, (UP * i) / 2]), ...down.slice(1).map((mark, i) => [mark, UP + ((100 - UP) * (i + 1)) / 2])];
  /** One side of the chart, with a part of each bar for each key, its colour and its opacity, in the order from the middle. */
  const side = (name, top, high, parts) => div().id(`${id}-${name}`).absolute().left(0).top(top).w_full().h(`${high}%`).flex().children(bars.map((bar) => column(bar, name === "up", parts)));
  const layer = (name) => div().id(`${id}-${name}`).absolute().left(0).top(0).size_full();
  return h_flex().flex_none().w_full().pt(GAP).gap(MARKS_GAP).items_start().font_family(MONO).text_size(11).text_color(t.dim)
    .child(div().id(`${id}-marks`).relative().flex_none().w(MARKS).h(PLOT)
      .children(marks.map(([mark, at]) => h_flex().absolute().right(0).top(`${at}%`).mt(-TEXT / 2).h(TEXT).items_center().child(String(mark)))))
    .child(v_flex().flex_1().min_w(0).gap(4)
      .child(div().relative().flex_none().w_full().h(PLOT)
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
