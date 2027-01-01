// Changes what the hive.yaml of a space names, or the import files of its own
// factories, or with look only says what that would change and writes nothing in the
// space, and prints the change as JSON, as hive space factory --json does. The tile
// Space of V3's view Settings runs it, so that hive's own code makes each check and
// writes the files, and the tile works out nothing about them.
//
// It is given look or apply, and then what to change: factory, the space's name and
// the factory, as in look factory acme hive:docs, or design, the space's name, the
// kind of design, and then either set and its link, which names that link for it, or
// the word remove, as in look design acme system remove, which takes that design's
// link out, or update and the space's name, which moves its own factories to the
// newest commit of what they import, as hive space update does. A look at an update
// asks GitHub for that commit. To apply it, each repo and the commit that the look
// gave come after the name, as in apply update acme acme/parts@<sha>, and GitHub
// isn't asked again, so that no line is written that the look didn't show. When hive
// refuses the change, or the file system does, or the link is there already, or there
// is none to take out, or nothing to move, it prints why as `refused`. Nothing was
// changed then, since hive puts a new hive.yaml in place in one step. On any other
// error, it prints that on stderr and ends with 1. What it prints has a sign in place
// of each control character, since the lines of a hive.yaml can hold any. space.js
// draws it.

import { HiveError } from "../../../src/error.ts";
import { plain } from "../../../src/plain.ts";
import { setDesign, setFactory, updateSpace } from "../../../src/space/edit.ts";
import type { SpaceChange } from "../../../src/space/edit.ts";

/** What makes a change, or only looks at it with `dryRun`, and what to say of it when it changes no line, for a change that hive makes also then. */
interface Change {
  make: (dryRun: boolean) => SpaceChange;
  idle?: (done: SpaceChange) => string;
}

/** The change that `args` name for `verb`, or null when they name none. */
function changeOf(verb: string, [what, space, ...values]: string[]): Change | null {
  if (space === undefined) return null;
  if (what === "update") {
    const commits = values.flatMap((each) => {
      const [, repo, commit] = /^([^/@]+\/[^/@]+)@([0-9a-f]{40})$/.exec(each) ?? [];
      return repo === undefined || commit === undefined ? [] : [{ repo, commit }];
    });
    if (commits.length !== values.length || (verb === "apply") !== commits.length > 0) return null;
    return { make: (dryRun) => updateSpace({ space, dryRun, ...(verb === "apply" ? { commits } : {}) }), idle: ({ untouched }) => untouched.join("\n") };
  }
  const [value, ...rest] = values;
  if (value === undefined) return null;
  if (what === "factory" && rest.length === 0) return { make: (dryRun) => setFactory({ space, factory: value, dryRun }) };
  if (what !== "design") return null;
  const [how, link] = rest;
  if (how === "remove" && rest.length === 1) return { make: (dryRun) => setDesign({ space, kind: value, link: null, dryRun }), idle: ({ untouched }) => untouched.join("\n") };
  if (how === "set" && link !== undefined && rest.length === 2) return { make: (dryRun) => setDesign({ space, kind: value, link, dryRun }), idle: () => `The space ${space} names that link for its ${value} design already, so nothing was written.` };
  return null;
}

/** The change that the arguments ask for, made only with apply, or why it is refused. */
function said([verb, ...args]: string[]): SpaceChange | { refused: string } {
  const change = verb === "look" || verb === "apply" ? changeOf(verb, args) : null;
  if (change === null) {
    throw new Error("Give look or apply, and then factory, the space's name and the factory, as in look factory acme hive:docs, or design, the space's name, the kind of design and either set and its link or remove, as in look design acme system remove, or update and the space's name, and with apply each repo and the commit to move to, as in apply update acme acme/parts@<sha>.");
  }
  try {
    const done = change.make(verb === "look");
    const { hiveYaml: { removed, added }, imports = [] } = done;
    // hive doesn't refuse to set a design's link that is there already, to take out one that is gone, or to update a space with nothing to move. It changes no line then, so the look would be empty.
    return change.idle !== undefined && removed.length + added.length + imports.length === 0 ? { refused: change.idle(done) } : done;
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
