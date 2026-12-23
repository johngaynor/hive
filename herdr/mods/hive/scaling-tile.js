// The tile Scaling trends of the layout hive-v3, along the bottom of its view
// Compute: whether the machines were used over the last 7 days, and when runs had to
// wait. Its chart has a bar for each hour, by the means over that hour. It goes up
// from the middle for the machines that were up, your own and the rented ones
// together, with the idle ones in a fainter colour at the top, and down for the runs
// that waited. Each side has a scale of its own. There is no bar for an hour with no
// line, or when no machine was up and no run waited. Pointing at a bar says its
// figures.
//
// scaling.ts reads that from the lines that the dispatcher keeps, a line a minute, and
// scaling-chart.js works it out. The tile reads as Compute comes on and once a minute
// while that shows. What runs the script and draws a bar is Test balance's, in
// balance.js.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking } from "herdr";
import { column, place, take } from "./balance.js";
import { scalingChart } from "./scaling-chart.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";

const MINUTE = 60_000;
const NONE_RAN = "No dispatcher ran in the last 7 days.";
const MONO = "JetBrains Mono";
/** The room between the rows, and again over the chart's highest line, where half of its mark is. */
const GAP = 8;
/** The height of the bars, the width of the marks and the gap after them, and the height of a mark and of a day's name. With the room over the bars and the names under them, the chart is 210 high, as in the design. */
const PLOT = 184;
const MARKS = 20;
const MARKS_GAP = 6;
const TEXT = 14;
/** How much of the bars' height is above the middle, in percent, as in the design. */
const UP = 500 / 9;
/** How faint the idle machines are: the design system's opacity of a second series. */
const IDLE = 0.5;
/** How far a day's name is to the right of the line where that day starts, as in the design. */
const DAY_GAP = 4;
/** A day that starts after this much of the chart's width, in percent, has its name end at the right edge, or that would be cut off. */
const LATE = 95;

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
    return tile(t, "scaling", this.data);
  }
}

/** The moment at which the samples are drawn. */
const SAMPLED = 1000 * 60 * MINUTE;
/** A chart with machines that come and go, runs that wait at times, and hours with no line. */
const CHART = scalingChart(Array.from({ length: 168 }, (_, i) => i).filter((i) => i < 90 || i > 100).map((i) => ({ time: new Date(SAMPLED - i * 60 * MINUTE).toISOString(), own: 3, rented: i % 7, running: i % 8, waiting: i % 5 })), SAMPLED);
/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, a chart, no line at all, and lines that can't be read. There is one chart, since a second one would go over what a check may draw. */
const SAMPLES = [undefined, { chart: CHART }, { chart: null }, { chart: { problem: "EACCES: permission denied, open '/Users/you/.hive/dispatcher/load.jsonl'" } }];

export function samples(t) {
  return SAMPLES.map((data, i) => div().id(`scaling-sample-${i}`).w(1200).h(320).flex_none().child(tile(t, `scaling-sample-${i}-tile`, data)));
}

/** `data` is what `take` gives, or undefined before the first read. */
function tile(t, id, data) {
  return frame(t, id).gap(GAP)
    .child(h_flex().flex_none().gap(10).items_center()
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Scaling trends"))
      .child(div().flex_none().text_size(11).child("7 days")))
    .children(chartPart(t, id, data?.problem === undefined ? data?.chart : data));
}

/** The rows of the chart, or the one that says why there is none. `chart` is undefined before the first read. */
function chartPart(t, id, chart) {
  if (chart === undefined) return [div().child("Looking…")];
  if (chart === null) return [div().child(NONE_RAN)];
  if (chart.problem !== undefined) return [div().text_color(t.ansi1).child(`Couldn't read the last 7 days: ${chart.problem}`)];
  return [heading(t, id), plot(t, id, chart)];
}

/** What the chart is of, and its key, with a line between them. */
function heading(t, id) {
  const key = (words, color, alpha) => h_flex().flex_none().gap(5).items_center().child(div().size(9).rounded(2).bg(color).opacity(alpha)).child(words);
  return h_flex().flex_none().w_full().gap(GAP).items_center().text_size(11)
    .child(div().flex_none().text_size(10).text_color(t.dim).child("Machines and waiting runs, each hour"))
    .child(div().flex_1().h(1).bg(t.border))
    .child(h_flex().id(`${id}-key`).flex_none().gap(12)
      .child(key("with a run", t.accent, 1))
      .child(key("idle", t.accent, IDLE))
      .child(key("waiting", t.blocked, 1)));
}

/** The bars over their lines, with the marks at the left and the days below. */
function plot(t, id, { bars, up, down, days }) {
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
        .child(layer("day-lines").children(days.map(({ at }) => div().absolute().left(`${at}%`).top(0).w(1).h_full().bg(t.border))))
        .child(side("up", 0, UP, [["running", t.accent], ["idle", t.accent, IDLE]]))
        .child(side("down", `${UP}%`, 100 - UP, [["waiting", t.blocked]]))
        // It is the last, so that nothing keeps the pointer from it.
        .child(layer("places").flex().children(bars.map((bar, i) => place(t, `${id}-bar-${i}`, bar)))))
      .child(div().id(`${id}-days`).relative().flex_none().w_full().h(TEXT).text_color(t.muted).children(days.map(({ name, at }) => {
        const box = h_flex().absolute().top(0).h(TEXT).items_center();
        return (at > LATE ? box.right(0) : box.left(`${at}%`).pl(DAY_GAP)).child(name);
      }))));
}
