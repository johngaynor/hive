// The row of tabs over the right side, which switches between your terminals, the
// Dashboard and the pixel hive. It looks like the row of chats, which chat.js
// draws. The gear at its end opens the settings, which settings.js draws.
//
// The layout has it above the stack with the three, so it is there in all of
// them. It reads which one shows from the layout each time it is drawn, since a
// click elsewhere can change that too.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run } from "herdr";
import { needing } from "./answers.js";
import { find, tabBox } from "./chat.js";
import { seen, sent } from "./seen.js";
import { openSettings } from "./settings.js";

const STACK = "right-body";
/** Each view's part of the stack, and what its tab says. */
const VIEWS = { work: "Terminals", dashboard: "Dashboard", pixel: "Hive" };

/** The part of the stack that shows. */
export const shown = () => find(layout(), STACK)?.active;

/** How often a view was asked for, so that one can tell that it was opened again. */
export let asked = 0;

export function show(view) {
  asked += 1;
  if (shown() !== view) run("layout.select", { stack: STACK, child: view });
}

export class ViewsHead {
  draw(t) {
    const answered = new Set(Object.keys(sent()));
    return head(t, shown(), needing(seen().cards ?? [], answered).count);
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
export function samples(t) {
  return Object.keys(VIEWS).map((view, i) => div().id(`views-sample-${view}`).h(40).flex_none().child(head(t, view, i)));
}

/** `waiting` is how many questions and other cards need you, less those whose answer or resume is on its way, which the Dashboard's tab says. */
function head(t, view, waiting) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .children(Object.keys(VIEWS).map((each) => tab(t, each, each === view, each === "dashboard" ? waiting : 0)))
    .child(div().flex_1())
    .child(h_flex().id("view-settings").flex_none().size(24).items_center().justify_center().rounded(6).text_color(t.muted).cursor_pointer()
      .hover((s) => s.text_color(t.foreground).bg(t.hover)).tooltip("Settings")
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(openSettings).child(svg("mods/hive/cog.svg").size(15)));
}

/** The row also drags the window, so a press on a tab is kept from it. */
function tab(t, view, shows, count) {
  return tabBox(t, `view-${view}`, shows).gap(6)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => show(view)).child(VIEWS[view])
    .when(count > 0, (el) => el.child(div().text_color(t.blocked).child(String(count))));
}
