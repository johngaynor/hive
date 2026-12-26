// The table of the rent levels' figures in the section Rented machines of the settings,
// which settings.js has rent-figures.ts read. It has a row for each level that has a
// figure that can be set, so none for off, and a column for each figure.
//
// A figure that the user set is in the accent colour, with hive's default in its
// tooltip. That goes by what rent-figures.ts says is set, which is also so for one that
// was set to its default, and for an idle time from the older file rent-idle.
//
// The section is narrower than the table in most windows. So the figures are in a box
// that scrolls sideways, and the names of the levels are beside that, where they stay.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

/** The levels, each with its name, in the order of their rows. */
const LEVELS = [["low", "Low"], ["moderate", "Moderate"], ["aggressive", "Aggressive"], ["max", "Max"]];
/** The figures, each by its name in rent-figures.ts with the head of its column. */
const FIGURES = [["most", "Most machines"], ["idle", "Idle for (min)"], ["wait", "Wait (min)"], ["burst", "Rent at once from (runs)"], ["spares", "Spares"]];
/** Those of them that are times, in minutes. */
const TIMES = ["idle", "wait"];
/** What a level has for a figure that can't be set there. Max rents all of its machines at once and holds them, so it has none for the others. */
const FIXED = { max: { idle: "never" } };

/** How wide the names of the levels are, how wide each column of figures is, and how far apart they are, in pixels. */
const NAMES = 70;
const COLUMN = 60;
const APART = 8;
/** How high the heads are, which has room for three lines, and how high each level's row is. */
const HEAD = 40;
const ROW = 26;

/** The figures before they are first read. `list` is what rent-figures.ts said, or null when there is none, and `say` is then what is said in place of the table. */
export const UNREAD_FIGURES = { list: null, say: { text: "Reading the figures of each level…", bad: false } };

/** The table, or what is said in its place. `figures` is as in UNREAD_FIGURES. */
export function rentTable(t, { list, say }) {
  if (list === null) return div().text_color(say.bad ? t.ansi1 : t.muted).child(say.text);
  // The columns are right in the box, and not rows, since it scrolls as far as what is right in it reaches, and a row would only be as wide as the box.
  return h_flex().flex_none().w_full().items_start().gap(APART).text_size(12).text_color(t.foreground)
    .child(column(t, NAMES, "Level", LEVELS.map(([, name]) => cell().child(name))))
    .child(h_flex().id("settings-rent-figures").flex_1().min_w(0).items_start().gap(APART).overflow_x_scroll()
      .children(FIGURES.map(([figure, head]) => column(t, COLUMN, head, LEVELS.map(([level]) => figureCell(t, list, level, figure))))));
}

/** A column of the table: its head, which wraps, over a cell for each level. */
const column = (t, wide, head, cells) => v_flex().flex_none().w(wide)
  .child(v_flex().flex_none().h(HEAD).justify_end().text_size(10).line_height(1.3).text_color(t.muted).child(head))
  .children(cells);

/** A cell with nothing in it. All are as high, so that a figure is beside its level's name. */
const cell = () => h_flex().flex_none().h(ROW).items_center();

/** A figure of a level. One that isn't in `list` can't be set. */
function figureCell(t, list, level, figure) {
  const one = list.find((one) => one.level === level && one.figure === figure);
  const { value, isSet } = one ?? { value: FIXED[level]?.[figure] ?? "–", isSet: false };
  return cell().id(`settings-rent-${level}-${figure}`).text_color(isSet ? t.accent : t.foreground)
    .when(isSet, (el) => el.tooltip(`The default is ${one.byDefault}${TIMES.includes(figure) ? " min" : ""}`))
    .child(value);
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
  const value = SET[`${one.level} ${one.figure}`];
  return value === undefined ? one : { ...one, value, isSet: true };
});
const UNUSABLE = "/Users/you/.hive/dispatcher/rent-figures.json can't be used, since it isn't JSON. Put it right, or remove it for hive's own figures.";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, hive's defaults, figures that are set, and figures that can't be read, each as wide as the section is in a window 1512 wide. */
export function samples(t) {
  return [UNREAD_FIGURES, { list: DEFAULTS, say: null }, { list: SOME_SET, say: null }, { list: null, say: { text: UNUSABLE, bad: true } }]
    .map((figures, i) => v_flex().id(`rent-table-sample-${i}`).w(193).h(160).flex_none().child(rentTable(t, figures)));
}
