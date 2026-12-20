// Notes which routine a throwaway checkout is of, and which process does it, in
// files inside git's own folder, which go with the checkout.

import { read, save } from "../files.ts";
import { fileOf } from "../git/git.ts";
import { heldSince, lock } from "../lock.ts";

/** The routine that a throwaway checkout is of. */
export interface RoutineNote {
  name: string;
  /** The folder of its report, which the output of each run of the tests is kept in. */
  kept: string;
  /** Whether its agent has ended, so that no run of the tests is to begin any more. */
  over?: boolean;
}

/** Notes that `checkout` is the throwaway checkout of a routine, so that the tests that run there are logged and kept as the routine's. It goes with the checkout. */
export function noteRoutine(checkout: string, routine: RoutineNote): void {
  save(fileOf(checkout, ROUTINE), JSON.stringify(routine));
}

/** The routine whose checkout `checkout` is, or null when it is no routine's. */
export function routineIn(checkout: string): RoutineNote | null {
  const note = read(fileOf(checkout, ROUTINE));
  return note === null ? null : (JSON.parse(note) as RoutineNote);
}

/** Notes that this process does the routine whose checkout `checkout` is, until the function it gives back is called. */
export function lockRoutine(checkout: string): () => void {
  return lock(fileOf(checkout, ROUTINE_LOCK), ROUTINE_RUNNING) ?? (() => {}); // No other process makes a checkout of that name.
}

/** The routine that runs in `checkout`, the process that does it, and since when, or null when none does, as once its hive was killed. */
export function routineRunning(checkout: string): { name: string; pid: number; since: Date } | null {
  const routine = routineIn(checkout);
  const held = routine && heldSince(fileOf(checkout, ROUTINE_LOCK), ROUTINE_RUNNING);
  return held && { name: routine.name, ...held };
}

/** What is so while the lock is held. */
const ROUTINE_RUNNING = "a routine is running in this checkout";

const ROUTINE = "hive-routine.txt";
const ROUTINE_LOCK = "hive-routine.lock";
