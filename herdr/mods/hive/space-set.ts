// Changes what the hive.yaml of a space names, or with look only says what that
// would change and writes nothing, and prints the change as JSON, as hive space
// factory --json does. The Space tab runs it, so that hive's own code makes each
// check and writes the file, and the tab works out nothing about hive.yaml.
//
// It is given look or apply, what to change, the space's name and the value, as in
// look factory acme hive:docs. When hive refuses the change, or the file system
// does, it prints why as `refused`. Nothing was changed then, since hive puts the
// new hive.yaml in place in one step. On any other error, it prints that on stderr
// and ends with 1. What it prints has a sign in place of each control character,
// since the lines of a hive.yaml can hold any. space.js draws it.

import { HiveError } from "../../../src/error.ts";
import { plain } from "../../../src/plain.ts";
import { setFactory } from "../../../src/space/edit.ts";
import type { SpaceChange } from "../../../src/space/edit.ts";

/** The change that `args` ask for, made only with apply, or why it is refused. */
function said([verb, what, space, value, ...rest]: string[]): SpaceChange | { refused: string } {
  if ((verb !== "look" && verb !== "apply") || what !== "factory" || space === undefined || value === undefined || rest.length > 0) {
    throw new Error("Give look or apply, factory, the space's name and the factory, as in look factory acme hive:docs.");
  }
  try {
    return setFactory({ space, factory: value, dryRun: verb === "look" });
  } catch (error) {
    const { message, syscall } = error as NodeJS.ErrnoException;
    if (!(error instanceof HiveError) && syscall === undefined) throw error; // Only what the file system refuses has a syscall.
    return { refused: message };
  }
}

try {
  console.log(JSON.stringify(said(process.argv.slice(2)), (_key, value) => (typeof value === "string" ? plain(value) : value)));
} catch (error) {
  console.error(plain(`Error: ${(error as Error).message}`)); // Not left to Node, which would print what it quotes as it is. space.js looks for the "Error: ".
  process.exitCode = 1;
}
