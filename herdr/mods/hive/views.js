// The head row over the whole window. The switch in it picks one of the views Overview,
// Cards, Compute, Settings, Routines and Terminal, as v3-view.js has them. They are at the right,
// and the tile Needs you and Chat are at the left of every one, so the switch changes
// only the right side.
//
// At the left of the row is the word hive with the version of hive beside it, then the
// space selector, which space-menu.js draws, and the switch. Before
// the version is first read, and when a look can't read it, only the word is there, until a
// look can. After the switch, in the middle of what is left, are six counts: how many cards need you, as the tile Needs you has
// it, how many are working, how many machines are rented, in a pill with what they cost
// together for an hour, how many machines run tests out of those that can, as the tile
// Test runs has it, with how many runs wait, how much of the weekly limit is used, of the
// account that is picked in the settings, or else the first,
// and what all rented machines cost today.
// They are from what other parts read and share, so nothing is read for them here. One that
// isn't known is a dash. When the row doesn't fit, the counts are cut off from the right end,
// and the rest keeps its room.
import { div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { listed } from "./all-spaces.js";
import { dollars } from "./fleet.js";
import { rentedTotals } from "./head-rented.js";
import { MONO } from "./issues.js";
import { UNKNOWN, figureOf, needsOf } from "./needs.js";
import { workingCount } from "./pieces.js";
import { seen, sent } from "./seen.js";
import { chosenName, spaceSelector } from "./space-menu.js";
import { machines, waiting } from "./tests.js";
import { row as limitRow, shown as accountShown, usage } from "./usage.js";
import { V3_VIEWS, applyV3View, pickV3View, v3View } from "./v3-view.js";
import { WORD, pixelsOf, versionBeside } from "./wordmark.js";

/** How wide the word hive is in the row. */
const LOGO = 72;

export class ViewsHead {
  draw(t) {
    applyV3View();
    const counts = countsOf(t, { at: listed(), answers: sent(), rows: machines(), waits: waiting(), account: accountShown(usage() ?? []), rented: rentedTotals() });
    return head(t, seen().version, chosenName(), v3View(), counts);
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: the row with a space, with one whose name is too long for the selector, and with none active, with each of its views shown, with a version and with none, and with its counts known, not known, and with too little room for them. They are few, since the check stops a drawing that takes too long. */
export function samples(t) {
  const cards = ["Asking", "Stuck", "Working"].map((status, i) => ({ name: `card-${i}`, folder: `/code/card-${i}`, status, since: 0, asks: null, resume: null }));
  const known = { at: { repo: "/code/api", cards }, answers: {}, rows: ["busy", "idle", "off"].map((state) => ({ state })), waits: 1, account: { limits: { weekly: { used: 56, resets: "Mon 6am", resetsAt: Infinity } } }, rented: { count: 3, hour: 0.68, today: 4.2 } };
  const unknown = { at: {}, answers: {}, rows: [], waits: 0, account: undefined, rented: null };
  const rows = [["10.23.456789", "api", "overview", known, 1200], [null, "a-space-with-a-name-that-is-too-long-for-the-selector", "compute", known, 760], [null, null, "overview", unknown, 1200], [null, "api", "settings", known, 1200], [null, "api", "cards", known, 1200], [null, "api", "routines", known, 1200], [null, "api", "terminal", known, 1200]];
  return rows.map(([version, space, view, read, width], i) => div().id(`views-sample-${i}`).w(width).h(40).flex_none().child(head(t, version, space, view, countsOf(t, read))));
}

/**
 * The counts of the head row, in their order, each with its id, its figure and that one's colour, and its words. The one of the rented machines also has their price for an hour, and is drawn as a pill.
 * `at` is what the panel lists, as `listed` of all-spaces.js gives it, `answers` what was answered, as seen.js has it, `rows` the machines and `waits` how
 * many runs wait, as tests.js shares them, `account` the account picked in the settings, or else the first, undefined before the first read,
 * and `rented` what is rented, as head-rented.js shares it, or null when that isn't known.
 */
function countsOf(t, { at, answers, rows, waits, account, rented }) {
  const sum = (amount) => (typeof amount === "number" ? dollars(amount) : UNKNOWN);
  const needs = needsOf(at, answers);
  const having = (state) => rows.filter((row) => row.state === state).length;
  const busy = having("busy");
  const tests = rows.length === 0 // This computer is always one of them, so with none they aren't known.
    ? [UNKNOWN, "tests"]
    : [`${busy}/${busy + having("idle")}`, waits === 0 ? "tests" : `tests, ${waits} ${waits === 1 ? "waits" : "wait"}`];
  return [
    ["needs", needs.figure, t[needs.color], "need you"],
    ["working", figureOf(workingCount(at.cards ?? [], answers), needs.known), t.accent, "working"],
    ["rented", String(rented?.count ?? UNKNOWN), t.accent, "rented", `${sum(rented?.hour)}/h`],
    ["tests", tests[0], t.foreground, tests[1]],
    ["weekly", limitRow(t, "Weekly", account?.limits?.weekly).figure, t.foreground, "weekly"],
    ["today", sum(rented?.today), t.foreground, "rented today"],
  ];
}

/**
 * The row: the word hive, with `version` beside it when there is one to draw, the space selector, with `space` as what
 * chosenName gives, and the switch, with `view` lit, then `counts`, as countsOf gives them, in the middle of what is
 * left.
 * The space on both sides of the counts is only what is left over, so it goes first where the row is narrow. Then
 * the box of the counts shrinks, which starts at its left, so that those at its right end are cut off.
 */
function head(t, version, space, view, counts) {
  return h_flex().size_full().px(12).gap(16).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
    .child(logo(version))
    .child(spaceSelector(t, space))
    .child(viewSwitch(t, view))
    .child(div().flex_1())
    .child(h_flex().id("v3-counts").min_w(0).overflow_hidden().gap(16).items_center()
      .children(counts.map(([id, figure, color, words, price]) => h_flex().id(`v3-count-${id}`).flex_none().gap(5).items_center()
        .when(price !== undefined, (el) => el.h(22).px(8).rounded(6).border_1().border_dashed().border_color(color))
        .child(div().flex_none().font_family(MONO).text_size(15).line_height(1).font_semibold().text_color(color).child(figure))
        .child(div().flex_none().text_color(price === undefined ? t.muted : color).child(words))
        .when(price !== undefined, (el) => el.child(div().flex_none().font_family(MONO).text_color(t.foreground).child(price))))))
    .child(div().flex_1());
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

/** The switch between the views, which looks like the design system's Toggle: a side for each in one frame, the one that shows lit. A click on the lit one does nothing. */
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
