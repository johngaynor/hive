// Reads the factories that a repo holds in its own git: the folders in
// factories/ at its root, on origin's default branch. A space names one as
// repo:<name>. Nothing in a worktree counts, neither the main folder's nor a
// card's, since a card's agent can change that before a human saw it. So hive
// writes the files of such a factory, as one commit has them, into a folder of its
// own in ~/.hive/repo-factories, and reads the factory from there as it reads any.
// The folder is named by the hash that git has the factory's tree by, so it never
// changes, and a card that started with it stays with it. The names of the repo
// and of the factory come after that, so that the path alone tells whose it is.
// Like an expanded factory, it is never removed, since a card may need it.

import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { HiveError } from "../error.ts";
import { isFolder, isOfFiles } from "../factory/expand.ts";
import { SPEC } from "../factory/factory.ts";
import { isThere } from "../factory/read.ts";
import { hiveFolder } from "../files.ts";
import { foldersCheckedAt, hasCheckedAt, hasOrigin, lastFetched, latestOf, readFolderChecked } from "../git/origin.ts";

/** The folder in ~/.hive that these factories are written into. */
const KEPT = "repo-factories";

/** The folder at a repo's root that its factories are in. */
export const HOLDS = "factories";

/** A factory that a repo holds: the folder that it is written into, and why it wasn't, when something in it is no file, git's objects of it can't be gone by, or hive can't write it. */
export interface HeldFactory {
  folder: string;
  problems?: string[];
  /** Only with problems that are of this computer, which a card that starts meets too, whatever origin has by then. */
  isUnkept?: true;
}

/** That the repo has no origin, so that it surely holds no factory that a card can go through. */
export class NoOrigin extends HiveError {}

/** Gives what `find` does, which is called only once, and only when it is needed. */
function once<T>(find: () => T): () => T {
  let found: { value: T } | undefined;
  return () => (found ??= { value: find() }).value;
}

/** A repo of a space, with the factories that it holds at one commit. That is asked for, and read, only when a factory is, so that a space that names none asks nothing. */
export class RepoAt {
  /** What the space calls the repo, by the first of its links. */
  readonly name: string;
  /** The repo's main folder. */
  readonly main: string;
  /** The checkout that git is run in. */
  readonly checkout: string;
  /** Whether that commit is the one that was last fetched, so that a card that starts may go by a newer one. */
  readonly isLastFetched: boolean;
  /** The hash of the tree of each folder in the repo's factories/, by its name. */
  private readonly trees: () => Map<string, string>;

  constructor({ name, main, checkout = main, isLastFetched = false }: { name: string; main: string; checkout?: string; isLastFetched?: boolean }, commitOf: () => string) {
    this.name = name;
    this.main = main;
    this.checkout = checkout;
    this.isLastFetched = isLastFetched;
    this.trees = once(() => new Map([...foldersCheckedAt(checkout, commitOf(), HOLDS)].filter(([name]) => !name.startsWith("."))));
  }

  /** What to call the branch that it is read on. */
  get branch(): string {
    return `origin's default branch${this.isLastFetched ? " as last fetched" : ""}`;
  }

  /** The names of the factories that it holds, in order: the folders with a factory.yaml, since a repo may have a factories/ for something else, and those of which hive can't tell, whose problems `held` gives. */
  names(): string[] {
    return [...this.trees()].filter(([name, tree]) => isThere(path.join(this.folderOf(name, tree), SPEC)) || this.mayHaveSpec(name, tree)).map(([name]) => name).sort();
  }

  private mayHaveSpec(name: string, tree: string): boolean {
    try {
      return hasCheckedAt(this.checkout, tree, SPEC, pathOf(name));
    } catch (error) {
      if (error instanceof HiveError) return true;
      throw error;
    }
  }

  /** The factory called `name`, written into its folder in ~/.hive unless it is there already, or null when the repo has no such folder. What a factory has to have isn't looked at. */
  held(name: string): HeldFactory | null {
    const tree = this.trees().get(name);
    if (tree === undefined) return null;
    const folder = this.folderOf(name, tree);
    if (isFolder(folder)) return { folder };
    const read = this.read(name, tree);
    if ("problems" in read) return { folder, problems: read.problems };
    try {
      keep(folder, tree, read.files);
      return { folder };
    } catch (error) {
      if (!isOfFiles(error)) throw error;
      return { folder, problems: [`hive can't keep it in ~/.hive/${KEPT}: ${error.message}`], isUnkept: true };
    }
  }

  /** What readFolderChecked gives of the factory called `name`. That git's objects of it can't be gone by is a problem of this factory alone. */
  private read(name: string, tree: string): ReturnType<typeof readFolderChecked> {
    try {
      return readFolderChecked(this.checkout, tree, pathOf(name));
    } catch (error) {
      if (error instanceof HiveError) return { problems: [error.message] };
      throw error;
    }
  }

  private folderOf(name: string, tree: string): string {
    return path.join(homedir(), ".hive", KEPT, tree, this.name, name);
  }
}

/** The repo with the newest commit of its default branch, for which origin is asked, since a card's agent can move the repo's own refs. It is for what a card goes by. */
export const asOnOrigin = (name: string, main: string, checkout = main): RepoAt => new RepoAt({ name, main, checkout }, () => latestOf(checkout).commit);

/** The repo with its default branch as it was last fetched, for what only lists its factories and doesn't ask origin. What reads one throws a NoOrigin when the repo has none, and another HiveError when git can't tell that branch's newest commit. */
export const asLastFetched = (name: string, main: string): RepoAt => new RepoAt({ name, main, isLastFetched: true }, () => {
  const commit = lastFetched(main);
  if (commit !== null) return commit;
  if (!hasOrigin(main)) throw new NoOrigin(`the repo ${name} has no origin, so it has no default branch to read a factory from`);
  throw new HiveError(`git doesn't know origin's default branch in ${main}. Run there: git fetch origin && git remote set-head origin --auto`);
});

/** Writes `files` into `folder`, that of a factory whose tree has the hash `tree`, whole or not at all. */
function keep(folder: string, tree: string, files: Map<string, { bytes: Buffer; runs: boolean }>): void {
  const partial = mkdtempSync(path.join(hiveFolder(KEPT), `${tree}.`));
  try {
    const writing = path.join(partial, "factory");
    for (const [name, { bytes, runs }] of files) {
      mkdirSync(path.dirname(path.join(writing, name)), { recursive: true });
      writeFileSync(path.join(writing, name), bytes, { flag: "wx", mode: runs ? 0o755 : 0o644 }); // On a Mac, two names that differ only in their capitals are one file, and neither may take the other's place.
    }
    mkdirSync(path.dirname(folder), { recursive: true });
    try {
      renameSync(writing, folder);
    } catch (error) {
      if (!isFolder(folder)) throw error; // Otherwise another hive has just written the same factory.
    }
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
}

/** The names of the repo and the factory that `folder` was written for, or null when it is no folder of such a factory. It goes by the path alone and reads nothing. */
export function heldIn(folder: string): { repo: string; name: string } | null {
  const [tree, repo, name, ...more] = path.relative(path.join(homedir(), ".hive", KEPT), path.resolve(folder)).split(path.sep);
  return tree === undefined || !/^[0-9a-f]{40,64}$/.test(tree) || repo === undefined || name === undefined || more.length > 0 ? null : { repo, name };
}

/** Where a repo has the factory called `name`, by its path from the repo's root. */
export const pathOf = (name: string): string => `${HOLDS}/${name}`;
