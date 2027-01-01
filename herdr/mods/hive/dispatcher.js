// Starts and stops `hive dispatcher` on this computer, for the button and the light of the bar's
// Services widget, which bar.js draws, and its icon in the tile Services, which
// services-tile.js draws, both through services.js. There is one
// dispatcher for the computer, whatever repo you are in.
import { run, spaces } from "herdr";
import { noteStart, stopNoted } from "./switch.js";

const OF = "dispatcher";
export const ELSEWHERE = "Open a space on this computer to start it in.";

/** Runs a dispatcher in a tab of its own, as `dispatcher`, which cards.ts gave, says to. */
export function startDispatcher({ start, folder }) {
  run("tab.new", { name: "hive dispatcher", space: opensIn().space, folder, argv: start, focus: false });
  noteStart(OF);
}

/** Interrupts the dispatcher, as Ctrl-C does, and gives back why it couldn't, or null. */
export function stopDispatcher(running) {
  return stopNoted(OF, running);
}

/** The space of this computer that Start opens its tab in, the one you are in if that is one, or why it can't. In a space on another computer, the tab would run there. With no space at all, Herdr says where. */
export function opensIn() {
  const all = spaces();
  const here = all.filter(({ machine }) => !machine);
  if (all.length > 0 && here.length === 0) return { cant: ELSEWHERE };
  return { space: (here.find(({ active }) => active) ?? here[0])?.id };
}
