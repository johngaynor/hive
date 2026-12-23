// The tile Scaling trends of the layout hive-v3, along the bottom of its view
// Compute. It has only its title so far.
import { div } from "gpui-kit";
import { frame } from "./tile.js";

export class ScalingTile {
  draw(t) {
    return tile(t);
  }
}

function tile(t) {
  return frame(t).child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Scaling trends"));
}

/** What `herdr-app check` draws, so that a mistake in the tile fails it. */
export function samples(t) {
  return [div().id("scaling-tile-sample").h(320).flex_none().child(tile(t))];
}
