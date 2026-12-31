// The figures of the rent levels that the tile Autoscaler has a dropdown for, and the
// menu of one, which a click on its dropdown opens: Default, and then the values to
// pick from, with a tick on the one that holds. A value that holds and isn't one of
// those, as hive rent set can save, has a line of its own among them.
//
// It is a dialog of Herdr's, as the menu of level-menu.js is, and a click on a line
// closes it. So it only hands the pick over through seen.js, and autoscaler-tile.js
// saves it, or puts hive's default back.
import { div } from "gpui-kit";
import { closeOverlay, openOverlay, props } from "herdr";
import { menu, menuHeight } from "./dropdown.js";
import { tellPickedFigure } from "./seen.js";

/** The figures in the order of their dropdowns, each by its name in hive rent set, with its word, how wide its dropdown is, in pixels, and the values to pick from, as hive rent set takes them. The words come before the numbers, which go up. Six dropdowns and the gaps between them fit in the tile, which is 440 wide. */
const FIGURES = [
  { figure: "wait", word: "Wait", wide: 74, presets: ["0m", "1m", "2m", "3m", "5m", "10m", "15m", "30m"] },
  { figure: "burst", word: "Burst", wide: 64, presets: ["never", "2", "3", "5", "8", "16"] },
  { figure: "spares", word: "Spares", wide: 56, presets: ["0", "1", "2", "4", "8"] },
  { figure: "most", word: "Most", wide: 56, presets: ["2", "5", "8", "16", "32"] },
  { figure: "idle", word: "Idle", wide: 74, presets: ["1m", "2m", "5m", "10m", "15m", "30m"] },
  { figure: "shards", word: "Shards", wide: 60, presets: ["auto", "off", "4", "8", "16", "32"] },
];
/** Those that can be set at a level that hasn't all of them. */
const ONLY = { max: ["most", "shards"], off: ["shards"] };

/** The figures that a level has a dropdown for, or none for no level. */
export const figuresAt = (level) => (level === null ? [] : FIGURES.filter(({ figure }) => ONLY[level]?.includes(figure) ?? true));

/** A value as hive rent set has it, such as 3m or auto, in the words of the tile. */
export const wordOf = (value) => (value === "auto" ? "Auto" : value === "off" ? "Off" : value.replace(/m$/, " min"));

/** How wide the menu is, in pixels. */
const WIDE = 160;
/** The id of the line that puts hive's default back, which is no value. */
const DEFAULT = "default";

/** The number in a value, or less than any for a word, so that the words stay first, in their order. */
const sizeOf = (value) => (/^[0-9]/.test(value) ? parseInt(value, 10) : -1);

/** The lines of the menu of that figure, whose value is `holds`, or null when it can't be told. */
function linesOf(figure, holds) {
  const { presets } = FIGURES.find((one) => one.figure === figure);
  const values = holds === null || presets.includes(holds) ? presets : [...presets, holds].sort((a, b) => sizeOf(a) - sizeOf(b));
  return [{ id: DEFAULT, name: "Default", active: false }, ...values.map((value) => ({ id: value, name: wordOf(value), active: value === holds }))];
}

/** Opens the menu of that figure of that level, whose value is `holds`, or null when it can't be told. */
export function openFigureMenu(level, figure, holds) {
  openOverlay({ mod: "hive", props: { part: "figure-menu", level, figure, holds }, kind: "dialog", width: WIDE, height: menuHeight(linesOf(figure, holds).length) });
}

/** The menu, which Herdr shows as this mod once more, in the dialog that the dropdown opens. A pick is also handed over when its value holds already, since that makes a default yours, as hive rent set does. */
export class FigureMenu {
  draw(t) {
    const { level, figure, holds, overlay } = props();
    return menu(t, "figure-menu", linesOf(figure, holds), (id) => {
      tellPickedFigure({ level, figure, value: id === DEFAULT ? null : id });
      closeOverlay(overlay);
    });
  }
}

/** What `herdr-app check` draws: the menu of each figure, some with a value that isn't one to pick from, and one with none that can be told. */
export function samples(t) {
  return [["wait", "4m"], ["burst", "never"], ["spares", "0"], ["most", "5"], ["idle", "60m"], ["shards", "auto"], ["shards", null]].map(([figure, holds], i) => {
    const lines = linesOf(figure, holds);
    return div().id(`figure-menu-sample-${i}`).w(WIDE).h(menuHeight(lines.length)).flex_none().child(menu(t, "figure-menu", lines, () => {}));
  });
}
