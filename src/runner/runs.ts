// Keeps each run of the tests in a routine's checkout: what it printed, with the
// routine's report and where its agent can read it, and how it ended, in git's
// own folder, where the agent can't change it. The report counts from that.
// Several runs can go on at once, each in a hive of its own.

import { chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { HiveError } from "../error.ts";
import type { Tested } from "../card/log.ts";
import { ownNameOrOwn } from "./reach.ts";
import { openOwn, save, writeOwn } from "../files.ts";
import { fileOf } from "../git/git.ts";
import { lockKeeping } from "./tests-report.ts";

/** Where the agent finds the output of its runs in the routine's checkout, since it can't read outside that. */
export const RUNS_FOLDER = ".hive-runs";

/** The file there that says how each run ended, on which machine, and how much processor time it took, when that is known. */
export const RUNS_LIST = "runs.txt";

/** How often a run that is to be kept looks whether another still is, in milliseconds. */
const LOOK = 50;

/** How a run of the tests ended. */
export interface Ended {
  /** Which run it was, from 1 on, in the order that they ended. */
  n: number;
  passed: boolean;
  seconds: number;
  /** The other machine that it ran on. With none, it ran here. */
  on?: string | undefined;
  /** The processor time that it took, with all that it started, in seconds, when that is known. */
  cpu?: number | undefined;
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
 * all is put in RUNS_FOLDER. A run that was stopped isn't kept. `work` hands
 * over the load of the run, as markReader gives it, when it has one, and that is
 * kept beside its output, with no sample above the processor time of the run.
 * A worker from before hive noted the load hands over none. So it is with when
 * each test file that ended ran, which is kept beside the output too, when the
 * tests reported their files and one of them ended.
 */
export async function keepRun(checkout: string, folder: string, work: (out: number, load: (lines: string) => void, files: (lines: string) => void) => Promise<Tested>): Promise<{ tested: Tested; run: Ended | null }> {
  const output = fileOf(checkout, `hive-routine-output-${process.pid}.txt`);
  const out = openOwn(output, "w"); // One file for all of it, so that it stays in order, and a process that is left over holds up nothing.
  let load: string | undefined;
  let files: string | undefined;
  try {
    const tested = await work(out, (lines) => (load = lines), (lines) => (files = lines));
    if (tested.stopped) return { tested, run: null };
    return await alone(checkout, () => {
      const { ended, problem } = readRuns(checkout);
      const run = { n: ended.length + 1, passed: tested.code === 0, seconds: tested.seconds, on: tested.on, cpu: tested.cpu };
      renameSync(output, path.join(folder, outputOf(run.n)));
      if (load !== undefined) writeOwn(path.join(folder, loadOf(run.n)), cappedAt(load, tested.cpu));
      if (files !== undefined && files !== "") writeOwn(path.join(folder, filesOf(run.n)), files);
      const all = [...ended, run];
      saveRuns(checkout, { ended: all, problem });
      give(checkout, folder, all);
      return { tested, run };
    });
  } catch (error) {
    if (error instanceof HiveError) await alone(checkout, () => saveRuns(checkout, { ...readRuns(checkout), problem: error.message }));
    throw error;
  } finally {
    closeSync(out);
    rmSync(output, { force: true });
  }
}

/** Does `work` while no other hive keeps a run of the same checkout, so that no two runs get the same number. */
async function alone<T>(checkout: string, work: () => T): Promise<T> {
  const free = await whenFree(() => lockKeeping(checkout), LOOK);
  try {
    return work();
  } finally {
    free();
  }
}

/** Tries to get a lock every `look` milliseconds, until it is free. */
export async function whenFree(lock: () => (() => void) | null, look: number): Promise<() => void> {
  for (;;) {
    const free = lock();
    if (free !== null) return free;
    await setTimeout(look);
  }
}

/** The load of a run, as markReader gives it, with no sample above `cpu`, when that is known. Some processes may not have been waited for, so the samples can have more than the shell's count. */
function cappedAt(load: string, cpu: number | undefined): string {
  if (cpu === undefined) return load;
  return load.replace(/^(\d+) (\d+\.\d\d)$/gm, (line, second: string, spent: string) => (Number(spent) > cpu ? `${second} ${cpu.toFixed(2)}` : line));
}

/** Puts the list of the runs and a copy of what each printed, and of its load and when its test files ran where it has those, where the agent can read them. The agent may wait for the newest run's file, so that comes last, and each is there only once it is whole. */
function give(checkout: string, folder: string, runs: Ended[]): void {
  const given = path.join(checkout, RUNS_FOLDER);
  const beside = (n: number) => [loadOf(n), filesOf(n)].filter((name) => existsSync(path.join(folder, name)));
  const names = [RUNS_LIST, ...runs.flatMap(({ n }) => [...beside(n), outputOf(n)])];
  // The tests may have changed it, when they ran in the checkout.
  if (!lstatSync(given, { throwIfNoEntry: false })?.isDirectory()) rmSync(given, { force: true });
  mkdirSync(given, { recursive: true, mode: 0o700 });
  chmodSync(given, 0o700); // Or one that the tests made would keep the mode it has.
  for (const entry of readdirSync(given, { withFileTypes: true })) {
    if (!entry.isFile() || !names.includes(entry.name)) rmSync(path.join(given, entry.name), { recursive: true, force: true });
  }
  for (const name of names) {
    const part = path.join(given, `${name}.new`);
    if (name === RUNS_LIST) writeOwn(part, runs.map((run) => `${lineOf(run)}${spentBy(run)}\n`).join(""));
    else copyFileSync(path.join(folder, name), part); // The copy has the mode of the file, which only the user can read.
    renameSync(part, path.join(given, name));
  }
}

/** What the line of a run in RUNS_LIST has after what lineOf gives, such as `, with 3821.40 processor seconds`, or nothing when that isn't known. The report's line goes without it. */
function spentBy({ cpu }: Ended): string {
  return cpu === undefined ? "" : `, with ${cpu.toFixed(2)} processor seconds`;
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

/** The name of the file that has the load of run `n`: how much processor time it had taken, every few seconds. */
export function loadOf(n: number): string {
  return `run-${n}-load.txt`;
}

/** The name of the file that has when each test file of run `n` that ended ran. */
export function filesOf(n: number): string {
  return `run-${n}-files.txt`;
}

/** Such as `Run 1 passed, in 12 seconds, on this Mac: run-1.txt`. */
export function lineOf(run: Ended): string {
  return `Run ${run.n} ${howEnded(run)}: ${outputOf(run.n)}`;
}

/** Such as `passed, in 12 seconds, on this Mac`, or with this computer's name when it has one by now. */
export function howEnded({ passed, seconds, on = ownNameOrOwn() }: Ended): string {
  return `${passed ? "passed" : "failed"}, in ${count(seconds, "second")}, on ${on}`;
}

/** Such as `1 run` or `2 runs`. */
export function count(n: number, what: string): string {
  return `${n} ${what}${n === 1 ? "" : "s"}`;
}

const RUNS = "hive-routine-runs.json";
