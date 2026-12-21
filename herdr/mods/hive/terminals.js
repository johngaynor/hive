// The four plain shells that the Work layout, and the layout hive-v2, open in the
// space they show: one tab named Terminal, split two by two, in the space's
// folder, with nothing started in them. Once for each space while Herdr runs, so
// that going back and forth adds no more, and a pane or the tab that you closed
// stays closed.
import { home, panes, run, spaces } from "herdr";
import { isWorkBody } from "./layout.js";

/** What the tab is called. */
export const TERMINAL = "Terminal";

/** The ids of the spaces that Work or V2 has shown since Herdr started, whether or not a tab was opened in them. */
const done = new Set();

/** In Work and in V2, opens the tab of four shells in the active space, unless that space has had its turn or has a tab named Terminal. */
export async function openTerminals() {
  if (!isWorkBody()) return;
  const space = spaces().find((space) => space.active);
  if (space === undefined || done.has(space.id)) return;
  done.add(space.id); // At once, so that a look meanwhile opens nothing more.
  if (space.tabs.some((tab) => tab.name === TERMINAL)) return;
  try {
    // With no argv, each is a plain shell, and a split starts in the folder of the pane it splits. In a mod, run()
    // gives back null, and a split with no pane cuts the focused one, which is the newest, so each pane is found
    // in what Herdr says of the tab. One that can't be found ends it there, so that no other pane is cut.
    await run("tab.new", { name: TERMINAL, space: space.id, folder: space.folder || home() });
    const tab = spaces().find(({ id }) => id === space.id)?.tabs.find(({ name }) => name === TERMINAL)?.id;
    if (tab === undefined) return;
    const [first] = panesOf(tab);
    if (first === undefined) return;
    await run("pane.split", { pane: first, direction: "right" });
    const right = panesOf(tab).find((pane) => pane !== first);
    if (right === undefined) return;
    await run("pane.split", { pane: first, direction: "down" });
    await run("pane.split", { pane: right, direction: "down" });
  } catch {} // Not tried again while Herdr runs, so that a failure isn't on every look.
}

/** The ids of the panes of `tab`. */
function panesOf(tab) {
  return panes().filter((pane) => pane.tab === tab).map(({ pane }) => pane);
}
