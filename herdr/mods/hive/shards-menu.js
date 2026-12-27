// The menu of the numbers of shards into which hive rent shards can have a long run of
// all the tests go, and Auto and Off, with a tick on what holds, which a click on the dropdown
// under Shards in the tile Test balance of balance.js opens.
//
// It is a dialog of Herdr's, as level-menu.js is, and hands a pick over through seen.js
// for the same reason. balance.js saves it.
//
// What is set is one word here: auto, off, or the number, such as "12", as rent-shards.ts
// takes it, or null when it can't be told.
import { div } from "gpui-kit";
import { closeOverlay, openOverlay, props } from "herdr";
import { menu, menuHeight } from "./dropdown.js";
import { WIDE } from "./level-menu.js";
import { tellPickedShards } from "./seen.js";

/** What can be picked. rent-shards.ts has to take each. */
const CHOICES = ["auto", "off", "4", "8", "16", "32"];

/** How the words that aren't a number are said. */
const NAMES = { auto: "Auto", off: "Off" };

/** Where a word is in the menu, which has Auto and Off first, and then the numbers by size. */
const sizeOf = (word) => (word === "auto" ? -1 : word === "off" ? 0 : Number(word));

/** How the menu and the dropdown say that word, with a dash for null. */
export const nameOf = (word) => (word === null ? "–" : NAMES[word] ?? word);

/** The words of the menu's lines while `holds` is set, which has a line of its own when it is none of the choices. */
const wordsWith = (holds) => (holds === null || CHOICES.includes(holds) ? CHOICES : [...CHOICES, holds].sort((a, b) => sizeOf(a) - sizeOf(b)));

/** Opens the menu while that word holds, or null when none can be told. */
export function openShardsMenu(holds) {
  openOverlay({ mod: "hive", props: { part: "shards-menu", holds }, kind: "dialog", width: WIDE, height: menuHeight(wordsWith(holds).length) });
}

/** The menu, which Herdr shows as this mod once more, in the dialog that the dropdown opens. */
export class ShardsMenu {
  draw(t) {
    const { holds } = props();
    return numbers(t, holds, (word) => {
      if (word !== holds) tellPickedShards(word);
      closeOverlay(props().overlay);
    });
  }
}

const numbers = (t, holds, pick) => menu(t, "shards-menu", wordsWith(holds).map((word) => ({ id: word, name: nameOf(word), active: word === holds })), pick);

/** What `herdr-app check` draws: the menu while one of the choices holds, while another number does, and with none that can be told. */
export function samples(t) {
  return ["8", "12", null].map((holds, i) => div().id(`shards-menu-sample-${i}`).w(WIDE).h(menuHeight(wordsWith(holds).length)).flex_none().child(numbers(t, holds, () => {})));
}
