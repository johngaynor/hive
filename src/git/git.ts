// Runs git, and finds hive's files in git's own folder: a card's beside its
// worktree, where no commit and no agent comes across them, and those of no one
// card in the folder that all of the repo's worktrees share.

import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { read } from "../files.ts";

/** The checkout that `folder` is in, or null when it isn't in one. */
export function checkoutOf(folder: string): string | null {
  try {
    return git(folder, "rev-parse", "--show-toplevel");
  } catch {
    return null;
  }
}

/** Has git leave the folder called `name` at the root of `checkout` alone, so that it shows as no change. It does so in all of the repo's worktrees from then on. */
export function ignoreFolder(checkout: string, name: string): void {
  ignore(checkout, `/${name}/`);
}

/** Has git leave the file called `name` at the root of `checkout` alone, as ignoreFolder does a folder. */
export function ignoreFile(checkout: string, name: string): void {
  ignore(checkout, `/${name}`);
}

function ignore(checkout: string, line: string): void {
  const file = fileOf(checkout, "info/exclude");
  const had = read(file) ?? "";
  if (had.split("\n").includes(line)) return;
  mkdirSync(path.dirname(file), { recursive: true }); // A git folder made from an empty template has no info folder.
  appendFileSync(file, `${had === "" || had.endsWith("\n") ? "" : "\n"}${line}\n`);
}

/** A file in the folder that all of the repo's worktrees share, for what is of no one card, such as a watch, which is over them all. */
export function sharedFile(checkout: string, name: string): string {
  return path.join(git(checkout, "rev-parse", "--path-format=absolute", "--git-common-dir"), name);
}

/** A file of hive's for `checkout` alone, in git's own folder. It goes when the worktree does. */
export function fileOf(checkout: string, name = "hive-run.json"): string {
  return git(checkout, "rev-parse", "--path-format=absolute", "--git-path", name);
}

/** What git sets to say which repo it is in, for what it runs itself, such as a hook. `git rev-parse --local-env-vars` lists them, with two more that hold settings, which someone may have set on purpose. */
const REPO_VARIABLES = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
];

// With them, git goes to that repo whatever folder it is run in. They go as this file loads, which every script
// of hive's that starts git does, and so do its tests. So nothing that hive starts gets them, such as gh or a repo's tests.
for (const name of REPO_VARIABLES) delete process.env[name];

/**
 * Runs git in `folder` and gives back what it printed. When git fails, the
 * error's `stderr` says why. Git can have refs that put another commit in the
 * place of one, and an agent can make those, so here they don't count.
 */
export function git(folder: string, ...args: string[]): string {
  return gitWith(folder, {}, args);
}

/** Runs git as git does, with the index in the file `index` in place of the checkout's own, so that what it stages there leaves the checkout's index alone. */
export function gitIndexed(folder: string, index: string, ...args: string[]): string {
  return gitWith(folder, { GIT_INDEX_FILE: index }, args);
}

/**
 * Runs git as git does, for what reaches a repo elsewhere and the watch may run
 * with no one there to answer. git asks for no name or password then, but takes
 * those that a credential helper has. It is stopped after `timeout`
 * milliseconds, with an error whose code is ETIMEDOUT.
 */
export function gitUnasked(folder: string, timeout: number, ...args: string[]): string {
  // An empty GIT_ASKPASS stands for no program, and has git look at neither core.askPass nor SSH_ASKPASS. The last is for the helper that comes with git on Windows and many Macs, which opens a window of its own.
  return gitWith(folder, { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "never" }, args, timeout);
}

function gitWith(folder: string, env: Record<string, string>, args: string[], timeout?: number): string {
  return execFileSync("git", ["--no-replace-objects", ...args], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env }, timeout }).trim();
}

/** Whether a git command succeeds. One that a signal ended, as by Ctrl-C, gave no answer, so that is an error and not a no. */
export function works(folder: string, ...args: string[]): boolean {
  try {
    git(folder, ...args);
    return true;
  } catch (error) {
    if ((error as { signal?: string | null }).signal) throw error;
    return false;
  }
}
