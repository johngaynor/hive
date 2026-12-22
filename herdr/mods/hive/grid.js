// How one machine is drawn from its cell, which cells.js works out: `square` is
// the cell itself, which work.js draws for this computer in the Work sidebar. It
// has the machine's state light and name, how busy its processors are now, a
// chart of that over time with the newest at the right, and a meter for its
// memory. A figure or a bar turns orange, then red, as the machine runs high, and
// one that can't be reached keeps its last readings, greyed. Hovering it says
// what the machine does. `fill` and `ink` are the colours of the levels, which
// the bar along the bottom, bar.js, has too. This reads nothing.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { PAD } from "./cells.js";
import { light } from "./tests.js";

/** The width of a bar in a cell's chart. The gap between two is 1. */
const BAR = 3;

/** Herdr has no name of its own for a warning. The colour of what needs you is the same orange. */
export const fill = (t, level) => ({ normal: t.accent, warning: t.blocked, critical: t.ansi1, off: t.dim })[level];
export const ink = (t, level) => ({ normal: t.foreground, warning: t.blocked, critical: t.ansi1, off: t.dim })[level];
const faded = (level) => (level === "off" ? 0.5 : 1);

/** One machine, as high as it is wide. */
export function square(t, cell, at, side) {
  // The newest bar is the last, so only as many as fit are kept.
  const fits = Math.max(1, Math.floor((side - 2 * PAD - 2 + 1) / (BAR + 1)));
  return v_flex().id(`machine-${at}`).flex_none().w(side).h(side).p(PAD).gap(6).overflow_hidden().rounded(6).border_1().border_color(t.border).tooltip(cell.tip)
    .child(h_flex().flex_none().gap(6).items_center()
      .child(light(t, { state: cell.light }))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(cell.name))
      .child(div().flex_none().font_family("JetBrains Mono").text_size(16).line_height(1.1).font_semibold().text_color(ink(t, cell.cpuLevel)).child(cell.cpu)))
    .child(h_flex().flex_1().min_h(0).overflow_hidden().items_end().justify_end().gap(1).rounded(4).bg(t.surface)
      .children(cell.bars.slice(-fits).map(({ percent, level }) => div().flex_none().w(BAR).h(`${percent}%`).bg(fill(t, level)).opacity(faded(level)))))
    .child(h_flex().flex_none().gap(6).items_center()
      .child(div().flex_1().h(4).rounded(2).overflow_hidden().bg(t.surface)
        .child(div().h_full().w(`${cell.memoryShare}%`).rounded(2).bg(fill(t, cell.memoryLevel)).opacity(faded(cell.memoryLevel))))
      .child(div().flex_none().text_color(ink(t, cell.memoryLevel)).child(cell.memory)));
}
