// Where a card's run stands, read from its hand-offs: the step it goes to next,
// the gate it waits at, what it waits for, and how often it has gone round. It
// only reads the run, and imports none of what runs the steps, so that what
// asks how a card stands needs none of run.ts or step.ts.

import { HiveError } from "../error.ts";
import { END, stepFor } from "../factory/factory.ts";
import type { Factory, Gate, Next, Step } from "../factory/factory.ts";
import type { Handoff, Note, Run, Slice } from "./run-types.ts";
import type { IssueName } from "../trackers/tracker.ts";

/** How often one step may run, or the watch may send a card back, without getting anywhere, so that a card that keeps going round stops by itself. */
export const MOST_TIMES = 5;

/** How often hive may answer in the human's place in one benchmark's trial, at gates and at questions together. */
export const MOST_ANSWERS = 2;

/** How often one step may send a card back to the same earlier step before hive asks, since the last word on the card, as lastWord has it. */
const MOST_SEND_BACKS = 3;

/** What a step that needs the human waits at, as if the spec had a gate there. */
export const QUESTION: Gate = { name: "needs-human", prompt: "Answer it, or say yes to what it recommends.", outputs: "An answer." };

/** Whether the card that was broken down into `slices` has nothing left to make. */
export function isFinished(slices: Slice[]): boolean {
  return slices.every(({ linked }) => linked);
}

/** Where a card goes next, the gate it waits at first, if any, and what it is broken down into at its end, if it is. */
export function position(factory: Factory, run: Run): { next: string; gate?: Gate | undefined; slices?: Slice[] | undefined } {
  const { start = factory.first, handoffs } = run;
  const named = handoffs.length === 0 ? [start] : handoffs.flatMap(({ step, next }) => [step, next ?? step]);
  const gone = named.find((name) => name !== END && !Object.hasOwn(factory.steps, name));
  if (gone !== undefined) throw new HiveError(`${factory.name} has no step ${gone} any more, so this run can't go on. Start it again.`);

  const last = handoffs.at(-1);
  if (last === undefined) return { next: start };
  // Until the issues that its cards are in are closed, it waits for them as at its end, on its pull request. It stays there once they are all done, until the watch has a note on it.
  if (waitsFor({ handoffs }) !== null) return { next: END };
  if (last.needsHuman && last.answers.length === 0 && last.note === undefined) return last.waited?.fixed ? { next: END } : { next: last.step, gate: QUESTION };
  // What the watch saw on the pull request goes to a step that can push a fix.
  if (last.note !== undefined) return { next: sentBackTo(factory, { handoffs }) };
  // A step that failed runs again, and so does one the human has answered or wants changed.
  if (last.next === null || !last.answers.every(approves)) return { next: last.step };
  return { next: last.next, gate: gatesOf(factory.steps[last.step]!, run)[last.answers.length] ?? sendBackGate(factory, run), slices: last.slices };
}

/** Whether `run` is a benchmark's trial that ends where its card would go to `next`: at the factory's end, or before a step that its list has, or one that is inside such a step. */
export function endsTrial(factory: Factory, { trial }: Pick<Run, "trial">, next: string): boolean {
  if (trial === undefined) return false;
  return next === END || [next, ...factory.steps[next]!.within.map(({ name }) => name)].some((name) => trial.stopBefore.includes(name));
}

/** The gates of `step` that ask in `run`: those with no label, and those whose label its card had as it began. */
export function gatesOf({ gates }: Pick<Step, "gates">, { labels = [] }: Pick<Run, "labels">): Gate[] {
  return gates.filter(({ label }) => label === undefined || labels.includes(label));
}

/** Where a card can go from `step` in `run`, in order: each way to a step whose own start has labels leads where those that its card had as it began have it go. */
export function nextOf({ next }: Pick<Step, "next">, { labels = [] }: Pick<Run, "labels">): Next[] {
  return next.map(({ labelled = [], ...way }) => ({ ...way, step: stepFor({ step: way.step, labelled }, labels) }));
}

/** The step that the watch sends a card back to for what it saw on its pull request: the last that ran with the main agent and has `change`, so may push, or else the card's last step. One that hive skipped didn't run, so it is neither, unless all were. */
export function sentBackTo(factory: Factory, { handoffs }: Pick<Run, "handoffs">): string {
  const ran = handoffs.filter(({ skipped }) => !skipped);
  const pushes = ran.findLast(({ step }) => factory.steps[step]?.agent === factory.mainAgent && factory.steps[step]?.may === "change");
  return (pushes ?? ran.at(-1) ?? handoffs.at(-1)!).step;
}

/** OFS leaves open what a human can say at a gate. Here, approving goes on, and anything else is what to change. */
export function approves(answer: string): boolean {
  return /^approved?[.!]?$/i.test(answer);
}

/**
 * The last hand-offs of `run`, from when the card last came into the step
 * `outer`, which has steps inside it. The card is through with that step once
 * it went on from one inside to the end or by an edge that leaves it, also when
 * that leads right back in. A step that runs again, as for an answer or a
 * change asked for at its gate, went nowhere. Where an edge inside `outer` and
 * one that leaves it lead to the same step, a hand-off doesn't say which it
 * took, and it counts as the one inside.
 */
export function stayIn(factory: Factory, run: Pick<Run, "handoffs" | "labels">, outer: string): Handoff[] {
  const { handoffs } = run;
  const isOutside = ({ step }: Handoff) => !factory.steps[step]?.within.some(({ name }) => name === outer);
  const left = ({ step, next, answers }: Handoff) => {
    if (next === null || !answers.every(approves)) return false;
    const taken = nextOf(factory.steps[step]!, run).filter((way) => way.step === next);
    return next === END || (taken.length > 0 && taken.every(({ leaves = [] }) => leaves.includes(outer)));
  };
  return handoffs.slice(handoffs.findLastIndex((handoff) => isOutside(handoff) || left(handoff)) + 1);
}

/** Whether a step has run as often as it may since the last word on the card, as lastWord has it. The watch keeps its own count of how often it sent the card back. */
export function ranTooOften(run: Run, step: string): boolean {
  return run.handoffs.slice(lastWord(run)).filter((handoff) => handoff.step === step).length >= MOST_TIMES;
}

/** The index of the first hand-off since the last word on the card: an answer, of the human's or of hive's in a benchmark's trial, a run that the human had go on while nothing asked, or the watch sending the card back. It is how many there are when none came since. */
function lastWord({ handoffs, told = [] }: Run): number {
  const last = handoffs.findLastIndex(({ answers, resumed, note }) => answers.length > 0 || resumed || note !== undefined);
  return Math.max(last + 1, told.at(-1)?.after ?? 0);
}

/**
 * The gate that the run waits at when its last hand-off sends the card back to
 * a step that the same step has sent it back to as often as it may since the
 * last word on the card, as lastWord has it, or undefined. A step sends the
 * card back when it hands on to one that the factory lists before it and that
 * had run by then, so the way forward again, as from build to review, doesn't
 * count.
 */
function sendBackGate(factory: Factory, run: Run): Gate | undefined {
  const { handoffs } = run;
  const { step, next } = handoffs.at(-1)!;
  const names = Object.keys(factory.steps);
  if (next === null || names.indexOf(next) >= names.indexOf(step)) return undefined;
  const ranFirst = handoffs.findIndex((handoff) => handoff.step === next);
  if (ranFirst === -1) return undefined;
  const from = Math.max(lastWord(run), ranFirst + 1);
  const times = handoffs.slice(from).filter((handoff) => handoff.step === step && handoff.next === next).length;
  if (times <= MOST_SEND_BACKS) return undefined;
  return {
    name: "send-back",
    prompt: `${step} has sent this card back to ${next} ${MOST_SEND_BACKS} times with no word from you in between, and sends it back again. Approve to have ${next} go on with it, or say what to do instead.`,
    outputs: "Approved, or what to do instead.",
  };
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
 * Whether the run is at its end, not broken down, since its last step's own
 * hand-off took it there: not by a question that waits, nor when a step runs
 * again, since the watch sent the card back or the human wants a change. The
 * run alone says so, whatever its factory, and as `position` does.
 */
export function wentToEnd({ handoffs }: Pick<Run, "handoffs">): boolean {
  const last = handoffs.at(-1);
  return last !== undefined && last.next === END && last.needsHuman !== true && last.note === undefined && last.answers.every(approves) && last.slices === undefined;
}

/** Whether the run is at its end, and the judges of a whole card haven't been started for that yet, as when its hive ended or was held first. */
export function isUnscored(run: Pick<Run, "handoffs">): boolean {
  return run.handoffs.at(-1)?.unscored === true && wentToEnd(run);
}

/** What a hive that has the run is at when that has no step left and no judge is at work, such as just before the judge of the card or just after it. */
export function atEnd({ handoffs }: Pick<Run, "handoffs">): string {
  return `${handoffs.at(-1)!.step} has ended, and no step is at work`;
}

/** How many times the card has gone to its end: the hand-offs that took it there, past each gate that asks after their step, and that didn't break it down. */
export function timesAtEnd(factory: Factory, run: Run): number {
  return run.handoffs.filter(({ step, next, answers, slices }) => {
    const gates = gatesOf(factory.steps[step]!, run);
    return next === END && slices === undefined && answers.length >= gates.length && answers.every(approves);
  }).length;
}

/** Whether the card's services stay up once its run has stopped: when it went to its end, as wentToEnd says, after a step whose stage has `x-keep-services: true`. */
export function keepsServices(factory: Factory, run: Run): boolean {
  if (!wentToEnd(run) || factory.steps[run.handoffs.at(-1)!.step]?.keepServices !== true) return false;
  return position(factory, run).next === END; // It throws when the factory has lost a step of the run.
}

/** Each of `issues` by its name, title and link, as `LAB-21 Fix the timer test, <link>`, joined with `and`. */
export function issuesShown(issues: IssueName[]): string {
  return issues.map(({ name, title, link }) => `${name} ${title}, ${link}`).join(", and ");
}
