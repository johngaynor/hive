// Takes a card through a factory, from wherever it has got to, to wherever the
// steps' hand-offs and the human's answers lead.

import path from "node:path";
import { askOnIssue, blockOnIssues, evenCase, fromOfCase, putInIssue } from "./card.ts";
import type { NewIssue, Slice } from "./card.ts";
import { readRepo } from "../spec/commands.ts";
import { HiveError } from "../error.ts";
import { limitWaitText } from "../agent/limit-wait.ts";
import type { LimitWait } from "../agent/limit-wait.ts";
import { firstLine, newPull, noteCardEvent } from "./events.ts";
import { END } from "../spec/factory.ts";
import type { Factory, Gate, Step } from "../spec/factory.ts";
import { logStep } from "./log.ts";
import { servicesDown, splitAppLine } from "../spec/services.ts";
import { cardsShown, isSeenTo, runStep } from "./step.ts";
import type { CardPut, CardStart, CaseCard, Handoff, Note } from "./step.ts";
import { hearInterrupt } from "./stop.ts";
import { holdOf, saveRun } from "./run-file.ts";
import type { Run } from "./run-types.ts";
import type { IssueName } from "../trackers/tracker.ts";
import { worktreesOf, wrongWith } from "../git/worktree.ts";
import type { SessionError } from "../agent/claude.ts";
import { stoppedText } from "../agent/resets.ts";

/** Why a run stopped: it reached the end, the card is to be broken down, a step failed, a human is asked, it keeps going round, or the human stopped it between two steps. */
export type Stop = "end" | "sliced" | "failed" | "gate" | "looping" | "stopped";

/** How often one step may run, or the watch may send a card back, without getting anywhere, so that a card that keeps going round stops by itself. */
export const MOST_TIMES = 5;

/** What a step that needs the human waits at, as if the spec had a gate there. */
export const QUESTION: Gate = { name: "needs-human", prompt: "Answer it, or say yes to what it recommends.", outputs: "An answer." };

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

/** Whether the card that was broken down into `slices` has nothing left to make. */
export function isFinished(slices: Slice[]): boolean {
  return slices.every(({ linked }) => linked);
}

/** Where a card goes next, the gate it waits at first, if any, and what it is broken down into at its end, if it is. */
export function position(factory: Factory, { start = factory.first, handoffs }: Run): { next: string; gate?: Gate | undefined; slices?: Slice[] | undefined } {
  const named = handoffs.length === 0 ? [start] : handoffs.flatMap(({ step, next }) => [step, next ?? step]);
  const gone = named.find((name) => name !== END && !Object.hasOwn(factory.steps, name));
  if (gone !== undefined) throw new HiveError(`${factory.name} has no step ${gone} any more, so this run can't go on. Start it again.`);

  const last = handoffs.at(-1);
  if (last === undefined) return { next: start };
  // Until the issues that its cards are in are closed, it waits for them as at its end, on its pull request. It stays there once they are all done, until the watch has a note on it.
  if (waitsFor({ handoffs }) !== null) return { next: END };
  if (last.needsHuman && last.answers.length === 0 && last.note === undefined) return last.waited?.fixed ? { next: END } : { next: last.step, gate: QUESTION };
  // A step that failed runs again, and so does one the human has answered or wants changed, or the watch has a note on.
  if (last.next === null || last.note !== undefined || !last.answers.every(approves)) return { next: last.step };
  return { next: last.next, gate: factory.steps[last.step]!.gates[last.answers.length], slices: last.slices };
}

/** OFS leaves open what a human can say at a gate. Here, approving goes on, and anything else is what to change. */
export function approves(answer: string): boolean {
  return /^approved?[.!]?$/i.test(answer);
}

/** Whether a step has run as often as it may since a human last answered or had the run go on, or the watch last sent the card back. The watch keeps its own count of that. */
export function ranTooOften({ handoffs, told = [] }: Run, step: string): boolean {
  const last = handoffs.findLastIndex(({ answers, resumed, note }) => answers.length > 0 || resumed || note !== undefined);
  const since = handoffs.slice(Math.max(last + 1, told.at(-1)?.after ?? 0));
  return since.filter((handoff) => handoff.step === step).length >= MOST_TIMES;
}

/** What the watch last sent the card back for, if it ever did. */
export function sentFor({ handoffs }: Run): Note | undefined {
  return handoffs.findLast(({ note }) => note !== undefined)?.note;
}

/**
 * The issues that the run's last hand-off waits for, or null when it waits for
 * none. It does when it asks the human, and gave cards for failed cases that
 * hive has each put in an issue, and nothing has been said to it since. Then
 * there is nothing for the human to do while the fix is made, so the card waits
 * for those issues at its end, on its pull request, until the watch has seen
 * them all closed as done, or one closed with nothing merged.
 */
export function waitsFor({ handoffs }: Pick<Run, "handoffs">): IssueName[] | null {
  const last = handoffs.at(-1);
  if (last === undefined || !last.needsHuman || last.answers.length > 0 || last.note !== undefined || last.waited !== undefined) return null;
  const issues: IssueName[] = [];
  for (const { put } of last.cards ?? []) {
    if (put === undefined || !("issue" in put)) return null;
    if (!issues.some(({ link }) => link === put.issue.link)) issues.push(put.issue);
  }
  return issues.length === 0 ? null : issues;
}

/**
 * The index of the hand-off whose wait last ended with each issue done, or -1
 * when none did. What the watch did for a failed check before that doesn't count
 * any more, since the fix has merged since.
 */
export function fixedAt({ handoffs }: Pick<Run, "handoffs">): number {
  return handoffs.findLastIndex(({ waited }) => waited?.fixed);
}

/**
 * Whether the card's services stay up once its run has stopped: when it has
 * ended, not broken down, after a step whose stage has `x-keep-services: true`,
 * and that step's own hand-off took it to the end, not a question that waits.
 */
export function keepsServices(factory: Factory, run: Run): boolean {
  const last = run.handoffs.at(-1);
  if (last === undefined || last.next !== END || last.needsHuman === true || factory.steps[last.step]?.keepServices !== true) return false;
  const { next, slices } = position(factory, run);
  return next === END && slices === undefined;
}

/** Each of `issues` by its name, title and link, as `LAB-21 Fix the timer test, <link>`, joined with `and`. */
export function issuesShown(issues: IssueName[]): string {
  return issues.map(({ name, title, link }) => `${name} ${title}, ${link}`).join(", and ");
}

/** Runs the card on until it stops, and tells `on` of each step as it starts, what its agent does, and its hand-off. */
export async function runCard(
  factory: Factory,
  run: Run,
  on: { start?: (step: Step) => void; doing?: (text: string) => void; handoff?: (handoff: Handoff) => void; asked?: (line: string) => void; startCard?: StartCard } = {},
): Promise<Stop> {
  let stop: Stop | undefined;
  try {
    stop = await goOn(factory, run, on);
    return stop;
  } finally {
    // However else it stops, no step runs until the next run, which brings up what it needs. One that ended after a step that keeps them leaves them for the human to try, until the watch sees its pull request closed.
    if (stop !== "end" || !keepsServices(factory, run)) servicesDown(run.folder);
  }
}

async function goOn(factory: Factory, run: Run, on: Parameters<typeof runCard>[2] = {}): Promise<Stop> {
  const hold = holdOf(run.folder);
  let ran = false;
  for (;;) {
    // What a hive that was stopped meanwhile left, so that the question has the links, and whether the card waits for its issues is known.
    if (run.handoffs.at(-1)?.cards?.some((card) => !isSeenTo(card))) await putCards(factory, run, on.startCard);
    const { next, gate, slices } = position(factory, run);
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
      return slices === undefined ? "end" : "sliced";
    }
    if (ranTooOften(run, next)) {
      // Only as it starts to go round. A later run that stops here at once was written of then.
      if (ran) noteCardEvent("failed", run, () => ({ summary: `Stopped, since ${next} has run ${MOST_TIMES} times with no word from you in between` }));
      return "looping";
    }
    if (hold.isOn()) return "stopped";

    const step = factory.steps[next]!;
    on.start?.(step);
    ran = true;
    let handoff: Handoff;
    try {
      handoff = await logStep(run, next, async () => {
        try {
          const waiting = (wait: LimitWait) => noteCardEvent("limit-wait", run, () => ({ summary: `${next} waits for ${limitWaitText(wait)}` }));
          return await runStep(factory, step, run, { doing: on.doing, waiting });
        } catch (error) {
          await hearInterrupt(); // A step that was interrupted didn't crash, so the log isn't to say so.
          throw error;
        }
      });
    } catch (error) {
      const { message, limit } = error as SessionError;
      const summary = limit === undefined ? `${next} crashed: ${firstLine(message)}` : stoppedText(next, message);
      if (!hold.isOn()) noteCardEvent("failed", run, () => ({ summary })); // The human stopped one that is held.
      throw error;
    }
    saveRun({ ...run, handoffs: [...run.handoffs, handoff] }); // First, so that when it fails, `run` still says what was kept.
    run.handoffs.push(handoff);
    const pull = newPull(run, END);
    if (pull !== null) noteCardEvent("pr-opened", run, () => ({ summary: `${next} opened its pull request, ${pull}`, pull }));
    await putCards(factory, run, on.startCard);
    on.handoff?.(handoff);
    if (handoff.next === null && !handoff.needsHuman) {
      noteCardEvent("failed", run, () => ({ summary: `${next} failed: ${firstLine(handoff.text)}` }));
      return "failed";
    }
  }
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
 * stays in the hand-off as it is, with why in the second case. It notes what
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
  // The agent's own text, before the cards, and the line of where the app is on the tailnet after them, which a reviewer's has. Were it changed some other way, the cards are left as they are.
  const { body, tail } = splitAppLine(handoff.text);
  const own = body.endsWith(shown) ? body.slice(0, body.length - shown.length) : null;
  const note = (card: CaseCard, put: CardPut) => {
    card.put = put;
    if (own !== null) handoff.text = `${own}${cardsShown(cards, label)}${tail}`;
    saveRun(run);
  };

  /** Where the cards go, as the repo has it: the place, with null when there is none, and the repo's name. Read once, and only for a card that isn't put yet. */
  let where: { place: string | null; repo: string } | { why: string } | undefined;
  const whereTo = () => {
    try {
      where ??= { place: readRepo(run.folder).issues, repo: path.basename(worktreesOf(run.folder).repo) };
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
    const put = await putInIssue(place, { title: card.title, text: card.text, label, from: fromOfCase(repo, card.case) }, null); // No label of a space: hive starts this card itself.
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
