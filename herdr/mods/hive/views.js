// The row of tabs over the right side, which switches between the Dashboard, the
// Routines tab, the Services tab, the Machines tab and the
// Factories tab, which factories.js draws. The Machines tab
// counts what needs doing on all the machines, as machines.js works it out. The Routines tab
// has no count, since no routine needs anything from you. The row looks like the row of
// chats, which chat.js draws. Near its end are the buttons Vibe, Work and V2,
// which switch the layout as the settings' Layout choice does, the one that is on
// lit. They are in the row of every layout, so that you can always get back.
// At its end are four icons: the report shows the Tests view,
// which runs.js draws, the next one shows your terminals, the bee shows the pixel hive,
// and the gear opens the settings, which settings.js draws.
//
// The layout has it above the stack with the eight, so it is there in all of
// them. It reads which one shows from the layout each time it is drawn, since a
// click elsewhere can change that too.
//
// The layout hive-v2 has it bare, across the whole window, over a stack of only
// six tabs: the five, and Settings after them, which shows the settings as a page
// that fills the stack, as settings.js draws them. It has the layout buttons, with
// V2 lit, and the gear, and none of the other icons, and there the gear shows the
// Settings tab, in place of the dialog. A view that its stack doesn't have, such
// as the terminals or the pixel hive, is asked for there by nothing. The Vibe or
// Work choice doesn't change that row. The layout hive has no Settings tab, and
// its gear opens the dialog.
//
// In the Work layout, the row has one tab, Terminal, the layout buttons, and the gear, and the
// terminals are the only view: nothing shows another while Work is on.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run } from "herdr";
import { needing } from "./answers.js";
import { find, tabBox } from "./chat.js";
import { CHOICES, isWork, layoutOn, switchLayout } from "./layout.js";
import { seen, sent, verdict } from "./seen.js";
import { openSettings } from "./settings.js";

const STACK = "right-body";
/** The part of the stack of each view with a tab, and what the tab says. The Services tab is `services-tab`, since `services` is the sidebar's section. The Tests view is `runs`, since `tests` is the sidebar's section too, the terminals are `work` and the pixel hive is `pixel`, which have an icon each. */
const VIEWS = { dashboard: "Dashboard", routines: "Routines", "services-tab": "Services", machines: "Machines", factories: "Factories" };
/** The part of hive-v2's stack that is the Settings tab, which only that row has. Its tab is `view-settings-tab`, since the gear is `view-settings`. */
const SETTINGS = "settings";

/** The part of the stack that shows. */
export const shown = () => find(layout(), STACK)?.active;

/** How often a view was asked for, so that one can tell that it was opened again. */
export let asked = 0;

/** Has the stack show `view`, unless it lists its children and that is none of them, as in hive-v2. In Work, only the terminals show, so it asks for no other view, except in a stack that has no terminals, as in hive-v2, where Work changes nothing. */
export function show(view) {
  const stack = find(layout(), STACK);
  const listed = stack?.children?.length > 0;
  if (view !== "work" && isWork() && !(listed && !stack.children.some(({ id }) => id === "work"))) return;
  asked += 1;
  const lacks = listed && !stack.children.some(({ id }) => id === view);
  if (shown() !== view && !lacks) run("layout.select", { stack: STACK, child: view });
}

export class ViewsHead {
  /** `bare` is whether the row has only the layout buttons and the gear at its end, as in hive-v2. */
  constructor({ bare = false } = {}) {
    this.bare = bare;
  }

  draw(t) {
    const on = layoutOn();
    if (isWork() && !this.bare) return workHead(t, on);
    const answered = new Set(Object.keys(sent()));
    const { cards = [], watch } = seen();
    return head(t, shown(), needing(cards, answered, watch?.needs).count, verdict(), on, this.bare);
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: each view shown, the Machines tab at each level, and the bare row of hive-v2, with V2 lit, also with its Settings tab shown. They are few, since the check stops a drawing that takes too long. */
export function samples(t) {
  const none = { count: 0, level: "pending" };
  const states = [...Object.keys(VIEWS).map((view, i) => [view, i, none, false]), ["runs", 0, none, false], ["work", 0, { count: 1, level: "warning" }, false], ["pixel", 0, { count: 3, level: "critical" }, false], ["machines", 2, { count: 1, level: "warning" }, true], [SETTINGS, 0, none, true]];
  return [...states.map(([view, waiting, machines, bare]) => div().id(`views-sample-${view}${bare ? "-bare" : ""}`).h(40).flex_none().child(head(t, view, waiting, machines, bare ? "v2" : "vibe", bare))), div().id("views-sample-work-layout").h(40).flex_none().child(workHead(t, "work"))];
}

/** The row in the Work layout: one tab, Terminal, which always shows, the layout buttons, with `on` lit, and the gear. */
function workHead(t, on) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .child(tabBox(t, "view-terminal", true).on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => show("work")).child("Terminal"))
    .child(div().flex_1())
    .child(h_flex().flex_none().gap(4).child(layoutButtons(t, on)).child(icon(t, "view-settings", "cog", "Settings", false, openSettings)));
}

/** `waiting` is how many questions, other cards, machines and main folders need you, less the cards whose answer or resume is on its way, which the Dashboard's tab says. `machines` is how all the machines stand, which the Machines tab says as its count. `on` is the layout on, whose button is lit. `bare` leaves out the icons of the Tests view, the terminals and the pixel hive, adds the Settings tab, and has the gear show that tab in place of opening the dialog. */
function head(t, view, waiting, machines, on, bare = false) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .children(Object.keys(VIEWS).map((each) => tab(t, each, each === view, each === "dashboard" ? { count: waiting, color: t.blocked } : each === "machines" ? { count: machines.count, color: machines.level === "critical" ? t.ansi1 : t.blocked } : { count: 0 })))
    .when(bare, (el) => el.child(tabBox(t, "view-settings-tab", view === SETTINGS).on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => show(SETTINGS)).child("Settings")))
    .child(div().flex_1())
    .child(h_flex().flex_none().gap(4)
      .child(layoutButtons(t, on))
      .when(!bare, (el) => el
        .child(icon(t, "view-runs", "report", "Tests", view === "runs", () => show("runs")))
        .child(icon(t, "view-work", "terminal", "Terminals", view === "work", () => show("work")))
        .child(icon(t, "view-pixel", "bee", "Hive", view === "pixel", () => show("pixel"))))
      .child(icon(t, "view-settings", "cog", "Settings", false, bare ? () => show(SETTINGS) : openSettings)));
}

/** The buttons Vibe, Work and V2, one for each layout, before the icons at the end of the row. The one that is `on` is lit, as an icon is while its view shows, and a click on another switches to it at once, as the settings' Layout choice does. A click on the lit one does nothing. */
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
