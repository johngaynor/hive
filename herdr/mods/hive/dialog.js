// What the dialogs of the layout hive-v3 share that a click on a row of the tile
// Needs you opens, ask-dialog.js, stuck-dialog.js and stands-dialog.js: the frame,
// the head with ×, the card's steps, a fact about it, and the buttons. The ids of
// each start with the `id` of the dialog, `ask`, `stuck` or `stands`.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { COLORS, stepBars, stepsTip } from "./card-look.js";

/** The dialog with this `id`, with its head: the light, status, name and title of `card`, or none of them when it is null, and ×, which `close`s it. Under that are the bars and the names of the card's steps, when it has any. */
export function dialogOf(t, id, card, close) {
  const color = card === null ? t.muted : t[COLORS[card.status]];
  return v_flex().id(id).size_full().px(16).py(14).gap(9).bg(t.chrome).text_size(12).text_color(t.foreground)
    .child(h_flex().flex_none().w_full().gap(9).items_center()
      .children(card === null ? [div().flex_1()] : [
        div().id(`${id}-light`).flex_none().size(7).rounded_full().bg(color),
        div().flex_none().text_size(11).font_semibold().text_color(color).child(card.status),
        div().id(`${id}-name`).flex_none().max_w(160).truncate().text_size(14).font_semibold().tooltip(card.id ?? card.name).child(card.id ?? card.name),
        div().id(`${id}-title`).flex_1().min_w(0).truncate().text_size(14).tooltip(card.title).child(card.title),
      ])
      .child(div().id(`${id}-close`).flex_none().px(4).text_size(16).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Close").on_click(close).child("×")))
    .when(card !== null && card.steps.length > 0, (el) => el.child(h_flex().flex_none().w_full().gap(10).items_center().text_size(11)
      .child(h_flex().id(`${id}-steps`).flex_none().gap(3).items_center().tooltip(stepsTip(card.steps, card.at)).children(stepBars(t, card.steps, card.at, color)))
      .child(div().flex_1().min_w(0).text_color(t.muted).child(card.steps.join(" · ")))));
}

/** One line on the card: the name of what it says, and that, as a text or as an element. */
export function fact(t, name, text) {
  return h_flex().flex_none().h(19).gap(8).items_center().text_size(11)
    .child(div().flex_none().w(74).text_color(t.muted).child(name)).child(div().flex_1().min_w(0).truncate().child(text));
}

/** The step that a card is on, as `fact` says it. */
export function onStep(t, { steps, at }) {
  return fact(t, "On step", `${steps[at]}, ${at + 1} of ${steps.length}`);
}

/** The row at the foot of a dialog, with the buttons at its `left` and its `right`, or nothing when there are none. */
export function buttonsRow(t, left, right) {
  return left.length + right.length === 0 ? [] : [h_flex().flex_none().w_full().gap(8).pt(9).items_center().border_t(1).border_color(t.border)
    .children(left).child(div().flex_1()).children(right)];
}

/** The design system's large Button. The one that is `first` of its group stands out, and one with no `click` waits. `hover` is see-through, so the fill is under the button, which it then lightens. */
export function button(t, id, label, tip, click, first = false) {
  const box = h_flex().id(id).flex_none().h(32).px(12).items_center().rounded(6).border_1().text_size(13).font_medium()
    .border_color(first ? t.solid : t.input).text_color(first ? t.solid_foreground : t.foreground).child(label);
  return div().flex_none().rounded(6).bg(first ? t.solid : t.raised).child(click === undefined
    ? box.opacity(0.6)
    : box.cursor_pointer().tooltip(tip).hover((s) => s.bg(t.hover)).on_click(click));
}

/** Whether `link`, which can be missing, is a web page. A card's links come from its run, and anything else could open an app. */
export const isWebPage = (link) => /^https?:\/\//.test(link ?? "");

/** The button that opens `link` in the browser, or nothing when it is no web page. */
export function linkButton(t, id, label, tip, link, first = false) {
  return isWebPage(link) ? [button(t, id, label, tip, (_event, cx) => cx.open_url(link), first)] : [];
}

/** The same for the card's issue, which says `linear` when it is one of Linear's. */
export function issueButton(t, id, linear, issue) {
  return linkButton(t, id, /^https:\/\/linear\.app\//.test(issue ?? "") ? linear : "Open issue", "Open its issue in the browser", issue);
}
