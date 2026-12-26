// Takes a card through a factory, from wherever it has got to, to wherever the
// steps' hand-offs and the human's answers lead.

import path from "node:path";
import { askOnIssue, blockOnIssues, evenCase, fromOfCase, putInIssue } from "./card.ts";
import type { NewIssue } from "./card.ts";
import { readRepo } from "../repo/commands.ts";
import { HiveError } from "../error.ts";
import { limitWaitText } from "../agent/limit-wait.ts";
import type { LimitWait } from "../agent/limit-wait.ts";
import { firstLine, newPull, noteCardEvent } from "./events.ts";
import { END } from "../factory/factory.ts";
import type { Factory, Gate, Step } from "../factory/factory.ts";
import { logStep } from "./log.ts";
import { commitIn, scoreStep, scoreTask, scorersOf, taskScorersOf } from "./score.ts";
import { cardsShown, isSeenTo, runStep } from "./step.ts";
import { hearInterrupt } from "./stop.ts";
import { MOST_ANSWERS, MOST_TIMES, QUESTION, endsTrial, isFinished, isUnscored, position, ranTooOften, waitsFor } from "./position.ts";
import { holdOf, resaveRun, saveRun } from "./run-file.ts";
import type { Began, CardPut, CardStart, CaseCard, Handoff, Run, Trial } from "./run-types.ts";
import { hears } from "./taken.ts";
import type { IssueName } from "../trackers/tracker.ts";
import { worktreesOf, wrongWith } from "../git/worktree.ts";
import type { SessionError } from "../agent/claude.ts";
import { stoppedText } from "../agent/resets.ts";

/** Why a run stopped: it reached the end, the card is to be broken down, a step failed, a human is asked, or would be if it weren't a benchmark's trial, which then ends, it keeps going round, or the human stopped it between two steps. */
export type Stop = "end" | "sliced" | "failed" | "gate" | "looping" | "stopped";

/**
 * Records what the human says at the gate the run waits at, or of a breakdown
 * that isn't finished, since it may not be possible. Of any other run that has
 * stopped before its end, it is what the next step is to do differently.
 */
export function answerGate(factory: Factory, run: Run, answer: string): void {
  const { next, gate, slices } = position(factory, run);
  const text = answer.trim();
  if (gate !== undefined || (slices !== undefined && !isFinished(slices))) run.handoffs.at(-1)!.answers.push(text);
  else if (slices !== undefined) throw new HiveError("This card was broken down into sub-issues, so it has no step left to take an answer.");
  else if (next === END) throw new HiveError("This card has been through all its steps, so it has none left to take an answer.");
  else run.told = [...(run.told ?? []), { text, after: run.handoffs.length }];
  saveRun(run);
}

/** Records that the human has the run go on from where it stopped, so that each step has all its runs again. */
export function resumeRun(run: Run): void {
  const last = run.handoffs.at(-1);
  if (last === undefined) return;
  last.resumed = true;
  saveRun(run);
}

/** Runs the card on until it stops, and tells `on` of each step as it starts, what its agent does, and its hand-off. */
export async function runCard(
  factory: Factory,
  run: Run,
  on: { start?: (step: Step) => void; doing?: (text: string) => void; handoff?: (handoff: Handoff) => void; asked?: (line: string) => void; startCard?: StartCard } = {},
): Promise<Stop> {
  if (run.trial?.ended !== undefined) return stopOf(run.trial.ended);
  const hold = holdOf(run.folder);
  const waitingAs = (who: string) => (wait: LimitWait) => noteCardEvent("limit-wait", run, () => ({ summary: `${who} waits for ${limitWaitText(wait)}` }));
  let ran = false;
  for (;;) {
    // What a hive that was stopped meanwhile left, so that the question has the links, and whether the card waits for its issues is known.
    if (run.handoffs.at(-1)?.cards?.some((card) => !isSeenTo(card))) await putCards(factory, run, on.startCard);
    const { next, gate, slices } = position(factory, run);
    if (gate !== undefined && run.trial !== undefined) {
      if (!answerInTrial(factory, run, run.trial, gate)) return endTrial(run, run.trial, "asked");
      continue;
    }
    if (gate !== undefined) {
      const last = run.handoffs.at(-1)!;
      // A gate that was asked about already, as before a resume, isn't asked about again.
      if (last.question?.answers !== last.answers.length) {
        const lines = await askOnIssue(run, gate);
        saveRun(run);
        for (const line of lines) on.asked?.(line);
      }
      if (last.noted !== last.answers.length) {
        noteAsked(run, gate);
        last.noted = last.answers.length;
        saveRun(run);
      }
      return "gate";
    }
    if (next === END) {
      await blockByWaits(run);
      // Not told by whether a step ran here, since a gate that asks after the last step is approved in a hive of its own. One that is held, or whose hive ends before this, is scored once hive resume or the watch goes on with it.
      if (isUnscored(run) && !hold.isOn()) {
        delete run.handoffs.at(-1)!.unscored;
        saveRun(run); // First, so that a judge that is stopped isn't run again, as one of a step isn't.
        await scoreTask(factory, run, { doing: on.doing, waiting: waitingAs("the judge of the card") });
      }
      if (run.trial === undefined) return slices === undefined ? "end" : "sliced";
    }
    // One that was held before its judge started hasn't ended, or hive resume wouldn't have it scored.
    if (run.trial !== undefined && endsTrial(factory, run, next)) return isUnscored(run) ? "stopped" : endTrial(run, run.trial, "done");
    if (ranTooOften(run, next)) {
      // Only as it starts to go round. A later run that stops here at once was written of then.
      if (ran) noteCardEvent("failed", run, () => ({ summary: `Stopped, since ${next} has run ${MOST_TIMES} times with no word from you in between` }));
      return "looping";
    }
    if (hold.isOn()) return "stopped";

    const step = factory.steps[next]!;
    on.start?.(step);
    ran = true;
    const scorers = scorersOf(factory, next);
    let handoff: Handoff;
    let from: string | null = null;
    try {
      const { began: before } = run;
      const begins = (began?: Began) => {
        if (began === undefined) delete run.began;
        else run.began = began;
        resaveRun(run); // The card hasn't got any further, so savedAt stays as it was.
      };
      const work = async () => {
        try {
          if (scorers.length > 0) from = commitIn(run.folder);
          return await runStep(factory, step, run, { doing: on.doing, waiting: waitingAs(next), save: () => resaveRun(run), begins });
        } catch (error) {
          await hearInterrupt(); // A step that was interrupted didn't crash, so the log isn't to say so.
          // The session that hive said it began never was, so the one before it is the step's last.
          if (run.began !== before && (error as SessionError).session === undefined) {
            try {
              begins(before);
            } catch {} // Why the step crashed is what there is to say.
          }
          throw error;
        }
      };
      handoff = await logStep(run, next, work, hears(step));
    } catch (error) {
      const { message, limit } = error as SessionError;
      const summary = limit === undefined ? `${next} crashed: ${firstLine(message)}` : stoppedText(next, message);
      if (!hold.isOn()) noteCardEvent("failed", run, () => ({ summary })); // The human stopped one that is held.
      throw error;
    }
    if (handoff.next === END && handoff.slices === undefined && taskScorersOf(factory).length > 0) handoff.unscored = true;
    saveRun({ ...run, handoffs: [...run.handoffs, handoff] }); // First, so that when it fails, `run` still says what was kept.
    run.handoffs.push(handoff);
    const pull = newPull(run, END);
    if (pull !== null) noteCardEvent("pr-opened", run, () => ({ summary: `${next} opened its pull request, ${pull}`, pull }));
    await putCards(factory, run, on.startCard);
    on.handoff?.(handoff);
    if (handoff.next === null && !handoff.needsHuman) {
      noteCardEvent("failed", run, () => ({ summary: `${next} failed: ${firstLine(handoff.text)}` }));
      return run.trial === undefined ? "failed" : endTrial(run, run.trial, "failed");
    }
    await scoreStep(scorers, run, handoff, from, { doing: on.doing, waiting: waitingAs(`the judge of ${next}`) });
  }
}

/**
 * Answers in the human's place at `gate`, where `trial`, which is of `run`, has
 * got to: yes to what a step recommends, and approve at any other gate. Gives
 * back false, with nothing answered, at a question for which the step recommends
 * nothing, and once hive has answered as often as it may in one trial.
 */
function answerInTrial(factory: Factory, run: Run, trial: Trial, gate: Gate): boolean {
  const { answered = [] } = trial;
  const isQuestion = gate === QUESTION;
  if (answered.length >= MOST_ANSWERS || (isQuestion && run.handoffs.at(-1)!.recommends !== true)) return false;
  trial.answered = [...answered, { after: run.handoffs.length, gate: gate.name }];
  answerGate(factory, run, isQuestion ? "yes" : "approve"); // It saves the run, with both.
  return true;
}

/** Saves that `trial`, which is of `run`, has ended, and how, and gives back why the run stopped. */
function endTrial(run: Run, trial: Trial, ended: NonNullable<Trial["ended"]>): Stop {
  trial.ended = ended;
  saveRun(run);
  return stopOf(ended);
}

/** Why the run of a trial that has ended as `ended` says that it stopped. */
function stopOf(ended: NonNullable<Trial["ended"]>): Stop {
  return ({ done: "end", failed: "failed", asked: "gate" } as const)[ended];
}

/** Notes in the events file that the run waits for the human at `gate`, with what they are asked. */
function noteAsked(run: Run, gate: Gate): void {
  const last = run.handoffs.at(-1)!;
  const question = gate === QUESTION ? (last.brief ?? last.text) : gate.prompt;
  const recommends = gate === QUESTION && last.recommends === true;
  noteCardEvent("needs-human", run, () => ({ summary: `${last.step} asks you: ${firstLine(question)}`, question, recommends }));
}

/**
 * Marks the card's issue as blocked by the issues that the run waits for, if it
 * does, once for the hand-off, also when that fails, and then the end of the
 * hand-off says why. It saves the run, and never throws.
 */
async function blockByWaits(run: Run): Promise<void> {
  const issues = waitsFor(run);
  const last = run.handoffs.at(-1);
  if (issues === null || last === undefined || last.blocking !== undefined) return;
  const blocking = await blockOnIssues(run.card, issues);
  last.blocking = blocking;
  if (blocking.why !== undefined) last.text = `${last.text}\n\n${blocking.why}`;
  saveRun(run);
}

/**
 * Puts each card of the run's last hand-off that hasn't been seen to yet in an
 * issue, in the place that the repo's hive.yaml names: a comment on the open
 * issue for its case, or a new one. A case that this run put in an issue already,
 * with no new failure that the watch saw since, goes to that issue with nothing
 * added. Where the repo names no place, or the card can't be put in an issue, it
 * stays in the hand-off as it is, with why in the second case. So does each card
 * of a benchmark's trial, whatever its repo names. It notes what
 * became of each card in the hand-off, shows that at its end, and saves the run
 * after each, so that a hive that is stopped meanwhile does the rest and repeats
 * nothing. With `start`, it starts the card of each issue that it made, at the
 * step that the step's label leads to, and notes what came of that too, as it
 * does for a card whose issue a hive that was stopped meanwhile made. It never
 * throws.
 */
async function putCards(factory: Factory, run: Run, start?: StartCard): Promise<void> {
  const handoff = run.handoffs.at(-1);
  const left = handoff?.cards?.filter((card) => !isSeenTo(card)) ?? [];
  if (handoff === undefined || left.length === 0) return;
  const cards = handoff.cards!;
  const label = factory.steps[handoff.step]?.card ?? "";
  const shown = cardsShown(cards, label);
  // The agent's own text, before the cards, and what comes after them, such as the line that an older hive ended a reviewer's with. Were the cards there changed some other way, they are left as they are.
  const at = handoff.text.lastIndexOf(shown);
  const [own, tail] = [handoff.text.slice(0, at), handoff.text.slice(at + shown.length)];
  const note = (card: CaseCard, put: CardPut) => {
    card.put = put;
    if (at !== -1) handoff.text = `${own}${cardsShown(cards, label)}${tail}`;
    saveRun(run);
  };

  /** Where the cards go, as the repo has it: the place, with null when there is none, and the repo's name. Read once, and only for a card that isn't put yet. */
  let where: { place: string | null; repo: string } | { why: string } | undefined;
  const whereTo = () => {
    try {
      where ??= { place: run.trial === undefined ? readRepo(run.folder).issues : null, repo: path.basename(worktreesOf(run.folder).repo) };
    } catch (error) {
      where = { why: wrongWith(error) };
    }
    return where;
  };
  for (const card of left) {
    if (card.put === undefined) note(card, await putCard(run, card, label, whereTo()));
    const put = card.put!;
    if (start === undefined || !("how" in put) || put.how !== "made" || put.start !== undefined) continue;
    note(card, { ...put, start: await start(put, label).catch((error: unknown) => ({ why: wrongWith(error) })) });
  }
}

/** Puts the card in an issue where `where` says, and gives back what became of it. */
async function putCard(run: Run, card: CaseCard, label: string, where: { place: string | null; repo: string } | { why: string }): Promise<CardPut> {
  if ("why" in where) return { why: where.why };
  const { place, repo } = where;
  if (place === null) return { printed: true };
  const before = putBefore(run, card.case);
  if (before !== null) return { issue: before, how: "before" };
  try {
    const put = await putInIssue(place, { title: card.title, text: card.text, label, from: fromOfCase(repo, card.case) }, []); // No label of a space or a repo: hive starts this card itself.
    return put.isNew ? { issue: put.issue, how: "made", labelled: put.labelled, readsLabels: put.readsLabels } : { issue: put.issue, how: "added" };
  } catch (error) {
    return { why: wrongWith(error) };
  }
}

/**
 * Starts the card of the issue that hive has just made of a step's card, at the
 * step that `label` leads to, whether or not the issue has it, in a hive of its
 * own that goes on once this one has ended. Gives back what came of it, and
 * never throws.
 */
export type StartCard = (made: Pick<NewIssue, "issue" | "labelled" | "readsLabels">, label: string) => Promise<CardStart>;

/** The issue that an earlier hand-off of the run put a card for the same case in, when the watch has seen no new failure since, or else null. */
function putBefore({ handoffs }: Run, testCase: string): IssueName | null {
  const even = evenCase(testCase);
  for (const handoff of handoffs.slice(0, -1).toReversed()) {
    if (handoff.note !== undefined) return null; // The watch sent the card back after it, for what failed since.
    const put = handoff.cards?.find((card) => evenCase(card.case) === even && card.put !== undefined && "issue" in card.put)?.put;
    if (put !== undefined && "issue" in put) return put.issue;
  }
  return null;
}
