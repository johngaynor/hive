// The one line that runs of the tests wait in for a machine, whatever repo they
// are of. The run at its front takes the first machine to be free.
//
// Nothing has to keep the line going. Each run in it is a file, and so is each
// machine that has a run, and a file counts for as long as the process that made
// it is going. So a run whose hive was killed is out of the line, and no longer
// has its machine.

import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { isHeld, lock } from "./store.ts";

export interface Place {
  /** How many runs are ahead of this one. */
  ahead: () => number;
  leave: () => void;
}

/** Puts this process's run in the line, behind those that came before `since`, in milliseconds. */
export function joinLine(since: number): Place {
  const folder = folderOf("line");
  const own = `${since}-${process.pid}`;
  const leave = lock(path.join(folder, own));
  if (leave === null) throw new Error(`This process is in ${folder} already`);
  const ahead = () =>
    readdirSync(folder).filter((name) => {
      if (!/^\d+-\d+$/.test(name) || name >= own) return false; // A lock that is being made has a longer name.
      if (isHeld(path.join(folder, name))) return true;
      rmSync(path.join(folder, name), { force: true });
      return false;
    }).length;
  return { ahead, leave };
}

/** Keeps `machine`, or this one when that is null, to this process's run until the function it gives back is called. Gives null when another run has it. */
export function takeMachine(machine: string | null): (() => void) | null {
  return lock(fileOf(machine));
}

export function isTaken(machine: string): boolean {
  return isHeld(fileOf(machine));
}

function fileOf(machine: string | null): string {
  return path.join(folderOf("machines"), machine === null ? "this one" : encodeURIComponent(machine));
}

function folderOf(name: string): string {
  const folder = path.join(homedir(), ".hive", "tests", name);
  mkdirSync(folder, { recursive: true });
  return folder;
}
