// Breaks a run's card down into the slices that its last step gave, and sees to
// the start of those that nothing blocks, for `hive run` and the like, and for
// the watch. How one is started is the caller's, and so is removing the
// worktree.

import path from "node:path";
import { afterStarts, breakDown, linked, partsOf } from "./card.ts";
import { sourceOf } from "./source.ts";
import { keepDesign, linksOfNamed } from "../repo/design.ts";
import { designsOf } from "../repo/designs-of.ts";
import { spaceLabel } from "../space/space.ts";
import { HiveError } from "../error.ts";
import { isFinished } from "./position.ts";
import { readRun, saveRun } from "./run-file.ts";
import type { Run, Slice } from "./run-types.ts";
import type { Issue, IssueName } from "../trackers/tracker.ts";
import { cardName, worktreesOf } from "../git/worktree.ts";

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
  let space: string | null;
  try {
    space = spaceLabel(run.folder);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    space = null; // The repo is in no space, or in more than one, which is said once a sub-issue can't be started.
  }
  return { issue: await breakDown(run.issue!, slices, before, () => saveRun(run), space), slices, before };
}

/**
 * Calls `start` for each slice that nothing blocks, one after the other, which
 * gives back what is to be noted of it. Each slice keeps that its start was
 * tried, so that the next hive does the rest when this one is stopped
 * meanwhile. Gives back false when `start` said "halted", with that one and the
 * rest left to the next hive.
 */
export async function startFree(run: Run, { issue, slices, before }: Made, start: (issue: IssueName) => Promise<"started" | "left" | "halted">): Promise<boolean> {
  keepDesign(run, linksOfNamed(designsOf(run.folder))); // Before any sub-issue's worktree is made, and before the card's own goes.
  for (const free of partsOf(issue, before).free) {
    const slice = slices.find((slice) => slice.made?.id === free.id);
    if (slice === undefined || slice.start !== undefined) continue; // A human made it, or it was tried before.
    const became = await start(free);
    if (became === "halted") return false;
    slice.start = became;
    saveRun(run);
  }
  for (const slice of slices) slice.start ??= "left";
  saveRun(run);
  return true;
}

/** How the sub-issues stand once startFree is done, and whether any is the human's to start. With null, makeSlices had nothing left to do, and an earlier hive has said which are. */
export function howStand(run: Run, made: Made | null): { stands: string; yours: boolean } {
  return made === null ? { stands: `Every sub-issue is made:${madeSoFar(run)}`, yours: false } : afterStarts(made.issue, made.before, made.slices);
}

/** A line for each sub-issue that was made of the run's slices, each after a line break. It is empty when there is none. */
export function madeSoFar({ handoffs }: Run): string {
  return handoffs.at(-1)!.slices!.flatMap(({ made }) => (made === undefined ? [] : [`\n- ${linked(made)}`])).join("");
}

/** Whether the repo has a card that came from the issue called `name`, as cardsFrom finds it. */
export function hasCard(repo: string, name: string): boolean {
  return cardsFrom(repo, name).length > 0;
}

/** The folders of the repo's cards that came from the issue called `name`, whatever the issue's title was then. With no run that says so, a card goes by its folder. */
export function cardsFrom(repo: string, name: string): string[] {
  const folders = worktreesOf(repo).worktrees.map(({ folder }) => folder);
  return folders.filter((folder) => {
    let card: unknown;
    try {
      card = readRun(folder)?.card;
    } catch {} // Its run is damaged.
    return typeof card === "string" ? sourceOf(card)?.name === name : `${path.basename(folder)}-`.startsWith(`${cardName(name)}-`);
  });
}
