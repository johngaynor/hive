// How each card stands. On each pass the watch reads where each card has got to
// and what GitHub says of its pull request, has each decision that the card
// needs made, and says how it stands, which it saves for the Herdr panel, with
// what needs the human that isn't a card, such as a machine that can't run the
// tests. It runs no card that was stopped until the human goes on with it, here
// or in Linear.

import { noteCardEvent } from "../card/events.ts";
import { END, readFactory } from "../spec/factory.ts";
import { readPull, turnOffAutoMerge } from "../git/pulls.ts";
import type { Pull } from "../git/pulls.ts";
import { keepUnmerged } from "../card/hold.ts";
import { linesOf, noteDid, stepsLogged } from "../card/log.ts";
import { MOST_TIMES, fixedAt, isFinished, position, ranTooOften, sentFor, waitsFor } from "../card/run.ts";
import { holdOf, isLocked, readRun, savedAt } from "../card/run-file.ts";
import type { Run } from "../card/run-types.ts";
import { standsHere } from "../tests/stands.ts";
import type { Status, Watch } from "./watch.ts";
import { mergeItself, seeToAutoMerge, turnOffUnchecked, whyHeld } from "./watch-automerge.ts";
import type { AsksRequired } from "./watch-automerge.ts";
import { REVIEW_OPEN, noteUpdated, problemOf, sayUpdated, seeToReview, seeToUpdate, seeToWait, sendBack, settle, triedTooOften } from "./watch-back.ts";
import { pickUp } from "./watch-carry.ts";
import { clearAway } from "./watch-close.ts";
import { CHECKS_START, firstLine, running, standsOf } from "./watch-common.ts";
import type { Asks } from "./watch-common.ts";
import { readLook, readSeen, saveLook, saveSeen } from "./watch-file.ts";
import type { Need, Seen } from "./watch-file.ts";
import { answerFrom, goOnFromTodo, mayGoOn, readReply, stopIfCanceled } from "./watch-linear.ts";
import type { Statuses } from "./watch-linear.ts";
import { cutOffStart, isWorktree, offBranch, wrongWith } from "../git/worktree.ts";
import { stoppedText } from "../agent/resets.ts";
import type { OffBranch, Worktree } from "../git/worktree.ts";

export { look, machinesNow, noteMachines, stopOf, tellPanel };

/** A machine that runs the tests, and why it can't now, or null when it can. */
interface Runner {
  machine: string;
  why: string | null;
}

/** The machines of the dispatcher, which run the tests. There are none while none runs, as hive test then runs them here. When the dispatcher can't say, there are none either, and `problem` says why. It never fails. */
async function machinesNow({ repo }: Watch): Promise<{ asked: Runner[]; problem: Status | null }> {
  try {
    const stands = await standsHere();
    return { asked: (stands?.machines ?? []).map(({ name, why }) => ({ machine: name, why })), problem: null };
  } catch (error) {
    return { asked: [], problem: { card: "hive dispatcher", folder: repo, text: wrongWith(error), needsYou: true, resume: false, answer: false } };
  }
}

/** Notes each machine that can't run the tests now and could when a watch last looked, or the other way round. It goes by what tellPanel saved then, so it comes before that. */
function noteMachines({ repo }: Watch, asked: Runner[]): void {
  const before = new Set(readLook(repo)?.needs.flatMap(({ kind, name }) => (kind === "machine" ? [name] : [])));
  for (const { machine, why } of asked) {
    if (why !== null && !before.has(machine)) noteDid(repo, { name: machine, text: "Can't run the tests" });
    if (why === null && before.has(machine)) noteDid(repo, { name: machine, text: "Can run the tests again" });
  }
}

/** Saves that the watch has looked, and what needs the human that isn't a card, for the Herdr panel. The watch goes on without it when that fails, as on a full disk. */
function tellPanel(watch: Watch, needs: Need[]): void {
  try {
    saveLook(watch.repo, needs);
  } catch {}
}

/**
 * Gives null for a worktree that holds no card, or whose card is cleared away.
 * Whatever goes wrong is told as how this card stands, so that the watch goes
 * on for the others. What it saw is saved for the Herdr panel.
 */
async function look(watch: Watch, card: Worktree | OffBranch, asks: () => Asks, statuses: () => Promise<Statuses>, required: AsksRequired, stop?: AbortSignal): Promise<Status | null> {
  const { inHand, needsYou } = standsOf(card);
  const again = () => look(watch, card, asks, statuses, required, stop);
  /** Stops the card when its issue is cancelled. Gives back whether to look at it again, since it was stopped, or another hive has taken it up or let go of it while Linear was asked. */
  const hasChanged = async (wasLocked: boolean) => (await stopIfCanceled(watch, card, statuses, stop)) || isLocked(card.folder) !== wasLocked;
  try {
    if (readRun(card.folder) === null) {
      const cut = cutOffStart(watch.repo, card);
      return cut && { ...needsYou(cut.text), clear: cut.clear };
    }
    if (!watch.working.has(card.folder)) pickUp(watch, card.folder, stop);
    if (isLocked(card.folder)) {
      if (!watch.working.has(card.folder)) watch.stuck.delete(card.folder); // Another hive has it, so why it stopped before no longer holds.
      if (await hasChanged(true)) return again();
      return inHand(running(card));
    }
    const work = watch.working.get(card.folder);
    if (work !== undefined) {
      await work; // Its own hive has just ended, and the watch is yet to tell of that.
      return again();
    }
    const run = readRun(card.folder)!;
    if (card.branch === null) return (await hasChanged(false)) ? again() : leftOff(watch, card, run);
    const saw = (pull: Seen["pull"], status: Status, url: string | null): Status => {
      noteSeen(card.folder, run, { pull, needsYou: status.needsYou, url, text: status.text });
      saveSeen(card.folder, { pull, text: status.text, needsYou: status.needsYou, handoffs: run.handoffs.length, url });
      return status;
    };

    let pull: Pull | null;
    try {
      pull = await readPull(card, run.started);
    } catch (error) {
      if (await hasChanged(false)) return again(); // It may have merged, but a held card that has is cleared away all the same.
      return saw(null, needsYou(wrongWith(error)), null);
    }
    if (pull?.state === "MERGED") {
      saw("merged", inHand("merged, and its worktree and branch are being removed"), pull.url);
      const kept = await clearAway(watch, card, pull, stop);
      return kept === null ? null : saw("merged", needsYou(`merged, but its worktree is still there, since ${kept}`), pull.url);
    }
    if (await hasChanged(false)) return again();
    return saw(pull === null ? "none" : pull.state === "CLOSED" ? "closed" : "open", await seeTo(watch, card, run, pull, asks, statuses, required, stop), pull?.url ?? null);
  } catch (error) {
    if (!isWorktree(card.folder)) return null; // A hive that broke the card down has removed it meanwhile, or a human has.
    return needsYou(wrongWith(error));
  }
}

/**
 * Notes in the events file what the watch sees now of the card in `folder`,
 * when it differs from its last look: that its pull request has merged, or that
 * its open pull request has come to need the human, at the run's end, with the
 * card not stopped. It never throws.
 */
function noteSeen(folder: string, run: Run, { pull, needsYou, url, text }: Pick<Seen, "pull" | "needsYou" | "url" | "text">): void {
  let before: Seen | null;
  try {
    before = readSeen(folder);
  } catch {
    before = null; // A note that can't be read is as none.
  }
  if (pull === "merged") {
    if (before?.pull !== "merged") noteCardEvent("merged", run, () => ({ summary: `Merged, ${url}`, ...(url !== null && url !== undefined && { pull: url }) }));
    return;
  }
  if (pull !== "open" || !needsYou || (before?.needsYou === true && before.pull === "open")) return;
  try {
    if (holdOf(folder).by() !== null || position(readFactory(run.factory), run).next !== END) return;
  } catch {
    return; // How the card stands says why.
  }
  noteCardEvent("waiting-on-you", run, () => ({ summary: `Needs you: ${firstLine(text)}`, ...(url !== null && url !== undefined && { pull: url }) }));
}

/** How a card stands that is on no branch, by its run alone. The watch leaves such a card as it is, and doesn't ask for its pull request: what it did there could spoil a rebase that is stopped partway. */
function leftOff(watch: Watch, card: OffBranch, run: Run): Status {
  const { needsYou, stuck } = standsOf(card);
  const { waits, next, last, killed, failed, stopped: said } = stopOf(watch, card, run);
  const stopped = () => {
    const why = watch.stuck.get(card.folder);
    return stuck(why === undefined ? `stopped before ${next} was done` : said(why));
  };
  const why = killed ?? failed;
  const stands = waits ?? (why !== null ? stuck(why) : last === undefined || next !== END ? stopped() : needsYou(`ended after ${last.step}`));
  return { ...stands, text: `${stands.text} (${offBranch(card.folder)})` };
}

/** Where a card that isn't running has stopped. `waits` is how it stands when it waits for the human whatever its pull request says, `held` whether that is since it was stopped, here or from Linear, `breaks` whether that is only for its breakdown to be finished, `killed` says so when its hive was killed during the step it is at, and `failed` is what its last step said when that failed, which may be before that. */
function stopOf(watch: Watch, card: Worktree | OffBranch, run: Run) {
  const { needsResume, stuck } = standsOf(card);
  const { next, gate, slices } = position(readFactory(run.factory), run);
  const last = run.handoffs.at(-1);
  const by = holdOf(card.folder).by();
  const held = by !== null;
  const waits = () => {
    const stopped = by === "Linear" ? "stopped from Linear" : "stopped by you";
    if (held) return next === END ? needsResume(`${stopped} after ${last!.step} was done`) : stuck(`${stopped} before ${next} was done`);
    if (gate !== undefined) return needsResume(last?.needsHuman ? `${last.step} asks you: ${firstLine(last.text)}` : `asks you: ${gate.prompt}`);
    if (slices !== undefined) {
      const why = watch.stuck.get(card.folder);
      if (isFinished(slices)) return needsResume(`broken down, but its worktree is still there${why === undefined ? "" : `, since ${why}`}`);
      return needsResume(`its breakdown into sub-issues isn't finished${why === undefined ? "" : `: ${why}`}`);
    }
    return ranTooOften(run, next) ? stuck(`stopped, since ${next} has run ${MOST_TIMES} times with no word from you in between`) : null;
  };
  const failed = last?.next === null && !last.needsHuman && last.note === undefined ? `${last.step} failed: ${firstLine(last.text)}` : null;
  const logged = linesOf(run, stepsLogged(card.folder)).at(-1);
  const killed = logged?.event === "killed" ? `hive was killed during ${next}` : null;
  /** How the watch says that its step stopped, once it has the step's ending. */
  const stopped = (why: string) => (logged?.event === "crashed" && logged.limit !== undefined ? stoppedText(next, logged.why!) : `${next} stopped: ${why}`);
  return { waits: waits(), held, gate, breaks: !held && gate === undefined && slices !== undefined, next, last, killed, failed, stopped };
}

/** Does what a card that hasn't merged needs, and gives back how it stands. Once `stop` has come, it leaves a card that was stopped partway to the next watch, since this one starts no more steps. */
async function seeTo(watch: Watch, card: Worktree, run: Run, pull: Pull | null, asks: () => Asks, statuses: () => Promise<Statuses>, required: AsksRequired, stop?: AbortSignal): Promise<Status> {
  const { inHand, needsYou, stuck } = standsOf(card);
  if (holdOf(card.folder).by() === "Linear" && (await mayGoOn(watch, run, statuses, stop))) {
    const stands = await goOnFromTodo(watch, card, run, stop);
    return stands === null ? seeTo(watch, card, run, pull, asks, statuses, required, stop) : inHand(stands);
  }
  const { waits, held, gate, breaks, next, last, killed, failed, stopped } = stopOf(watch, card, run);
  const why = watch.stuck.get(card.folder);
  // When a watch started it or sent it back, it sees it through, from wherever a watch that was stopped left it.
  const ofWatch = run.byWatch === true || sentFor(run) !== undefined;
  if (breaks && ofWatch && why === undefined && !stop?.aborted) return inHand(sendBack(watch, card, run, stop));
  if (!held && gate !== undefined && !watch.ending && !stop?.aborted) {
    const reply = await readReply(watch, run, stop);
    if (reply !== null) return inHand(await answerFrom(watch, card, run, reply, stop));
  }
  if (waits !== null) {
    if (!held || pull === null) return waits;
    const mayMerge = await keepUnmerged(card, pull);
    return { ...waits, text: `${waits.text}${mayMerge === null ? "" : `, but GitHub may still merge it, since ${mayMerge}`}, ${pull.url}` };
  }
  // One that a watch started or sent back goes on below, unless its step had failed since.
  if (killed !== null && (failed !== null || !ofWatch)) return stuck(killed);
  if (last === undefined || (failed === null && next !== END)) {
    if (why !== undefined) return stuck(stopped(why));
    if (!ofWatch || stop?.aborted) return stuck(`stopped before ${next} was done`);
    return inHand(sendBack(watch, card, run, stop));
  }
  if (pull === null) return failed === null ? needsYou(`ended after ${last.step}, with no pull request`) : stuck(failed);

  if (pull.state === "CLOSED") return needsYou(`its pull request was closed without merging, ${pull.url}`);
  const issues = waitsFor(run);
  const waiting = issues === null ? null : await seeToWait(watch, card, run, pull, issues, stop);
  if (waiting !== null) return waiting;
  // The human's word comes before what the watch sees, and only a card at its end has its pull request to change.
  const review = failed === null ? await seeToReview(watch, card, run, pull, stop) : { open: false };
  if (review.stands !== undefined) return review.stands;
  noteUpdated(card, run, pull);
  if (pull.checks !== "none") watch.uncheckedSaid.delete(card.folder);
  const updated = sayUpdated(run, pull);
  const note = problemOf(pull);
  if (pull.conflicts === null || note !== null) {
    const stays = await turnOffUnchecked(watch, card, run, pull, asks, required);
    if (stays !== null) return needsYou(`${stays}, ${pull.url}`);
  }
  if (pull.conflicts === null) return inHand(`waits for GitHub to say whether it conflicts with ${pull.base}, ${pull.url}${updated}`);
  settle(card, run, pull);
  if (note !== null) {
    const update = pull.conflicts ? {} : await seeToUpdate(watch, card, run, pull, stop);
    if (update.stands !== undefined) return inHand(update.stands);
    const { why: notUpdated } = update;
    const also = notUpdated === undefined ? "" : `, and ${firstLine(notUpdated)}`;
    const since = fixedAt(run);
    const before = run.handoffs.some(
      ({ note: earlier }, i) => i >= since && earlier?.problem === note.problem && earlier.commit === note.commit && !run.handoffs.slice(i + 1).some(({ settled }) => settled),
    );
    if (before) return needsYou(`its pull request still ${note.problem}, ${pull.url}${also}. ${failed ?? `${last.step} said: ${firstLine(last.text)}`}`);
    if (triedTooOften(run)) return needsYou(`its pull request ${note.problem}, ${pull.url}${also}, and ${MOST_TIMES} tries haven't put it right`);
    try {
      // First, or GitHub could merge what the step pushes before its files are read.
      if (pull.autoMerge) await turnOffAutoMerge(card, pull);
    } catch (error) {
      return needsYou(`its pull request ${note.problem}, ${pull.url}${also}, and the card isn't sent back, since ${wrongWith(error)}`);
    }
    if (notUpdated !== undefined) note.text += ` The watch tried to bring the branch up to date with ${pull.base} first, but ${notUpdated}.`;
    return inHand(sendBack(watch, card, run, stop, { note, pull, also }));
  }

  // Nothing merges it while the human's review asks for changes, as nothing does while the last step has failed.
  const holds = failed ?? (review.open ? REVIEW_OPEN : null);
  const auto = await seeToAutoMerge(watch, card, run, pull, holds, asks(), required);
  if (auto.stays) return needsYou(`${auto.why}, ${pull.url}`);
  const soon = Date.now() - savedAt(card.folder).getTime() < CHECKS_START;
  const starting = pull.checks === "none" && soon;
  const checking = starting || pull.checks === "running";
  if (auto.on) {
    if (checking || pull.held === null) return inHand(`GitHub merges it once its required checks pass, ${pull.url}${updated}`);
    // Only one that is otherwise ready to merge is updated, so that each merge into its base runs no more checks than it has to.
    if (pull.held === "behind" && pull.checks === "passed") {
      const update = await seeToUpdate(watch, card, run, pull, stop, true);
      if (update.stands !== undefined) return inHand(update.stands);
      if (update.why !== undefined) return needsYou(`auto-merge is on, but ${whyHeld(pull)}, and ${firstLine(update.why)}, ${pull.url}`);
    }
    return needsYou(`auto-merge is on, but ${whyHeld(pull)}, ${pull.url}`);
  }
  if (checking) return inHand(`waits for ${starting ? "checks to start" : "the checks"} on ${pull.url}${updated}`);
  if (auto.merges) return mergeItself(watch, card, run, pull, soon);
  const heldBack = pull.held === null ? "" : whyHeld(pull);
  const but = [pull.checks === "none" ? "no check has run on it" : "", holds ?? "", auto.why, heldBack].filter((text) => text !== "").join(", and ");
  return needsYou(`ready to merge, ${pull.url}${but === "" ? "" : `, but ${but}`}`);
}
