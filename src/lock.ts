// Keeps something to one hive at a time, with a file that names the process
// that has it, by its id and when it started.

import { execFileSync } from "node:child_process";
import { linkSync, rmSync, statSync } from "node:fs";
import { HiveError } from "./error.ts";
import { read, writeOwn } from "./files.ts";

// Every function here that asks whether a lock is held throws a HiveError when ps can't say, so that a caller stops rather than goes on beside another hive.

/** That HiveError, for a caller that asks again later. */
export class PsFailed extends HiveError {}

/**
 * Makes `file` name this process, until the function it gives back is called.
 * Gives null when it names another that is still going. `what` is what is so
 * while it is held, such as `this card is running`, for the HiveError when ps
 * can't say. The file is then left as it was.
 */
export function lock(file: string, what: string): (() => void) | null {
  const left = read(file);
  if (isHeld(file, what)) return null;
  const self = asked(`Couldn't note that ${what}`, process.pid);
  const free = () => rmSync(file, { force: true });
  if (left !== null && read(file) === left) free(); // A hive that was stopped leaves its lock behind. Another hive may have seen so too, and have put its own there meanwhile.
  const own = `${file}.${process.pid}`;
  writeOwn(own, self);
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

/** Whether the process that the lock names is still going. Throws a HiveError when ps can't say, with `what`, as lock does. */
export function isHeld(file: string, what: string): boolean {
  const by = read(file) ?? "";
  const pid = parseInt(by);
  return pid > 0 && by === asked(`Couldn't tell whether ${what}`, pid);
}

/** The process that holds the lock, or null when none does. Throws as isHeld does. */
export function heldBy(file: string, what: string): number | null {
  return isHeld(file, what) ? parseInt(read(file) ?? "") || null : null;
}

/** The process that holds the lock, and since when, or null when none does. Throws as isHeld does. */
export function heldSince(file: string, what: string): { pid: number; since: Date } | null {
  const [since, pid] = [statSync(file, { throwIfNoEntry: false })?.mtime, parseInt(read(file) ?? "")];
  return since !== undefined && isHeld(file, what) ? { pid, since } : null;
}

/** This process, as a lock names it, for isGoing. Throws a HiveError when ps can't say when it started. */
export function thisProcess(): string {
  return asked("Couldn't tell when this hive started", process.pid);
}

/** Whether the process that thisProcess gave `by` in is still going. It asks ps only when some process has that id. Throws a HiveError when ps can't say. */
export function isGoing(by: string): boolean {
  const pid = parseInt(by);
  return pid > 0 && !hasEnded(pid) && by === asked(`Couldn't tell whether the process ${pid} is going`, pid);
}

/** What holder gives, or a HiveError that starts with `failure`. */
export function asked(failure: string, pid: number): string {
  try {
    return holder(pid);
  } catch (error) {
    throw new PsFailed(`${failure}, since ${(error as Error).message}`);
  }
}

/**
 * A process, by its id and when it started, since ids are used again. Empty when
 * it has ended, also when its parent has yet to ask how. A watch never does that
 * for the hives that it started before it started itself again. Throws a
 * HiveError when ps can't say.
 */
export function holder(pid: number): string {
  try {
    const env = { ...process.env, LC_ALL: "C", TZ: "UTC" }; // So that every hive writes the time the same way.
    const said = execFileSync("ps", ["-o", "stat=", "-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }).trim();
    const [, state = "", started = ""] = /^(\S+)\s+(.*)$/.exec(said) ?? [];
    return state.startsWith("Z") ? "" : `${pid} ${started}`;
  } catch (error) {
    const { status, stderr, message } = error as Error & { status?: number | null; stderr?: string | null };
    const said = stderr?.trim() ?? "";
    // For a process that has ended, ps exits with 1 and says nothing. It may also complain of an id that is too high.
    if ((status === 1 && said === "") || hasEnded(pid)) return "";
    throw new PsFailed(`ps failed: ${(said || message).split("\n")[0]}`);
  }
}

/** Whether no process has this id. One that has it may still be another than before, which only ps can tell. */
function hasEnded(pid: number): boolean {
  try {
    process.kill(pid, 0); // This sends it nothing.
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}
