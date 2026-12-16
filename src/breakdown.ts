// Breaks a run's card down into the slices that its last step gave, for `hive
// run` and the like, and for the watch. Starting the sub-issues is the watch's,
// and the worktree is the caller's to remove.

import { breakDown, brokenDown, linked } from "./card.ts";
import type { Slice } from "./card.ts";
import { isFinished } from "./run.ts";
import { saveRun } from "./store.ts";
import type { Run } from "./store.ts";
import type { Issue } from "./trackers/tracker.ts";

/** A run's card once each of its `slices` is a sub-issue of `issue`. `before` are the slices from before it was sent back, as in breakDown. */
interface Made {
  issue: Issue;
  slices: Slice[];
  before: Slice[];
}

/**
 * Makes each slice a sub-issue, as breakDown does. The run keeps how far it
 * got, so that the next try makes only the rest. Gives null when that was done
 * before, and the start of each was seen to too. Only the worktree is left
 * then, which needs nothing from the tracker.
 */
export async function makeSlices(run: Run): Promise<Made | null> {
  const slices = run.handoffs.at(-1)!.slices!;
  if (isFinished(slices) && slices.every(({ start }) => start !== undefined)) return null;
  const before = run.handoffs.slice(0, -1).flatMap(({ slices = [] }) => slices);
  return { issue: await breakDown(run.issue!, slices, before, () => saveRun(run)), slices, before };
}

/** Does the same for a human at the command line, says how the sub-issues stand, and leaves each that has no card yet for them to start. */
export async function listSlices(run: Run): Promise<string> {
  const made = await makeSlices(run);
  if (made === null) return allMade(run);
  leaveRest(run);
  return brokenDown(made.issue, made.before, made.slices);
}

/** Notes that the start of each slice was seen to, where that isn't noted yet. */
export function leaveRest(run: Run): void {
  for (const slice of run.handoffs.at(-1)!.slices!) slice.start ??= "left";
  saveRun(run);
}

/** Lists the sub-issues when makeSlices had nothing left to do. */
export function allMade(run: Run): string {
  return `Every sub-issue is made:${madeSoFar(run)}`;
}

/** A line for each sub-issue that was made of the run's slices, each after a line break. It is empty when there is none. */
export function madeSoFar({ handoffs }: Run): string {
  return handoffs.at(-1)!.slices!.flatMap(({ made }) => (made === undefined ? [] : [`\n- ${linked(made)}`])).join("");
}
