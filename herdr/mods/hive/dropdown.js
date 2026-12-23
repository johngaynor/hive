// A button, as the design system's Button has it, and the pieces that it shares with
// the space selector of space-menu.js, which has the look of the design's Dropdown.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

/** How faint a control is while it waits, as the design's opacity-waiting has it. */
export const WAITING = 0.45;
/** How often the square of a button at work turns faint or back, in milliseconds, and how faint. That is 4 of the design's frames, so it blinks every 8. The mod has no animation, so who draws the button has it drawn again. The small button at work of switch.js has them too. */
export const BLINK_MS = 440;
export const BLINKED = 0.25;

/** What a button and the space selector share: the design's control-md, with its edge and its corners. What is in it goes in a `face`. */
export const control = (t, id) => h_flex().id(id).flex_none().h(24).items_center().rounded(6).border_1().border_color(t.input).bg(t.raised).text_size(12).text_color(t.foreground);

/** What fills a control, so that the hover, which can be seen through, is laid over its `raised` and doesn't take its place. */
export const face = (id) => h_flex().id(`${id}-face`).h_full().px(10).gap(6).items_center().rounded(5);

/** The square before a button's label or the active space's name, in honey. */
export const mark = (t) => div().flex_none().size(6).bg(t.accent);

/** A button. While it is `busy`, its label says what is happening, after a square that is `faint` for half of each blink. It takes a click only when it isn't, and there is something to do on one. */
export function button(t, id, label, { busy, faint }, click) {
  const it = control(t, id).font_medium();
  if (busy) return it.text_color(t.muted).child(face(id).child(mark(t).opacity(faint ? BLINKED : 1)).child(label));
  if (click === undefined) return it.opacity(WAITING).child(face(id).child(label));
  return it.cursor_pointer().on_click((_event, cx) => click(cx)).child(face(id).hover((s) => s.bg(t.hover)).child(label));
}
