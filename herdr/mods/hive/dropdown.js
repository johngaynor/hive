// A dropdown with its menu, and the button beside it, as the design system's
// Dropdown, Menu and Button have them. The Rented tab sets the level with them,
// and the Autoscaler tile of hive-v3 with the button.
//
// The menu opens in the flow of the page, right under its dropdown, and pushes
// down what is below, since nothing in the mod floats over what is drawn after it.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

/** How faint a control is while it waits, as the design's opacity-waiting has it. */
export const WAITING = 0.45;
/** How often the square of a button at work turns faint or back, in milliseconds, and how faint. That is 4 of the design's frames, so it blinks every 8. The mod has no animation, so who draws the button has it drawn again. The small button at work of switch.js has them too. */
export const BLINK_MS = 440;
export const BLINKED = 0.25;

/** What a dropdown and a button share, also with the space selector of space-menu.js: the design's control-md, with its edge and its corners. What is in it goes in a `face`. */
export const control = (t, id) => h_flex().id(id).flex_none().h(24).items_center().rounded(6).border_1().border_color(t.input).bg(t.raised).text_size(12).text_color(t.foreground);

/** What fills a control, so that `selected` and the hover, which can be seen through, are laid over its `raised` and don't take its place. */
export const face = (id) => h_flex().id(`${id}-face`).h_full().px(10).gap(6).items_center().rounded(5);

/** The square before a choice or a button's label, in honey, or only its room. */
export const mark = (t, on) => div().flex_none().size(6).when(on, (el) => el.bg(t.accent));

/** A dropdown of that width, with its menu under it while it is open. `choices` has the key and the words of each, and `value` is the key of the one that is set, or null for none. A click on it runs `toggle`, and one on a choice `pick` with its key. While it waits, it is dimmed and takes no click. */
export function dropdown(t, id, { choices, value, width, open, waits }, toggle, pick) {
  const words = choices.find(([key]) => key === value)?.[1] ?? "–";
  const it = control(t, id).font_medium().w(width)
    .child(face(id).w_full().when(open, (el) => el.bg(t.selected)).when(!open && !waits, (el) => el.hover((s) => s.bg(t.hover)))
      .child(div().flex_1().min_w(0).truncate().child(words))
      .child(svg("mods/hive/chevron.svg").flex_none().size(10).text_color(t.muted)));
  return v_flex().flex_none().w(width).gap(2)
    .child(waits ? it.opacity(WAITING) : it.cursor_pointer().on_click((_event, cx) => toggle(cx)))
    .when(open, (el) => el.child(v_flex().id(`${id}-menu`).flex_none().w_full().p(2).gap(1).rounded(6).border_1().border_color(t.input).bg(t.raised).text_color(t.foreground)
      .children(choices.map(([key, label]) => h_flex().id(`${id}-${key}`).flex_none().h(24).px(8).gap(8).items_center().rounded(4).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => pick(key, cx))
        .child(mark(t, key === value))
        .child(div().flex_1().min_w(0).truncate().child(label))))));
}

/** A button. While it is `busy`, its label says what is happening, after a square that is `faint` for half of each blink. It takes a click only when it isn't, and there is something to do on one. */
export function button(t, id, label, { busy, faint }, click) {
  const it = control(t, id).font_medium();
  if (busy) return it.text_color(t.muted).child(face(id).child(mark(t, true).opacity(faint ? BLINKED : 1)).child(label));
  if (click === undefined) return it.opacity(WAITING).child(face(id).child(label));
  return it.cursor_pointer().on_click((_event, cx) => click(cx)).child(face(id).hover((s) => s.bg(t.hover)).child(label));
}
