// Has a repo of the tests hold a factory of its own, which a space then names as
// repo:<name>. It calls no test(), since test/count.ts loads it only once.

import { createHash } from "node:crypto";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { fileOf, git } from "../src/git/git.ts";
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

/** Writes an object into git's objects of `checkout` by hand, as a card's agent can, and gives back its hash, which is the right one. Git itself would refuse some of these. */
function writeObject(checkout: string, type: "commit" | "tree", content: Buffer): string {
  const bytes = Buffer.concat([Buffer.from(`${type} ${content.length}\0`), content]);
  const hash = createHash("sha1").update(bytes).digest("hex");
  const file = fileOf(checkout, `objects/${hash.slice(0, 2)}/${hash.slice(2)}`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, deflateSync(bytes));
  return hash;
}

/** What a tree of git's has for a folder called `name`, whose own tree has the hash `tree`. */
export const folderEntry = (name: string, tree: string): Buffer => Buffer.concat([Buffer.from(`40000 ${name}\0`), Buffer.from(tree, "hex")]);

/** Writes a tree by hand into git's objects of `checkout`, and gives back its hash. */
export const writeTree = (checkout: string, content: Buffer): string => writeObject(checkout, "tree", content);

/** Writes a commit by hand into git's objects of `checkout`, whose folder factories/ has the tree `content`, and gives back its hash. */
export function commitOfTree(checkout: string, content: Buffer): string {
  const root = writeTree(checkout, folderEntry("factories", writeTree(checkout, content)));
  const who = "An agent <agent@example.com> 0 +0000";
  return writeObject(checkout, "commit", Buffer.from(`tree ${root}\nauthor ${who}\ncommitter ${who}\n\nBy hand\n`));
}

/** Where hive keeps the factory called `name` that the clonedRepo in `checkout`, whose link is called `repo`, holds on its origin now. */
export const heldFolder = (checkout: string, repo: string, name: string): string =>
  path.join(homedir(), ".hive/repo-factories", git(path.join(path.dirname(checkout), "other"), "rev-parse", `HEAD:factories/${name}`), repo, name);
