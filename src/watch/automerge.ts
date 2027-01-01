// How a card's pull request merges without the human. When the repo's hive.yaml
// asks for auto-merge, and the pull request leaves alone what only a human may
// change and has nothing that no reviewer saw, the watch has GitHub merge it
// once the required checks pass where the default branch requires a check, and
// merges it itself, as a squash, once every check on it has passed where the
// default branch requires none. It neither merges a card that was stopped, or
// whose pull request the human's review asks changes of, nor lets GitHub do so.

import path from "node:path";
import { heldBackOf } from "../repo/commands.ts";
import { REVIEW_ROLE } from "../factory/factory.ts";
import { factoryFor } from "../card/run-factory.ts";
import { mergePull, requiresCheck, turnOffAutoMerge, turnOnAutoMerge } from "../git/pulls.ts";
import type { Pull } from "../git/pulls.ts";
import { noteDid } from "../card/log.ts";
import { filesChanged, onlyMergedSince } from "../git/origin.ts";
import type { Latest } from "../git/origin.ts";
import { holdOf, recordOf } from "../card/run-file.ts";
import type { Run } from "../card/run-types.ts";
import type { Status, Watch } from "./types.ts";
import { CHECKS_START, JUST_STOPPED, MINUTE, firstLine, isStopped, issueOf, nameOf, numberOf, standsOf } from "./common.ts";
import type { Asks } from "./common.ts";
import { ownFactoryPaths } from "../space/space.ts";
import { wrongWith } from "../git/worktree.ts";
import type { Worktree } from "../git/worktree.ts";

export { mergeItself, readRequired, seeToAutoMerge, turnOffUnchecked, whyHeld };
export type { AsksRequired, CheckRule };

/**
 * Merges a pull request into a default branch that requires no check, once
 * every check on it has passed, GitHub holds it back for nothing, and 3 minutes
 * have gone by since the card's run was last saved, so that a slower check has
 * had time to show. Its checks have ended, and nothing else keeps it from the
 * watch. With no check at all, it isn't merged, and the watch says why once
 * for each card, until `seeTo` sees the pull request with checks. A merge that fails is
 * tried again on the next pass.
 */
async function mergeItself(watch: Watch, card: Worktree, run: Run, pull: Pull, soon: boolean): Promise<Status> {
  const { inHand, needsYou } = standsOf(card);
  const last = run.handoffs.at(-1)!;
  if (pull.checks === "none") {
    if (!watch.uncheckedSaid.has(card.folder)) {
      watch.uncheckedSaid.add(card.folder);
      watch.on.chained?.(`hive doesn't merge ${nameOf(card)}, since no check has run on ${pull.url}, and nothing counts as passed when nothing ran. Merge it yourself, or have a check run on it.`);
      noteDid(watch.repo, { name: issueOf(run), text: `Not merged, since no check has run on ${numberOf(pull)}`, pull: numberOf(pull) });
    }
    return needsYou(`ready to merge, ${pull.url}, but no check has run on it, so the watch doesn't merge it`);
  }
  if (pull.held !== null) return needsYou(`ready to merge, ${pull.url}, but ${whyHeld(pull)}`);
  if (soon) return inHand(`waits ${CHECKS_START / MINUTE} minutes after ${last.step} before it merges it, so that a slower check can show, ${pull.url}`);
  const by = holdOf(card.folder).by(); // It may have been stopped since this pass looked.
  if (by !== null) return needsYou(`${JUST_STOPPED[by]}, ${pull.url}`);
  try {
    await mergePull(card, pull);
  } catch (error) {
    return needsYou(`ready to merge, ${pull.url}, but ${wrongWith(error)}`);
  }
  noteDid(watch.repo, { name: issueOf(run), text: `Merged ${numberOf(pull)} as a squash, since every check on it passed and the default branch requires none`, pull: numberOf(pull) });
  return inHand(`the watch merged it, ${pull.url}`);
}

/** What GitHub's own rules hold a pull request back for, when they do. */
function whyHeld({ held, base }: Pull): string {
  return `GitHub says that the pull request is ${held === "behind" ? `behind ${base}` : "blocked, such as by a review that it needs"}`;
}

/** Whether the default branch requires a check, or that GitHub can't say, or that the watch was stopped while it asked, which may be all that was wrong. */
type CheckRule = "required" | "none" | "unknown" | "stopped";
/** Asks it of this branch, which is the default one. */
type AsksRequired = (branch: string) => Promise<CheckRule>;

/** Asks GitHub whether `branch` requires a check. When GitHub can't say, it says why once, until that changes, and the next pass asks again. It never fails. */
async function readRequired(watch: Watch, branch: string, stop?: AbortSignal): Promise<CheckRule> {
  try {
    const required = await requiresCheck({ folder: watch.repo }, branch);
    watch.requiredSaid = null;
    return required ? "required" : "none";
  } catch (error) {
    if (stop !== undefined && (await isStopped(stop))) return "stopped";
    const why = wrongWith(error);
    if (watch.requiredSaid !== why) {
      watch.requiredSaid = why;
      watch.on.chained?.(`Auto-merge stays off until GitHub can say whether ${branch} requires a check, and hive asks again on the next pass:\n${why}`);
      noteDid(watch.repo, { name: path.basename(watch.repo), text: `Auto-merge stays off: ${firstLine(why)}` });
    }
    return "unknown";
  }
}

/** Why GitHub's auto-merge is to be off by what the default branch requires, or an empty text when it isn't, or when the watch was stopped before it knew. Where none is required, the watch merges the pull request itself. */
function whyUnchecked(required: CheckRule): string {
  if (required === "none") return "the default branch requires no check, so only the watch merges it";
  if (required === "unknown") return "hive couldn't tell whether the default branch requires a check, so it waits for you to merge it";
  return "";
}

/**
 * Turns auto-merge off on a pull request that something is wrong with, or may
 * be, when the repo asks for auto-merge and this one is the human's to merge, or
 * GitHub may merge it with no check passed, which is where none is required, so
 * that only the watch merges it, or where GitHub can't say. Otherwise it stays
 * as it is. Gives back why it is still on when it can't be turned off, or null.
 */
async function turnOffUnchecked({ repo }: Watch, card: Worktree, run: Run, pull: Pull, asks: () => Asks, required: AsksRequired): Promise<string | null> {
  if (!pull.autoMerge) return null;
  const asked = asks();
  if (asked.why !== null || !asked.automerge) return null;
  let why: string;
  try {
    why = whyYours(repo, run, pull, asked.latest, asked.except);
  } catch (error) {
    why = wrongWith(error);
  }
  if (why === "") why = whyUnchecked(await required(asked.latest.branch));
  if (why === "") return null;
  try {
    await turnOffAutoMerge(card, pull);
    pull.autoMerge = false;
    return null;
  } catch (error) {
    return `${why}, but ${wrongWith(error)}`;
  }
}

/**
 * Turns GitHub's auto-merge on for an open pull request with nothing wrong,
 * when the repo asks for it and its default branch requires a check, or off when
 * this one is the human's to merge, or the watch's own. Gives back whether it
 * is on, or else why not, which is empty when the repo doesn't ask for it,
 * `holds` says why, or `merges` is on, which says that the default branch
 * requires no check, so that the watch merges the pull request itself once its
 * checks have passed. `holds` is what keeps anything from merging it, such as
 * a last step that failed or the human's review that asks for changes, and
 * then neither GitHub nor the watch merges it. `stays` is when it is on,
 * shouldn't be, and can't be turned off. GitHub is asked what the branch
 * requires only when nothing else keeps it off, and when the watch is stopped
 * meanwhile, auto-merge stays as it is.
 */
async function seeToAutoMerge({ repo }: Watch, card: Worktree, run: Run, pull: Pull, holds: string | null, asks: Asks, required: AsksRequired): Promise<{ on: boolean; why: string; stays?: true; merges?: true }> {
  if (asks.why !== null) return { on: false, why: asks.why };
  if (!asks.automerge) return { on: false, why: "" };
  let why = "";
  let merges = false;
  try {
    why = whyYours(repo, run, pull, asks.latest, asks.except);
    const heldBy = () => holdOf(card.folder).by();
    const by = heldBy();
    if (by !== null) why = JUST_STOPPED[by];
    if (why === "" && holds === null) {
      const checked = await required(asks.latest.branch);
      const by = heldBy();
      if (by !== null) why = JUST_STOPPED[by]; // It may have been stopped while GitHub was asked.
      else if (checked === "none") merges = true;
      else why = whyUnchecked(checked);
      if (why === "" && checked === "stopped") return { on: pull.autoMerge, why };
    }
    if (why === "" && holds === null && !merges) {
      if (!pull.autoMerge) await turnOnAutoMerge(card, pull);
      return { on: true, why: "" };
    }
  } catch (error) {
    why = wrongWith(error);
  }
  const off = { on: false, why, ...(merges ? { merges: true as const } : {}) };
  if (!pull.autoMerge) return off;
  try {
    await turnOffAutoMerge(card, pull);
    return off;
  } catch (error) {
    return { on: false, why: `${why || holds || whyUnchecked("none")}, but ${wrongWith(error)}`, stays: true };
  }
}

/**
 * Why a pull request is the human's to merge though the repo asks for
 * auto-merge, or an empty text when it isn't. `except` is what the repo
 * protects, which heldBackOf matches, and a factory that the repo holds for its
 * own cards is protected too, whatever the repo says. One with something that no
 * reviewer saw is the human's too.
 */
function whyYours(repo: string, run: Run, { base, commit }: Pull, latest: Latest, except: string[]): string {
  if (base !== latest.branch) return `it goes into ${base} and not ${latest.branch}, so it waits for you to merge it`;
  const [file] = heldBackOf(filesChanged(repo, latest, commit), [...except, ...ownFactoryPaths(repo)]);
  return file === undefined ? whyUnreviewed(repo, run, commit, latest) : `it changes ${file}, so it waits for you to merge it`;
}

/**
 * Why a pull request whose newest commit is `commit` has something that no
 * reviewer saw, or an empty text when it hasn't. A review is a step whose
 * worker has OFS's `workerRole: review`, and what the last of them to be done had
 * before it is what was seen. One that an older hive skipped saw nothing, so it
 * doesn't count. Clean merges of the default branch since then change nothing of
 * the card's. In a factory with no such worker, nothing is ever reviewed, so there
 * this keeps nothing from merging. All of that is what the run says, so one that
 * hive has no record of saving comes first.
 */
function whyUnreviewed(repo: string, run: Run, commit: string, latest: Latest): string {
  if (!recordOf(run.folder).isThere()) return "hive has no record that it saved this run, so it waits for you to merge it";
  const { steps, agents } = factoryFor(run);
  const isReview = (step: string) => agents[steps[step]!.agent]!.role === REVIEW_ROLE;
  if (!Object.keys(steps).some(isReview)) return "";
  const seen = run.handoffs.findLast(({ step, next, skipped }) => next !== null && !skipped && isReview(step))?.commit;
  if (seen === undefined) return "hive has no record of which commit was reviewed, so it waits for you to merge it";
  return onlyMergedSince(repo, latest, seen, commit) ? "" : "its newest commit wasn't reviewed, so it waits for you to merge it";
}
