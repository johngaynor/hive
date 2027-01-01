// Prints how the cards of a repo or a space stand, its watches and routines, this
// computer's dispatcher, notifier and hive remote, the version of this hive, and what a chat is
// told of the space, as JSON, for the panel to draw. It is given folders, and
// src/card/overview.ts, which reads all of it, says which of them decides. It
// changes no card, and asks GitHub nothing, so the panel can run it all the time.
// That is also how a new version of the panel gets into Herdr.
//
// It can also be given several Herdr spaces at once, each as --group, its id and its
// folders, as in `cards.ts --group s1 /code/api "" --group s2 /code/web /spaces/acme`.
// The folders of each are in the order that it takes those of one. It then prints
// what src/card/overview-groups.ts gives, where each thing says which space it is of.

import { lstatSync, lutimesSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { overviewOfGroups } from "../../../src/card/overview-groups.ts";
import type { Group } from "../../../src/card/overview-groups.ts";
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

const GROUP = "--group";

/** The groups that `args` give, each from a --group to the next. */
function groupsIn(args: string[]): Group[] {
  const starts = args.flatMap((arg, at) => (arg === GROUP ? [at] : []));
  const groups = starts.map((start, i) => args.slice(start + 1, starts[i + 1]));
  // With a second --group where the id should be, the first one has nothing in it.
  if (starts[0] !== 0 || groups.some(([id]) => !id)) throw new Error(`cards.ts takes folders, or for each group ${GROUP}, the Herdr space's id and its folders.`);
  return groups.map(([id, ...folders]) => ({ id: id!, folders }));
}

showNewest(path.dirname(process.argv[1]!)); // By the path it was run with, which goes through the link.
try {
  const args = process.argv.slice(2);
  console.log(JSON.stringify(args.includes(GROUP) ? await overviewOfGroups(groupsIn(args)) : await overviewOf(args)));
} catch (error) {
  // main.js shows the first line of this that has an Error in it.
  console.error(plain((error as Error).stack ?? String(error)));
  process.exitCode = 1;
}
