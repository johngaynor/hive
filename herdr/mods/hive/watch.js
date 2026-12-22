// Starts and stops `hive watch` for the repo you are in, for the sidebar's
// Services section, which services.js draws, and for the Services tab, which
// services-tab.js draws and which goes by what was pressed in either. Both
// also do so for every repo of a space with several, noted by the space's
// folder, and there the section goes by what was pressed in the tab too.
import { run } from "herdr";
import { noteStart, stopEachNoted, stopNoted } from "./switch.js";

/** Runs a watch over the repo in a tab of its own, as `watch`, which cards.ts gave, says to. */
export function startWatch(repo, watch) {
  run("tab.new", { name: "hive watch", folder: repo, argv: watch.start, focus: false });
  noteStart(repo);
}

/** Interrupts the repo's watch, as Ctrl-C does, and gives back why it couldn't, or null. */
export function stopWatch(repo, running) {
  return stopNoted(repo, running);
}

/** Interrupts the watches of the repos of the space in `folder`, each once, and gives back why it couldn't, by the pid of each that it couldn't. */
export function stopWatches(folder, all) {
  return stopEachNoted(folder, all);
}
