// What Linear asks of a card. The watch answers a card that asks with the first
// reply in its question's thread on its Linear issue by the owner of hive's key,
// stops a card whose Linear issue was moved to Canceled, whatever runs it, and
// goes on with such a card once that owner has moved the issue to Todo.

import path from "node:path";
import { beginAgain, replyToQuestion, settleQuestion, statusTypesOf, whoMovedToTodo } from "../card/card.ts";
import { sourceOf } from "../card/source.ts";
import { END } from "../factory/factory.ts";
import { factoryFor } from "../card/run-factory.ts";
import { stopFromLinear } from "../card/hold.ts";
import { noteDid } from "../card/log.ts";
import { answerGate, resumeRun } from "../card/run.ts";
import { position } from "../card/position.ts";
import { cancellationOf, holdOf, isLocked, readRun, saveRun, unprovenRun } from "../card/run-file.ts";
import type { Run } from "../card/run-types.ts";
import type { Watch } from "./types.ts";
import { carryOn } from "./carry.ts";
import { firstLine, isStopped, issueOf, running, takeRun } from "./common.ts";
import { isWorktree, worktreesOf, wrongWith } from "../git/worktree.ts";
import type { OffBranch, Worktree } from "../git/worktree.ts";

export { answerFrom, goOnFromTodo, mayGoOn, readReply, readStatuses, stopChanged, stopIfCanceled };
export type { Statuses };

/** The type of the status of each card's issue in Linear, by the issue's link. */
type Statuses = Map<string, string>;

/**
 * Reads the statuses of the issues of all cards at once. When they can't be
 * read, it gives none, says why once, until that changes, and the next pass asks
 * again. Nothing is said when the watch was stopped meanwhile, which may be all
 * that was wrong. It never fails.
 */
async function readStatuses(watch: Watch, stop?: AbortSignal): Promise<Statuses> {
  try {
    const cards = worktreesOf(watch.repo).worktrees.flatMap(({ folder }) => {
      try {
        return readRun(folder)?.card ?? [];
      } catch {
        return []; // How that card stands says why.
      }
    });
    const statuses = await statusTypesOf(cards);
    watch.statusesSaid = null;
    return statuses;
  } catch (error) {
    if (stop !== undefined && (await isStopped(stop))) return new Map();
    const why = wrongWith(error);
    if (watch.statusesSaid !== why) {
      watch.statusesSaid = why;
      watch.on.chained?.(`hive couldn't read the statuses of the cards' issues in Linear, so a move to Canceled stops no card and a move to Todo has none go on until it can, and it tries again on the next pass:\n${why}`);
      noteDid(watch.repo, { name: path.basename(watch.repo), text: `The statuses of its cards' issues in Linear couldn't be read: ${firstLine(why)}` });
    }
    return new Map();
  }
}

/**
 * Stops the card when its issue in Linear is cancelled, unless it is held
 * already or that cancellation has been seen before, as when the human has gone
 * on with the card since. Gives back whether it is held from now on. What still
 * runs it then is said once, and isn't interrupted again, since that could be
 * the human's own hive by the next pass. A card that can't even be held is tried
 * again on each pass. `text` is the card's, which says what its issue is.
 */
async function stopIfCanceled(watch: Watch, { folder }: Worktree | OffBranch, statuses: () => Promise<Statuses>, stop?: AbortSignal, text = readRun(folder)!.card): Promise<boolean> {
  const source = sourceOf(text);
  if (source === null) return false;
  const type = (await statuses()).get(source.link);
  if (type === undefined) return false;
  if (type !== "unstarted") watch.movesSaid.delete(folder);
  const cancellation = cancellationOf(folder);
  if (type !== "canceled") {
    cancellation.forget();
    watch.stopsSaid.delete(folder);
    return false;
  }
  if (cancellation.isSeen() || watch.ending || stop?.aborted) return false;

  const hold = holdOf(folder);
  let did = "Stopped from Linear";
  try {
    if (!(await stopFromLinear(folder))) return false;
  } catch (error) {
    if (!isWorktree(folder)) throw error; // The card has gone meanwhile.
    const isHeld = hold.by() === "Linear";
    const halted = stop !== undefined && (await isStopped(stop)); // That may be all that was wrong.
    if (halted && !isHeld) return false;
    const why = wrongWith(error).replace(/\s*\n\s*/g, " ");
    if (!halted) {
      did = isHeld ? `${did}, but what runs it hasn't ended: ${why}` : `Couldn't be stopped from Linear: ${why}`;
      if (!isHeld && watch.stopsSaid.get(folder) === did) return false;
      watch.on.chained?.(`${source.name} is cancelled in Linear. ${did}`);
    }
    if (!isHeld) {
      watch.stopsSaid.set(folder, did);
      noteDid(watch.repo, { name: source.name, text: did });
      return false;
    }
  }
  watch.stopsSaid.delete(folder);
  noteDid(watch.repo, { name: source.name, text: did });
  return true;
}

/**
 * Does what stopIfCanceled does for a card that runs, and whose run something
 * other than hive changed, by the issue that the run names now. Linear is asked
 * for that issue alone, so that what someone else wrote there can't spoil the
 * read for the other cards. Throws a HiveError when it can't be asked.
 */
async function stopChanged(watch: Watch, card: Worktree | OffBranch, stop?: AbortSignal): Promise<void> {
  const text = isLocked(card.folder) ? unprovenRun(card.folder)?.card : undefined;
  if (text !== undefined) await stopIfCanceled(watch, card, () => statusTypesOf([text]), stop, text);
}

/**
 * The first reply by the owner of hive's key in the thread of the question that
 * the card waits at, or null. It goes by what the thread holds, so a reply that
 * came while no watch ran counts too. When the thread can't be read, it says why
 * once, until that changes, and the next pass asks again. Nothing is said when
 * the watch was stopped meanwhile, which may be all that was wrong.
 */
async function readReply(watch: Watch, run: Run, stop?: AbortSignal): Promise<string | null> {
  try {
    const reply = await replyToQuestion(run);
    watch.repliesSaid.delete(run.folder);
    return reply;
  } catch (error) {
    if (stop !== undefined && (await isStopped(stop))) return null;
    const name = issueOf(run);
    const why = wrongWith(error);
    const line = `hive couldn't read the replies to the question on ${name}, so it waits for your answer in Herdr or with hive answer, and tries again on the next pass:\n${why}`;
    if (watch.repliesSaid.get(run.folder) === line) return null;
    watch.repliesSaid.set(run.folder, line);
    watch.on.chained?.(line);
    noteDid(watch.repo, { name, text: `Its replies in Linear couldn't be read: ${firstLine(why)}` });
    return null;
  }
}

/**
 * Answers the question that the card waits at with `reply`, as hive answer
 * does: it records the answer, resolves the question's thread and moves the
 * issue back to In Progress, and runs the step again in the card's own hive.
 * Gives back how the card stands then, and doesn't wait for it.
 */
async function answerFrom(watch: Watch, card: Worktree, run: Run, reply: string, stop?: AbortSignal): Promise<string> {
  const free = takeRun(card, run);
  if (typeof free === "string") return free;
  let lines: string[];
  try {
    answerGate(factoryFor(run), run, reply);
    lines = await settleQuestion(run);
    saveRun(run);
  } catch (error) {
    free();
    throw error;
  }
  noteDid(watch.repo, { name: issueOf(run), text: "Answered in Linear" });
  for (const line of lines) watch.on.chained?.(line);
  carryOn(watch, run, free, stop);
  return running(card);
}

/**
 * Whether a card that Linear stopped is to go on, since the owner of hive's key
 * has moved its issue to Todo. When someone else did, or it can't be told who,
 * it says so once, until that changes, and the next pass asks again. Nothing is
 * said when the watch was stopped meanwhile, which may be all that was wrong.
 */
async function mayGoOn(watch: Watch, run: Run, statuses: () => Promise<Statuses>, stop?: AbortSignal): Promise<boolean> {
  const source = sourceOf(run.card);
  if (source === null || (await statuses()).get(source.link) !== "unstarted" || watch.ending || stop?.aborted) return false;
  const { name, link } = source;
  let text: string;
  let line: string;
  try {
    const mover = await whoMovedToTodo(link);
    if (watch.ending || stop?.aborted || mover === null) return false;
    if (mover === "owner") {
      watch.movesSaid.delete(run.folder);
      return true;
    }
    const why = mover === "other" ? "someone other than the owner of hive's Linear key moved its issue to Todo" : "Linear doesn't say who moved its issue to Todo";
    text = `Stays stopped, since ${why}`;
    line = `${name} stays stopped, since ${why}. Go on with it with hive resume in its worktree, or in Herdr: ${link}`;
  } catch (error) {
    if (stop !== undefined && (await isStopped(stop))) return false;
    const why = wrongWith(error);
    text = `Who moved its issue to Todo couldn't be read, so it stays stopped: ${firstLine(why)}`;
    line = `hive couldn't read who moved ${name} to Todo, so it stays stopped, and hive tries again on the next pass:\n${why}`;
  }
  if (watch.movesSaid.get(run.folder) === line) return false;
  watch.movesSaid.set(run.folder, line);
  watch.on.chained?.(line);
  noteDid(watch.repo, { name, text });
  return false;
}

/**
 * Goes on with a card that Linear stopped from where that was, as hive resume
 * does, and moves its issue to In Progress. Gives back how the card stands then,
 * and doesn't wait for it, or null when it has no step to run and nothing to
 * break down, so that it only isn't held any more. A judge of the whole card that
 * is still to run is then for seeTo to start.
 */
async function goOnFromTodo(watch: Watch, card: Worktree, run: Run, stop?: AbortSignal): Promise<string | null> {
  const free = takeRun(card, run, "Linear");
  if (typeof free === "string") return free;
  let runs: boolean;
  try {
    const { next, gate, slices } = position(factoryFor(run), run);
    runs = gate === undefined && (next !== END || slices !== undefined);
    if (runs) {
      run.byWatch = true; // So that the next watch carries it on when this one is stopped.
      resumeRun(run);
      saveRun(run); // A run with no hand-offs has none to mark, and isn't saved by that.
    }
    holdOf(card.folder).lift(); // Only now, so that the next watch does all of this when hive is killed before it.
    noteDid(watch.repo, { name: issueOf(run), text: "Goes on, since its issue was moved to Todo" });
    const line = await beginAgain(run.card);
    if (line !== null) watch.on.chained?.(line);
  } catch (error) {
    free();
    throw error;
  }
  if (!runs) {
    free();
    return null;
  }
  carryOn(watch, run, free, stop);
  return running(card);
}
