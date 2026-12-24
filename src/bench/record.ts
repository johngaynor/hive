// What hive bench keeps, in git's own folder of the real repo, so that it stays
// when the trials' repos go: hive-bench.jsonl, with a line as each benchmark
// starts and one as it ends, and hive-bench/<id>/ for each of them, with
// trials.jsonl, which has a line for each trial that ended, beside a folder for
// what the trial did. It writes these, and reads them for hive bench show. It
// also reads what the repo's log says of steps and costs.

import path from "node:path";
import { asksIn, entryIn, sendBacks } from "../card/log-summary.ts";
import { linesIn, logOf, stepsIn } from "../card/log.ts";
import type { Entry } from "../card/log.ts";
import type { Trial } from "../card/run-types.ts";
import { HiveError, saidBy } from "../error.ts";
import { read, writeOwn } from "../files.ts";
import { sharedFile } from "../git/git.ts";
import { inOneLine } from "../plain.ts";

/** Which factory a trial goes through: the one that the repo's cards do, or the candidate for its place. */
export type Side = "as-is" | "candidate";

/** What a step took, over all its runs in a trial. */
interface Took {
  /** In US dollars, as Claude Code works it out. */
  cost: number;
  seconds: number;
}

/** What a trial took and how it went, by its log. */
export interface Went extends Took {
  /** What each step took, by its name, in the order that they first ended. */
  steps: Record<string, Took>;
  /** How often a step sent the trial back to an earlier one, as hive log counts it. */
  sentBack: number;
  /** How often a step stopped to ask the human, as hive log counts it, also when hive answered. */
  asks: number;
}

/** A line of trials.jsonl. */
export interface TrialLine extends Went {
  /** The task's slug. */
  task: string;
  side: Side;
  /** The absolute path of the factory's own folder. */
  factory: string;
  /** Which run of the task on this side it is, from 1. */
  n: number;
  ended: NonNullable<Trial["ended"]>;
  /** Why it failed, only when that was no step that said so: it couldn't start, a step crashed, or it went round too often. */
  why?: string;
  /** Whether all the tests passed on what it left, or null when they weren't run, as when it couldn't start. */
  testsPassed: boolean | null;
}

/** What the line of a benchmark's start has beside its time and its id. */
export interface Benchmark {
  /** The absolute path of the suite's folder. */
  suite: string;
  /** The absolute path of the factory of each side, the candidate only when there is one. */
  factories: { "as-is": string; candidate?: string };
  /** The slugs of the tasks that it runs. */
  tasks: string[];
  /** How often it runs each task on each side. */
  runs: number;
}

/** How a benchmark ended: with all of its trials, or stopped before that. */
type How = "done" | "stopped";

/** A benchmark as hive kept it. */
export interface Kept extends Benchmark {
  id: string;
  /** When it started, in UTC. */
  time: string;
  /** How it ended and when, in UTC, or null when it has no line of that. */
  end: { ended: How; time: string } | null;
  /** The text of its trials.jsonl, which is empty when it has none. */
  trials: string;
  /** How often the step review sent that trial back to an earlier one, by the log that hive kept of the trial, or null when that can't be read. */
  sentBackByReview: (trial: Which) => number | null;
}

/** Which trial of its benchmark one is. */
type Which = Pick<TrialLine, "task" | "side" | "n">;

/** The file with a line as each benchmark starts and one as it ends. */
const listOf = (checkout: string): string => sharedFile(checkout, "hive-bench.jsonl");

/** The folder of what the trials of the benchmark `id` did, beside the file `list`. */
const folderOf = (list: string, id: string): string => path.join(path.dirname(list), "hive-bench", id);

/** The file in the folder of a benchmark with a line for each trial that ended. */
const trialsIn = (folder: string): string => path.join(folder, "trials.jsonl");

/** What a trial's folders are called, such as `lab-123-as-is-1`, which no other trial of its benchmark has. */
export const nameOf = ({ task, side, n }: Which): string => `${task}-${side}-${n}`;

/** What goes in git's folder of the real repo that `real` is the main folder of. It runs git once, here. */
export function recordIn(real: string, id: string) {
  const list = listOf(real);
  const folder = folderOf(list, id);
  return {
    /** The folder for what the trials of this benchmark did, by its absolute path. */
    folder,
    started: (benchmark: Benchmark) => add(list, { time: new Date().toISOString(), id, ...benchmark }),
    ended: (ended: How) => add(list, { time: new Date().toISOString(), id, ended }),
    trial: (line: TrialLine) => add(trialsIn(folder), line),
  };
}

/** The benchmark `id` that ran in the repo that `checkout` is of, or the newest when none is given. It throws a HiveError when there is none, or when a file of it is there and can't be read. */
export function keptBench(checkout: string, id?: string): Kept {
  const list = listOf(checkout);
  const lines = linesIn<unknown>(textOf(list));
  const starts = lines.filter(isStart);
  const newest = starts.at(-1);
  if (newest === undefined) throw new HiveError("No benchmark has run in this repo yet. hive bench <suite folder> runs one.");
  const start = id === undefined ? newest : starts.findLast((one) => one.id === id);
  if (start === undefined) throw new HiveError(`This repo has no benchmark ${inOneLine(id!)}. The newest is ${inOneLine(newest.id)}.`);
  const { time, suite, factories, tasks, runs } = start;
  const folder = folderOf(list, start.id);
  const sentBackByReview = (trial: Which) => {
    try {
      const log = read(path.join(folder, nameOf(trial), "hive-log.jsonl"));
      return log === null ? null : sendBacks(entriesIn(log)).filter(({ entry }) => entry.step === "review").length;
    } catch {
      return null;
    }
  };
  return { id: start.id, time, suite, factories, tasks, runs, end: lines.filter(isEnd).findLast((one) => one.id === start.id) ?? null, trials: textOf(trialsIn(folder)), sentBackByReview };
}

/** The text of a file that hive keeps, or nothing when it isn't there. It throws a HiveError when it can't be read. */
function textOf(file: string): string {
  try {
    return read(file) ?? "";
  } catch (error) {
    throw new HiveError(`hive can't read ${file}: ${saidBy(error)}`);
  }
}

/** Whether a line has all that one of a benchmark's start has, each of the right kind. A damaged one can still be JSON. */
function isStart(line: unknown): line is Benchmark & { time: string; id: string } {
  const { time, id, suite, factories, tasks, runs } = (line ?? {}) as Partial<Record<string, unknown>>;
  const { "as-is": asIs, candidate } = (factories ?? {}) as Partial<Record<Side, unknown>>;
  return isTime(time) && [id, suite, asIs].every((text) => typeof text === "string") && (candidate === undefined || typeof candidate === "string") && Array.isArray(tasks) && tasks.every((task) => typeof task === "string") && Number.isInteger(runs);
}

/** The same for the line of its end. */
function isEnd(line: unknown): line is { time: string; id: string; ended: How } {
  const { time, id, ended } = (line ?? {}) as Partial<Record<string, unknown>>;
  return isTime(time) && typeof id === "string" && (ended === "done" || ended === "stopped");
}

const isTime = (time: unknown): boolean => typeof time === "string" && !Number.isNaN(Date.parse(time));

/** Adds a line to a file that has one JSON object on each. Unlike appendLine, it throws a HiveError when that fails, since the line is all that the trials are run for. */
function add(file: string, line: object): void {
  try {
    writeOwn(file, `${JSON.stringify(line)}\n`, "a"); // In one write, since several benchmarks may be at it at once.
  } catch (error) {
    throw new HiveError(`hive couldn't add this line to ${file}: ${saidBy(error)}\n${JSON.stringify(line)}`);
  }
}

/** What the trial whose log has `text` took, and how it went. The lines on tests and judges don't count, since a trial's own tests are no step's. */
export function wentBy(text: string): Went {
  const entries = entriesIn(text);
  const steps = new Map<string, Took>();
  for (const { step, event, cost, seconds } of stepsIn(entries)) {
    if (event === "started") continue;
    const took = steps.get(step) ?? { cost: 0, seconds: 0 };
    steps.set(step, { cost: took.cost + numberOr0(cost), seconds: took.seconds + numberOr0(seconds) });
  }
  const all = [...steps.values()];
  return {
    cost: dollars(all.reduce((sum, { cost }) => sum + cost, 0)),
    seconds: all.reduce((sum, { seconds }) => sum + seconds, 0),
    steps: Object.fromEntries([...steps].map(([step, { cost, seconds }]) => [step, { cost: dollars(cost), seconds }])),
    sentBack: sendBacks(entries).length,
    asks: asksIn(entries).length,
  };
}

/** How many runs of cards in the log of the repo that `checkout` is of have a cost, and what one cost on average, in US dollars. A run is a card's name with when it began, and its judges count too. With no log there are none. It throws when the log is there and can't be read. */
export function pastRuns(checkout: string): { runs: number; mean: number } {
  const costs = new Map<string, number>();
  for (const { card, run, cost } of entriesIn(read(logOf(checkout)) ?? "")) {
    if (typeof card !== "string" || typeof cost !== "number") continue;
    const key = `${card}\n${run}`;
    costs.set(key, (costs.get(key) ?? 0) + cost);
  }
  const all = [...costs.values()].reduce((sum, cost) => sum + cost, 0);
  return { runs: costs.size, mean: costs.size === 0 ? 0 : all / costs.size };
}

function entriesIn(text: string): Entry[] {
  return text.split("\n").flatMap((line) => entryIn(line) ?? []);
}

const numberOr0 = (value: unknown): number => (typeof value === "number" ? value : 0);

/** A sum of costs without what adding fractions leaves at its end, with as many places as the log has. */
const dollars = (sum: number): number => Number(sum.toFixed(4));
