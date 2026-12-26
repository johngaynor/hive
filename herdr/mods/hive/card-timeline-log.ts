// Prints what the tile Card timeline of the layout hive-v3 goes by, as JSON: as `lines`,
// those that the log has of the newest run of one card, as `pid` the process of the hive
// that runs a step of it, and as `theirs` since when the human has its step, or as `problem`
// why the log can't be read. card-timeline.js makes the chart and the rows of the table from
// these.
//
// It is given the main folder of the card's repo, the card's name and the folder of its
// worktree. It changes nothing.

import { saidBy } from "../../../src/error.ts";
import { linesIn, logOf } from "../../../src/card/log.ts";
import type { Entry } from "../../../src/card/log.ts";
import { sendBacks } from "../../../src/card/log-summary.ts";
import { readRun, runnerOf } from "../../../src/card/run-file.ts";
import { haveIt } from "../../../src/card/taken.ts";
import { read } from "../../../src/files.ts";

/** What the tile needs of a line of the log, and whether that line sent the card back to an earlier step. */
export type TimelineLine = { [key in "time" | "step" | "event" | "seconds" | "cost" | "next" | "why"]: Entry[key] } & { sentBack: true | undefined };

/** The events of a card's step, and those of a step's tests. A line with another can't be read. */
const EVENTS: unknown[] = ["started", "done", "needs-human", "failed", "crashed", "killed"] satisfies Entry["event"][];
const TESTS_EVENTS: unknown[] = ["started", "passed", "failed"] satisfies Entry["event"][];

/**
 * The lines of the newest run of the card called `card`, in the log's order, without those
 * that can't be read, with who is at its step in `worktree`, or why the log can't be read.
 * With no log yet there are no lines.
 */
export function readTimeline(folder: string, card: string, worktree: string): (AtWork & { lines: TimelineLine[] }) | { problem: string } {
  try {
    const before = atWorkIn(worktree);
    const its = linesIn<unknown>(read(logOf(folder)) ?? "").filter(isWhole).filter((line) => line.card === card);
    const atWork = atWorkIn(worktree) ?? before ?? { pid: null }; // Asked on both sides of the log, so that a step which started or ended just then isn't taken for one that was stopped.
    const newest = its.reduce((last, { run }) => (run > last ? run : last), ""); // They are times in UTC, so they sort as text.
    const lines = its.filter(({ run }) => run === newest);
    const back = new Set(sendBacks(lines).map(({ entry }) => entry));
    return {
      ...atWork,
      lines: lines.map((line) => {
        const { time, step, event, seconds, cost, next, why } = line;
        return { time, step, event, seconds, cost, next: textIn(next), why: textIn(why), sentBack: back.has(line) || undefined };
      }),
    };
  } catch (error) {
    return { problem: saidBy(error) }; // Any error, as one from git, which isn't a HiveError.
  }
}

/** Who is at the step of a card. */
interface AtWork {
  /** The process of the hive that runs it, or null when none does, as while the human has it. */
  pid: number | null;
  /** Since when the human has it, in UTC. Not there when they don't. */
  theirs?: string;
}

/** Who is at the step of the card in `worktree`, or null when no one is, or when that can't be read, as when the worktree is gone. */
function atWorkIn(worktree: string): AtWork | null {
  try {
    const pid = runnerOf(worktree);
    if (pid === null) return null;
    const theirs = theirsIn(worktree);
    return theirs === null ? { pid } : { pid: null, theirs: theirs.toISOString() };
  } catch {
    return null;
  }
}

/** Since when the human has the step of the card in `worktree`, or null when they don't. A run that can't be read, or that something other than hive changed, doesn't say so. */
function theirsIn(worktree: string): Date | null {
  try {
    const run = readRun(worktree);
    return run === null ? null : haveIt(run)?.since ?? null;
  } catch {
    return null;
  }
}

/** Whether `line` is one on a card's run with all that the rows and the chart go by. A routine's has no card. One on a judge that grades a step or a whole card, which has /score after the step's name, and one on a step that the human took over, which has /taken, is in neither the rows nor the chart. */
function isWhole(line: unknown): line is Entry & { card: string; run: string } {
  if (typeof line !== "object" || line === null) return false;
  const { time, card, run, step, event } = line as Partial<Entry>;
  if (typeof time !== "string" || Number.isNaN(Date.parse(time)) || typeof card !== "string" || typeof run !== "string" || typeof step !== "string") return false;
  if (step.endsWith("/tests")) return TESTS_EVENTS.includes(event);
  return !step.includes("/") && EVENTS.includes(event);
}

const textIn = (value: unknown) => (typeof value === "string" ? value : undefined);

if (import.meta.main) console.log(JSON.stringify(readTimeline(process.argv[2]!, process.argv[3]!, process.argv[4]!)));
