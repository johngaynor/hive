// Runs git, and finds hive's files in git's own folder: a card's beside its
// worktree, where no commit and no agent comes across them, and those of no one
// card in the folder that all of the repo's worktrees share.

import { execFile, execFileSync } from "node:child_process";
import type { ExecFileSyncOptionsWithBufferEncoding } from "node:child_process";
import { accessSync, appendFileSync, constants, existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { HiveError } from "../error.ts";
import { read } from "../files.ts";
import { checkListing, checkPlace, signed, wentPast } from "./place.ts";
import type { NoGitInMain } from "./place.ts";

/** The checkout that `folder` is in, or null when it isn't in one. Throws, as git does, when it is in a worktree whose .git was replaced, or in a main folder whose git folder has a commondir. */
export function checkoutOf(folder: string): string | null {
  try {
    return git(folder, "rev-parse", "--show-toplevel");
  } catch (error) {
    if (error instanceof HiveError) throw error;
    return null;
  }
}

/** Has git leave the folder called `name` at the root of `checkout` alone, so that it shows as no change. It does so in all of the repo's worktrees from then on. */
export function ignoreFolder(checkout: string, name: string): void {
  const line = `/${name}/`;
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
 * What every git that hive runs is given before its command, but for the one of
 * settingOf, which only reads what the settings are without it. Git can have refs
 * that put another commit in the place of one, and an agent can make those, so
 * here they don't count. This git also runs outside every sandbox, and what an
 * agent, a test or a container wrote in the worktree could have it run a
 * program there, so it runs no hook that is a file, wherever the repo has them,
 * and no core.fsmonitor. Git gives what -c sets on to the git that it starts in
 * a submodule, or in a repo inside the worktree that is staged, whose own config
 * could name one. The hooks that git's config sets are for withoutHooks.
 */
const ALWAYS = ["--no-replace-objects", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];

/** The commands of git's that change no ref, index or file, and so run no hook. A git that is given another command, or an option first, has the hooks of its config turned off. */
const HOOKLESS = new Set(["cat-file", "for-each-ref", "ls-files", "ls-remote", "ls-tree", "merge-base", "merge-tree", "rev-list", "rev-parse", "show-ref"]);

/** Has git print the settings of each hook that its config sets, as hook.<name>.command, which git runs from 2.54 on and core.hooksPath doesn't turn off. It exits with 1 when there are none. */
const LIST_HOOKS = [...ALWAYS, "config", "--null", "--name-only", "--get-regexp", "^hook\\..*\\."];

/** The variable that has git read `false` for a hook. */
const OFF = "HIVE_HOOK_ENABLED";

/**
 * What git is given before its command to turn off the hooks that LIST_HOOKS
 * `printed`, each by its name. Such a name can have a = in it, which -c would
 * take for the end of the setting. Two kinds of hook stay on. One is set only
 * for a worktree that the git starts another git in, as `git worktree add` and
 * `git worktree remove` do: under an includeIf for its branch or git folder, or
 * in its config.worktree. The list is of the folder that hive runs git in, and
 * doesn't have it. The other has a name that isn't UTF-8, which Node can't give on.
 */
function withoutHooks(printed: string): string[] {
  const names = new Set(printed.split("\0").filter((key) => key !== "").map((key) => key.slice("hook.".length, key.lastIndexOf("."))));
  return [...names].map((name) => `--config-env=hook.${name}.enabled=${OFF}`);
}

/**
 * Runs git in `folder` and gives back what it printed. When git fails, the
 * error's `stderr` says why. Every git of hive's goes through this file, since
 * hooks are turned off nowhere else. A status or a diff that looks at a worktree,
 * or at what a pull request changes, is to have --ignore-submodules=dirty, which
 * still sees a submodule at another commit, whatever the repo's settings say,
 * but starts no git inside it, and so sees no edits there. In a worktree that
 * hive made and that no longer leads to its own git folders, and in a main folder
 * whose git folder has a commondir, it starts no git, and throws a HiveError, as
 * checkPlace says. So does each function here that runs git.
 * A git that lists, makes or removes a worktree, deletes a branch or fetches goes
 * through all of the repo's worktrees. While one of them keeps it from that, it
 * isn't started either, as checkListing says.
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

/** What gitRaw takes besides git's own arguments. */
interface Raw {
  /** What git reads on its stdin, which is empty without it. */
  input?: string;
  /** After how many milliseconds git is stopped, as in gitUnasked. */
  timeout?: number;
  /** How much git may print, in bytes, when that is more than Node takes by itself. */
  maxBuffer?: number;
  /** What git's environment has besides hive's own. One that is undefined is left out of hive's own too. */
  env?: NodeJS.ProcessEnv;
}

/** Runs git as git does, but gives back all that it printed, with the space at its ends. */
export function gitRaw(folder: string, raw: Raw, ...args: string[]): string {
  const { all, options } = startOf(folder, raw, args);
  return execFileSync("git", all, { ...options, encoding: "utf8" });
}

/** The same, but gives back the very bytes that git printed, for what may not be text, such as a tree. The error's `stderr` is text all the same. */
export function gitBytes(folder: string, raw: Raw, ...args: string[]): Buffer {
  const { all, options } = startOf(folder, raw, args);
  try {
    return execFileSync("git", all, options);
  } catch (error) {
    const failed = error as { stderr?: unknown };
    if (Buffer.isBuffer(failed.stderr)) failed.stderr = failed.stderr.toString("utf8");
    throw error;
  }
}

/** What gitRaw and gitBytes start git with, once hive may start it in `folder`. */
function startOf(folder: string, { input, env, ...limits }: Raw, args: string[]): { all: string[]; options: ExecFileSyncOptionsWithBufferEncoding } {
  checkPlace(folder); // First, since hooksOff starts a git too.
  if (goesThroughAll(args)) checkListing(folder);
  const all = [...ALWAYS, ...hooksOff(folder, args), ...args];
  return { all, options: { ...limits, cwd: folder, input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], env: { ...process.env, ...env, [OFF]: "false" } } };
}

/** Whether a git with `args` goes through all of the repo's worktrees. A fetch does, to see which commits are here already. */
function goesThroughAll(args: string[]): boolean {
  return args[0] === "worktree" || args[0] === "fetch" || (args[0] === "branch" && args.includes("-D"));
}

/** The value of `setting` for a git in `folder` with the environment `env`, or undefined when that git gives none. `how` has options of `git config`. This git gets nothing of ALWAYS, whose settings would be the answer. It only reads git's settings, and so runs no hook and no core.fsmonitor. */
export function settingOf(folder: string, env: NodeJS.ProcessEnv, setting: string, ...how: string[]): string | undefined {
  checkPlace(folder);
  try {
    return execFileSync("git", ["config", "--null", ...how, "--get", setting], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env }).replace(/\0$/, "");
  } catch (error) {
    if ((error as { status?: number | null }).status === 1) return undefined; // It isn't set, or git has no path for it. Any other status is a failure.
    throw error;
  }
}

/**
 * Whether the repo with the git folder `gitDir`, which git goes by in `folder`, has
 * no checkout there, as a bare repo has none. `inGitFolder` is as NoGitInMain has
 * it. A commondir in the git folder counts for nothing here. The settings there say
 * it, as they do to git: there is none with core.bare on, and else there is one
 * where core.worktree names it, or where git comes to a .git before the git folder
 * itself. But core.bare doesn't count where the git folder has an index, though
 * git finds no checkout then either. Such a repo is taken for one with files, in
 * which something has set it, since git makes no index in a bare repo by itself:
 * each of its worktrees has one in its own git folder. Where git went past a .git
 * that it can't use, though, `folder` isn't in that repo, but in one that is
 * damaged, so core.bare counts there, index or not. When the settings can't be
 * read, this says no, since git can't open the repo then, and says why.
 */
export function hasNoCheckout(folder: string, { gitDir, inGitFolder }: Pick<NoGitInMain, "gitDir" | "inGitFolder">): boolean {
  try {
    const value = settingsIn(gitDir);
    if (value === null) return inGitFolder;
    const isBare = value("core.bare", "--bool") === "true" && (!existsSync(path.join(gitDir, "index")) || wentPast(folder, gitDir));
    return isBare || (inGitFolder && value("core.worktree") === undefined);
  } catch {
    return false;
  }
}

/** What gives the value of a setting in the git folder `gitDir`, or undefined when it isn't set there, or null when git goes by none of the settings there, since they have no version. `how` is as settingOf takes it. It throws when they can't be read. The git that reads them is given them as files and starts in /, so it obeys none of them. */
function settingsIn(gitDir: string): ((setting: string, ...how: string[]) => string | undefined) | null {
  const valueIn = (name: string, setting: string, ...how: string[]) => {
    const file = path.join(gitDir, name);
    const found = statSync(file, { throwIfNoEntry: false });
    if (found === undefined) return undefined;
    if (!found.isFile()) throw new Error(`${file} is no regular file`);
    accessSync(file, constants.R_OK); // git config says of a file that it may not read that it sets nothing.
    return settingOf("/", process.env, setting, "--file", file, ...how);
  };
  if (valueIn("config", "core.repositoryFormatVersion") === undefined) return null;
  const files = valueIn("config", "extensions.worktreeConfig", "--bool") === "true" ? ["config.worktree", "config"] : ["config"];
  return (setting, ...how) => files.map((name) => valueIn(name, setting, ...how)).find((one) => one !== undefined);
}

/** Why git finds no checkout in `folder`, on one line and with how to put it right, when that is since core.bare is on for a repo that hasNoCheckout takes for one with files. Git goes on in the repo's worktrees then. It is null when git finds none for any other reason, as in a bare repo, where it fails or where it went past a .git that it can't use, and where hive runs no git. */
export function whyHidden(folder: string): string | null {
  try {
    const [inGitFolder, ...rest] = git(folder, "rev-parse", "--is-inside-git-dir", "--absolute-git-dir").split("\n");
    const gitDir = rest.join("\n");
    if (hasNoCheckout(folder, { gitDir, inGitFolder: inGitFolder === "true" }) || settingsIn(gitDir)?.("core.bare", "--bool") !== "true") return null;
    const own = signed(gitDir);
    return `git finds no checkout in ${signed(folder)}, since core.bare is on for its repo, as for a bare one. hive takes it for a repo with files, since its git folder, ${own}, has an index. If that is right, set core.bare to false in the settings there. If it is to be bare, remove ${own}/index instead.`;
  } catch {
    return null;
  }
}

/** What turns off the hooks that git's config sets in `folder`, as withoutHooks says, for a git with `args`. When git can't list them, that is an error, as it would be for the git itself. */
function hooksOff(folder: string, args: string[]): string[] {
  if (HOOKLESS.has(args[0]!)) return [];
  try {
    return withoutHooks(execFileSync("git", LIST_HOOKS, { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
  } catch (error) {
    if ((error as { status?: number | null }).status === 1) return [];
    throw error;
  }
}

/** The same as hooksOff, for gitAside. */
async function hooksOffAside(folder: string, limits: { timeout?: number; signal?: AbortSignal }, args: string[]): Promise<string[]> {
  if (HOOKLESS.has(args[0]!)) return [];
  try {
    return withoutHooks((await promisify(execFile)("git", LIST_HOOKS, { ...limits, cwd: folder })).stdout);
  } catch (error) {
    if ((error as { code?: number | string | null }).code === 1) return [];
    throw error;
  }
}

/** Runs git as gitRaw does, without holding up what else this process does. It is stopped after `timeout` milliseconds, or on `signal`. */
export async function gitAside(folder: string, limits: { timeout?: number; signal?: AbortSignal }, ...args: string[]): Promise<string> {
  checkPlace(folder);
  if (goesThroughAll(args)) checkListing(folder);
  const off = await hooksOffAside(folder, limits, args);
  return (await promisify(execFile)("git", [...ALWAYS, ...off, ...args], { ...limits, cwd: folder, env: { ...process.env, [OFF]: "false" } })).stdout;
}

function gitWith(folder: string, env: Record<string, string>, args: string[], timeout?: number): string {
  return gitRaw(folder, { env, timeout }, ...args).trim();
}

/** Whether `error`, which a git of hive's threw, is that git couldn't be started, as while the computer can start no more processes. Node says the same when the folder that git is to start in can't be entered, for which there is whyShut. A git that failed, or that was stopped, had started. */
export function neverStarted(error: unknown): boolean {
  const { syscall, pid } = error as { syscall?: string; pid?: number };
  return syscall === "spawnSync git" && pid === 0;
}

/** Why `folder` can't be entered, such as that it is gone, or null when it can. */
export function whyShut(folder: string): string | null {
  try {
    accessSync(folder, constants.X_OK);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/** Whether a git command succeeds. One that a signal ended, as by Ctrl-C, or that hive didn't start, as where the worktree's .git was replaced, gave no answer, so that is an error and not a no. One that couldn't be started counts as a no, since what asks goes on at that, such as a pass of the watch. */
export function works(folder: string, ...args: string[]): boolean {
  try {
    return worksOnceStarted(folder, ...args);
  } catch (error) {
    if (neverStarted(error)) return false;
    throw error;
  }
}

/** As works, but one that couldn't be started is an error too, which neverStarted tells, for what can ask again later. */
export function worksOnceStarted(folder: string, ...args: string[]): boolean {
  try {
    git(folder, ...args);
    return true;
  } catch (error) {
    if (error instanceof HiveError || (error as { signal?: string | null }).signal || neverStarted(error)) throw error;
    return false;
  }
}
