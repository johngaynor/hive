// Asks a repo's origin which commit is the newest on its default branch. What
// the repo's own refs say of that doesn't count: all of its worktrees share
// them, so a card's agent can point them at a commit that no one has reviewed.
// The hash of a commit can only ever mean that commit, so hive goes by that. But
// that holds only for content that was checked against it. The worktrees share
// the repo's objects too, where an agent can put another file in the place of
// one. Git was seen to refuse a commit like that, and a tree in `git ls-tree`,
// but to give such a file as if it were the real one. readCheckedAt checks all
// that it reads. The other functions here that read a file don't.

import { createHash } from "node:crypto";
import { HiveError, saidBy } from "../error.ts";
import { git, gitBytes, gitRaw, gitUnasked, works } from "./git.ts";
import { checkListing } from "./place.ts";

/** The default branch on origin. */
export interface Latest {
  /** Its name, such as main. */
  branch: string;
  /** The hash of its newest commit. */
  commit: string;
}

/**
 * How long hive waits for origin, in seconds: the limit of each try, and the
 * pause between two. A connection that was cut, as when the computer slept,
 * could otherwise keep hive waiting for good. A stalled call gives no answer
 * however long it is given, and a sound one takes well under a second, so the
 * first tries are short. The last has the whole minute, for a fetch that is
 * slow but works. So one stall holds what asked for at most about 94
 * seconds, not three whole minutes. Tests change it.
 */
export const PATIENCE = { limits: [15, 15, 60], pause: 2 };

/** What git says when it couldn't reach origin, as against origin's refusal, which asking again wouldn't change. */
const UNREACHED = [
  /Could not resolve host/i,
  /Failed to connect/i,
  /Connection (refused|reset|timed out)/i,
  /Operation timed out/i,
  /Network is unreachable/i,
  /ssh: connect to host/i,
  /early EOF/i,
  /unexpected disconnect/i,
  /RPC failed/i,
];

const DEFAULT_BRANCH = "the repo's default branch";
const NEWEST = "the pull request's newest commit";

/** Whether the repo that `checkout` is of has a remote called origin. */
export function hasOrigin(checkout: string): boolean {
  return works(checkout, "remote", "get-url", "origin");
}

/** Asks origin for its default branch, and brings in that branch's newest commit. */
export function latestOf(checkout: string): Latest {
  const latest = askOrigin(checkout);
  bringIn(checkout, latest);
  return latest;
}

/** Fetches the commit when it isn't here yet. */
export function bringIn(checkout: string, { commit }: Pick<Latest, "commit">, what = DEFAULT_BRANCH): void {
  if (isHere(checkout, commit)) return;
  checkListing(checkout); // Here too, since ask would say of it that GitHub couldn't be asked.
  ask(checkout, what, "fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "origin", commit);
}

/** Asks origin for its default branch. The commit that it names may not be here yet. */
export function askOrigin(checkout: string): Latest {
  const latest = latestIn(ask(checkout, DEFAULT_BRANCH, "ls-remote", "--symref", "origin", "HEAD"));
  if (latest === null) throw new HiveError("The repo's origin has no default branch with a commit on it. Set one on GitHub.");
  return latest;
}

/** The newest commit of the default branch of `owner`/`repo` on github.com, or why there is none to give, as a sentence. It fetches nothing. git starts in /, where no agent can write, so that it finds no repo upwards whose settings an agent made, such as one in the temporary folder. Those can name a program for it to run, or another repo to ask. */
export function newestOf(owner: string, repo: string): { commit: string } | { why: string } {
  const asked = patiently((timeout) => gitUnasked("/", timeout, "ls-remote", "--symref", `https://github.com/${owner}/${repo}.git`, "HEAD"));
  if ("why" in asked) return { why: `GitHub couldn't be asked for the newest commit of ${owner}/${repo}: ${asked.why}` };
  return latestIn(asked.printed) ?? { why: `${owner}/${repo} on GitHub has no default branch with a commit on it.` };
}

/** The default branch that `git ls-remote --symref <repo> HEAD` printed, or null when the repo has none with a commit on it. */
function latestIn(printed: string): Latest | null {
  const lines = printed.split("\n").map((line) => line.split("\t"));
  // It also lists each branch whose name ends in /HEAD, and an agent can push one of those.
  const heads = lines.flatMap(([value, name]) => (name === "HEAD" ? [value!] : []));
  const branch = heads.find((value) => value.startsWith("ref: refs/heads/"))?.slice("ref: refs/heads/".length);
  const commit = heads.find((value) => /^[0-9a-f]{40,64}$/.test(value));
  return branch === undefined || commit === undefined ? null : { branch, commit };
}

/** The text of a file in a commit, or null when the commit has no such file. `file` is its path from the repo's root. */
export function readAt(checkout: string, commit: string, file: string): string | null {
  if (git(checkout, "ls-tree", "--full-tree", commit, "--", file) === "") return null;
  return git(checkout, "cat-file", "blob", `${commit}:${file}`);
}

/**
 * The text of a file at the repo's root, as readAt gives it, but only when it is
 * what the commit really holds: the commit, its tree and the file are each
 * checked against their hash. Throws a HiveError when one doesn't match, or when
 * git can't read it, and another error when the commit has no file by that name,
 * but a folder or a submodule.
 */
export function readCheckedAt(checkout: string, commit: string, file: string): string | null {
  const read = (type: "commit" | "tree" | "blob", hash: string): Buffer => {
    let content: Buffer;
    try {
      content = gitBytes(checkout, { maxBuffer: Infinity }, "cat-file", type, hash);
    } catch (error) {
      throw error instanceof HiveError ? error : new HiveError(`git can't read the ${type} ${hash} in its objects, which hive needs for ${file}: ${saidBy(error)}. If it is damaged, git fsck in the repo lists it.`);
    }
    const made = createHash(hash.length === 40 ? "sha1" : "sha256").update(`${type} ${content.length}\0`).update(content).digest("hex");
    if (made !== hash) throw new HiveError(`The content of the ${type} ${hash} in git's objects doesn't match its hash, so hive doesn't go by it for ${file}. Run git fsck in the repo, which lists what is damaged.`);
    return content;
  };
  const tree = read("commit", commit).toString("latin1", "tree ".length, "tree ".length + commit.length); // Its first line is always that.
  const entry = entryOf(read("tree", tree), file, commit.length / 2);
  if (entry === null) return null;
  if (!/^1[02]0/.test(entry.mode)) throw new Error("it is no file there"); // A folder is 40000, and a submodule 160000.
  return read("blob", entry.hash).toString("utf8").trim();
}

/** What a tree has for `name`, or null when it has no such entry. Each entry is its mode, a space, its name, a NUL and its hash, in `size` bytes. */
function entryOf(tree: Buffer, name: string, size: number): { mode: string; hash: string } | null {
  for (let at = 0; at < tree.length; ) {
    const [space, end] = [tree.indexOf(" ", at), tree.indexOf(0, at)];
    if (tree.subarray(space + 1, end).equals(Buffer.from(name))) return { mode: tree.toString("latin1", at, space), hash: tree.toString("hex", end + 1, end + 1 + size) };
    at = end + 1 + size;
  }
  return null;
}

/** The same as readAt, but a link is followed to the file it names in the commit. One that leads out of the repo, or to nothing, gives null. */
export function readLinkedAt(checkout: string, commit: string, file: string): string | null {
  const found = gitRaw(checkout, { input: `${commit}:${file}\n` }, "cat-file", "--batch-check", "--follow-symlinks");
  const blob = /^([0-9a-f]{40,64}) blob \d+\n$/.exec(found)?.[1]; // For any other, git says what it is instead, such as dangling.
  return blob === undefined ? null : git(checkout, "cat-file", "blob", blob);
}

/**
 * The files that a pull request with `commit` as its newest changes, by their
 * paths from the repo's root. A renamed one is there by both its names. GitHub
 * would list only the first 100, and a renamed one only by its new name.
 * `checkout` is the repo's main folder, and `latest` is here already.
 */
export function filesChanged(checkout: string, latest: Latest, commit: string): string[] {
  bringIn(checkout, { commit }, NEWEST);
  try {
    return git(checkout, "diff", "--name-only", "--no-renames", "--no-relative", "--ignore-submodules=dirty", "-z", `${latest.commit}...${commit}`).split("\0").filter((file) => file !== "");
  } catch (error) {
    throw new HiveError(`git can't tell which files the pull request changes: ${saidBy(error)}`);
  }
}

/**
 * Whether a pull request with `commit` as its newest has nothing on top of
 * `seen` but merges of the default branch, each just as git makes it by itself.
 * Both `git merge` and GitHub's update of a branch have what is merged in as
 * the second parent. `checkout` and `latest` are as in filesChanged.
 */
export function onlyMergedSince(checkout: string, latest: Latest, seen: string, commit: string): boolean {
  bringIn(checkout, { commit }, NEWEST);
  try {
    for (let at = commit; at !== seen; ) {
      const [, first, second, ...more] = git(checkout, "rev-list", "--parents", "--max-count=1", at).split(" ");
      if (first === undefined || second === undefined || more.length > 0) return false;
      if (!works(checkout, "merge-base", "--is-ancestor", second, latest.commit)) return false;
      if (git(checkout, "rev-parse", `${at}^{tree}`) !== mergedTree(checkout, first, second)) return false;
      at = first;
    }
    return true;
  } catch (error) {
    throw new HiveError(`git can't tell whether the pull request has only what was reviewed: ${saidBy(error)}`);
  }
}

/** The files that git has when it merges `second` into `first` by itself, as the hash of their tree, or null when the two conflict. It changes nothing in the checkout. */
function mergedTree(checkout: string, first: string, second: string): string | null {
  try {
    return git(checkout, "merge-tree", "--write-tree", "--no-messages", first, second);
  } catch (error) {
    if ((error as { status?: number | null }).status === 1) return null; // Any other status is a failure.
    throw error;
  }
}

/** Whether the repo that `checkout` is of has the commit already, by its hash. */
export function isHere(checkout: string, commit: string): boolean {
  return works(checkout, "cat-file", "-e", `${commit}^{commit}`);
}

/** Runs a git command that asks origin for `what`, as patiently does, and gives back what it printed. */
function ask(checkout: string, what: string, ...args: string[]): string {
  const asked = patiently((timeout) => gitRaw(checkout, { timeout }, ...args).trim());
  if ("why" in asked) throw new HiveError(`GitHub couldn't be asked for ${what}: ${asked.why}`);
  return asked.printed;
}

/**
 * Gives back what `run` does, which runs a git command that asks a repo
 * elsewhere, for at most the milliseconds that it is given, or why that failed.
 * When the repo gives no answer or can't be reached, it runs it again, as
 * PATIENCE says. A refusal fails at once.
 */
export function patiently(run: (timeout: number) => string): { printed: string } | { why: string } {
  const { limits, pause } = PATIENCE;
  for (let tried = 1; ; tried++) {
    const seconds = limits[tried - 1]!;
    try {
      return { printed: run(seconds * 1000) };
    } catch (error) {
      const timedOut = (error as NodeJS.ErrnoException).code === "ETIMEDOUT";
      const why = timedOut ? `it gave no answer in ${seconds} ${seconds === 1 ? "second" : "seconds"}` : saidBy(error);
      if (!timedOut && !UNREACHED.some((said) => said.test(why))) return { why };
      if (tried === limits.length) return { why: `${why}, the last of ${tried} tries` };
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause * 1000);
    }
  }
}
