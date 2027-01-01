// The tile Space of the layout hive-v3, the first column of its view Settings: its
// title, and under that the hive space that you are in, which space.js reads, draws
// and changes. That part scrolls by itself, as in the tiles beside it, which
// settings.js draws. While ALL is chosen in the space selector, space.js only has a
// line there that says to choose a space.
import { div } from "gpui-kit";
import { SpaceView } from "./space.js";
import { frame } from "./tile.js";

export class SettingsSpaceTile {
  constructor(cx) {
    this.view = new SpaceView(cx);
  }

  draw(t, _narrow, _width, _height, cx) {
    return tile(t, this.view.draw(t, cx));
  }
}

/** The title and the space between it and `body` are as those of the tiles beside it. */
function tile(t, body) {
  return frame(t).gap(8)
    .child(div().flex_none().h(20).text_size(13).font_semibold().text_color(t.foreground).child("Space"))
    .child(body);
}

/** What `herdr-app check` draws, so that a mistake in the tile fails it. `spaceView` is a SpaceView, whose own samples have each of its states. */
export function samples(t, { spaceView }) {
  return [
    div().id("settings-space-tile-sample").w(300).h(600).flex_none().child(tile(t, spaceView.sample(t))),
    div().id("settings-space-tile-sample-all").w(300).h(600).flex_none().child(tile(t, spaceView.allSample())),
  ];
}
