// Which layout the sidebar has: Vibe, which is hive's own, with the Tests,
// Services and Usage sections, or Work, which has none of those and
// only a cell for this Mac at the bottom. It is one choice for this computer,
// whatever space you are in, and Herdr keeps it when it restarts. The buttons of
// the row of tabs set it, and the word's view applies it once as Herdr starts.
//
// Both are the same layout file, with the blocks of the other hidden. Work also
// hides the middle column, which has Chat alone, and the side, the column at the
// far right, which has Agents over the section that shows Dependencies or Issues, as
// its two pills pick, so that the right side between them fills the body, and shows
// the terminals under it, which views.js keeps showing while Work is on. The sections that Work hides read nothing while it is on.
//
// The layout hive-v2 is another layout file, which Herdr switches to by its name.
// The buttons of the row of tabs offer it as a third choice, V2. It is the start
// of a new layout: Work's body with Vibe's sidebar. Its file is that of hive, with
// one hidden empty row more in its sidebar, whose id is hive-v2, by which hive
// tells the two apart, and with the middle and the side hidden and the terminals
// showing. Its sidebar shows and reads as Vibe's does, with the Work block hidden, whichever
// choice is kept. Its body is Work's: the row of tabs is Work's, the terminals are
// the only view, and the tab of four shells is opened in each space, as in Work.
// It isn't kept with Vibe or Work: going to V2 keeps whichever of those was on,
// and going back to Vibe or Work from V2 has Herdr switch to the layout hive, then
// applies that choice there.
//
// The layout hive-v3 is a third layout file, and the buttons' fourth choice, V3. It
// has no sidebar, so the space can't be changed in it: a head row with only the
// buttons and the gear, and under it Chat on the left, below the tile Needs you, and
// on the right the tiles Test runs and Test balance over Issues, This Mac and
// Services. Chat and Issues are Vibe's, Test runs is what runs-tile.js draws, Test
// balance is balance.js's, This Mac is mac-tile.js's, and the other tiles, which
// tile.js draws, have only a title for now. hive tells it by a hidden empty row too, whose id is
// hive-v3. It has none of the blocks that are hidden and shown here, no other view
// and no terminals, so nothing is applied in it. You switch to it with a click on
// V3 in any layout, which keeps the choice of Vibe or Work as going to V2 does, and
// from it with a click on Vibe, Work or V2. What the word's view in the sidebar
// reads for the other parts, the block at the left of the head row reads there, and
// the limits of the Claude accounts too, which the Usage section reads in Vibe.
//
// Herdr has only the layout files that `just herdr` linked. A click that needs one
// it doesn't have changes nothing, and posts a notification that says so.
import { layout, layouts, notify, run, setShared, shared } from "herdr";
import { find } from "./chat.js";
import { openTerminals } from "./terminals.js";

const KEY = "hive-layout";
/** The columns of the body that only Vibe shows: Chat's, and that of Agents over Dependencies or Issues. */
const COLUMNS = ["middle", "side"];
/** The blocks that each choice shows. Those of the other are hidden. */
const BLOCKS = {
  vibe: ["hive-tests", "hive-services", "hive-limits", ...COLUMNS],
  work: ["hive-work"],
};
/** The choices, and what the row's buttons call each. */
const LAYOUTS = { vibe: "Vibe", work: "Work" };
/** What the buttons of the row offer: the two choices, V2, the layout hive-v2, and V3, the layout hive-v3. */
export const CHOICES = { ...LAYOUTS, v2: "V2", v3: "V3" };
/** The id of the hidden row that only the layout hive-v2 has. */
const V2_MARK = "hive-v2";
/** The id of the hidden row that only the layout hive-v3 has. */
const V3_MARK = "hive-v3";

/** Whether the layout hive-v2 is on: it has the row that only it has. */
export function isV2() {
  return find(layout(), V2_MARK) !== null;
}

/** Whether the layout hive-v3 is on, as isV2 says it of hive-v2. */
export function isV3() {
  return find(layout(), V3_MARK) !== null;
}

/** The layout on: v2 or v3, or else vibe or work. */
export function layoutOn() {
  return isV2() ? "v2" : isV3() ? "v3" : layoutChoice();
}

/** Whether Herdr has the layout `name`. When it doesn't, a notification says so, and what to run. */
function hasLayout(name) {
  if (layouts().includes(name)) return true;
  notify({ title: `Herdr has no layout ${name}`, body: "Run `just herdr` in hive's folder, then click again.", level: "warning" });
  return false;
}

/** Switches to `choice` of CHOICES, unless it is on. When that needs a layout that Herdr doesn't have, it only says so. V2 has Herdr switch to hive-v2, keeps the choice of Vibe or Work, shows Vibe's sidebar and Work's body there, and opens the terminals. V3 has Herdr switch to hive-v3, and keeps that choice too. From V2 or V3, Vibe or Work is kept, Herdr switches to hive, and the choice is applied there, since the word's view, which is in both hive and hive-v2, may not start again. */
export async function switchLayout(choice) {
  if (!(choice in CHOICES) || choice === layoutOn()) return;
  if (choice === "v3") {
    if (!hasLayout("hive-v3")) return;
    await run("layout.switch", { name: "hive-v3" });
    return;
  }
  if (choice === "v2") {
    if (!hasLayout("hive-v2")) return;
    await run("layout.switch", { name: "hive-v2" });
    apply("v2");
    openTerminals();
    return;
  }
  if (!isV2() && !isV3()) {
    setLayout(choice);
    return;
  }
  if (!hasLayout("hive")) return;
  if (shared(KEY) !== choice) setShared(KEY, choice);
  await run("layout.switch", { name: "hive" });
  applyLayout();
  openTerminals();
}

/** vibe or work, as kept. With nothing chosen, it is vibe. */
function layoutChoice() {
  return shared(KEY) === "work" ? "work" : "vibe";
}

/** Whether Work is on, with its sidebar: it is kept, and the layout isn't hive-v2, whose sidebar is Vibe's, or hive-v3, which has none. */
export function isWork() {
  return layoutOn() === "work";
}

/** Whether the body is Work's, with only the terminals: in Work, and in hive-v2. */
export function isWorkBody() {
  return isWork() || isV2();
}

/** Keeps `choice` for this computer, and applies it at once. */
export function setLayout(choice) {
  if (!(choice in LAYOUTS)) return;
  if (shared(KEY) !== choice) setShared(KEY, choice); // It has every part of Herdr drawn again.
  applyLayout();
  openTerminals(); // Only in Work, and at once rather than at the next look.
}

/** Has Herdr hide the blocks of the other choice and show those of this one, or in hive-v2 those of V2. Work and V2 then show the terminals. Vibe leaves the view that shows as it is. V3 has none of the blocks. */
export function applyLayout() {
  if (!isV3()) apply(layoutOn());
}

/** Has Herdr show the blocks of `on`, vibe or work, and hide those of the other. V2 shows Vibe's sidebar, with the middle and the side hidden as in Work. */
function apply(on) {
  for (const [choice, ids] of Object.entries(BLOCKS)) {
    for (const id of ids) {
      const shows = on === "v2" ? choice === "vibe" && !COLUMNS.includes(id) : choice === on;
      run(shows ? "layout.show" : "layout.hide", { id });
    }
  }
  if (on !== "vibe") run("layout.select", { stack: "right-body", child: "work" });
}
