// A tile of the layout hive-v3 that has nothing in it yet: only its title, at the
// top left. The layout has it three times, each with a title of its own: Needs
// you, Test balance and This Mac. Its frame, which the tiles Test runs of
// runs-tile.js and Services of services-tile.js have too, is the design's: a thin
// border with corners of 8, where Chat and Issues beside it have Vibe's, of 11.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";

export class Tile {
  constructor(title) {
    this.title = title;
  }

  draw(t) {
    return tile(t, this.title);
  }
}

/** What `herdr-app check` draws, so that a mistake in the tile fails it. */
export function samples(t) {
  return [div().id("tile-sample").h(158).flex_none().child(tile(t, "This Mac"))];
}

/** How round the corners are, as the layout cuts them. */
const CORNER = 8;

/** The frame of a tile, with nothing in it. */
export function frame(t, id = "tile") {
  return v_flex().id(id).size_full().overflow_hidden().rounded(CORNER).border_1().border_color(t.border).px(12).py(10).bg(t.background).text_size(12).text_color(t.muted);
}

function tile(t, title) {
  return frame(t).child(div().flex_none().truncate().child(title));
}
