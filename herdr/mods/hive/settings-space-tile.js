// The tile Space of the layout hive-v3, the first column of its view Settings. It has
// only its title so far. The other columns are what settings.js draws.
import { div } from "gpui-kit";
import { frame } from "./tile.js";

export class SettingsSpaceTile {
  draw(t) {
    return tile(t);
  }
}

function tile(t) {
  return frame(t).child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Space"));
}

/** What `herdr-app check` draws, so that a mistake in the tile fails it. */
export function samples(t) {
  return [div().id("settings-space-tile-sample").w(300).h(240).flex_none().child(tile(t))];
}
