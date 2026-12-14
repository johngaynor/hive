// The row of tabs over the right side, which switches between your terminals and
// the pixel hive. It looks like the row of chats, which chat.js draws.
//
// The layout has it above the stack with the two, so it is there in both views.
// It reads which one shows from the layout each time it is drawn, since a click
// elsewhere can change that too.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { tabBox } from "./chat.js";
import { closePixel, isOpen, openPixel } from "./pixel.js";

export class ViewsHead {
  draw(t) {
    return head(t, isOpen());
  }
}

/** What `herdr-app check` draws, so that a mistake in either state fails it. */
export function samples(t) {
  return [false, true].map((open) => div().id(`views-sample-${open}`).h(40).flex_none().child(head(t, open)));
}

function head(t, open) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .child(tab(t, "Terminals", !open, closePixel))
    .child(tab(t, "Hive", open, openPixel));
}

/** The row also drags the window, so a press on a tab is kept from it. */
function tab(t, name, shows, click) {
  return tabBox(t, `view-${name}`, shows)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => click()).child(name);
}
