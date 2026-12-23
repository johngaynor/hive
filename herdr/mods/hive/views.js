// The row of tabs over the right side, which switches between the Dashboard, the
// Space tab, which space.js draws, the
// Services tab and the Rented tab, which
// rented.js draws. Those four are words. Space and Rented have no count, since nothing in them waits for you. The All spaces view, which
// all-spaces.js draws, is a part of the stack too, but has no tab or icon here. The row looks like the row of
// chats, which chat.js draws. Near its end are the buttons Vibe and V3,
// which switch the layout, as layout.js does it, the one that is on lit. They are in the row of every layout, so that you can always get back.
// At its end are seven icons, in this order: the two arrows show the Routines tab, the computer
// the Machines tab, the factory the Factories tab, which factories.js draws, the report the Tests view,
// which runs.js draws, the next one shows your terminals, the bee shows the pixel hive,
// and the gear opens the settings, which settings.js draws. Right after the Machines icon stands the
// count of what needs doing on all the machines, as machines.js works it out. The Routines icon
// has no count, since no routine needs anything from you.
//
// The right side is narrow in Vibe, between Chat and the Agents panel. When the row
// doesn't fit, the words give up their room first, and scroll sideways in what the
// buttons and the icons leave. Where even those don't fit, the end of the row, with the
// gear, is cut off.
//
// The layout has it above the stack with the eleven, so it is there in all of
// them. It reads which one shows from the layout each time it is drawn, since a
// click elsewhere can change that too.
//
// The layout hive-v3 has none of the views, so its row, which is over the whole window, has no tabs, and
// nothing shows a view there. It has the layout buttons, with V3 lit, and the gear at its end, and four
// counts in its middle: how many cards need you, as the tile Needs you has it, how many are working, how
// many machines run tests out of those that can, as the tile Test runs has it, with how many runs wait,
// and how much of the weekly limit is used, as the bar's Usage widget has it. They are from what those
// parts read and share, so nothing is read for them here. One that isn't known is a dash. When the row
// doesn't fit, the counts are cut off from the right end, and the buttons keep their room.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run } from "herdr";
import { needing } from "./answers.js";
import { find, tabBox } from "./chat.js";
import { MONO } from "./issues.js";
import { CHOICES, isV3, layoutOn, switchLayout } from "./layout.js";
import { UNKNOWN, figureOf, needsOf } from "./needs.js";
import { workingCount } from "./pieces.js";
import { seen, sent, verdict } from "./seen.js";
import { openSettings } from "./settings.js";
import { machines, waiting } from "./tests.js";
import { row as limitRow, shown as accountShown, usage } from "./usage.js";

const STACK = "right-body";
/** The part of the stack of each view whose tab is a word, and that word. The Services tab is `services-tab`, since `services` is the sidebar's section. The All spaces view, `all-spaces`, has neither a word nor an icon. The others have an icon each: `routines`, `machines`, `factories`, the Tests view, which is `runs`, since `tests` is the sidebar's section too, the terminals, which are `work`, and the pixel hive, which is `pixel`. */
const VIEWS = { dashboard: "Dashboard", space: "Space", "services-tab": "Services", rented: "Rented" };

/** The part of the stack that shows. */
export const shown = () => find(layout(), STACK)?.active;

/** How often a view was asked for, so that one can tell that it was opened again. */
export let asked = 0;

/** Has the stack show `view`. V3 has no stack, so it asks for none there. */
export function show(view) {
  if (isV3()) return;
  asked += 1;
  if (shown() !== view) run("layout.select", { stack: STACK, child: view });
}

export class ViewsHead {
  draw(t) {
    const on = layoutOn();
    if (on === "v3") return bareHead(t, on, countsOf(t, { at: seen(), answers: sent(), rows: machines(), waits: waiting(), account: accountShown(usage() ?? []) }));
    const answered = new Set(Object.keys(sent()));
    const { cards = [], watch } = seen();
    return head(t, shown(), needing(cards, answered, watch?.needs).count, verdict(), on);
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: each view shown, the Machines count at each level, also while its icon is lit, and the row of hive-v3 with its counts known, not known, and with too little room for them. They are few, since the check stops a drawing that takes too long. */
export function samples(t) {
  const none = { count: 0, level: "pending" };
  const states = [...Object.keys(VIEWS).map((view, i) => [view, i, none]), ["routines", 0, none], ["machines", 0, { count: 2, level: "warning" }], ["factories", 0, none], ["runs", 0, none], ["work", 0, { count: 1, level: "warning" }], ["pixel", 0, { count: 3, level: "critical" }]];
  const cards = ["Asking", "Stuck", "Working"].map((status, i) => ({ name: `card-${i}`, folder: `/code/card-${i}`, status, since: 0, asks: null, resume: null }));
  const known = { at: { repo: "/code/api", cards }, answers: {}, rows: ["busy", "idle", "off"].map((state) => ({ state })), waits: 1, account: { limits: { weekly: { used: 56, resets: "Mon 6am", resetsAt: Infinity } } } };
  const unknown = { at: {}, answers: {}, rows: [], waits: 0, account: undefined };
  const v3 = [["known", known, 1200], ["unknown", unknown, 1200], ["narrow", known, 320]];
  return [
    ...states.map(([view, waiting, machines]) => div().id(`views-sample-${view}`).h(40).flex_none().child(head(t, view, waiting, machines, "vibe"))),
    ...v3.map(([name, read, width]) => div().id(`views-sample-v3-${name}`).w(width).h(40).flex_none().child(bareHead(t, "v3", countsOf(t, read)))),
  ];
}

/**
 * The counts of the head row of hive-v3, in their order, each with its id, its figure and that one's colour, and its words.
 * `at` is what the panel last read and `answers` what was answered, as seen.js has them, `rows` the machines and `waits` how
 * many runs wait, as tests.js shares them, and `account` the account that the Usage widget shows, undefined before the first read.
 */
function countsOf(t, { at, answers, rows, waits, account }) {
  const needs = needsOf(at, answers);
  const having = (state) => rows.filter((row) => row.state === state).length;
  const busy = having("busy");
  const tests = rows.length === 0 // This computer is always one of them, so with none they aren't known.
    ? [UNKNOWN, "tests"]
    : [`${busy}/${busy + having("idle")}`, waits === 0 ? "tests" : `tests, ${waits} ${waits === 1 ? "waits" : "wait"}`];
  return [
    ["needs", needs.figure, t[needs.color], "need you"],
    ["working", figureOf(workingCount(at.cards ?? [], answers), needs.known), t.accent, "working"],
    ["tests", tests[0], t.foreground, tests[1]],
    ["weekly", limitRow(t, "Weekly", account?.limits?.weekly).figure, t.foreground, "weekly"],
  ];
}

/**
 * The row of hive-v3: `counts`, as countsOf gives them, in its middle, and at its end the layout buttons, with `on` lit, and the gear.
 * The space on both sides of the counts is only what is left over, so it goes first where the row is narrow. Then
 * the box of the counts shrinks, which starts at its left, so that those at its right end are cut off.
 */
function bareHead(t, on, counts) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .child(div().flex_1())
    .child(h_flex().id("v3-counts").min_w(0).overflow_hidden().gap(16).items_center()
      .children(counts.map(([id, figure, color, words]) => h_flex().id(`v3-count-${id}`).flex_none().gap(5).items_center()
        .child(div().flex_none().font_family(MONO).text_size(15).line_height(1).font_semibold().text_color(color).child(figure))
        .child(div().flex_none().text_color(t.muted).child(words)))))
    .child(div().flex_1())
    .child(h_flex().flex_none().gap(4).child(layoutButtons(t, on)).child(icon(t, "view-settings", "cog", "Settings", false, openSettings)));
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
      .child(icon(t, "view-runs", "report", "Tests", view === "runs", () => show("runs")))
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
