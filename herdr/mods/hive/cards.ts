// Prints how the cards of a repo or a space stand, its watches and routines, this
// computer's dispatcher, notifier and hive remote, the version of this hive, and what a chat is
// told of the space, as JSON, for the panel to draw. It is given folders, and
// src/card/overview.ts, which reads all of it, says which of them decides. It
// changes no card, and asks GitHub nothing, so the panel can run it all the time.
// That is also how a new version of the panel gets into Herdr.

import { lstatSync, lutimesSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { overviewOf } from "../../../src/card/overview.ts";
import { plain } from "../../../src/plain.ts";

/**
 * Has Herdr load the panel again when it has changed, such as by a pull. Herdr
 * does so itself for a folder of its own, but `just herdr` links ours, and it
 * sees only a change to the link, not to the files behind it. So this gives
 * the link the time of the newest of them.
 */
function showNewest(panel: string): void {
  const link = lstatSync(panel);
  if (!link.isSymbolicLink()) return;
  const scripts = readdirSync(panel).filter((name) => name.endsWith(".js"));
  const changed = Math.max(...scripts.map((name) => statSync(path.join(panel, name)).mtimeMs));
  if (link.mtimeMs >= changed) return;
  const time = Math.ceil(changed / 1000); // Rounded up, or the link could stay a little older, and Herdr would load it every time.
  lutimesSync(panel, time, time);
}

showNewest(path.dirname(process.argv[1]!)); // By the path it was run with, which goes through the link.
try {
  console.log(JSON.stringify(await overviewOf(process.argv.slice(2))));
} catch (error) {
  // main.js shows the first line of this that has an Error in it.
  console.error(plain((error as Error).stack ?? String(error)));
  process.exitCode = 1;
}
