// Has a repo of the tests hold a factory of its own, which a space then names as
// repo:<name>. It calls no test(), since test/count.ts loads it only once.

import { cpSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { git } from "../src/git/git.ts";
import { FACTORY, commitAll } from "./fake-claude.ts";

/** Commits the test factory as factories/<name> to the default branch of the origin of the clonedRepo in `checkout`, once `change` has changed it there, and gives back the commit. The checkout doesn't fetch it. A factory that is there already is written over. */
export function holdFactory(checkout: string, name: string, change: (folder: string) => void = () => {}): string {
  const other = path.join(path.dirname(checkout), "other"); // What the commitToOrigin of a clonedRepo pushes from too.
  const folder = path.join(other, "factories", name);
  cpSync(FACTORY, folder, { recursive: true });
  change(folder);
  commitAll(other);
  git(other, "push", "--quiet", path.join(path.dirname(checkout), "origin.git"), "main");
  return git(other, "rev-parse", "HEAD");
}

/** Where hive keeps the factory called `name` that the clonedRepo in `checkout`, whose link is called `repo`, holds on its origin now. */
export const heldFolder = (checkout: string, repo: string, name: string): string =>
  path.join(homedir(), ".hive/repo-factories", git(path.join(path.dirname(checkout), "other"), "rev-parse", `HEAD:factories/${name}`), repo, name);
