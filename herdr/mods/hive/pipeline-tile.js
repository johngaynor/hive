// The tile Pipeline of the layout hive-v3, across the top of its view Cards. It has
// only its title so far, and reads nothing.
import { div } from "gpui-kit";
import { frame } from "./tile.js";

export class PipelineTile {
  draw(t) {
    return tile(t);
  }
}

function tile(t) {
  return frame(t).child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Pipeline"));
}

/** What `herdr-app check` draws, so that a mistake in the tile fails it. */
export function samples(t) {
  return [div().id("pipeline-tile-sample").w(1200).h(500).flex_none().child(tile(t))];
}
