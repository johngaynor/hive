// What the parts of the watch share: how long it waits, whether it was told to
// stop, how a card stands, where it stopped and what it is called, how its run
// is taken and changed, and what the repo asks for on origin's default branch.

import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { headOf } from "../card/card.ts";
import { COMMANDS_FILE, parseHiveFile, readAutomerge } from "../repo/commands.ts";
import type { Automerge } from "../repo/commands.ts";
import { END } from "../factory/factory.ts";
import type { Pull } from "../git/pulls.ts";
import { hasOrigin, latestOf, readAt } from "../git/origin.ts";
import type { Latest } from "../git/origin.ts";
import { progressOf } from "../runner/progress.ts";
import { judgeAtWork, linesOf, logOf, readLog, stepsIn } from "../card/log.ts";
import { MOST_TIMES, atEnd, isFinished, position, ranTooOften, sentFor } from "../card/position.ts";
import { factoryFor } from "../card/run-factory.ts";
import { holdOf, lockRun, readRun, saveRun } from "../card/run-file.ts";
import type { StoppedBy } from "../card/run-file.ts";
import type { Run } from "../card/run-types.ts";
import { haveIt, haveItText, runsSince } from "../card/taken.ts";
import { limitWaitText, readLimitWait } from "../agent/limit-wait.ts";
import { readSubagents, subagentsCount, subagentsRunning } from "../agent/subagents.ts";
import { readTests } from "../runner/tests-report.ts";
import { TRACKERS } from "../trackers/index.ts";
import type { Tracker } from "../trackers/tracker.ts";
import type { Status, Watch } from "./types.ts";
import { wrongWith } from "../git/worktree.ts";
import type { OffBranch, Worktree } from "../git/worktree.ts";
import { stoppedText } from "../agent/resets.ts";

export { CHECKS_START, JUST_STOPPED, MINUTE, changeRun, firstLine, isStopped, issueOf, nameOf, numberOf, orFree, placeOf, readAsks, running, standsOf, stopOf, takeRun };
export type { Asks };

const MINUTE = 60_000;
/** How long after a step GitHub may take to start the checks on what it pushed. Until then, having none means nothing. An update of a branch gets as long to show. */
const CHECKS_START = 3 * MINUTE;

/** Whether the watch was told to stop. Ctrl-C reaches a git that a pass is running too, and what goes wrong by that can come just before the stop is heard of here, so this waits a moment first. */
async function isStopped(stop: AbortSignal): Promise<boolean> {
  await setTimeout(100);
  return stop.aborted;
}

/** Says how a card stands, in each of the four ways it can. A stuck one can be resumed, or told what to do differently. */
function standsOf(card: Worktree | OffBranch) {
  const stands = (needsYou: boolean, resume: boolean, answer: boolean) => (text: string): Status => ({ card: nameOf(card), folder: card.folder, text, needsYou, resume, answer });
  return { inHand: stands(false, false, false), needsYou: stands(true, false, false), needsResume: stands(true, true, false), stuck: stands(true, true, true) };
}

/** What the repo asks for on origin's default branch, with that branch's newest commit, or why that can't be told. */
type Asks = (Automerge & { latest: Latest; why: null }) | { why: string };

function readAsks(repo: string): Asks {
  try {
    const latest = latestOf(repo);
    return { ...readAutomerge(repo, latest), latest, why: null };
  } catch (error) {
    return { why: wrongWith(error) };
  }
}

/** Has `change` made to the run, and saves it with `save`, unless another hive has it or ran it meanwhile. */
function changeRun(card: Worktree, run: Run, change: () => void, save = saveRun): void {
  const free = lockRun(card.folder);
  if (free === null) return;
  try {
    if (!isDeepStrictEqual(readRun(card.folder), run)) return;
    change();
    save(run);
  } finally {
    free();
  }
}

/** How a card stands that was stopped after this pass had seen that it wasn't, by where that came from. The next pass lists it as stopped. */
const JUST_STOPPED: Record<StoppedBy, string> = { you: "you have just stopped it", app: "an app has just stopped it", Linear: "it was just stopped from Linear" };
/** How the watch lists one that was stopped, by the same. */
const STOPPED: Record<StoppedBy, string> = { you: "stopped by you", app: "stopped by an app", Linear: "stopped from Linear" };

/** Keeps the run that this pass has seen to this process, until the function it gives back is called, or gives back how the card stands when that can't be. `heldBy` is whose hold the card is to have, where null is none. */
function takeRun(card: Worktree, seen: Run, heldBy: StoppedBy | null = null): (() => void) | string {
  const free = lockRun(card.folder);
  if (free === null) return running(card);
  return orFree(free, () => {
    const by = holdOf(card.folder).by();
    if (by !== null && by !== heldBy) {
      free();
      return JUST_STOPPED[by]; // Looked at under the lock, since hive stop looks for that once the hold is on.
    }
    if (by !== heldBy || !isDeepStrictEqual(readRun(card.folder), seen)) {
      free();
      return "has just moved on"; // Another hive ran it meanwhile. The next pass sees where it is now.
    }
    return free;
  });
}

/** Gives back what `work` does. When it throws instead, `free` lets go of the run first, or this watch would keep it from every other hive for as long as it runs. */
function orFree<T>(free: () => void, work: () => T): T {
  try {
    return work();
  } catch (error) {
    free();
    throw error;
  }
}

/** The place that the repo's hive.yaml on origin's default branch names in `issues`, with its tracker, when that can do `can`, and the file's archive-done. Otherwise, or when that can't be told, it is null. */
function placeOf({ repo }: Watch, asks: () => Asks, can: "todo" | "toArchive"): { place: string; tracker: Tracker; archiveDone: boolean } | null {
  if (!hasOrigin(repo)) return null;
  const asked = asks();
  if (asked.why !== null) return null; // What a card's auto-merge and the update of the default branch say has it.
  const file = readAt(repo, asked.latest.commit, COMMANDS_FILE);
  if (file === null) return null;
  const { issues: place, archiveDone } = parseHiveFile(file);
  const tracker = place === null ? undefined : TRACKERS.find((one) => one[can] !== undefined && one.isPlace(place));
  return place === null || tracker === undefined ? null : { place, tracker, archiveDone };
}

/** What the card in `folder` does while its session waits for a usage limit, and since when, or null when it doesn't wait. */
function limitWaitIn(folder: string): { doing: string; since: Date } | null {
  const wait = readLimitWait(folder);
  return wait === null ? null : { doing: `waiting for ${limitWaitText(wait)}`, since: wait.since };
}

/** What the hive that has the card is at, or that the human has its step. While a judge grades the step that is done, or the card, the next step hasn't started, and at the card's end there is none. */
function running({ folder }: Worktree | OffBranch): string {
  const run = readRun(folder)!;
  const theirs = haveIt(run);
  if (theirs !== null) return haveItText(theirs);
  const { next, slices } = position(factoryFor(run), run);
  const judge = judgeAtWork(run, linesOf(run, readLog(logOf(folder))));
  if (judge !== null) {
    const { doing, since } = limitWaitIn(folder) ?? { doing: "running", since: judge.since };
    return `${judge.who} is ${doing}, since ${since.toTimeString().slice(0, 5)}`;
  }
  if (slices !== undefined) return "its sub-issues are being made";
  if (next === END) return atEnd(run);
  const note = sentFor(run);
  const tests = readTests(folder);
  const other = tests ?? limitWaitIn(folder);
  const subagents = readSubagents(folder);
  const { doing, since } = other ?? { doing: subagents === null ? "running" : `running ${subagentsRunning(subagents)}`, since: runsSince(run) };
  const progress = tests === null ? null : progressOf(folder);
  const also = other === null || subagents === null ? "" : ` · ${subagentsCount(subagents)}`;
  return `${next} is ${doing}, since ${since.toTimeString().slice(0, 5)}${note === undefined ? "" : `, as its pull request ${note.problem}`}${progress === null ? "" : `: ${progress}`}${also}`;
}

function nameOf({ folder }: Worktree | OffBranch | Run): string {
  return path.basename(folder);
}

/** The name of the issue that the card came from, or the card's own when it came from none. */
function issueOf(run: Run): string {
  return headOf(run.card).id ?? nameOf(run);
}

/** What GitHub calls the pull request, such as #12, which its link ends in. */
function numberOf({ url }: Pull): string {
  return `#${url.split("/").at(-1)}`;
}

function firstLine(text: string): string {
  return text.split("\n")[0]!;
}

/** Where a card that isn't running has stopped. `waits` is how it stands when it waits for the human whatever its pull request says, `held` whether that is since it was stopped, here, by an app or from Linear,`breaks` whether that is only for its breakdown to be finished, `killed` says so when its hive was killed during the step it is at, and `failed` is what its last step said when that failed, which may be before that. */
function stopOf(watch: Watch, card: Worktree | OffBranch, run: Run) {
  const { needsResume, stuck } = standsOf(card);
  const { next, gate, slices } = position(factoryFor(run), run);
  const last = run.handoffs.at(-1);
  const by = holdOf(card.folder).by();
  const held = by !== null;
  const waits = () => {
    if (by !== null) return next === END ? needsResume(`${STOPPED[by]} after ${last!.step} was done`) : stuck(`${STOPPED[by]} before ${next} was done`);
    if (gate !== undefined) return needsResume(last?.needsHuman ? `${last.step} asks you: ${firstLine(last.text)}` : `asks you: ${gate.prompt}`);
    if (slices !== undefined) {
      const why = watch.stuck.get(card.folder);
      if (isFinished(slices)) return needsResume(`broken down, but its worktree is still there${why === undefined ? "" : `, since ${why}`}`);
      return needsResume(`its breakdown into sub-issues isn't finished${why === undefined ? "" : `: ${why}`}`);
    }
    return ranTooOften(run, next) ? stuck(`stopped, since ${next} has run ${MOST_TIMES} times with no word from you in between`) : null;
  };
  const failed = last?.next === null && !last.needsHuman && last.note === undefined ? `${last.step} failed: ${firstLine(last.text)}` : null;
  const logged = stepsIn(linesOf(run, readLog(logOf(card.folder)))).at(-1);
  const killed = logged?.event === "killed" ? `hive was killed during ${next}` : null;
  /** How the watch says that its step stopped, once it has the step's ending. */
  const stopped = (why: string) => (logged?.event === "crashed" && logged.limit !== undefined ? stoppedText(next, logged.why!) : `${next} stopped: ${why}`);
  return { waits: waits(), held, gate, breaks: !held && gate === undefined && slices !== undefined, next, last, killed, failed, stopped };
}
