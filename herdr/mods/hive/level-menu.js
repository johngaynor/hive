// The menu of the levels at which hive rents machines, with a tick on the one that
// holds, which a click on the dropdown in the Scaler column of balance.js opens.
//
// It is a dialog of Herdr's, as the space menu of space-menu.js is, so Herdr decides
// where it opens, and closes it on Esc or a click beside it.
//
// A click on a line closes the dialog, so what runs in it can end before level.ts
// does. So it only hands the level over through seen.js, and balance.js sets it.
import { div } from "gpui-kit";
import { closeOverlay, openOverlay, props } from "herdr";
import { menu, menuHeight } from "./dropdown.js";
import { tellPickedLevel } from "./seen.js";

/** The levels, each with its word, and Max with the time that a pick sets it for, since it needs one. level.ts has to take that time. */
export const CHOICES = [["off", "Off"], ["low", "Low"], ["moderate", "Moderate"], ["aggressive", "Aggressive"], ["max", "Max", "10m"]];

/** How wide the menu is, in pixels. That of shards-menu.js is as wide. */
export const WIDE = 160;
const HIGH = menuHeight(CHOICES.length);

/** Opens the menu while that level holds, or null when none can be read. */
export function openLevelMenu(level) {
  openOverlay({ mod: "hive", props: { part: "level-menu", level }, kind: "dialog", width: WIDE, height: HIGH });
}

/** The menu, which Herdr shows as this mod once more, in the dialog that the dropdown opens. */
export class LevelMenu {
  draw(t) {
    const holds = props().level;
    return levels(t, holds, (level) => {
      if (level !== holds) tellPickedLevel(level);
      closeOverlay(props().overlay);
    });
  }
}

const levels = (t, holds, pick) => menu(t, "level-menu", CHOICES.map(([id, name]) => ({ id, name, active: id === holds })), pick);

/** What `herdr-app check` draws: the menu with a level that holds, and with none that can be read. */
export function samples(t) {
  return ["aggressive", null].map((holds, i) => div().id(`level-menu-sample-${i}`).w(WIDE).h(HIGH).flex_none().child(levels(t, holds, () => {})));
}
