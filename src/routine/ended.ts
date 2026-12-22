// Keeps a record of the routines of a repo and how each ended, for the
// Dashboard in Herdr. It is one file for the whole repo, inside git's own
// folder, with a line as each routine begins, one as it ends, and more on what
// became of its card. One that has begun and has no line for its end, though its
// process is gone, was killed with no chance to note that. Lines are only ever
// added, since several routines can be at it at once. hive decides nothing by it.

import path from "node:path";
import { appendLine, readLines } from "../card/log.ts";
import { read } from "../files.ts";
import { sharedFile } from "../git/git.ts";
import { isGoing, thisProcess } from "../lock.ts";
import type { IssueName } from "../trackers/tracker.ts";

/** The record, in the folder that has REPORTS too. */
const RECORD = "hive-routines.jsonl";
/** The folder of all reports, in the one that the repo's worktrees share. Each report has a folder of its own there. */
export const REPORTS = "hive-reports";
/** The report's file in its own folder. */
export const REPORT = "report.md";

/** How many routines are given, the newest ones. */
const MOST_ENDED = 100;

/** What became of a routine's card. */
export type Became =
  /** There was none to make. */
  | { what: "none" }
  /** It was only printed, since the repo's hive.yaml has no place for it. */
  | { what: "printed" }
  /** It is a new issue, or a comment on an open one. `why` says why the card of a new one couldn't be started. */
  | { what: "made" | "added"; issue: Pick<IssueName, "name" | "title" | "link">; why?: string }
  /** It couldn't be put in an issue. */
  | { what: "failed"; why: string };

/** How a routine ended that left a report. */
interface End {
  name: string;
  /** How many of its runs of the tests did. */
  passed: number;
  failed: number;
  /** Why its agent gave no report. */
  problem: string | null;
}

/** Ctrl-C or the Dashboard's Stop stops a routine, and any other signal kills it. */
const HOWS = ["stopped", "killed", "failed"] as const;

/** How a routine ended that left no report. */
interface Cut {
  name: string;
  how: (typeof HOWS)[number];
  /** How many of its runs of the tests had ended by then, or null when that isn't known. */
  runs: number | null;
  /** Why it failed, or null when it was stopped or killed. */
  why: string | null;
}

/** A line of the record. The first on a routine has its name and `by`, and the next its End or its Cut. The last that has `card` says what became of that. */
interface Line extends Partial<End>, Partial<Omit<Cut, "name">> {
  /** When it was written, in UTC. */
  time: string;
  /** The name of the report's own folder, which tells the routine from any other, also when it has no report. */
  id: string;
  /** The process that does the routine, as thisProcess gives it. */
  by?: string;
  card?: Became;
}

/** A routine that ended with a report. */
export interface Reported extends End {
  how?: undefined;
  id: string;
  /** When it ended, in UTC. */
  time: string;
  /** What became of its card, or null when hive hasn't said, or its agent gave no report. */
  card: Became | null;
  /** The report. It may have been deleted. */
  file: string;
}

/** A routine that ended with no report. */
export interface CutShort extends Cut {
  id: string;
  /** When it began, in UTC, or null when that wasn't noted. */
  began: string | null;
  /** When it ended, in UTC, or null when its hive was killed with no chance to note that. */
  time: string | null;
}

export type EndedRoutine = Reported | CutShort;

/** Notes that this process begins the routine called `name`, whose report is to have the folder `own`. */
export function noteBegan(own: string, name: string): void {
  note(own, { name, by: thisProcess() });
}

/** Notes that the routine whose report was to have the folder `own` has ended without one. */
export function noteCutShort(own: string, cut: Cut): void {
  note(own, cut);
}

/** Notes that the routine whose report is in `file` has ended. `card` is there when there is none to see to. */
export function noteEnded(file: string, end: End & { card?: Became }): void {
  note(path.dirname(file), end);
}

/** Notes what became of the card of the routine whose report is in `file`, in place of what was noted before. */
export function noteCard(file: string, card: Became): void {
  note(path.dirname(file), { card });
}

function note(own: string, what: Partial<Line>): void {
  const line = { time: new Date().toISOString(), id: path.basename(own), ...what };
  appendLine(path.join(own, "../..", RECORD), line);
}

/**
 * The newest routines of the repo that `checkout` is of that ended, the newest first, without lines that are no such thing.
 * `missed` is told of each error that can keep one out: that the record is there but can't be read, or that it can't be told whether the process of one with no line for its end has ended.
 */
export function readEnded(checkout: string, missed: (error: unknown) => void = () => {}): EndedRoutine[] {
  const record = sharedFile(checkout, RECORD);
  try {
    read(record); // readRecord takes one that can't be read for one with nothing in it.
  } catch (error) {
    missed(error);
  }
  const found = readRecord(record);
  const gone = [...found.begun].filter(([id, { by }]) => !found.ended.has(id) && isGone(by, missed));
  // One may have noted its end and gone since the record was read, so only one that still has no end was killed.
  const { begun, ended } = gone.length === 0 ? found : readRecord(record);
  const killed = gone.filter(([id]) => !ended.has(id)).map(([id, { name, time }]): CutShort => ({ id, name, how: "killed", began: time, time: null, runs: null, why: null }));
  const cut = [...ended.values()].map((routine) => (routine.how === undefined ? routine : { ...routine, began: begun.get(routine.id)?.time ?? null }));
  return [...cut, ...killed].sort((a, b) => orderedAt(a) - orderedAt(b)).slice(-MOST_ENDED).reverse();
}

/** The time that a routine has its place among those that ended by, in milliseconds since 1970: when it ended, or when it began if no one noted its end. */
export function orderedAt(routine: EndedRoutine): number {
  return Date.parse(routine.time ?? (routine as CutShort).began!);
}

/** The routines that the record has a beginning of, and those that it has an end of, each by its id and in the order of the lines. */
function readRecord(record: string) {
  const begun = new Map<string, { name: string; time: string; by: string }>();
  const ended = new Map<string, Reported | Omit<CutShort, "began">>();
  for (const line of readLines<Partial<Line> | null>(record)) {
    if (typeof line?.id !== "string") continue;
    const { id } = line;
    if (isNamed(line)) {
      const { time, name, by } = line;
      if (typeof by === "string") begun.set(id, { name, time, by });
      else if (isEnd(line)) ended.set(id, { id, time, name, passed: line.passed, failed: line.failed, problem: line.problem ?? null, card: null, file: path.join(path.dirname(record), REPORTS, id, REPORT) });
      else if (isCut(line)) ended.set(id, { id, time, name, how: line.how, runs: line.runs, why: line.why ?? null });
    }
    const routine = ended.get(id);
    if (routine !== undefined && routine.how === undefined && isBecame(line.card)) routine.card = line.card;
  }
  return { begun, ended };
}

/** Whether the process that `by` names has ended. When that can't be told, it counts as going, so that no routine is taken for killed that wasn't, and `missed` is told why. */
function isGone(by: string, missed: (error: unknown) => void): boolean {
  try {
    return !isGoing(by);
  } catch (error) {
    missed(error);
    return false;
  }
}

function isNamed(line: Partial<Line>): line is Partial<Line> & { time: string; name: string } {
  return typeof line.time === "string" && !Number.isNaN(Date.parse(line.time)) && typeof line.name === "string";
}

function isEnd(line: Partial<Line>): line is Partial<Line> & Omit<End, "name"> {
  return typeof line.passed === "number" && typeof line.failed === "number" && (line.problem == null || typeof line.problem === "string");
}

function isCut(line: Partial<Line>): line is Partial<Line> & Omit<Cut, "name"> {
  return HOWS.some((how) => how === line.how) && (line.runs === null || typeof line.runs === "number") && (line.why == null || typeof line.why === "string");
}

function isBecame(card: Partial<Record<"what" | "why" | "issue", any>> | null | undefined): card is Became {
  if (card?.what === "none" || card?.what === "printed") return true;
  if (card?.what === "failed") return typeof card.why === "string";
  if (card?.what !== "made" && card?.what !== "added") return false;
  return [card.issue?.name, card.issue?.title, card.issue?.link].every((part) => typeof part === "string") && (card.why === undefined || typeof card.why === "string");
}
