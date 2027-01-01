// The boxes that several parts of the panel share: a pill, the head of a section with
// its pills and its search box, and the panel that holds a group of rows.
import { div } from "gpui-kit";
import { Input, h_flex, v_flex } from "gpui-base";

/** A pill of a head. The one whose list shows is filled, with its count at its end. With no `click`, a click on it does nothing. A count of 0 shows only with `zero`, and `light` is drawn before the word when there is one. Two pills that can have the same name each need an `id`. */
export function pill(t, name, shows, count, click, { zero = false, light = null, id = `tab-${name}` } = {}) {
  return h_flex().id(id).flex_none().px(10).py(3).gap(6).items_center().rounded(6)
    .when(shows, (el) => el.bg(t.foreground).text_color(t.background))
    .when(!shows, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
    .when(click !== undefined, (el) => el.cursor_pointer().on_click((_event, cx) => click(cx)))
    .when(light !== null, (el) => el.child(light))
    .child(div().font_semibold().child(name))
    .when(count > 0 || zero, (el) => el.child(div().opacity(0.7).child(String(count))));
}

/** The head of the section of issues-section.js: its `pills`, and its search box, `box`, with `search` in it, which Escape and × `clear`. The ids of the box and its × start with `id`. */
export function head(t, id, pills, box, search, clear) {
  return h_flex().h(40).flex_none().pl(12).pr(12).gap(10).items_center().border_b(1).border_color(t.border).text_size(12)
    .children(pills)
    .child(h_flex().id(`${id}-search`).flex_1().min_w(0).h(26).pr(3).gap(2).items_center().rounded(6).border_1().border_color(t.border)
      .on_key_down((event, cx) => {
        if (event.key !== "escape" || search === "") return;
        cx.stop_propagation();
        clear(cx);
      })
      .child(Input.new(box).flex_1().min_w(0).h(24).px(8).text_size(12).text_color(t.foreground))
      .when(search !== "", (el) => el.child(div().id(`${id}-clear`).flex_none().px(5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip("Clear the search").on_click((_event, cx) => clear(cx)).child("×"))));
}

/** The box round a group of rows, such as the repos of the tile Space or the routines that ended. */
export const panel = (t, id) => v_flex().id(id).flex_none().w_full().p(14).gap(10).rounded(8).border_1().border_color(t.border).bg(t.chrome);
