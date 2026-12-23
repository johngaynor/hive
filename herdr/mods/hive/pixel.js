// The Hive view of Vibe: the hive scene of hive-scene.js, over the side that your
// terminals are on, with a cell for each card under way in the repo you are in and a
// comb on a cloud for each rented machine, as in the tile Needs you of hive-v3. It is
// drawn in the layout of the design that can be drawn biggest in the room, as roomOf of
// combs.js says. The scene moves, so the view is drawn again many times a second, which
// has Herdr draw its whole window again, but only while the view can be seen.
//
// main.js reads the cards, and the Tests section the machines, which tests.js shares.
//
// The layout has a stack there, with the terminals, the pages and this. The bee
// in the row above it, which views.js draws, shows this, and so does the word hive
// in the sidebar, which also puts it away. Going to another tab of Herdr closes
// this, so that it is never over something that you went to look at.
//
// The layout hive-v3 doesn't have this view, and its word hive takes no click.
import { div } from "gpui-kit";
import { checking, spaces, window } from "herdr";
import { LAYOUTS, roomOf } from "./combs.js";
import { DARK } from "./hive-art.js";
import { SAMPLED, SCENE_MS, paintScene, sampleCards, sampleClouds } from "./hive-scene.js";
import { CLOUDS, Scene, risen } from "./moving.js";
import { seen, sent } from "./seen.js";
import { closedHere } from "./tabs.js";
import { machines } from "./tests.js";
import { asked, show, shown } from "./views.js";

/** Nothing with no space open, and just after Herdr has started. */
const activeTab = () => spaces().find((space) => space.active)?.tabs.find((tab) => tab.active)?.id;

/** For a click on the word hive. */
export function togglePixel() {
  show(shown() === "pixel" ? "work" : "pixel");
}

export class PixelHive {
  /** The tab that the picture is over, since it was last opened. */
  over = undefined;
  opened = 0;
  scene = new Scene();

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(SCENE_MS, (cx) => {
      if (window()?.visible !== false && shown() === "pixel") cx.notify();
    });
  }

  draw(_t, _narrow, width, height) {
    const tab = activeTab();
    if (this.opened !== asked) this.over = undefined;
    this.opened = asked;
    this.over ??= tab;
    if (closedHere(this.over)) this.over = tab; // Herdr shows another tab in place of one that the panel closed.
    if (shown() === "pixel" && tab !== this.over) show("work"); // It is also drawn while it doesn't show.
    this.scene.look(seen(), sent(), machines());
    return room((layout) => this.scene.combs(layout), this.scene.now, width, height);
  }
}

/** The scene at the time `now`, in the middle of a room of this size. `combsIn` gives its combs in a layout. */
function room(combsIn, now, width, height) {
  const dark = div().id("pixel").relative().size_full().overflow_hidden().bg(DARK);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return dark; // Herdr has yet to say how much room there is.
  const { name, size, left, top } = roomOf(width, height);
  return dark.child(paintScene(combsIn(LAYOUTS[name]), now, size, name).absolute().left(left).top(top));
}

/** The view in a room that the layout `name` just fits, with this many cards of every state and this many rented machines. */
function sample(name, cards, rented) {
  const { width, height } = LAYOUTS[name];
  const combsIn = (layout) => [...risen(sampleCards(cards), undefined, layout), ...risen(sampleClouds(rented), CLOUDS, layout)];
  return div().id(`pixel-sample-${name}-${cards}`).w(width).h(height).flex_none().child(room(combsIn, SAMPLED, width, height));
}

/** What `herdr-app check` draws, so that a mistake in the view fails it, for the layout `name`: with no card, and with cards of every state and a rented machine. */
export const samples = (name) => [sample(name, 0, 0), sample(name, 7, 1)];

/** The same with as many cards and rented machines as there is room for, and with more of both, each a check of its own, since two of them don't fit in one. */
export const fullSamples = (name) => [sample(name, 48, 24)];
export const moreSamples = (name) => [sample(name, 60, 30)];
