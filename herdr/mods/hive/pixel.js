// The pixel hive: a picture of the machines that run tests, over the side that
// your terminals are on. The hive is this computer, with the minis around it,
// and bees fly to those that run tests. A bee around the hive is a card in the
// repo you are in that is working, or one that asks you, and then the bee is
// agitated, or one that is stuck, and then it is furious. There is one for each,
// up to 16, the furious ones first, then the agitated ones. A working card's bee
// has a small bee behind it for each subagent that the card has open, up to 3.
//
// The layout has a stack there, with the terminals, the pages and this. The bee
// in the row above it, which views.js draws, shows this, and so does the word hive
// in the sidebar, which also puts it away. Going to another tab of Herdr closes
// this, so that it is never over something that you went to look at.
//
// The layout hive-v3 doesn't have this view, and its word hive takes no click. There
// the tile Needs you, of needs.js, has the picture at half its size while no card
// needs you.
import { div, image } from "gpui-kit";
import { spaces } from "herdr";
import { PICTURE, PIECES, moodCounts, piecesOf, scaleFor } from "./pieces.js";
import { seen, sent } from "./seen.js";
import { closedHere } from "./tabs.js";
import { machines } from "./tests.js";
import { asked, show, shown } from "./views.js";

/** The dark around the island in the pictures. */
export const DARK = "#0d0b0a";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: the machines, and how many cards are stuck, how many ask you and how many are working, which is none, some, as many as there are places for bees, of one mood and of all three, and more than that. The last one has how many subagents each working card has open too: none, 1, 2, 3 and more than 3. They are few, since the check stops a drawing that takes too long, but have every kind of piece. */
const SAMPLES = [
  [[], 0, 0, 0],
  [["idle", "unreachable", "unreachable", "unreachable"], 0, 0, 0],
  [["busy", "busy", "unreachable", "idle"], 0, 16, 0],
  [["busy", "busy", "unreachable", "idle"], 1, 1, 3],
  [["idle", "idle", "idle", "idle"], 0, 0, 16],
  [["idle", "idle", "idle", "idle"], 3, 5, 8],
  [["idle", "busy", "busy", "busy", "busy"], 0, 0, 19],
  [["idle", "idle", "idle", "idle"], 17, 0, 2],
  [["idle", "idle", "idle", "idle"], 0, 0, 5, [0, 1, 2, 3, 5]],
].map(([states, furious, agitated, working, subagents]) => [states.map((state) => ({ state })), { furious, agitated, working, subagents }]);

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
    if (closedHere(this.over)) this.over = tab; // Herdr shows another tab in place of one that the panel closed.
    if (shown() === "pixel" && tab !== this.over) show("work"); // It is also drawn while it doesn't show.
    // Drawn again whenever main.js has read a change in the cards, which it does every 5 seconds, so the bees follow them.
    return scene(machines(), moodCounts(seen().cards ?? [], sent()), width, height);
  }
}

export function samples() {
  return SAMPLES.map(([rows, counts], i) => div().id(`pixel-sample-${i}`).h(240).flex_none().child(scene(rows, counts, 800, 480)));
}

function scene(rows, counts, width, height) {
  if (!Number.isFinite(width)) return div().size_full().bg(DARK); // Herdr has yet to say how much room there is.
  const scale = scaleFor(width, height);
  const [w, h] = [PICTURE.width * scale, PICTURE.height * scale];
  return div().id("pixel").relative().size_full().overflow_hidden().bg(DARK)
    .child(picture(rows, counts, scale).absolute().left(Math.round((width - w) / 2)).top(Math.round((height - h) / 2)));
}

/** The picture alone, each of its pixels drawn `scale` big, from what piecesOf takes. Its pieces go by its corner, so whoever draws it makes it `absolute` or `relative`. */
export function picture(rows, counts, scale) {
  const piece = (name) => {
    const [left, top, w, h] = PIECES[name].map((pixels) => pixels * scale);
    return div().absolute().left(left).top(top).w(w).h(h).overflow_hidden()
      .child(image(`mods/hive/pixel/${name}.gif`).absolute().left(-scale).top(-scale).w(w + 2 * scale).h(h + 2 * scale));
  };
  return div().w(PICTURE.width * scale).h(PICTURE.height * scale).children(piecesOf(rows, counts).map(piece));
}
