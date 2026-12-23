// The tile Autoscaler of the layout hive-v3, at the top right of its view Compute.
// So far it has only its head row: the level at which the dispatcher rents machines
// by itself, with until when it holds, whether a dispatcher runs, and what the
// rented machines cost together for an hour.
//
// autoscaler.ts reads that from the level's file and from the dispatcher, and never
// asks AWS. The tile reads as Compute comes on and then every 15 seconds, only while
// Compute shows and the window can be seen.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, checking, exec, window } from "herdr";
import { MONO } from "./issues.js";
import { isV3 } from "./layout.js";
import { diamond } from "./tests.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";

const READ_MS = 15_000;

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
  busy = false;
  /** Whether Compute showed when last looked. */
  open = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.look(cx, true));
  }

  /** Reads while Compute shows: on the timer, or else at once when it has just come on. */
  look(cx, timed) {
    const wasOpen = this.open;
    this.open = isV3() && v3View() === "compute";
    if (this.open && (timed || !wasOpen)) this.read(cx);
  }

  read(cx) {
    if (this.busy || window()?.visible === false) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const before = JSON.stringify(this.data);
      this.data = await take();
      this.busy = false;
      if (JSON.stringify(this.data) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    this.look(cx, false); // It is also drawn while it doesn't show.
    return tile(t, this.data);
  }
}

/** `data` is what `take` gives, or null before the first read. */
function tile(t, data) {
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
    .when(level.level === null, (el) => el.child(why(level.problem)));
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

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, a level with no end and one for a while, no dispatcher, one that can't answer, a level that can't be read, and a script that failed. */
const MODERATE = { level: "moderate", until: null };
const RUNNING = { state: "running", hour: 1.36 };
const SAMPLES = [
  null,
  { level: MODERATE, dispatcher: RUNNING },
  { level: { level: "aggressive", until: "22 Dec 16:02" }, dispatcher: { state: "running", hour: 13.44 } },
  { level: MODERATE, dispatcher: { state: "off" } },
  { level: MODERATE, dispatcher: { state: "unknown", problem: "The dispatcher gave no answer in 5 seconds." } },
  { level: { level: null, problem: "/Users/you/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>." }, dispatcher: RUNNING },
  { problem: "node ended with 1" },
];

export function samples(t) {
  return SAMPLES.map((data, i) => div().id(`autoscaler-tile-sample-${i}`).w(600).h(120).flex_none().child(tile(t, data)));
}
