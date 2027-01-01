// The frame of the tiles of the layout hive-v3, which those of needs.js, runs-tile.js,
// balance.js, services-tile.js, dev-tile.js, pipeline-tile.js, card-timeline-tile.js, flow-tile.js, fleet-tile.js, autoscaler-tile.js, scaling-tile.js,
// settings-space-tile.js, factory-tile.js, settings.js and routineview.js have. It is the design's: a thin border with
// corners of 8, where those of Chat and Issues beside them are of 11.
import { v_flex } from "gpui-base";

/** How round the corners are, as the layout cuts them. */
const CORNER = 8;

/** The frame of a tile, with nothing in it. */
export function frame(t, id = "tile") {
  return looseFrame(t, id).size_full();
}

/** The same, for one that doesn't fill what it is in. Whoever draws it says how big it is. */
export function looseFrame(t, id) {
  return v_flex().id(id).overflow_hidden().rounded(CORNER).border_1().border_color(t.border).px(12).py(10).bg(t.background).text_size(12).text_color(t.muted);
}
