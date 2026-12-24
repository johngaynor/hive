// Which layout is on: Vibe, the layout file hive, which has the sidebar, the chat,
// the tabs and your terminals, or V3, the layout file hive-v3. The buttons of
// Vibe's row of tabs switch to V3, and Herdr switches to a file by its name. V3 has no
// such buttons, and `just herdr` links only its file, so nothing there leads to Vibe.
//
// hive-v3 has no sidebar: a head row with the word hive, the space selector, which
// space-menu.js draws and which changes the space there, a switch between its views
// Overview, Cards, Compute, Settings and Routines, and six counts, of the cards, the test machines, the rented
// ones and the weekly limit. Under it, at the left of every view, is the tile
// Needs you over Chat, and at the right the view that is picked,
// as v3-view.js has it. Overview has the tiles Test runs and Test balance over Issues, This Mac and Services.
// Cards has the tiles Pipeline, Card timeline and Flow, of pipeline-tile.js,
// card-timeline-tile.js and flow-tile.js. Compute has the tile Autoscaler at the left, of autoscaler-tile.js,
// and beside it Fleet over Scaling trends, of fleet-tile.js and scaling-tile.js. Settings has the tile Space, of
// settings-space-tile.js, and those of settings.js, over the tile Factory, of factory-tile.js.
// Routines is one tile, with what Vibe's Routines tab has, of routineview.js. Chat and Issues are Vibe's, but that Issues has
// a third pill, Agents, with the cards, as issues-section.js says. Test runs is what
// runs-tile.js draws, Test balance is balance.js's, This Mac is mac-tile.js's, Services is services-tile.js's
// and Needs you is needs.js's. hive tells it by a hidden empty row,
// whose id is hive-v3. It has none of Vibe's other views and no terminals. What the word's view
// in the sidebar
// reads for the other parts, the block at the left of the head row reads there, and
// the limits of the Claude accounts too, which the Usage section reads in Vibe.
//
// Herdr has only the layout files that `just herdr` linked. A click that needs one
// it doesn't have changes nothing, and posts a notification that says so.
import { layout, layouts, notify, run, setShared, shared } from "herdr";
import { find } from "./chat.js";

/** The layouts, and what the row's buttons call each. */
export const CHOICES = { vibe: "Vibe", v3: "V3" };
/** The layout file of each, by the name that Herdr has it under. */
const FILES = { vibe: "hive", v3: "hive-v3" };
/** The id of the hidden row that only the layout hive-v3 has. */
const V3_MARK = "hive-v3";
/** Where an older hive kept the choice between Vibe and a layout named Work, which hid these blocks of the file hive. */
const KEY = "hive-layout";
const HIDDEN_ONCE = ["hive-tests", "hive-services", "hive-limits", "middle", "side"];

/** Whether the layout hive-v3 is on: it has the row that only it has. */
export function isV3() {
  return find(layout(), V3_MARK) !== null;
}

/** The layout on, vibe or v3, whatever an older hive kept. */
export function layoutOn() {
  return isV3() ? "v3" : "vibe";
}

/** Whether Herdr has the layout file of `choice` of CHOICES. When it doesn't, a notification says so, and what to run. */
export function hasLayout(choice) {
  const name = FILES[choice];
  if (layouts().includes(name)) return true;
  notify({ title: `Herdr has no layout ${name}`, body: "Run `just herdr` in hive's folder, then click again.", level: "warning" });
  return false;
}

/** Has Herdr switch to `choice` of CHOICES, unless it is on. When Herdr doesn't have its file, it only says so. */
export async function switchLayout(choice) {
  if (!(choice in CHOICES) || choice === layoutOn() || !hasLayout(choice)) return;
  await run("layout.switch", { name: FILES[choice] });
  applyLayout(); // The word's view may not start again.
}

/** In Vibe, on a computer where an older hive had Work on, has Herdr show the blocks that Work hid, since Herdr may keep them hidden over a restart. Only once, since it then keeps vibe. */
export function applyLayout() {
  if (isV3() || shared(KEY) !== "work") return;
  for (const id of HIDDEN_ONCE) run("layout.show", { id });
  setShared(KEY, "vibe");
}
