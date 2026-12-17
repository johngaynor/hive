// Keeps a record of the routines of a repo that ended with a report, for the
// Dashboard in Herdr. It is one file for the whole repo, inside git's own
// folder, with a line as each routine ends and more on what became of its card.
// Lines are only ever added, since several routines can end at once. hive
// decides nothing by it.

import path from "node:path";
import { appendLine, readLines } from "./log.ts";
import { sharedFile } from "./store.ts";
import type { IssueName } from "./trackers/tracker.ts";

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

/** How a routine ended. */
interface End {
  name: string;
  /** How many of its runs of the tests did. */
  passed: number;
  failed: number;
  /** Why its agent gave no report. */
  problem: string | null;
}

/** A line of the record. The first on a routine has its End. The last that has `card` says what became of that. */
interface Line extends Partial<End> {
  /** When it was written, in UTC. */
  time: string;
  /** The name of the report's own folder, which tells the routine from any other. */
  id: string;
  card?: Became;
}

export interface EndedRoutine extends End {
  id: string;
  /** When it ended, in UTC. */
  time: string;
  /** What became of its card, or null when hive hasn't said, or its agent gave no report. */
  card: Became | null;
  /** The report. It may have been deleted. */
  file: string;
}

/** Notes that the routine whose report is in `file` has ended. `card` is there when there is none to see to. */
export function noteEnded(file: string, end: End & { card?: Became }): void {
  note(file, end);
}

/** Notes what became of the card of the routine whose report is in `file`, in place of what was noted before. */
export function noteCard(file: string, card: Became): void {
  note(file, { card });
}

function note(file: string, what: Partial<Line>): void {
  const own = path.dirname(file);
  const line = { time: new Date().toISOString(), id: path.basename(own), ...what };
  appendLine(path.join(own, "../..", RECORD), line);
}

/** The newest routines of the repo that `checkout` is of that ended with a report, the newest first, without lines that are no such thing. */
export function readEnded(checkout: string): EndedRoutine[] {
  const record = sharedFile(checkout, RECORD);
  const all = new Map<string, EndedRoutine>();
  for (const line of readLines<Partial<Line> | null>(record)) {
    if (typeof line?.id !== "string") continue;
    if (isEnd(line)) {
      const { id, time, name, passed, failed, problem = null } = line;
      all.set(id, { id, time, name, passed, failed, problem, card: null, file: path.join(path.dirname(record), REPORTS, id, REPORT) });
    }
    const routine = all.get(line.id);
    if (routine !== undefined && isBecame(line.card)) routine.card = line.card;
  }
  return [...all.values()].slice(-MOST_ENDED).reverse();
}

function isEnd(line: Partial<Line>): line is Line & End {
  return typeof line.time === "string" && !Number.isNaN(Date.parse(line.time)) && typeof line.name === "string" && typeof line.passed === "number" && typeof line.failed === "number" && (line.problem == null || typeof line.problem === "string");
}

function isBecame(card: Partial<Record<"what" | "why" | "issue", any>> | null | undefined): card is Became {
  if (card?.what === "none" || card?.what === "printed") return true;
  if (card?.what === "failed") return typeof card.why === "string";
  if (card?.what !== "made" && card?.what !== "added") return false;
  return [card.issue?.name, card.issue?.title, card.issue?.link].every((part) => typeof part === "string") && (card.why === undefined || typeof card.why === "string");
}
