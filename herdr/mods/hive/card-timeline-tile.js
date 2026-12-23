// The tile Card timeline of the layout hive-v3, at the bottom left of its view Cards.
// It has only its title so far, and reads nothing.
import { div } from "gpui-kit";
import { frame } from "./tile.js";

export class CardTimelineTile {
  draw(t) {
    return tile(t);
  }
}

function tile(t) {
  return frame(t).child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Card timeline"));
}

/** What `herdr-app check` draws, so that a mistake in the tile fails it. */
export function samples(t) {
  return [div().id("card-timeline-tile-sample").w(1200).h(400).flex_none().child(tile(t))];
}
