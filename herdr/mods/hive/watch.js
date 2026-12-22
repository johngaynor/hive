// Starts and stops `hive watch` for the repo you are in, for the sidebar's
// Services section, which services.js draws, and for the Services tab, which
// services-tab.js draws and which goes by what was pressed in either. That tab
// also does so for every repo of a space with several, with the space's folder as
// the `repo`: one start for them all, and a stop for each watch.
import { run } from "herdr";
import { noteStart, stopNoted } from "./switch.js";

/** Runs a watch over the repo in a tab of its own, as `watch`, which cards.ts gave, says to. */
export function startWatch(repo, watch) {
  run("tab.new", { name: "hive watch", folder: repo, argv: watch.start, focus: false });
  noteStart(repo);
}

/** Interrupts the repo's watch, as Ctrl-C does, and gives back why it couldn't, or null. */
export function stopWatch(repo, running) {
  return stopNoted(repo, running);
}
