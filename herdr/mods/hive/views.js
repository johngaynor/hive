// The row of tabs over the right side, which switches between the Dashboard, the
// All spaces tab, which all-spaces.js draws, the
// Routines tab, the Services tab, the Machines tab, the Rented tab, which
// rented.js draws, and the Factories tab, which factories.js draws. The Machines tab
// counts what needs doing on all the machines, as machines.js works it out. The Routines tab
// has no count, since no routine needs anything from you, and nor have All spaces and Rented, which only show. The row looks like the row of
// chats, which chat.js draws. Near its end are the buttons Vibe, Work and V2,
// which switch the layout, as layout.js does it, the one that is on lit. They are in the row of every layout, so that you can always get back.
// At its end are four icons: the report shows the Tests view,
// which runs.js draws, the next one shows your terminals, the bee shows the pixel hive,
// and the gear opens the settings, which settings.js draws.
//
// The layout has it above the stack with the ten, so it is there in all of
// them. It reads which one shows from the layout each time it is drawn, since a
// click elsewhere can change that too.
//
// In the Work layout, the row has one tab, Terminal, the layout buttons, and the gear, and the
// terminals are the only view: nothing shows another while Work is on. The layout
// hive-v2, whose body is Work's, has the row as Work does, with V2 lit, whichever
// of Vibe or Work is kept, and the terminals are the only view there too.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run } from "herdr";
import { needing } from "./answers.js";
import { find, tabBox } from "./chat.js";
import { CHOICES, isWorkBody, layoutOn, switchLayout } from "./layout.js";
import { seen, sent, verdict } from "./seen.js";
import { openSettings } from "./settings.js";

const STACK = "right-body";
/** The part of the stack of each view with a tab, and what the tab says. The Services tab is `services-tab`, since `services` is the sidebar's section. The Tests view is `runs`, since `tests` is the sidebar's section too, the terminals are `work` and the pixel hive is `pixel`, which have an icon each. */
const VIEWS = { dashboard: "Dashboard", "all-spaces": "All spaces", routines: "Routines", "services-tab": "Services", machines: "Machines", rented: "Rented", factories: "Factories" };

/** The part of the stack that shows. */
export const shown = () => find(layout(), STACK)?.active;

/** How often a view was asked for, so that one can tell that it was opened again. */
export let asked = 0;

/** Has the stack show `view`. In Work and in V2, only the terminals show, so it asks for no other view. */
export function show(view) {
  if (view !== "work" && isWorkBody()) return;
  asked += 1;
  if (shown() !== view) run("layout.select", { stack: STACK, child: view });
}

export class ViewsHead {
  draw(t) {
    const on = layoutOn();
    if (isWorkBody()) return workHead(t, on);
    const answered = new Set(Object.keys(sent()));
    const { cards = [], watch } = seen();
    return head(t, shown(), needing(cards, answered, watch?.needs).count, verdict(), on);
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: each view shown, the Machines tab at each level, and the row of Work and of hive-v2, with each lit. They are few, since the check stops a drawing that takes too long. */
export function samples(t) {
  const none = { count: 0, level: "pending" };
  const states = [...Object.keys(VIEWS).map((view, i) => [view, i, none]), ["runs", 0, none], ["work", 0, { count: 1, level: "warning" }], ["pixel", 0, { count: 3, level: "critical" }]];
  return [...states.map(([view, waiting, machines]) => div().id(`views-sample-${view}`).h(40).flex_none().child(head(t, view, waiting, machines, "vibe"))), ...["work", "v2"].map((on) => div().id(`views-sample-${on}-layout`).h(40).flex_none().child(workHead(t, on)))];
}

/** The row in the Work layout and in hive-v2: one tab, Terminal, which always shows, the layout buttons, with `on` lit, and the gear. */
function workHead(t, on) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .child(tabBox(t, "view-terminal", true).on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => show("work")).child("Terminal"))
    .child(div().flex_1())
    .child(h_flex().flex_none().gap(4).child(layoutButtons(t, on)).child(icon(t, "view-settings", "cog", "Settings", false, openSettings)));
}

/** `waiting` is how many questions, other cards, machines and main folders need you, less the cards whose answer or resume is on its way, which the Dashboard's tab says. `machines` is how all the machines stand, which the Machines tab says as its count. `on` is the layout on, whose button is lit. */
function head(t, view, waiting, machines, on) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .children(Object.keys(VIEWS).map((each) => tab(t, each, each === view, each === "dashboard" ? { count: waiting, color: t.blocked } : each === "machines" ? { count: machines.count, color: machines.level === "critical" ? t.ansi1 : t.blocked } : { count: 0 })))
    .child(div().flex_1())
    .child(h_flex().flex_none().gap(4)
      .child(layoutButtons(t, on))
      .child(icon(t, "view-runs", "report", "Tests", view === "runs", () => show("runs")))
      .child(icon(t, "view-work", "terminal", "Terminals", view === "work", () => show("work")))
      .child(icon(t, "view-pixel", "bee", "Hive", view === "pixel", () => show("pixel")))
      .child(icon(t, "view-settings", "cog", "Settings", false, openSettings)));
}

/** The buttons Vibe, Work and V2, one for each layout, before the icons at the end of the row. The one that is `on` is lit, as an icon is while its view shows, and a click on another switches to it at once. A click on the lit one does nothing. */
function layoutButtons(t, on) {
  return h_flex().flex_none().gap(4).children(Object.entries(CHOICES).map(([name, label]) => {
    const lit = name === on;
    return h_flex().id(`view-layout-${name}`).flex_none().h(24).px(8).items_center().justify_center().rounded(6).text_color(lit ? t.foreground : t.muted).cursor_pointer()
      .when(lit, (el) => el.bg(t.selected)).when(!lit, (el) => el.hover((s) => s.text_color(t.foreground).bg(t.hover))).tooltip(label)
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => switchLayout(name))
      .child(label);
  }));
}

/** An icon at the end of the row, which is `file` with .svg after it. It is `lit` while what it shows does. A press on it is kept from the row, as on a tab. */
function icon(t, id, file, tip, lit, click) {
  return h_flex().id(id).flex_none().size(24).items_center().justify_center().rounded(6).text_color(lit ? t.foreground : t.muted).cursor_pointer()
    .when(lit, (el) => el.bg(t.selected)).when(!lit, (el) => el.hover((s) => s.text_color(t.foreground).bg(t.hover))).tooltip(tip)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(click).child(svg(`mods/hive/${file}.svg`).size(15));
}

/** The row also drags the window, so a press on a tab is kept from it. */
function tab(t, view, shows, { count, color }) {
  return tabBox(t, `view-${view}`, shows).gap(6)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => show(view)).child(VIEWS[view])
    .when(count > 0, (el) => el.child(div().text_color(color).child(String(count))));
}
