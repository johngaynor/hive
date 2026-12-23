// Adds a repo to a hive space beside those that it has, as hive space repo --add
// does, given the space's name and the repo's main folder, or takes the one repo
// out whose link is named after --remove, as hive space repo --remove <name> does.
// It makes the change only with --apply at the end, and without it only looks at
// what that would change. It prints the change as JSON, or { refused } with why
// when hive refuses it or can't take what it was given. On any other error, it
// prints that on stderr and ends with 1. The tile Space of V3's view Settings
// runs this, so that hive's own code makes or removes the link. It has no way to put one repo in place of all
// of them, or to take all of them out: it refuses --remove with no name itself,
// since changeRepo then takes every link out.
//
// No shell has read the folder, so a ~ at its start is turned into the home folder
// here. Any other folder has to be a whole path, since Herdr runs this in a folder
// that the person can't see. space.js draws what it prints.

import { homedir } from "node:os";
import path from "node:path";
import { HiveError } from "../../../src/error.ts";
import { plain } from "../../../src/plain.ts";
import { changeRepo } from "../../../src/space/edit.ts";
import type { SpaceChange } from "../../../src/space/edit.ts";

/** The change that `args` ask for, made only with --apply. It throws a HiveError that says why when it can't be made. */
function change([space, ...given]: string[]): SpaceChange {
  const removes = given[0] === "--remove";
  const [what, flag, ...rest] = removes ? given.slice(1) : given; // The name of the link to take out, or the folder to add.
  if (space === undefined || what === undefined || (removes && what === "") || (flag !== undefined && flag !== "--apply") || rest.length > 0) {
    throw new HiveError("Give a space and the main folder of a repo to add, or --remove and the name of a repo to take out, and then --apply to make that change, or nothing to see what it would change.");
  }
  const dryRun = flag !== "--apply";
  if (removes) return changeRepo({ space, repo: null, only: what, dryRun });
  const folder = what;
  const repo = folder === "~" || folder.startsWith("~/") ? path.join(homedir(), folder.slice(1)) : folder;
  if (repo !== "" && !path.isAbsolute(repo)) throw new HiveError(`Give the whole path of the repo's main folder, or one that starts with ~/, and not ${folder}.`);
  return changeRepo({ space, repo, add: true, dryRun });
}

/** What `change` gives for `args`, or why it refuses. */
function said(args: string[]): SpaceChange | { refused: string } {
  try {
    return change(args);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return { refused: error.message };
  }
}

try {
  console.log(JSON.stringify(said(process.argv.slice(2)), (_key, value) => (typeof value === "string" ? plain(value) : value)));
} catch (error) {
  console.error(plain(`Error: ${(error as Error).message}`)); // Not left to Node, which would print a path in it as it is. space.js looks for the "Error: ".
  process.exitCode = 1;
}
