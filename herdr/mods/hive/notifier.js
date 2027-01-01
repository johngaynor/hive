// Starts and stops `hive notifier` on this computer, for the button and the light of the bar's
// Services widget, which bar.js draws, and the bell of the tile Services, which
// services-tile.js draws, both through services.js. The settings go by what was
// pressed in either. There is one
// notifier for the computer, whatever repo you are in, as there is one dispatcher,
// so its tab opens where the dispatcher's would.
import { run } from "herdr";
import { opensIn } from "./dispatcher.js";
import { noteStart, stopNoted } from "./switch.js";

const OF = "notifier";

/** Runs a notifier in a tab of its own, as `notifier`, which cards.ts gave, says to. */
export function startNotifier({ start, folder }) {
  run("tab.new", { name: "hive notifier", space: opensIn().space, folder, argv: start, focus: false });
  noteStart(OF);
}

/** Interrupts the notifier, as Ctrl-C does, and gives back why it couldn't, or null. */
export function stopNotifier(running) {
  return stopNoted(OF, running);
}
