// Prints the hive space that you are in, as JSON, for the Space tab to draw: its
// name, its folder, its label in Linear, whether it has a CLAUDE.md, the factory
// that its cards go through, why no card of it starts, and each factory that it
// can name. It is null when you are in none, and why in its place when hive
// can't tell which one it is.
//
// It is given the name of the space of the repo you are in, or "" when the panel
// can't tell that, and the folder of the Herdr space, or "". The folder counts
// when no space has that name: a space's own folder is that space, also with no
// repo or with links that hive can't use, and one in a checkout is in the space
// that links to its repo. space.js draws it.

import { homedir } from "node:os";
import path from "node:path";
import { HiveError } from "../../../src/error.ts";
import { checkoutOf } from "../../../src/git/git.ts";
import { worktreesOf } from "../../../src/git/worktree.ts";
import { listSpaces, spaceAt, spaceOf, spacesWith } from "../../../src/space/space.ts";
import type { FactoryListing, SpaceListing } from "../../../src/space/space.ts";

/** A space as the tab shows it. */
export interface ShownSpace {
  name: string;
  folder: string;
  /** The label in Linear that its issues need, `Space/<name>`. */
  label: string;
  claudeMd: boolean;
  /** The factory that its hive.yaml names, in hive's words, such as "hive's factory default", when there is such a one. */
  uses?: string;
  /** Why no card of it starts, when one doesn't. */
  problem?: string;
  /** Its own factories, then hive's, each with what is wrong with it when it can't be used. */
  factories: Pick<FactoryListing, "name" | "whose" | "used" | "problems">[];
}

/** The space called `name`, or else the one that `folder` is of, or null when that is in none. It throws a HiveError when `folder` is in a checkout whose repo is in several, or when the spaces can't be read. */
function spaceHere(name: string, folder: string): ShownSpace | null {
  const spaces = listSpaces();
  const named = spaces.find((space) => space.name === name);
  if (named !== undefined) return shownOf(named);
  const of = folder === "" ? null : folderOfSpace(folder);
  const found = of === null ? undefined : spaces.find((space) => space.name === path.basename(of));
  return found === undefined ? null : shownOf(found);
}

/** The folder of the space that `folder` is of, or null when it is in none. */
function folderOfSpace(folder: string): string | null {
  const own = spaceAt(folder); // Its repos/ isn't read, so a link there that hive can't use doesn't keep the tab from showing the space.
  if (own !== null) return own;
  const checkout = checkoutOf(folder);
  if (checkout === null) return null;
  const { repo } = worktreesOf(checkout);
  if (spacesWith(repo, path.join(homedir(), ".hive/spaces")).length === 0) return null;
  return spaceOf(checkout); // It says why when there are several.
}

function shownOf({ name, folder, claudeMd, uses, problem, factories }: SpaceListing): ShownSpace {
  return {
    name,
    folder,
    label: `Space/${name}`,
    claudeMd,
    ...(uses === undefined ? {} : { uses: uses.called }),
    ...(problem === undefined ? {} : { problem }),
    factories: factories.map(({ name, whose, used, problems }) => ({ name, whose, used, ...(problems === undefined ? {} : { problems }) })),
  };
}

function said(name: string, folder: string): { space: ShownSpace | null } | { problem: string } {
  try {
    return { space: spaceHere(name, folder) };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return { problem: error.message };
  }
}

const [name = "", folder = ""] = process.argv.slice(2);
console.log(JSON.stringify(said(name, folder)));
