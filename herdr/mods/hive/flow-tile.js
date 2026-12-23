// The tile Flow of the layout hive-v3, at the bottom right of its view Cards. It has
// only its title so far, and reads nothing. The flowchart of the Factories tab is
// another thing, which flow.js works out.
import { div } from "gpui-kit";
import { frame } from "./tile.js";

export class FlowTile {
  draw(t) {
    return tile(t);
  }
}

function tile(t) {
  return frame(t).child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Flow"));
}

/** What `herdr-app check` draws, so that a mistake in the tile fails it. */
export function samples(t) {
  return [div().id("flow-tile-sample").w(560).h(400).flex_none().child(tile(t))];
}
