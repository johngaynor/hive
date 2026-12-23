// The tile Autoscaler of the layout hive-v3, at the top right of its view Compute.
// Its head row has the level at which the dispatcher rents machines by itself, with
// until when it holds, whether a dispatcher runs, and what the rented machines cost
// together for an hour. Under it, Now has how many runs wait, how many of the rented
// machines have a run and are idle, and why a rent was refused.
//
// autoscaler.ts reads that from the level's file and from the dispatcher, and never
// asks AWS. The tile reads as Compute comes on and then every 15 seconds, only while
// Compute shows and the window can be seen. Between two reads it is drawn again
// every 2 seconds, since Now says how long ago it last read.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, window } from "herdr";
import { MONO } from "./issues.js";
import { isV3 } from "./layout.js";
import { diamond } from "./tests.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";
import { lookedAgo } from "./watching.js";

const READ_MS = 15_000;
/** How often how long ago it last read is drawn anew. */
const AGE_MS = 2000;

/** What autoscaler.ts says, or `{ problem }` when it couldn't be run. Old figures would pass for those now. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/autoscaler.ts`]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class AutoscalerTile {
  /** What autoscaler.ts last said, and null before it has. */
  data = null;
  /** When the last read ended. */
  looked = 0;
  busy = false;
  /** Whether Compute showed when last looked. */
  open = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.look(cx, true));
    cx.timer.every(AGE_MS, (cx) => {
      const saysWhen = this.data?.dispatcher !== undefined; // Not before the first read, nor when the last one failed.
      if (saysWhen && shows() && window()?.visible !== false) cx.notify(); // A redraw draws the whole window again.
    });
  }

  /** Reads while Compute shows: on the timer, or else at once when it has just come on. */
  look(cx, timed) {
    const wasOpen = this.open;
    this.open = shows();
    if (this.open && (timed || !wasOpen)) this.read(cx);
  }

  read(cx) {
    if (this.busy || window()?.visible === false) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const before = JSON.stringify(this.data);
      this.data = await take();
      this.looked = Date.now();
      this.busy = false;
      if (JSON.stringify(this.data) !== before) cx.notify(); // Else the timer has when it read drawn soon enough.
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    this.look(cx, false); // It is also drawn while it doesn't show.
    return tile(t, this.data, lookedAgo(this.looked, Date.now()));
  }
}

/** Whether Compute shows. */
const shows = () => isV3() && v3View() === "compute";

/** `data` is what `take` gives, or null before the first read, and `ago` how long ago that was. */
function tile(t, data, ago) {
  const box = frame(t).gap(8);
  const title = div().id("autoscaler-title").flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Autoscaler");
  const why = (problem) => div().flex_none().w_full().text_color(t.ansi1).child(problem);
  if (data === null) return box.child(title).child("Looking…");
  if (data.problem !== undefined) return box.child(title).child(why(data.problem));
  const { level, dispatcher } = data;
  return box
    .child(h_flex().id("autoscaler-head").flex_none().w_full().gap(12).items_center()
      .child(title)
      .child(holds(t, level))
      .child(div().flex_1())
      .child(state(t, dispatcher))
      .child(h_flex().flex_none().gap(5).items_baseline()
        .child(figure(16, t.foreground, typeof dispatcher.hour === "number" ? `$${dispatcher.hour.toFixed(2)}` : "–"))
        .child(words(t, "an hour now"))))
    .when(level.level === null, (el) => el.child(why(level.problem)))
    .children(standsNow(t, dispatcher, ago));
}

/** The section Now: its head, its cells, and why a rent was refused when the dispatcher gives a reason. */
function standsNow(t, { waiting, busy, idle, why }, ago) {
  return [
    h_flex().id("autoscaler-now").flex_none().w_full().gap(8).items_center().text_size(10).text_color(t.dim)
      .child("Now")
      .child(div().flex_1().h(1).bg(t.border))
      .child(`looked ${ago}`),
    h_flex().id("autoscaler-cells").flex_none().w_full().gap(6)
      .child(cell(t, t.blocked, waiting, "runs wait"))
      .child(cell(t, t.accent, busy, "with a run"))
      .child(cell(t, t.foreground, idle, "idle")),
    ...(why ? [refused(t, why)] : []),
  ];
}

/** A figure over its words. One that isn't known, as with no dispatcher, is a dash. */
function cell(t, color, count, says) {
  return v_flex().flex_1().min_w(0).gap(1).px(10).py(7).rounded(7).border_1().border_color(t.border)
    .child(figure(20, color, typeof count === "number" ? String(count) : "–"))
    .child(words(t, says));
}

/** Why a rent was refused, on one line, though AWS's words can have several. The tooltip has them as they are. */
function refused(t, why) {
  return h_flex().id("autoscaler-refused").relative().flex_none().w_full().gap(8).px(9).py(5).items_center().text_size(11)
    // The tint and the edge are apart from the text, since only they are thinned, each as the design has it.
    .child(div().id("autoscaler-refused-tint").absolute().top(0).left(0).size_full().rounded(6).bg(t.ansi1).opacity(0.05))
    .child(div().id("autoscaler-refused-edge").absolute().top(0).left(0).size_full().rounded(6).border_1().border_color(t.ansi1).opacity(0.4))
    .child(div().flex_none().size(8).child(diamond(t)))
    .child(div().flex_none().font_semibold().text_color(t.ansi1).child("Rent refused"))
    .child(div().id("autoscaler-refused-why").flex_1().min_w(0).truncate().text_color(t.foreground).tooltip(why).child(why.replace(/\s+/g, " ")));
}

const figure = (size, color, text) => div().flex_none().font_family(MONO).text_size(size).line_height(1).font_semibold().text_color(color).child(text);
const words = (t, text) => div().flex_none().text_size(11).text_color(t.muted).child(text);

/** The level in large letters, and until when it holds, as only the time, which is the last word of the moment. The tooltip has the day too. A level that can't be read is a dash. */
function holds(t, { level, until }) {
  const name = level === null ? "–" : `${level[0].toUpperCase()}${level.slice(1)}`;
  return h_flex().flex_none().gap(6).items_baseline()
    .child(figure(18, t.accent, name).id("autoscaler-level"))
    .when(level !== null, (el) => el.child(until === null
      ? words(t, "from now on")
      : words(t, `until ${until.split(" ").at(-1)}`).id("autoscaler-until").tooltip(`until ${until}`)));
}

/** The dispatcher's light, as the design system's StatusLight, and its word: a filled square while one runs, a hollow one while none does, and a diamond when it can't answer, with why in the tooltip. */
function state(t, { state, problem }) {
  const square = () => div().id("autoscaler-light").flex_none().size(6);
  const [light, word, color] = {
    running: () => [square().bg(t.ansi2), "Running", t.ansi2],
    off: () => [square().border_1().border_color(t.muted), "Not running", t.muted],
    unknown: () => [div().id("autoscaler-light").flex_none().size(8).mx(-1).child(diamond(t)), "Unknown", t.ansi1],
  }[state]();
  return h_flex().id("autoscaler-state").flex_none().gap(6).items_center().text_size(11).font_semibold().text_color(color)
    .when(problem !== undefined, (el) => el.tooltip(problem))
    .child(light)
    .child(word);
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, a level with no end and one for a while, no dispatcher, one of an older hive, one that can't answer, a level that can't be read, a rent that was refused, and a script that failed. */
const MODERATE = { level: "moderate", until: null };
const RUNNING = { state: "running", hour: 1.36, waiting: 9, busy: 5, idle: 1, why: null };
const REFUSED = "No machine was rented as rent-52960. AWS said:\n  hive-rent-arm64: An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized to perform this operation";
const SAMPLES = [
  null,
  { level: MODERATE, dispatcher: RUNNING },
  { level: { level: "aggressive", until: "22 Dec 16:02" }, dispatcher: { ...RUNNING, hour: 13.44, why: REFUSED } },
  { level: MODERATE, dispatcher: { state: "off" } },
  { level: MODERATE, dispatcher: { ...RUNNING, hour: null, busy: null, idle: null } },
  { level: MODERATE, dispatcher: { state: "unknown", problem: "The dispatcher gave no answer in 5 seconds." } },
  { level: { level: null, problem: "/Users/you/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>." }, dispatcher: RUNNING },
  { problem: "node ended with 1" },
];

export function samples(t) {
  return SAMPLES.map((data, i) => div().id(`autoscaler-tile-sample-${i}`).w(600).h(200).flex_none().child(tile(t, data, "6s ago")));
}
