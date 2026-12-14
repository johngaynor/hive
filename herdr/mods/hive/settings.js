// The settings dialog, which the gear at the end of the row of tabs opens.
//
// It has no settings yet. Herdr shows it above everything, as this mod once
// more, and closes it on Esc or a click beside it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props } from "herdr";

const SIZE = { width: 520, height: 360 };

export function openSettings() {
  openOverlay({ mod: "hive", props: { part: "settings" }, kind: "dialog", ...SIZE });
}

export class Settings {
  draw(t) {
    return page(t, () => closeOverlay(props().overlay));
  }
}

/** What `herdr-app check` draws, so that a mistake here fails it. */
export function samples(t) {
  return [div().id("settings-sample").h(SIZE.height).flex_none().child(page(t, () => {}))];
}

function page(t, close) {
  return v_flex().size_full().bg(t.background).text_size(12)
    .child(h_flex().flex_none().h(40).px(16).items_center().justify_between().border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(13).text_color(t.foreground).child("Settings"))
      .child(div().id("settings-close").px(4).text_size(16).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Close").on_click(close).child("×")))
    .child(div().flex_1().min_h(0));
}
