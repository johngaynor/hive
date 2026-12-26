// Which session a card's next step carries on, which one hive take opens, which
// take-overs the step is told of, whether the human has a step now that they took
// over so, with the words for that, when they last had it since the last hand-off,
// and since when a step runs that they may have had. It only reads the run, who
// has it and the lines of the log that it is given, and imports none of what runs
// the steps, so that what asks any of these needs none of run.ts or step.ts.

import { END, sharedWithin } from "../factory/factory.ts";
import type { Factory, Step } from "../factory/factory.ts";
import type { Entry } from "./log.ts";
import { position, stayIn } from "./position.ts";
import { lockedAt, runnerOf, savedAt } from "./run-file.ts";
import type { Handoff, Run, Taken } from "./run-types.ts";

/** Whether the session of `step` can read what a web page or an MCP server says. */
export const hears = ({ web, mcp }: Step): boolean => web || mcp.length > 0;

/** The names of the steps that have had the web or an MCP server in `session`, by `had`: hand-offs, and after them the take-overs since, if any. */
export function heardIn(factory: Factory, had: Pick<Handoff, "step" | "session" | "heard">[], session: string | undefined): string[] {
  const its = had.filter((one) => one.session === session);
  // An older hive's hand-offs and take-overs don't say. Those before the last one that does were settled as the step of that began.
  const said = its.findLastIndex(({ heard }) => heard !== undefined);
  return its.flatMap(({ step: name, heard }, i) => heard ?? (i > said && hears(factory.steps[name]!) ? name : []));
}

/** The times that the human took `step` over since the last hand-off of `run`, in turn. The step goes on in the session of the last of them, and is told of them all, until the next hand-off. */
export function takenSince({ handoffs, taken = [] }: Pick<Run, "handoffs" | "taken">, { name }: Pick<Step, "name">): Taken[] {
  return taken.filter(({ step, after }) => step === name && after === handoffs.length);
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
  return last !== undefined && othersHeard(factory, run, last, step) ? undefined : last;
}

/** Whether another step than `step` has had the web or an MCP server in the session of `handoff`, one of those of `run`. */
function othersHeard(factory: Factory, { handoffs }: Pick<Run, "handoffs">, { session }: Handoff, step: Step): boolean {
  return heardIn(factory, handoffs, session).some((name) => name !== step.name);
}

/** Those of `lines` that aren't of a run that crashed with no session in the log, as when claude isn't on the PATH. Its two lines come one after the other. */
function withoutEmpty(lines: Entry[]): Entry[] {
  const isEmpty = (line?: Entry) => line?.event === "crashed" && line.session === undefined;
  return lines.filter((line, i) => !isEmpty(line) && !(line.event === "started" && isEmpty(lines[i + 1])));
}

/** A session for the human to open. */
export interface ToTake {
  session: string;
  /** Whether the web or an MCP server was in it, by the log's line on the crash, or by what the run says of the session that hive began last. The run may have no hand-off or take-over of this session that says so. */
  heard: boolean;
}

/**
 * The session that a human can take over from the step that the card is at, or
 * null when there is none: the card waits for an answer, has no step left, or is
 * a benchmark's trial, or its step would start a new session. It says nothing of
 * whether a hive runs the card. `lines` are those of the log on the steps of
 * `run`, as stepsIn gives them.
 *
 * It is the newest of these three, all of this step since the last hand-off: the
 * session that hive began last, as the run says it, that of the human's last
 * take-over, and that of the last run in `lines`, when that crashed. The last run
 * is of whichever step, but one that crashed with no session in the log is passed
 * over. With none of the three, it is the session that the step carries on by
 * itself, or else that of the step's own last hand-off, as for a review, which
 * starts a new one each time. A hand-off counts so only when it is the card's last,
 * no other step had the web or an MCP server in its session, and none can have come
 * after that: the last run has an end in the log and wasn't killed, or the run says
 * that hive began no session since. An older hive didn't say which it began, so
 * after one, a run that was cut short can have had a session that hive doesn't know.
 */
export function sessionToTake(factory: Factory, run: Run, lines: Entry[]): ToTake | null {
  const { next, gate, slices } = position(factory, run);
  if (run.trial !== undefined || gate !== undefined || slices !== undefined || next === END) return null;
  const step = factory.steps[next]!;
  const [theirs, line, last, { began }] = [takenSince(run, step).at(-1), withoutEmpty(lines).at(-1), run.handoffs.at(-1), run];
  const since: (ToTake & { at: string })[] = [];
  if (theirs !== undefined) since.push({ session: theirs.session, heard: false, at: theirs.from }); // The take-over itself says whether either was in it.
  if (began?.step === next && began.after === run.handoffs.length) since.push({ session: began.session, heard: began.heard === true, at: began.at });
  if (line?.event === "crashed" && line.step === next && line.session !== undefined) since.push({ session: line.session, heard: line.heard === true, at: line.time });
  if (since.length > 0) {
    const { session, heard } = since.reduce((newest, one) => (one.at >= newest.at ? one : newest)); // Of two at the same time, the crash is the later one.
    return { session, heard };
  }
  const wasCut = line?.event === "started" || line?.event === "killed";
  const mayHaveNewer = wasCut && began?.session !== last?.session;
  const own = last?.step === next && !mayHaveNewer && !othersHeard(factory, run, last, step) ? last : undefined;
  const session = (carriedOn(factory, run, step) ?? own)?.session;
  return session === undefined ? null : { session, heard: false };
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

/** When the human last had `step` since the last hand-off of `run`, or null when they didn't. It counts until the next hand-off, also when the step has run since and crashed or was stopped. It says nothing of whether they have it still. */
export function hadIt(run: Pick<Run, "handoffs" | "taken">, step: Pick<Step, "name">): Had | null {
  const last = takenSince(run, step).at(-1);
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
