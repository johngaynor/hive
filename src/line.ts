// The one line that runs of the tests wait in for a machine, whatever repo they
// are of. The run at its front takes the first machine to be free.
//
// Nothing has to keep the line going. Each run in it is a file, and so is each
// machine that has a run, and a file counts for as long as the process that made
// it is going. So a run whose hive was killed is out of the line, and no longer
// has its machine. When ps can't say whether a process is going, it counts as
// going, since the runs look again soon. Which checkout a machine's run is of is in a file of its own,
// for the Herdr panel, and nothing here goes by it.

import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { HiveError } from "./error.ts";
import { isHeld, lock, save } from "./store.ts";

export interface Place {
  /** How many runs are ahead of this one. */
  ahead: () => number;
  leave: () => void;
}

/** Puts this process's run in the line, behind those that came before `since`, in milliseconds. */
export function joinLine(since: number): Place {
  const folder = folderOf("line");
  const own = `${since}-${process.pid}`;
  const leave = lock(path.join(folder, own), IN_LINE);
  if (leave === null) throw new Error(`This process is in ${folder} already`);
  return { ahead: () => waiting((name) => name < own), leave };
}

/** How many runs are in the line, of those whose files have a name that `counts`. */
export function waiting(counts = (_name: string) => true): number {
  const folder = folderOf("line");
  return readdirSync(folder).filter((name) => {
    if (!/^\d+-\d+$/.test(name) || !counts(name)) return false; // A lock that is being made has a longer name.
    if (unlessUnsure(() => isHeld(path.join(folder, name), IN_LINE), true)) return true;
    rmSync(path.join(folder, name), { force: true });
    return false;
  }).length;
}

/** Keeps `machine`, or this one when that is null, to this process's run of the tests of `checkout` until the function it gives back is called. Gives null when another run has it, or may have. A run that began before it could take the machine says when, in `began`. */
export function takeMachine(machine: string | null, checkout: string, began?: Date): (() => void) | null {
  const [taken, file] = [fileOf("machines", machine), fileOf("checkouts", machine)];
  const free = unlessUnsure(() => lock(taken, HAS_MACHINE), null);
  if (free === null) return null;
  const note = () => {
    try {
      save(file, checkout);
      if (began !== undefined) utimesSync(taken, began, began); // Its time says since when the run goes on.
    } catch {
      // Such as a disk that is full. The run counts for more than what the panel can say of it.
    }
  };
  note();
  return () => {
    note(); // Again, since its time now says when the machine was last in use.
    free();
  };
}

export function isTaken(machine: string): boolean {
  return hasRun(fileOf("machines", machine));
}

/** What the runs started on this computer do with `machine`, or with this one when that is null. */
export function useOf(machine: string | null): { taken: boolean; since: Date | null; checkout: string | null } {
  const [file, note] = [fileOf("machines", machine), fileOf("checkouts", machine)];
  const taken = hasRun(file);
  const [began, noted] = [file, note].map((name) => statSync(name, { throwIfNoEntry: false })?.mtime);
  // With a lock left behind by a hive that was killed, no one knows when its run ended.
  if (!taken) return { taken, since: began === undefined ? (noted ?? null) : null, checkout: null };
  // An older hive takes a machine without saying for which checkout, and leaves the note of the run before.
  const isIts = began !== undefined && noted !== undefined && noted >= began;
  return { taken, since: began ?? null, checkout: isIts ? readFileSync(note, "utf8") : null };
}

/** Whether the machine whose lock is `file` has a run, or may have. */
function hasRun(file: string): boolean {
  return unlessUnsure(() => isHeld(file, HAS_MACHINE), true);
}

/** What is so while each lock is held. */
const IN_LINE = "this run is in the line for a machine";
const HAS_MACHINE = "a run of the tests has this machine";

/** What `ask` gives, or `unsure` when ps can't say whether a lock is held. A run that waits looks again soon, and an error would take it out of the line. */
function unlessUnsure<T>(ask: () => T, unsure: T): T {
  try {
    return ask();
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return unsure;
  }
}

function fileOf(folder: "machines" | "checkouts", machine: string | null): string {
  return path.join(folderOf(folder), machine === null ? "this one" : encodeURIComponent(machine));
}

function folderOf(name: string): string {
  const folder = path.join(homedir(), ".hive", "tests", name);
  mkdirSync(folder, { recursive: true });
  return folder;
}
