// Changes what the hive.yaml of a space names, or with look only says what that
// would change and writes nothing, and prints the change as JSON, as hive space
// factory --json does. The Space tab runs it, so that hive's own code makes each
// check and writes the file, and the tab works out nothing about hive.yaml.
//
// It is given look or apply, what to change, the space's name and the value, as in
// look factory acme hive:docs. When hive refuses the change, or the file system
// does, it prints why as `refused`. Nothing was changed then, since hive puts the
// new hive.yaml in place in one step. space.js draws it.

import { HiveError } from "../../../src/error.ts";
import { setFactory } from "../../../src/space/edit.ts";
import type { SpaceChange } from "../../../src/space/edit.ts";

const [verb, what, space, value, ...rest] = process.argv.slice(2);
if ((verb !== "look" && verb !== "apply") || what !== "factory" || space === undefined || value === undefined || rest.length > 0) {
  throw new Error("Give look or apply, factory, the space's name and the factory, as in look factory acme hive:docs.");
}

function said(space: string, factory: string, dryRun: boolean): SpaceChange | { refused: string } {
  try {
    return setFactory({ space, factory, dryRun });
  } catch (error) {
    const { message, syscall } = error as NodeJS.ErrnoException;
    if (!(error instanceof HiveError) && syscall === undefined) throw error; // Only what the file system refuses has a syscall.
    return { refused: message };
  }
}

console.log(JSON.stringify(said(space, value, verb === "look")));
