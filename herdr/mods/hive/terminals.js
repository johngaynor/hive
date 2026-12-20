// The four plain shells that the Work layout opens in the space it shows: one
// tab named Terminal, split two by two, in the space's folder, with nothing
// started in them. Once for each space while Herdr runs, so that going back and
// forth adds no more, and a pane or the tab that you closed stays closed.
import { home, run, spaces } from "herdr";
import { isWork } from "./layout.js";

/** What the tab is called. */
export const TERMINAL = "Terminal";

/** The ids of the spaces that Work has shown since Herdr started, whether or not a tab was opened in them. */
const done = new Set();

/** In Work, opens the tab of four shells in the active space, unless that space has had its turn or has a tab named Terminal. */
export async function openTerminals() {
  if (!isWork()) return;
  const space = spaces().find((space) => space.active);
  if (space === undefined || done.has(space.id)) return;
  done.add(space.id); // At once, so that a look meanwhile opens nothing more.
  if (space.tabs.some((tab) => tab.name === TERMINAL)) return;
  try {
    // With no argv, each is a plain shell, and a split starts in the folder of the pane it splits.
    const first = await run("tab.new", { name: TERMINAL, space: space.id, folder: space.folder || home() });
    const right = await run("pane.split", { pane: first, direction: "right" });
    await run("pane.split", { pane: first, direction: "down" });
    await run("pane.split", { pane: right, direction: "down" });
  } catch {} // Not tried again while Herdr runs, so that a failure isn't on every look.
}
