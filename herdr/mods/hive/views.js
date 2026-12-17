// The row of tabs over the right side, which switches between your terminals, the
// Dashboard, the Watch tab, the Dispatcher tab, the pixel hive, the Tests tab and the Machines tab. That last one counts what needs
// doing on all the machines, as machines.js works it out. It looks like the row of chats, which chat.js
// draws. The gear at its end opens the settings, which settings.js draws.
//
// The layout has it above the stack with the seven, so it is there in all of
// them. It reads which one shows from the layout each time it is drawn, since a
// click elsewhere can change that too.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run } from "herdr";
import { needing } from "./answers.js";
import { find, tabBox } from "./chat.js";
import { seen, sent, verdict } from "./seen.js";
import { openSettings } from "./settings.js";

const STACK = "right-body";
/** Each view's part of the stack, and what its tab says. The Watch tab is `watches`, the Dispatcher tab `dispatchers` and the Tests tab `runs`, since `watch`, `dispatcher` and `tests` are the sidebar's sections. */
const VIEWS = { work: "Terminals", dashboard: "Dashboard", watches: "Watch", dispatchers: "Dispatcher", pixel: "Hive", runs: "Tests", machines: "Machines" };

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
    const { cards = [], watch } = seen();
    return head(t, shown(), needing(cards, answered, watch?.needs).count, verdict());
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: each view shown, and the Machines tab at each level. */
export function samples(t) {
  const none = { count: 0, level: "pending" };
  return [
    ...Object.keys(VIEWS).map((view, i) => div().id(`views-sample-${view}`).h(40).flex_none().child(head(t, view, i, none))),
    ...[{ count: 1, level: "warning" }, { count: 3, level: "critical" }].map((machines) => div().id(`views-sample-machines-${machines.level}`).h(40).flex_none().child(head(t, "work", 0, machines))),
  ];
}

/** `waiting` is how many questions, other cards, machines and main folders need you, less the cards whose answer or resume is on its way, which the Dashboard's tab says. `machines` is how all the machines stand, which the Machines tab says as its count. */
function head(t, view, waiting, machines) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .children(Object.keys(VIEWS).map((each) => tab(t, each, each === view, each === "dashboard" ? { count: waiting, color: t.blocked } : each === "machines" ? { count: machines.count, color: machines.level === "critical" ? t.ansi1 : t.blocked } : { count: 0 })))
    .child(div().flex_1())
    .child(h_flex().id("view-settings").flex_none().size(24).items_center().justify_center().rounded(6).text_color(t.muted).cursor_pointer()
      .hover((s) => s.text_color(t.foreground).bg(t.hover)).tooltip("Settings")
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(openSettings).child(svg("mods/hive/cog.svg").size(15)));
}

/** The row also drags the window, so a press on a tab is kept from it. */
function tab(t, view, shows, { count, color }) {
  return tabBox(t, `view-${view}`, shows).gap(6)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => show(view)).child(VIEWS[view])
    .when(count > 0, (el) => el.child(div().text_color(color).child(String(count))));
}
