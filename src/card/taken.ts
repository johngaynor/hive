// Which session a card's next step carries on, and so which one hive take opens,
// whether the human has a step now that they took over so, with the words for
// that, which one they had since the last hand-off, and since when a step runs
// that they may have had. It only reads the run and who has it, and imports none
// of what runs the steps, so that what asks any of these needs none of run.ts or
// step.ts.

import { END, sharedWithin } from "../factory/factory.ts";
import type { Factory, Step } from "../factory/factory.ts";
import { position, stayIn } from "./position.ts";
import { lockedAt, runnerOf, savedAt } from "./run-file.ts";
import type { Handoff, Run } from "./run-types.ts";

/** Whether the session of `step` can read what a web page or an MCP server says. */
export const hears = ({ web, mcp }: Step): boolean => web || mcp.length > 0;

/** The names of the steps that have had the web or an MCP server in the session of `handoff`, one of `handoffs`. */
export function heardIn(factory: Factory, handoffs: Handoff[], { session }: Handoff): string[] {
  const its = handoffs.filter((handoff) => handoff.session === session);
  // An older hive's hand-offs don't say. Those before the last one that does were settled as the step of that began.
  const said = its.findLastIndex(({ heard }) => heard !== undefined);
  return its.flatMap(({ step: name, heard }, i) => heard ?? (i > said && hears(factory.steps[name]!) ? name : []));
}

/** The hand-off whose session `step` carries on when it runs next in `run`, or undefined when it starts a new one. The main agent carries on the session of its last step, unless another step had the web or an MCP server in it. So does the worker of a step with steps inside it, at its own steps right there, from when the card came into that step. Any other agent starts a new one. */
export function carriedOn(factory: Factory, run: Pick<Run, "handoffs" | "labels">, step: Step): Handoff | undefined {
  const outer = sharedWithin(step);
  // A step that an older hive skipped has no session, so the one before it counts.
  const last = step.agent === factory.mainAgent
    ? run.handoffs.findLast((handoff) => !handoff.skipped && factory.steps[handoff.step]!.agent === factory.mainAgent)
    : outer === undefined
      ? undefined
      : stayIn(factory, run, outer).findLast((handoff) => !handoff.skipped && sharedWithin(factory.steps[handoff.step]!) === outer);
  // What a web page or an MCP server said stays in the session that read it, and out of the one that writes and pushes code. The factory as it is now needn't give a step what it had then, nor the worker that it had, so the hand-offs of that session say which steps heard either.
  return last !== undefined && heardIn(factory, run.handoffs, last).some((name) => name !== step.name) ? undefined : last;
}

/** The session that a human can take over from the step that the card is at, or null when there is none: the card waits for an answer, has no step left, or is a benchmark's trial, or its step would start a new session. It says nothing of whether a hive runs the card. */
export function sessionToTake(factory: Factory, run: Run): string | null {
  const { next, gate, slices } = position(factory, run);
  if (run.trial !== undefined || gate !== undefined || slices !== undefined || next === END) return null;
  return carriedOn(factory, run, factory.steps[next]!)?.session ?? null;
}

/** A step that the human has, and since when. */
interface Theirs {
  step: string;
  since: Date;
}

/** The step of `run` that the human has now, in the session that hive take has open, or null when they have none. A take-over with no end that began before the hive that has the card got it is of a hive take that was killed. */
export function haveIt({ folder, taken = [] }: Pick<Run, "folder" | "taken">): Theirs | null {
  const last = taken.at(-1);
  if (last === undefined || last.to !== undefined || runnerOf(folder) === null) return null;
  const [since, locked] = [new Date(last.from), lockedAt(folder)];
  return locked === null || since < locked ? null : { step: last.step, since };
}

/** A step that the human had, from when to when, in milliseconds since 1970. `to` is null when hive didn't see the end of it. */
export interface Had {
  step: string;
  from: number;
  to: number | null;
}

/** The last step of `run` that the human had since its last hand-off, or null when they had none. It counts until the step hands off, also when the step has run since and crashed or was stopped. It says nothing of whether they have it still. */
export function hadIt({ handoffs, taken = [] }: Pick<Run, "handoffs" | "taken">): Had | null {
  const last = taken.findLast(({ after }) => after === handoffs.length);
  return last === undefined ? null : { step: last.step, from: Date.parse(last.from), to: last.to === undefined ? null : Date.parse(last.to) };
}

/** Since when the watch says that the step of `run` runs, for a run that a hive has while the human hasn't that step. It is when the run was last saved, as it is when a step hands off and when the human goes on with the card, but a take-over leaves that time as it was. So when they took the step over after that, it is when that ended, or when it began if it has no end: a hive take that was killed can have left their session at work. */
export function runsSince({ folder, taken = [] }: Pick<Run, "folder" | "taken">): Date {
  const [saved, last] = [savedAt(folder), taken.at(-1)];
  const theirs = last === undefined ? saved : new Date(last.to ?? last.from);
  return theirs > saved ? theirs : saved;
}

/** How the watch and Herdr list a card whose step the human has. */
export function haveItText({ step, since }: Theirs): string {
  return `you have ${step}, since ${timeOf(since)}`;
}

/** The time of day, as 14:02. */
export function timeOf(date: Date): string {
  return date.toTimeString().slice(0, 5);
}
