// A button, as the design system's Button has it, and the pieces that it shares with
// the space selector of space-menu.js and the two dropdowns of balance.js, under Scaler
// and under Shards, which have the look of the design's Dropdown. Also the menu that a
// click on any of them opens, with the look of the design's Menu, but that a tick marks
// the line that holds, where that has a square.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

/** How faint a control is while it waits, as the design's opacity-waiting has it. */
export const WAITING = 0.45;
/** How often the square of a button at work turns faint or back, in milliseconds, and how faint. That is 4 of the design's frames, so it blinks every 8. The mod has no animation, so who draws the button has it drawn again. The small button at work of switch.js has them too. */
export const BLINK_MS = 440;
export const BLINKED = 0.25;
/** How high a menu is at most, in pixels, how high a line of it is, the gap between two, and what is over the first and under the last: the edge and the room in it. */
const HIGHEST = 320;
const LINE = 24;
const GAP = 1;
const INSET = 2;
const EDGE = 1;

/** What a button and the dropdowns share: the design's control-md, with its edge and its corners. What is in it goes in a `face`. */
export const control = (t, id) => h_flex().id(id).flex_none().h(24).items_center().rounded(6).border_1().border_color(t.input).bg(t.raised).text_size(12).text_color(t.foreground);

/** What fills a control, so that the hover, which can be seen through, is laid over its `raised` and doesn't take its place. */
export const face = (id) => h_flex().id(`${id}-face`).h_full().px(10).gap(6).items_center().rounded(5);

/** The square before a button's label or the active space's name, in honey. */
export const mark = (t) => div().flex_none().size(6).bg(t.accent);

/** A button. While it is `busy`, its label says what is happening, after a square that is `faint` for half of each blink. It takes a click only when it isn't, and there is something to do on one. It is as wide as its label, or, when it `fills`, as what it is in, with the label in the middle. */
export function button(t, id, label, { busy, faint, fills = false }, click) {
  const it = control(t, id).font_medium().when(fills, (el) => el.w_full());
  const its = face(id).when(fills, (el) => el.w_full().justify_center());
  if (busy) return it.text_color(t.muted).child(its.child(mark(t).opacity(faint ? BLINKED : 1)).child(label));
  if (click === undefined) return it.opacity(WAITING).child(its.child(label));
  return it.cursor_pointer().on_click((_event, cx) => click(cx)).child(its.hover((s) => s.bg(t.hover)).child(label));
}

/** How high a menu is with `count` lines. It has room for one with none. */
export function menuHeight(count) {
  const lines = Math.max(count, 1);
  return Math.min(HIGHEST, lines * LINE + (lines - 1) * GAP + 2 * (INSET + EDGE));
}

/** A menu with a line for each of `lines`, in that order, with a tick on the `active` one. It fills the dialog that it is in. A click on a line runs `pick` with its id. */
export function menu(t, id, lines, pick) {
  return v_flex().size_full().rounded(6).border_1().border_color(t.input).bg(t.raised).text_size(12).text_color(t.foreground)
    .child(v_flex().id(`${id}-lines`).flex_1().min_h(0).p(INSET).gap(GAP).overflow_y_scrollbar()
      .children(lines.map(({ id: line, name, active }) => h_flex().id(`${id}-${line}`).flex_none().h(LINE).px(8).gap(8).items_center().rounded(4).cursor_pointer()
        .hover((s) => s.bg(t.hover)).tooltip(name).on_click(() => pick(line))
        .child(div().flex_none().w(12).text_color(t.accent).when(active, (el) => el.child("✓")))
        .child(div().flex_1().min_w(0).truncate().child(name)))));
}
