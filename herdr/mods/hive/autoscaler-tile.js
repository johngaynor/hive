// The tile Autoscaler of the layout hive-v3, at the top right of its view Compute.
// It has only its title so far.
import { div } from "gpui-kit";
import { frame } from "./tile.js";

export class AutoscalerTile {
  draw(t) {
    return tile(t);
  }
}

function tile(t) {
  return frame(t).child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Autoscaler"));
}

/** What `herdr-app check` draws, so that a mistake in the tile fails it. */
export function samples(t) {
  return [div().id("autoscaler-tile-sample").w(600).h(240).flex_none().child(tile(t))];
}
