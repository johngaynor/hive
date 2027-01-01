// Keeps a record of the routines of a repo and how each ended, for the
// Dashboard in Herdr and the tool list_routines of hive remote. It is one file for
// the whole repo, inside git's own folder, with a line as each routine begins, one
// as it ends, and more on what became of its card. One that has begun and has no
// line for its end, though its process is gone, was killed with no chance to note
// that. Lines are only ever added, since several routines can be at it at once.
// hive decides nothing by it.

import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { appendLine, linesIn } from "../card/log.ts";
import { HiveError } from "../error.ts";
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
type Became =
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
interface Reported extends End {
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
interface CutShort extends Cut {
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
 * `missed` is told of each error that can keep one out: that the record is there but can't be read, as when it is a link, or that it can't be told whether the process of one with no line for its end has ended.
 */
export function readEnded(checkout: string, missed?: (error: unknown) => void): EndedRoutine[] {
  return readRoutines(checkout, missed).ended.map(({ routine }) => routine);
}

/** A routine that runs, by its line in the record. */
export interface RunningRoutine {
  name: string;
  /** When it began, in UTC. */
  began: string;
}

/**
 * The routines that run on the repo that `checkout` is of, by its record: those that have begun and have no line for their end, and whose process goes on. Also those that ended, as readEnded gives them, each with when it began, or null when that wasn't noted. Both have the newest first.
 * `missed` is told as readEnded says. One of which it can't be told whether its process has ended is in neither.
 */
export function readRoutines(checkout: string, missed: (error: unknown) => void = () => {}): { running: RunningRoutine[]; ended: { routine: EndedRoutine; began: string | null }[] } {
  const record = sharedFile(checkout, RECORD);
  const inRecord = () => {
    try {
      return readRecord(record);
    } catch (error) {
      missed(error);
      return null;
    }
  };
  const found = inRecord() ?? { begun: new Map(), ended: new Map() };
  const open = [...found.begun].filter(([id]) => !found.ended.has(id)).map(([id, { name, time, by }]) => ({ id, name, began: time, goes: goesOn(by, missed) }));
  // One may have noted its end and gone since the record was read, so only one that still has no end was killed.
  const { begun, ended } = open.some(({ goes }) => goes === false) ? inRecord() ?? found : found;
  const left = open.filter(({ id }) => !ended.has(id));
  const killed = left.filter(({ goes }) => goes === false).map(({ id, name, began }): CutShort => ({ id, name, how: "killed", began, time: null, runs: null, why: null }));
  const cut = [...ended.values()].map((routine) => (routine.how === undefined ? routine : { ...routine, began: begun.get(routine.id)?.time ?? null }));
  const all = [...cut, ...killed].sort((a, b) => orderedAt(a) - orderedAt(b)).slice(-MOST_ENDED).reverse();
  return {
    running: left.filter(({ goes }) => goes === true).map(({ name, began }) => ({ name, began })).sort((a, b) => Date.parse(a.began) - Date.parse(b.began)).reverse(),
    ended: all.map((routine) => ({ routine, began: begun.get(routine.id)?.time ?? null })),
  };
}

/** The text of a routine's report, or null when it was deleted. Throws when it can't be read, or when it, its folder or the one of all reports is a link, also to where nothing is. */
export function readReport({ id, file }: Reported): string | null {
  const what = "a routine's report";
  const own = path.dirname(file);
  const isLink = (folder: string) => lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink() === true;
  if (path.basename(own) !== id || isLink(path.dirname(own)) || isLink(own)) throw leadsAway(what);
  return readInPlace(file, what);
}

/**
 * The text of a file in git's folder, or null when it isn't there. An agent may write in that folder, and the
 * text can leave the computer, so a link isn't followed, and a pipe isn't waited for. Throws when it is either, or can't be read.
 */
function readInPlace(file: string, what: string): string | null {
  let opened: number | null = null;
  try {
    opened = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(opened);
    if (!stat.isFile() && !stat.isDirectory()) throw new HiveError(`${what} is no ordinary file`); // Of a folder, the read says so.
    return readFileSync(opened, "utf8");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ELOOP") throw leadsAway(what);
    if (code !== "ENOENT") throw error;
    return null;
  } finally {
    if (opened !== null) closeSync(opened);
  }
}

const leadsAway = (what: string) => new HiveError(`${what} leads to somewhere else, so hive doesn't read it`);

/** The time that a routine has its place among those that ended by, in milliseconds since 1970: when it ended, or when it began if no one noted its end. */
export function orderedAt(routine: EndedRoutine): number {
  return Date.parse(routine.time ?? (routine as CutShort).began!);
}

/** The routines that the record has a beginning of, and those that it has an end of, each by its id and in the order of the lines. Throws when it is there but can't be read. */
function readRecord(record: string) {
  const begun = new Map<string, { name: string; time: string; by: string }>();
  const ended = new Map<string, Reported | Omit<CutShort, "began">>();
  for (const line of linesIn<Partial<Line> | null>(readInPlace(record, "the record of the routines") ?? "")) {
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

/** Whether the process that `by` names goes on, or null when that can't be told, so that no routine is taken for killed that wasn't. `missed` is then told why. */
function goesOn(by: string, missed: (error: unknown) => void): boolean | null {
  try {
    return isGoing(by);
  } catch (error) {
    missed(error);
    return null;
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
