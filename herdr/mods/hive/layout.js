// Which layout the sidebar has: Vibe, which is hive's own, with the Tests,
// Services, Usage and Machines sections, or Work, which has none of those and
// only a cell for this Mac at the bottom. It is one choice for this computer,
// whatever space you are in, and Herdr keeps it when it restarts. The settings
// set it, and the word's view applies it once as Herdr starts.
//
// Both are the same layout file, with the blocks of the other hidden, so that
// the middle and the right are the same in each. The sections that Work hides
// read nothing while it is on.
import { run, setShared, shared } from "herdr";
import { openTerminals } from "./terminals.js";

const KEY = "hive-layout";
/** The blocks of the sidebar that each choice shows. Those of the other are hidden. */
const BLOCKS = {
  vibe: ["hive-tests", "hive-services", "hive-limits", "hive-load"],
  work: ["hive-work"],
};
/** The choices, and what the settings call each. */
export const LAYOUTS = { vibe: "Vibe", work: "Work" };

/** vibe or work. With nothing chosen, it is vibe. */
export function layoutChoice() {
  return shared(KEY) === "work" ? "work" : "vibe";
}

export function isWork() {
  return layoutChoice() === "work";
}

/** Keeps `choice` for this computer, and applies it at once. */
export function setLayout(choice) {
  if (!(choice in LAYOUTS)) return;
  if (shared(KEY) !== choice) setShared(KEY, choice); // It has every part of Herdr drawn again.
  applyLayout();
  openTerminals(); // Only in Work, and at once rather than at the next look.
}

/** Has Herdr hide the blocks of the other choice and show those of this one. */
export function applyLayout() {
  const on = layoutChoice();
  for (const [choice, ids] of Object.entries(BLOCKS)) {
    for (const id of ids) run(choice === on ? "layout.show" : "layout.hide", { id });
  }
}
