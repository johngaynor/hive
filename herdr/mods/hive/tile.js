// A tile of the layout hive-v3 that has nothing in it yet: only its title, at the
// top left. The layout has it five times, each with a title of its own: Needs
// you, Test runs, Test balance, This Mac and Services.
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

function tile(t, title) {
  return v_flex().size_full().overflow_hidden().px(12).py(10).bg(t.background).text_size(12).text_color(t.muted)
    .child(div().flex_none().truncate().child(title));
}
