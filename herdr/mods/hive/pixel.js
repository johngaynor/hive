// The pixel hive: a picture of the machines that run tests, over the side that
// your terminals are on. The hive is this computer, with the minis around it,
// and bees fly to those that run tests.
//
// The layout has a stack there, with the terminals and this. The tabs above it,
// which views.js draws, switch between the two, and so does the word hive in the
// sidebar. Going to another tab of Herdr closes this, so that it is never over
// something that you went to look at.
import { div, image } from "gpui-kit";
import { spaces } from "herdr";
import { PICTURE, PIECES, piecesOf, scaleFor } from "./pieces.js";
import { machines } from "./tests.js";
import { asked, show, shown } from "./views.js";

/** The dark around the island in the pictures. */
const DARK = "#0d0b0a";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const SAMPLES = [[], ["idle", "idle", "unreachable", "idle"], ["busy", "busy", "unreachable", "idle"], ["idle", "busy", "busy", "busy", "busy"]].map((states) => states.map((state) => ({ state })));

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

  draw(_t, _narrow, width, height) {
    const tab = activeTab();
    if (this.opened !== asked) this.over = undefined;
    this.opened = asked;
    this.over ??= tab;
    if (shown() === "pixel" && tab !== this.over) show("work"); // It is also drawn while it doesn't show.
    return scene(machines(), width, height);
  }
}

export function samples() {
  return SAMPLES.map((rows, i) => div().id(`pixel-sample-${i}`).h(240).flex_none().child(scene(rows, 800, 480)));
}

function scene(rows, width, height) {
  if (!Number.isFinite(width)) return div().size_full().bg(DARK); // Herdr has yet to say how much room there is.
  const scale = scaleFor(width, height);
  const piece = (name) => {
    const [left, top, w, h] = PIECES[name].map((pixels) => pixels * scale);
    return div().absolute().left(left).top(top).w(w).h(h).overflow_hidden()
      .child(image(`mods/hive/pixel/${name}.gif`).absolute().left(-scale).top(-scale).w(w + 2 * scale).h(h + 2 * scale));
  };
  const [w, h] = [PICTURE.width * scale, PICTURE.height * scale];
  return div().id("pixel").relative().size_full().overflow_hidden().bg(DARK)
    .child(div().absolute().left(Math.round((width - w) / 2)).top(Math.round((height - h) / 2)).w(w).h(h).children(piecesOf(rows).map(piece)));
}
