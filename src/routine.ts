// Does a routine: a task that hive runs on a repo and that ends in a report,
// not in a pull request. It works in a checkout of its own, which goes when it
// ends, so it changes nothing in the repo. Nothing here knows any one routine.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { HiveError } from "./error.ts";
import { readRoutine } from "./factory.ts";
import type { Routine } from "./factory.ts";
import { hasOrigin, latestOf } from "./origin.ts";
import { hearInterrupt } from "./stop.ts";
import { noteRoutine, sharedFile } from "./store.ts";
import { makeThrowaway, removeThrowaway, throwawayOf } from "./worktree.ts";

const ROUTINES = path.join(import.meta.dirname, "../routines");
const CLI = path.join(import.meta.dirname, "cli.ts");

const STOPS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** How many lines of what hive test printed are given when it couldn't run the tests. */
const MOST_LINES = 20;

/** The folder of each routine that hive has. */
export function routines(): string[] {
  return readdirSync(ROUTINES).map((name) => path.join(ROUTINES, name)).filter((folder) => existsSync(path.join(folder, "factory.yaml")));
}

/** How a run of the tests ended. */
export interface Ended {
  /** Which run it was, from 1 on, of how many. */
  n: number;
  of: number;
  passed: boolean;
  seconds: number;
}

/** What is told of a routine while it goes on. */
export interface Told {
  ended?: (run: Ended) => void;
  /** Its checkout couldn't be removed, and why. */
  left?: (folder: string, why: string) => void;
}

export interface Report {
  text: string;
  /** The file that it is kept in. The output of each run is beside it. */
  file: string;
}

/**
 * Does the routine in `folder` on the repo that `checkout` is of, at the newest
 * commit of origin's default branch. Gives back its report, or null when it was
 * stopped. Either way, and when it fails, its checkout is gone by then. Only a
 * report, and the lines that each run of the tests adds to the log, leave
 * anything in git's own folder.
 */
export async function runRoutine(folder: string, checkout: string, on: Told = {}): Promise<Report | null> {
  const routine = readRoutine(folder);
  if (!hasOrigin(checkout)) throw new HiveError("A routine works on the default branch of the repo's origin, and this repo has no remote called origin.");

  const stop = new AbortController();
  const onStop = (signal: NodeJS.Signals) => stop.abort(signal);
  for (const signal of STOPS) process.on(signal, onStop);
  let made: string | null = null;
  let kept: string | null = null;
  let report: Report | null = null;
  try {
    const { commit } = latestOf(checkout);
    made = throwawayOf(checkout, `${routine.name}-${process.pid}`);
    makeThrowaway(checkout, made, commit);
    noteRoutine(made, routine.name);
    kept = sharedFile(checkout, `hive-reports/${routine.name}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    await hearInterrupt(); // One that came meanwhile is heard only now.
    if (stop.signal.aborted) return null;
    mkdirSync(kept, { recursive: true });
    const runs = await runAll(routine, made, kept, stop.signal, on);
    if (runs !== null) report = saveReport(kept, commit, runs);
    return report;
  } catch (error) {
    await hearInterrupt(); // It may be why this failed.
    if (stop.signal.aborted) return null;
    throw error;
  } finally {
    const why = made === null ? null : removeThrowaway(checkout, made);
    if (report === null && kept !== null) dropReport(kept);
    await hearInterrupt(); // One that came while git removed the checkout would otherwise end hive, with its report not printed.
    for (const signal of STOPS) process.off(signal, onStop);
    if (why !== null) on.left?.(made!, why);
  }
}

/** Runs the tests in `folder` as often as the routine says, one run after another, with the output of each in `kept`. Gives null once it is stopped. */
async function runAll({ testRuns }: Routine, folder: string, kept: string, stop: AbortSignal, on: Told): Promise<Ended[] | null> {
  const runs: Ended[] = [];
  for (let n = 1; n <= testRuns; n++) {
    const ended = await testOnce(folder, path.join(kept, outputOf(n)), stop);
    if (stop.aborted) return null;
    const run = { n, of: testRuns, ...ended };
    runs.push(run);
    on.ended?.(run);
  }
  return runs;
}

/**
 * Runs hive test in `folder`, and saves all that it prints in `output`. It is a
 * process of its own, as any hive test is, since the locks go by process. A stop
 * is passed on to it, and it ends once its tests have.
 */
async function testOnce(folder: string, output: string, stop: AbortSignal): Promise<Pick<Ended, "passed" | "seconds">> {
  const { HIVE_TESTS_ON: _, ...env } = process.env; // Every run is on this machine.
  const began = Date.now();
  const log = openSync(output, "w");
  const tests = spawn(process.execPath, [CLI, "test"], { cwd: folder, env, stdio: ["ignore", log, log, "ipc"] });
  closeSync(log);
  let ran = false;
  tests.on("message", () => (ran = true));
  const pass = () => tests.kill(stop.reason as NodeJS.Signals);
  stop.addEventListener("abort", pass);
  try {
    const [code] = (await once(tests, "close")) as [number | null];
    if (!ran && !stop.aborted) throw new HiveError(`The tests couldn't be run: ${readFileSync(output, "utf8").trim().split("\n").slice(-MOST_LINES).join("\n") || "hive test ended and didn't say why"}`);
    return { passed: code === 0, seconds: Math.round((Date.now() - began) / 1000) };
  } finally {
    stop.removeEventListener("abort", pass);
  }
}

/** The file that has what run `n` printed. */
function outputOf(n: number): string {
  return `run-${n}.txt`;
}

function saveReport(folder: string, commit: string, runs: Ended[]): Report {
  const passed = runs.filter((run) => run.passed).length;
  const failed = runs.length - passed;
  const means =
    failed === 0 ? "Every run passed."
    : passed === 0 ? "Every run failed, so the tests fail on this commit."
    : "The tests passed in some runs and failed in others, on the same commit.";
  const lines = runs.map((run) => `- Run ${run.n} ${howEnded(run)}: ${outputOf(run.n)}`);
  const text = `${count(runs.length, "run")} on ${commit.slice(0, 7)}: ${passed} passed, ${failed} failed.\n\n${means}\n\n${lines.join("\n")}\n`;
  const file = path.join(folder, "report.md");
  writeFileSync(file, text);
  return { text, file };
}

/** Such as `passed, in 12 seconds`. */
export function howEnded({ passed, seconds }: Ended): string {
  return `${passed ? "passed" : "failed"}, in ${count(seconds, "second")}`;
}

function count(n: number, what: string): string {
  return `${n} ${what}${n === 1 ? "" : "s"}`;
}

/** Removes what was kept for a report that never came, and the folder of all reports when it has no other. */
function dropReport(folder: string): void {
  rmSync(folder, { recursive: true, force: true });
  try {
    rmdirSync(path.dirname(folder));
  } catch {
    // It has other reports, or was never made.
  }
}
