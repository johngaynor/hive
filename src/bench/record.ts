// What hive bench keeps, in git's own folder of the real repo, so that it stays
// when the trials' repos go: hive-bench.jsonl, with a line as each benchmark
// starts and one as it ends, and hive-bench/<id>/ for each of them, with
// trials.jsonl, which has a line for each trial that ended, beside a folder for
// what the trial did. It also reads what the repo's log says of steps and costs.

import path from "node:path";
import { asksIn, entryIn, sendBacks } from "../card/log-summary.ts";
import { logOf, stepsIn } from "../card/log.ts";
import type { Entry } from "../card/log.ts";
import type { Trial } from "../card/run-types.ts";
import { HiveError, saidBy } from "../error.ts";
import { read, writeOwn } from "../files.ts";
import { sharedFile } from "../git/git.ts";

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

/** What goes in git's folder of the real repo that `real` is the main folder of. It runs git once, here. */
export function recordIn(real: string, id: string) {
  const list = sharedFile(real, "hive-bench.jsonl");
  const folder = path.join(path.dirname(list), "hive-bench", id);
  return {
    /** The folder for what the trials of this benchmark did, by its absolute path. */
    folder,
    started: (benchmark: Benchmark) => add(list, { time: new Date().toISOString(), id, ...benchmark }),
    ended: (ended: "done" | "stopped") => add(list, { time: new Date().toISOString(), id, ended }),
    trial: (line: TrialLine) => add(path.join(folder, "trials.jsonl"), line),
  };
}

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
