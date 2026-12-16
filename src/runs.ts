// Keeps each run of the tests in a routine's checkout: what it printed, with the
// routine's report and where its agent can read it, and how it ended, in git's
// own folder, where the agent can't change it. The report counts from that.

import { closeSync, cpSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { HiveError } from "./error.ts";
import type { Tested } from "./log.ts";
import { fileOf, save } from "./store.ts";

/** Where the agent finds the output of its runs in the routine's checkout, since it can't read outside that. */
export const RUNS_FOLDER = ".hive-runs";

/** How a run of the tests ended. */
export interface Ended {
  /** Which run it was, from 1 on. */
  n: number;
  passed: boolean;
  seconds: number;
}

/** What is known of the runs in a routine's checkout. */
interface Runs {
  /** Those that ended by themselves, in order. */
  ended: Ended[];
  /** Why the tests couldn't be run, the last time that was so. */
  problem: string | null;
}

/**
 * Does `work`, which runs the tests in `checkout` and has all that they print
 * go to the open file it is given. Once they have ended by themselves, that is
 * kept as the next run in `folder`, which is the report's, and a copy of them
 * all is put in RUNS_FOLDER. A run that was stopped isn't kept. Call it only
 * while the tests are locked, so that no two runs get the same number.
 */
export async function keepRun(checkout: string, folder: string, work: (out: number) => Promise<Tested>): Promise<{ tested: Tested; run: Ended | null }> {
  const output = fileOf(checkout, OUTPUT);
  const out = openSync(output, "w"); // One file for all of it, so that it stays in order, and a process that is left over holds up nothing.
  try {
    const tested = await work(out);
    if (tested.stopped) return { tested, run: null };
    const { ended, problem } = readRuns(checkout);
    const run = { n: ended.length + 1, passed: tested.code === 0, seconds: tested.seconds };
    renameSync(output, path.join(folder, outputOf(run.n)));
    saveRuns(checkout, { ended: [...ended, run], problem });
    const given = path.join(checkout, RUNS_FOLDER);
    rmSync(given, { recursive: true, force: true }); // The tests may have changed it.
    cpSync(folder, given, { recursive: true });
    return { tested, run };
  } catch (error) {
    if (error instanceof HiveError) saveRuns(checkout, { ...readRuns(checkout), problem: error.message });
    throw error;
  } finally {
    closeSync(out);
    rmSync(output, { force: true });
  }
}

/** The runs that were kept in `checkout`, or none. */
export function readRuns(checkout: string): Runs {
  try {
    return JSON.parse(readFileSync(fileOf(checkout, RUNS), "utf8")) as Runs;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { ended: [], problem: null };
  }
}

function saveRuns(checkout: string, runs: Runs): void {
  save(fileOf(checkout, RUNS), JSON.stringify(runs));
}

/** The name of the file that has what run `n` printed. */
export function outputOf(n: number): string {
  return `run-${n}.txt`;
}

/** Such as `passed, in 12 seconds`. */
export function howEnded({ passed, seconds }: Ended): string {
  return `${passed ? "passed" : "failed"}, in ${count(seconds, "second")}`;
}

/** Such as `1 run` or `2 runs`. */
export function count(n: number, what: string): string {
  return `${n} ${what}${n === 1 ? "" : "s"}`;
}

const OUTPUT = "hive-routine-output.txt";
const RUNS = "hive-routine-runs.json";
