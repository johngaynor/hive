// Keeps a run between commands, so that it can be picked up again, and to one
// hive at a time. Each card's worktree has one, in a file inside git's own
// folder, where no commit and no agent comes across it. It goes when the
// worktree is removed.

import { execFileSync } from "node:child_process";
import { existsSync, linkSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Handoff } from "./step.ts";

/** A card on its way through a factory. Where it has got to follows from its hand-offs. */
export interface Run {
  /** The factory's folder, as an absolute path. */
  factory: string;
  /** What the human wants done. */
  card: string;
  /** The link to the issue it came from, when that can be broken down into sub-issues. */
  issue?: string | undefined;
  /** The checkout it works in. */
  folder: string;
  /** When it began, in UTC. A run saved before hive kept this has none. */
  started?: string;
  handoffs: Handoff[];
}

/** The checkout that `folder` is in, or null when it isn't in one. */
export function checkoutOf(folder: string): string | null {
  try {
    return git(folder, "rev-parse", "--show-toplevel");
  } catch {
    return null;
  }
}

export function saveRun(run: Run): void {
  save(fileOf(run.folder), `${JSON.stringify(run, null, 2)}\n`);
}

/** Saves a file whole or not at all, since the watch may read it at any moment. */
function save(file: string, text: string): void {
  writeFileSync(`${file}.new`, text);
  renameSync(`${file}.new`, file);
}

/** The run kept in `checkout`, or null when none was started there. */
export function readRun(checkout: string): Run | null {
  const file = fileOf(checkout);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Run) : null;
}

/** Keeps the run in `checkout` to this process until the function it gives back is called. Gives null when a hive has it already. */
export function lockRun(checkout: string): (() => void) | null {
  return lock(fileOf(checkout, RUN_LOCK));
}

/** Whether a hive that is still going has the run in `checkout`. */
export function isLocked(checkout: string): boolean {
  return isHeld(fileOf(checkout, RUN_LOCK));
}

/** Keeps the tests in `checkout` to this process, as lockRun does its run. */
export function lockTests(checkout: string): (() => void) | null {
  return lock(fileOf(checkout, TESTS_LOCK));
}

/** Notes what hive does with the tests in `checkout`, which it has locked, such as `running the tests on mini`. */
export function noteTests(checkout: string, doing: string): void {
  save(fileOf(checkout, TESTS_NOTE), doing);
}

/** What hive does with the tests in `checkout`, and since when, or null when it isn't at them. */
export function readTests(checkout: string): { doing: string; since: Date } | null {
  if (!isHeld(fileOf(checkout, TESTS_LOCK))) return null;
  const file = fileOf(checkout, TESTS_NOTE);
  const since = statSync(file, { throwIfNoEntry: false })?.mtime;
  return since === undefined ? null : { doing: readFileSync(file, "utf8"), since };
}

const RUN_LOCK = "hive-run.lock";
const TESTS_LOCK = "hive-tests.lock";
const TESTS_NOTE = "hive-tests.txt";

function lock(file: string): (() => void) | null {
  if (isHeld(file)) return null;
  const free = () => rmSync(file, { force: true });
  free(); // A hive that was stopped leaves its lock behind.
  const own = `${file}.${process.pid}`;
  writeFileSync(own, holder(process.pid));
  try {
    linkSync(own, file); // Unlike a write, it fails when another hive got there first.
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return null;
  } finally {
    rmSync(own);
  }
  return free;
}

/** Whether the process that made the lock is still going. */
function isHeld(file: string): boolean {
  if (!existsSync(file)) return false;
  const by = readFileSync(file, "utf8");
  return by !== "" && by === holder(parseInt(by));
}

/** A process, by its id and when it started, since ids are used again. */
function holder(pid: number): string {
  try {
    const env = { ...process.env, LC_ALL: "C", TZ: "UTC" }; // So that every hive writes the time the same way.
    return `${pid} ${execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }).trim()}`;
  } catch {
    return ""; // There is no such process.
  }
}

/** When the run in `checkout` was last saved, which is when the step it is at began. */
export function savedAt(checkout: string): Date {
  return statSync(fileOf(checkout)).mtime;
}

function fileOf(checkout: string, name = "hive-run.json"): string {
  return git(checkout, "rev-parse", "--path-format=absolute", "--git-path", name);
}

/** Runs git in `folder` and gives back what it printed. When git fails, the error's `stderr` says why. */
export function git(folder: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
