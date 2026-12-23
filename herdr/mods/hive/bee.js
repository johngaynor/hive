// A small bee: one of a test run on the line under the word hive, which main.js
// draws, or of an open subagent before a card's line in Agents, which agents.js
// draws.
import { div, image } from "gpui-kit";

/**
 * The bee in `picture`, a file of this folder, `size` wide and high, for the
 * caller to place. A GIF has a clear pixel of the bee on each side, which is cut
 * off, as in the hive scene, since Herdr blends the edge of an image with what it
 * keeps beside it, which can show as a thin line.
 */
export function beeIn(picture, size) {
  const edge = picture.endsWith(".gif") ? size / 16 : 0;
  return div().w(size).h(size).overflow_hidden()
    .child(image(`mods/hive/${picture}`).absolute().left(-edge).top(-edge).w(size + 2 * edge).h(size + 2 * edge));
}
