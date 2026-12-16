// Breaks a run's card down into the slices that its last step gave, for `hive
// run` and the like, and for the watch. Its worktree is the caller's to remove.

import { breakDown, brokenDown, linked } from "./card.ts";
import { isFinished } from "./run.ts";
import { saveRun } from "./store.ts";
import type { Run } from "./store.ts";

/**
 * Makes each slice a sub-issue, as breakDown does, and says how the sub-issues
 * stand. The run keeps how far it got, so that the next try makes only the rest.
 */
export async function makeSlices(run: Run): Promise<string> {
  const slices = run.handoffs.at(-1)!.slices!;
  // Once all are made, only the worktree is left to see to, which needs nothing from the tracker.
  if (isFinished(slices)) return `Every sub-issue is made:${madeSoFar(run)}`;
  const before = run.handoffs.slice(0, -1).flatMap(({ slices = [] }) => slices);
  return brokenDown(await breakDown(run.issue!, slices, before, () => saveRun(run)), before);
}

/** A line for each sub-issue that was made of the run's slices, each after a line break. It is empty when there is none. */
export function madeSoFar({ handoffs }: Run): string {
  return handoffs.at(-1)!.slices!.flatMap(({ made }) => (made === undefined ? [] : [`\n- ${linked(made)}`])).join("");
}
