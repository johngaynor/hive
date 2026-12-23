// The row of tabs over the right side, which switches between the Dashboard, the
// Space tab, which space.js draws, and the Rented tab, which
// rented.js draws. Those three are words. Space and Rented have no count, since nothing in them waits for you. The All spaces view, which
// all-spaces.js draws, is a part of the stack too, but has no tab or icon here. The row looks like the row of
// chats, which chat.js draws. Near its end are the buttons Vibe and V3,
// which switch the layout, as layout.js does it, the one that is on lit. They are in the row of every layout, so that you can always get back.
// At its end are six icons, in this order: the two arrows show the Routines tab, the computer
// the Machines tab, the factory the Factories tab, which factories.js draws,
// the next one shows your terminals, the bee shows the pixel hive,
// and the gear opens the settings, which settings.js draws. Right after the Machines icon stands the
// count of what needs doing on all the machines, as machines.js works it out. The Routines icon
// has no count, since no routine needs anything from you.
//
// The right side is narrow in Vibe, between Chat and the Agents panel. When the row
// doesn't fit, the words give up their room first, and scroll sideways in what the
// buttons and the icons leave. Where even those don't fit, the end of the row, with the
// gear, is cut off.
//
// The layout has it above the stack with the nine, so it is there in all of
// them. It reads which one shows from the layout each time it is drawn, since a
// click elsewhere can change that too.
//
// The layout hive-v3 has none of these views, but two of its own, Overview and Compute, as v3-view.js
// has them. Its row, which is over the whole window, has at the left the word hive with the
// version of hive beside it, the space selector, which space-menu.js draws, and a switch
// between those two, and at the right the layout buttons, with V3 lit, and the gear. Before
// the version is first read, and when a look can't read it, only the word is there, until a
// look can.
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run } from "herdr";
import { needing } from "./answers.js";
import { find, tabBox } from "./chat.js";
import { CHOICES, isV3, layoutOn, switchLayout } from "./layout.js";
import { seen, sent, verdict } from "./seen.js";
import { openSettings } from "./settings.js";
import { activeName, spaceSelector } from "./space-menu.js";
import { V3_VIEWS, applyV3View, pickV3View, v3View } from "./v3-view.js";
import { WORD, pixelsOf, versionBeside } from "./wordmark.js";

const STACK = "right-body";
/** How wide the word hive is in the row of hive-v3. */
const LOGO = 54;
/** The part of the stack of each view whose tab is a word, and that word. The All spaces view, `all-spaces`, has neither a word nor an icon. The others have an icon each: `routines`, `machines`, `factories`, the terminals, which are `work`, and the pixel hive, which is `pixel`. */
const VIEWS = { dashboard: "Dashboard", space: "Space", rented: "Rented" };

/** The part of the stack that shows. */
export const shown = () => find(layout(), STACK)?.active;

/** How often a view was asked for, so that one can tell that it was opened again. */
export let asked = 0;

/** Has the stack show `view`. V3 has none of these views, so it asks for none there. */
export function show(view) {
  if (isV3()) return;
  asked += 1;
  if (shown() !== view) run("layout.select", { stack: STACK, child: view });
}

export class ViewsHead {
  draw(t) {
    const on = layoutOn();
    if (on === "v3") {
      applyV3View();
      return bareHead(t, on, seen().version, activeName(), v3View());
    }
    const answered = new Set(Object.keys(sent()));
    const { cards = [], watch } = seen();
    return head(t, shown(), needing(cards, answered, watch?.needs).count, verdict(), on);
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: each view shown, the Machines count at each level, also while its icon is lit, and the row of hive-v3 with a space, with one whose name is too long for the selector, and with none active, with each of its views shown, and with a version and with none. They are few, since the check stops a drawing that takes too long. */
export function samples(t) {
  const none = { count: 0, level: "pending" };
  const states = [...Object.keys(VIEWS).map((view, i) => [view, i, none]), ["routines", 0, none], ["machines", 0, { count: 2, level: "warning" }], ["factories", 0, none], ["work", 0, { count: 1, level: "warning" }], ["pixel", 0, { count: 3, level: "critical" }]];
  const v3 = [["10.23.456789", "api", "overview"], [null, "a-space-with-a-name-that-is-too-long-for-the-selector", "compute"], [null, null, "overview"]];
  return [
    ...states.map(([view, waiting, machines]) => div().id(`views-sample-${view}`).h(40).flex_none().child(head(t, view, waiting, machines, "vibe"))),
    ...v3.map(([version, space, view], i) => div().id(`views-sample-v3-layout-${i}`).h(40).flex_none().child(bareHead(t, "v3", version, space, view))),
  ];
}

/** The row of hive-v3: the word hive, with `version` beside it when there is one to draw, the space selector, with `space` as the active space's name, or null, and the switch, with `view` lit, and at its end the layout buttons, with `on` lit, and the gear. */
function bareHead(t, on, version, space, view) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .child(logo(version))
    .child(spaceSelector(t, space))
    .child(viewSwitch(t, view))
    .child(div().flex_1())
    .child(h_flex().flex_none().gap(4).child(layoutButtons(t, on)).child(icon(t, "view-settings", "cog", "Settings", false, openSettings)));
}

/** The word hive and, right of it, the version, as pixels. The version's box is as high as the word, and its digits stand at the bottom of it. With no version that `pixelsOf` can draw, there is only the word. */
function logo(version) {
  const height = LOGO * WORD.height / WORD.width;
  const pixels = pixelsOf(version);
  const word = h_flex().id("v3-logo").flex_none().gap(6).child(image("mods/hive/hive.svg").w(LOGO).h(height));
  if (pixels === null) return word;
  const { width, rectangles } = versionBeside(pixels, height);
  return word.child(div().id("v3-version").relative().flex_none().w(width).h(height)
    .children(rectangles.map((r) => div().absolute().left(r.left).top(r.top).w(r.width).h(r.height).bg(r.color))));
}

/** The switch between the views of hive-v3, which looks like the design system's Toggle: a side for each in one frame, the one that shows lit. A click on the lit one does nothing. */
function viewSwitch(t, view) {
  return h_flex().id("v3-switch").flex_none().h(32).p(2).gap(2).items_center().rounded(6).border_1().border_color(t.border).bg(t.chrome)
    .children(Object.entries(V3_VIEWS).map(([name, label]) => {
      const lit = name === view;
      return h_flex().id(`v3-view-${name}`).flex_none().h(26).px(12).items_center().rounded(4).font_semibold().text_color(lit ? t.foreground : t.muted)
        .when(lit, (el) => el.bg(t.selected)).when(!lit, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => pickV3View(name))
        .child(label);
    }));
}

/** `waiting` is how many questions, other cards, machines and main folders need you, less the cards whose answer or resume is on its way, which the Dashboard's tab says. `machines` is how all the machines stand, whose count stands right after the Machines icon. `on` is the layout on, whose button is lit. */
function head(t, view, waiting, machines, on) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .child(h_flex().id("view-tabs").min_w(0).h_full().gap(16).items_center().overflow_x_scroll()
      .children(Object.keys(VIEWS).map((each) => tab(t, each, each === view, { count: each === "dashboard" ? waiting : 0, color: t.blocked }))))
    .child(div().flex_1())
    .child(h_flex().flex_none().gap(4)
      .child(layoutButtons(t, on))
      .child(icon(t, "view-routines", "cycle", "Routines", view === "routines", () => show("routines")))
      .child(icon(t, "view-machines", "machine", "Machines", view === "machines", () => show("machines"), { count: machines.count, color: machines.level === "critical" ? t.ansi1 : t.blocked }))
      .child(icon(t, "view-factories", "factory", "Factories", view === "factories", () => show("factories")))
      .child(icon(t, "view-work", "terminal", "Terminals", view === "work", () => show("work")))
      .child(icon(t, "view-pixel", "bee", "Hive", view === "pixel", () => show("pixel")))
      .child(icon(t, "view-settings", "cog", "Settings", false, openSettings)));
}

/** The buttons Vibe and V3, one for each layout, before the icons at the end of the row. The one that is `on` is lit, as an icon is while its view shows, and a click on another switches to it at once. A click on the lit one does nothing. */
function layoutButtons(t, on) {
  return h_flex().flex_none().gap(4).children(Object.entries(CHOICES).map(([name, label]) => {
    const lit = name === on;
    return h_flex().id(`view-layout-${name}`).flex_none().h(24).px(8).items_center().justify_center().rounded(6).text_color(lit ? t.foreground : t.muted).cursor_pointer()
      .when(lit, (el) => el.bg(t.selected)).when(!lit, (el) => el.hover((s) => s.text_color(t.foreground).bg(t.hover))).tooltip(label)
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => switchLayout(name))
      .child(label);
  }));
}

/** An icon at the end of the row, which is `file` with .svg after it. It is `lit` while what it shows does. A press on it is kept from the row, as on a tab. A `count` above 0 stands right after it, in the same box, so that a click on the number is one on the icon. */
function icon(t, id, file, tip, lit, click, { count, color } = { count: 0 }) {
  return h_flex().id(id).flex_none().h(24).items_center().justify_center().rounded(6).text_color(lit ? t.foreground : t.muted).cursor_pointer()
    .when(count === 0, (el) => el.w(24)).when(count > 0, (el) => el.px(4).gap(4))
    .when(lit, (el) => el.bg(t.selected)).when(!lit, (el) => el.hover((s) => s.text_color(t.foreground).bg(t.hover))).tooltip(tip)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(click).child(svg(`mods/hive/${file}.svg`).size(15))
    .when(count > 0, (el) => el.child(div().text_color(color).child(String(count))));
}

/** The row also drags the window, so a press on a tab is kept from it. */
function tab(t, view, shows, { count, color }) {
  return tabBox(t, `view-${view}`, shows).gap(6)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => show(view)).child(VIEWS[view])
    .when(count > 0, (el) => el.child(div().text_color(color).child(String(count))));
}
