// What `hive stop` does with a card. One that is running is stopped, and one
// that has been through all its steps is held while it waits on its pull
// request, so that no watch sends it back and GitHub doesn't merge it by
// itself. One whose step the human has is left alone, with how to end that. Any
// other is stopped already. Also what the watch does with a card whose issue was
// cancelled in Linear, which is held wherever it has got to.

import { existsSync } from "node:fs";
import { HiveError } from "../error.ts";
import { END } from "../factory/factory.ts";
import { readPull, turnOffAutoMerge } from "../git/pulls.ts";
import type { Pull } from "../git/pulls.ts";
import type { NoGitThere } from "../git/place.ts";
import { endsTrial, position } from "./position.ts";
import { IsTheirs, stopRun } from "./stop.ts";
import { factoryFor } from "./run-factory.ts";
import { ChangedRun, cancellationOf, holdOf, isLocked, isTrialByRecord, readRun, runnerOf } from "./run-file.ts";
import type { StoppedBy } from "./run-file.ts";
import type { Run, Trial } from "./run-types.ts";
import { haveIt, timeOf } from "./taken.ts";
import { hasOwnBranch, offBranch, ownBranch, worktreesOf, wrongWith } from "../git/worktree.ts";
import type { OffBranch, Worktree } from "../git/worktree.ts";

/** How a card stands once it is stopped. */
interface Stopped {
  /** Whether it has been through all its steps, so that only its pull request is left. */
  atEnd: boolean;
  /** Whether it waits for the human's answer, as when a judge graded its step before the step's gate asked. */
  asks: boolean;
  /** Whether it is a benchmark's trial that waits for no answer, so that hive stop names only hive resume: one that ends before another step runs, or one at a gate, where hive answers in the human's place or ends it once it goes on. An answer that the human gives at a gate all the same is taken. */
  onlyResumes: boolean;
  /** How it had ended by then, when it is a benchmark's trial whose last step was done, failed or asked something just before that, or null. */
  ended: NonNullable<Trial["ended"]> | null;
  /** What is wrong with its run, which something other than hive changed or removed as the card ran, so that it can't go on, or null when nothing is. */
  changed: string | null;
  /** Why GitHub may still merge the pull request of a card at its end, or of one whose run was changed, by itself, or null when it doesn't. */
  mayMerge: string | null;
  /** Whether it was a benchmark's trial whose worktree has gone from its place, since the hive bench that ran it stopped with it. That hive bench removes the trial's repo, and may not be done with that yet. */
  isGone: boolean;
}

/** Stops the card in `checkout`, or holds it when it is at its end, where `by` is where that came from. Throws a HiveError with the reason when it can do neither, as while the human has its step. One whose run something else changed is stopped too while it runs. Its pull request is kept unmerged, whether it runs or not, and when it doesn't, the reason says what is wrong. */
export async function stopCard(checkout: string, by: StoppedBy = "you"): Promise<Stopped> {
  refuseTheirs(checkout);
  if (!isLocked(checkout)) {
    try {
      readRun(checkout);
    } catch (error) {
      throw error instanceof ChangedRun ? new HiveError(changedAnd(error, await findAndKeep(checkout))) : error;
    }
  }
  if (!isWaiting(checkout) && (await stopRunning(checkout, by))) return { atEnd: false, asks: false, onlyResumes: false, ended: null, changed: null, mayMerge: null, isGone: true };
  if (!isAtEnd(checkout)) return stoppedMidway(checkout);
  holdOf(checkout).put(by);
  if (isLocked(checkout)) await stopRunning(checkout, by); // The watch took it up just before the hold was there to see.
  return isAtEnd(checkout) ? { atEnd: true, asks: false, onlyResumes: false, ended: null, changed: null, mayMerge: await findAndKeep(checkout, () => readRun(checkout)!.started), isGone: false } : stoppedMidway(checkout);
}

/** How the card in `checkout` stands, which was stopped and isn't known to be at its end. When something other than hive changed its run, its pull request is kept unmerged. */
async function stoppedMidway(checkout: string): Promise<Stopped> {
  const { ended, changed } = nowIn(checkout);
  const place = placeOf(checkout);
  const atGate = place?.gate !== undefined;
  const isTrial = place?.isTrial === true;
  return { atEnd: false, asks: atGate && !isTrial, onlyResumes: place?.endsNext === true || (atGate && isTrial), ended, changed, mayMerge: changed === null ? null : await findAndKeep(checkout), isGone: false };
}

/** How the run in `checkout` has ended, when it is a benchmark's trial that has, and what is wrong with it, when something other than hive changed or removed it. Each is null when that isn't so. What else may be wrong with it is for hive resume to say. */
function nowIn(checkout: string): Pick<Stopped, "ended" | "changed"> {
  try {
    return { ended: readRun(checkout)?.trial?.ended ?? null, changed: null };
  } catch (error) {
    if (error instanceof ChangedRun) return { ended: null, changed: error.message };
    if (error instanceof HiveError) return { ended: null, changed: null };
    throw error;
  }
}

/**
 * Holds the card in `checkout` as stopped from Linear, whatever it is at, notes
 * that its issue's cancellation was seen, and then stops what runs it. Gives
 * back false when it was held already, and leaves it alone then. Once the hold
 * is on it stays on, also when this throws a HiveError since what runs the card
 * hasn't ended. The note comes before the wait for that, so that a human who
 * goes on with the card at once doesn't have it stopped again. Auto-merge is
 * for the watch to turn off, as for any held card.
 */
export async function stopFromLinear(checkout: string): Promise<boolean> {
  const isNew = holdOf(checkout).put("Linear");
  cancellationOf(checkout).see();
  if (!isNew) return false;
  try {
    if (isLocked(checkout)) await stopRun(checkout, "Linear");
  } catch (error) {
    if (!existsSync(checkout) || isLocked(checkout)) throw error; // Otherwise it ended by itself meanwhile.
  }
  return true;
}

/** Throws an IsTheirs that says how to end their session when the human has a step of the card in `checkout`. A run that can't be read, or that something other than hive changed, isn't known to say so, and what runs the card is stopped then. */
function refuseTheirs(checkout: string): void {
  let run: Run | null;
  try {
    run = readRun(checkout);
  } catch (error) {
    if (error instanceof HiveError) return;
    throw error;
  }
  const theirs = run === null ? null : haveIt(run);
  if (theirs === null) return;
  const pid = runnerOf(checkout);
  if (pid === null) return; // Their session has just ended.
  throw new IsTheirs(`You have ${theirs.step} of this card since ${timeOf(theirs.since)}, so there is nothing to stop. Leave its session with /exit, or end it with:\n  kill ${pid}`);
}

/** Stops what runs the card, unless the human has its step by then. When that has let go of it by itself meanwhile, as the watch does after a moment, a card at its end is still there to hold, and a benchmark's trial may have ended. Gives back whether its worktree has gone with the stop, as stopRun says. */
async function stopRunning(checkout: string, by: StoppedBy): Promise<boolean> {
  try {
    return await stopRun(checkout, by,() => refuseTheirs(checkout));
  } catch (error) {
    if (!existsSync(checkout) || isLocked(checkout) || (!isAtEnd(checkout) && nowIn(checkout).ended === null)) throw error;
    return false;
  }
}

/** Whether the card is at its end, with no hive at work on it. */
function isWaiting(checkout: string): boolean {
  return !isLocked(checkout) && isAtEnd(checkout);
}

/** Whether the card has been through all its steps, and neither asks anything nor is to be broken down. One whose factory can't be read, or whose run something else changed, isn't known to be. A benchmark's trial never is, since it has no pull request to hold. */
function isAtEnd(checkout: string): boolean {
  const place = placeOf(checkout);
  return place?.next === END && place.gate === undefined && place.slices === undefined && !place.endsNext;
}

/** Where the card in `checkout` goes next, whether it is a benchmark's trial, and whether that ends there, or null when its factory or its run can't be read, or something else changed the run. */
function placeOf(checkout: string): (ReturnType<typeof position> & { isTrial: boolean; endsNext: boolean }) | null {
  try {
    const run = readRun(checkout)!;
    const factory = factoryFor(run);
    const place = position(factory, run);
    return { ...place, isTrial: run.trial !== undefined, endsNext: endsTrial(factory, run, place.next) };
  } catch (error) {
    if (error instanceof HiveError) return null;
    throw error;
  }
}

/** Finds the pull request of the card in `checkout`, opened since what `since` gives, and keeps it unmerged. Gives back why GitHub may still merge it, or null. The repo's main folder holds no card and so has no pull request of one, whatever something may have put there. Nor has a benchmark's trial, by hive's record, since whatever changed a run may have it say that it is one. Any other folder that git doesn't list may be that of a card, whose branch isn't known then. */
export async function findAndKeep(checkout: string, since?: () => string | undefined): Promise<string | null> {
  const { repo, worktrees } = worktreesOf(checkout);
  if (checkout === repo || isTrialByRecord(checkout)) return null;
  const card = worktrees.find(({ folder }) => folder === checkout);
  if (card === undefined) return "git doesn't list the worktree in this folder, as when it was moved by hand, which git worktree repair puts right when you run it here";
  return keepFound(repo, card, { since });
}

/** Keeps the pull request of `card` unmerged, a card of the repo whose main folder is `repo`. Something other than hive changed its run, or what its worktree leads to, as `error` says. GitHub would go by the auto-merge that is on already, whatever is pushed from here on. Gives back what is wrong with the card, and why GitHub may still merge it, if it may. */
export async function keepChanged(repo: string, card: Worktree | OffBranch, error: ChangedRun | NoGitThere): Promise<string> {
  return changedAnd(error, await keepFound(repo, card, { isCard: error instanceof ChangedRun })); // Only a card has a run. hive notes the worktree of a routine too.
}

/** What is wrong with a card that something other than hive changed, as `error` says, and why GitHub may still merge its pull request, unless `mayMerge` is null. */
function changedAnd(error: ChangedRun | NoGitThere, mayMerge: string | null): string {
  return `${error.message}${mayMerge === null ? "" : ` GitHub may still merge its pull request, since ${mayMerge}.`}`;
}

/**
 * Finds the pull request of `card`, opened since what `since` gives, and keeps
 * it unmerged. Gives back why GitHub may still merge it, or null. A worktree on
 * another branch than the card's own may have one from either, so it looks for
 * both. It asks from `repo`, the repo's main folder, since hive may run neither
 * git nor gh in the card's own. Without `isCard`, the worktree may be a
 * routine's, which is on no branch and has no pull request. It never fails.
 */
async function keepFound(repo: string, { folder, branch }: Worktree | OffBranch, { since = () => undefined, isCard = true }: { since?: () => string | undefined; isCard?: boolean } = {}): Promise<string | null> {
  const whys = new Set<string>();
  try {
    if (branch === null) return isCard || hasOwnBranch(folder, repo) ? offBranch(folder, repo) : null;
  } catch (error) {
    return wrongWith(error);
  }
  for (const one of new Set([branch, ownBranch(folder)])) {
    try {
      const from = { folder: repo, branch: one };
      const pull = await readPull(from, since());
      const why = pull && (await keepUnmerged(from, pull));
      if (why !== null) whys.add(why);
    } catch (error) {
      whys.add(wrongWith(error));
    }
  }
  return whys.size === 0 ? null : [...whys].join(", and ");
}

/** Turns auto-merge off on the open pull request of a card that was stopped, or whose run something else changed, when it is on. Gives back why it can't, or null. */
export async function keepUnmerged(card: Worktree, pull: Pull): Promise<string | null> {
  if (pull.state !== "OPEN" || !pull.autoMerge) return null;
  try {
    await turnOffAutoMerge(card, pull);
    return null;
  } catch (error) {
    return wrongWith(error);
  }
}
