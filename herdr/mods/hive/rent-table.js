// The table of the rent levels' figures in the section Rented machines of the settings,
// which settings.js has rent-figures.ts read and save. It has a row for each level that
// has a figure that can be set, so none for off, and a column for each figure.
//
// Each figure that rent-figures.ts lists can be set, and is in a box to type in, which
// settings.js makes with figureBoxes() and fills. The others are plain text. Under the
// table is what went wrong with the last figure that was to be saved, in red, such as
// why hive refused it.
//
// A figure that the user set is in the accent colour, with hive's default in its
// tooltip. That goes by what rent-figures.ts says is set, which is also so for one that
// was set to its default, and for an idle time from the older file rent-idle.
//
// The section is narrower than the table in most windows. So the figures are in a box
// that scrolls sideways, and the names of the levels are beside that, where they stay.
import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";

/** The levels, each with its name, in the order of their rows. */
const LEVELS = [["low", "Low"], ["moderate", "Moderate"], ["aggressive", "Aggressive"], ["max", "Max"]];
/** The figures, each by its name in rent-figures.ts with the head of its column. */
const FIGURES = [["most", "Most machines"], ["idle", "Idle for (min)"], ["wait", "Wait (min)"], ["burst", "Rent at once from (runs)"], ["spares", "Spares"]];
/** Those of them that are times, in minutes. */
const TIMES = ["idle", "wait"];
/** What a level has for a figure that can't be set there. Max rents all of its machines at once and holds them, so it has none for the others. */
const FIXED = { max: { idle: "never" } };

/** How wide the names of the levels are, how wide each column of figures and each box in it is, and how far apart they are, in pixels. */
const NAMES = 70;
const COLUMN = 60;
const APART = 8;
/** How high the heads are, which has room for three lines, how high each level's row is, and how high a box in it is. */
const HEAD = 40;
const ROW = 28;
const BOX = 24;
/** How far a box's text is from its border, at each side. It leaves room for never, the longest figure. */
const INSIDE = 6;

/** The figures before they are first read. `list` is what rent-figures.ts said, or null when there is none, and `say` is then what is said in place of the table. */
export const UNREAD_FIGURES = { list: null, say: { text: "Reading the figures of each level…", bad: false } };

/** The key of that figure of that level in what figureBoxes() gives, such as `low wait`. */
export const figureKey = (level, figure) => `${level} ${figure}`;

/** A box for each figure of each level, by its key, also for those that can't be set, whose box is never drawn. They can't be made while drawing. */
export const figureBoxes = () => Object.fromEntries(LEVELS.flatMap(([level]) => FIGURES.map(([figure]) => [figureKey(level, figure), InputState.new({ placeholder: "" })])));

/** What is typed for that figure, as the table would show it: with no spaces around it, and for a time with no `m` after it, which hive rent set takes and rent-figures.ts leaves out. */
export const asShown = (figure, typed) => (TIMES.includes(figure) ? typed.trim().replace(/m$/, "") : typed.trim());

/** The table, or what is said in its place. `list` and `say` are as in UNREAD_FIGURES, `busy` is whether a figure is being saved, which dims the boxes, `refusal` is what went wrong with the last one, or null, and `boxes` is what figureBoxes() gave. */
export function rentTable(t, { list, say, busy = false, refusal = null }, boxes) {
  if (list === null) return div().text_color(say.bad ? t.ansi1 : t.muted).child(say.text);
  // The columns are right in the box that scrolls, and not rows, since it scrolls as far as what is right in it reaches, and a row would only be as wide as the box.
  const table = h_flex().flex_none().w_full().items_start().gap(APART).text_size(12).text_color(t.foreground)
    .child(column(t, NAMES, "Level", LEVELS.map(([, name]) => cell().child(name))))
    .child(h_flex().id("settings-rent-figures").flex_1().min_w(0).items_start().gap(APART).overflow_x_scroll()
      .children(FIGURES.map(([figure, head]) => column(t, COLUMN, head, LEVELS.map(([level]) => figureCell(t, list, level, figure, busy, boxes))))));
  return v_flex().flex_none().w_full().gap(APART)
    .child(table)
    .when(refusal !== null, (el) => el.child(div().text_color(t.ansi1).child(refusal)));
}

/** A column of the table: its head, which wraps, over a cell for each level. */
const column = (t, wide, head, cells) => v_flex().flex_none().w(wide)
  .child(v_flex().flex_none().h(HEAD).justify_end().text_size(10).line_height(1.3).text_color(t.muted).child(head))
  .children(cells);

/** A cell with nothing in it. All are as high, so that a figure is beside its level's name. */
const cell = () => h_flex().flex_none().h(ROW).items_center();

/** A figure of a level, in its box, or as plain text, in line with that of the boxes, when it isn't in `list` and so can't be set. */
function figureCell(t, list, level, figure, busy, boxes) {
  const drawn = cell().id(`settings-rent-${level}-${figure}`);
  const one = list.find((one) => one.level === level && one.figure === figure);
  if (one === undefined) return drawn.pl(INSIDE + 1).text_color(t.foreground).child(FIXED[level]?.[figure] ?? "–");
  return drawn
    .when(one.isSet, (el) => el.tooltip(`The default is ${one.byDefault}${TIMES.includes(figure) ? " min" : ""}`))
    .child(h_flex().flex_none().w(COLUMN).h(BOX).items_center().rounded(6).border_1().border_color(t.border).opacity(busy ? 0.5 : 1)
      .child(Input.new(boxes[figureKey(level, figure)]).flex_1().min_w(0).h(BOX - 2).px(INSIDE).text_size(12).text_color(one.isSet ? t.accent : t.foreground)));
}

/** hive's defaults, as rent-figures.ts gives them, and the same with some that were set, for the samples. */
const DEFAULTS = [
  ["low", { wait: "10", idle: "1", burst: "never", most: "5", spares: "0" }],
  ["moderate", { wait: "5", idle: "1", burst: "5", most: "8", spares: "0" }],
  ["aggressive", { wait: "0", idle: "1", burst: "never", most: "32", spares: "1" }],
  ["max", { most: "32" }],
].flatMap(([level, its]) => Object.entries(its).map(([figure, value]) => ({ level, figure, value, byDefault: value, isSet: false })));
const SET = { "low wait": "3", "moderate burst": "never", "aggressive wait": "0", "aggressive spares": "2", "max most": "10" };
const SOME_SET = DEFAULTS.map((one) => {
  const value = SET[figureKey(one.level, one.figure)];
  return value === undefined ? one : { ...one, value, isSet: true };
});
const REFUSED = "hive rent set low wait takes a whole number of minutes from 0 to 60 with m, as in 3m.";
const UNUSABLE = "/Users/you/.hive/dispatcher/rent-figures.json can't be used, since it isn't JSON. Put it right, or remove it for hive's own figures.";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, hive's defaults, figures that are set, the same while one is saved, one that hive refused, and figures that can't be read, each as wide as the section is in a window 1512 wide. `boxes` is what figureBoxes() gave, which nothing has filled there. */
export function samples(t, boxes) {
  return [
    UNREAD_FIGURES,
    { list: DEFAULTS, say: null },
    { list: SOME_SET, say: null },
    { list: SOME_SET, say: null, busy: true },
    { list: SOME_SET, say: null, refusal: REFUSED },
    { list: null, say: { text: UNUSABLE, bad: true } },
  ].map((figures, i) => v_flex().id(`rent-table-sample-${i}`).w(193).h(240).flex_none().child(rentTable(t, figures, boxes)));
}
