// Which layout the sidebar has: Vibe, which is hive's own, with the Tests,
// Services, Usage and Machines sections, or Work, which has none of those and
// only a cell for this Mac at the bottom. It is one choice for this computer,
// whatever space you are in, and Herdr keeps it when it restarts. The settings
// set it, and the word's view applies it once as Herdr starts.
//
// Both are the same layout file, with the blocks of the other hidden. Work also
// hides the middle, with Agents and the chat, so that the right side fills the
// body, and shows the terminals under it, which views.js keeps showing while
// Work is on. The sections that Work hides read nothing while it is on.
import { layout, run, setShared, shared } from "herdr";
import { find } from "./chat.js";
import { openTerminals } from "./terminals.js";

const KEY = "hive-layout";
/** The blocks that each choice shows. Those of the other are hidden. */
const BLOCKS = {
  vibe: ["hive-tests", "hive-services", "hive-limits", "hive-load", "middle"],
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

/** Has Herdr hide the blocks of the other choice and show those of this one. Work then shows the terminals. Vibe leaves the view that shows as it is. */
export function applyLayout() {
  const on = layoutChoice();
  for (const [choice, ids] of Object.entries(BLOCKS)) {
    for (const id of ids) run(choice === on ? "layout.show" : "layout.hide", { id });
  }
  // Not in a stack that lists its children and has no terminals, as in hive-v2.
  const children = find(layout(), "right-body")?.children ?? [];
  if (on === "work" && (children.length === 0 || children.some(({ id }) => id === "work"))) run("layout.select", { stack: "right-body", child: "work" });
}
