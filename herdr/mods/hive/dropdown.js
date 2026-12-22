// A dropdown with its menu, and the button beside it, as the design system's
// Dropdown, Menu and Button have them. The Rented tab sets the level with them.
//
// The menu opens in the flow of the page, right under its dropdown, and pushes
// down what is below, since nothing in the mod floats over what is drawn after it.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

/** How faint a control is while it waits, as the design's opacity-waiting has it. */
const WAITING = 0.45;

/** What a dropdown and a button share: the design's control-md, with its edge and its corners. */
const control = (t, id) => h_flex().id(id).flex_none().h(24).items_center().rounded(6).border_1().border_color(t.input).bg(t.raised).text_size(12).text_color(t.foreground);

/** The square before a choice or a button's label, in honey, or only its room. */
const mark = (t, on) => div().flex_none().size(6).when(on, (el) => el.bg(t.accent));

/** A dropdown of that width, with its menu under it while it is open. `choices` has the key and the words of each, and `value` is the key of the one that is set, or null for none. A click on it runs `toggle`, and one on a choice `pick` with its key. While it waits, it is dimmed and takes no click. */
export function dropdown(t, id, { choices, value, width, open, waits }, toggle, pick) {
  const words = choices.find(([key]) => key === value)?.[1] ?? "–";
  const button = control(t, id).w(width).font_medium()
    .child(h_flex().size_full().px(10).gap(6).items_center().rounded(5).when(open, (el) => el.bg(t.selected))
      .child(div().flex_1().min_w(0).truncate().child(words))
      .child(svg("mods/hive/chevron.svg").flex_none().size(8).text_color(t.muted)));
  return v_flex().flex_none().w(width).gap(2)
    .child(waits ? button.opacity(WAITING) : button.cursor_pointer().on_click((_event, cx) => toggle(cx)))
    .when(open, (el) => el.child(v_flex().id(`${id}-menu`).flex_none().w_full().p(2).gap(1).rounded(6).border_1().border_color(t.input).bg(t.raised).text_color(t.foreground)
      .children(choices.map(([key, label]) => h_flex().id(`${id}-${key}`).flex_none().h(24).px(8).gap(8).items_center().rounded(4).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => pick(key, cx))
        .child(mark(t, key === value))
        .child(div().flex_1().min_w(0).truncate().child(label))))));
}

/** A button. While it is `busy`, its label says what is happening. It takes a click only when it isn't, and there is something to do on one. */
export function button(t, id, label, busy, click) {
  const it = control(t, id).px(10).gap(6).font_medium();
  if (busy) return it.text_color(t.muted).child(mark(t, true)).child(label);
  if (click === undefined) return it.opacity(WAITING).child(label);
  return it.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => click(cx)).child(label);
}
