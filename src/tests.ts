// Runs a repo's tests. Every run that an agent makes comes through here, and
// nothing else in hive knows how or where the tests run. So a run that goes to
// another machine only needs a change to this file.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { HiveError } from "./error.ts";
import { readFactory } from "./factory.ts";
import { logTests } from "./log.ts";
import type { Tested } from "./log.ts";
import { position } from "./run.ts";
import { isLocked, lockTests, readRun } from "./store.ts";

const STOPS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * Runs all the tests of `checkout`, with their output as it comes, and gives
 * back the exit code. There is no time limit, since a busy machine can make
 * any run a long one. While a step of a card is running there, the run is
 * logged as that step's.
 */
export async function runTests(checkout: string): Promise<number> {
  const free = lockTests(checkout);
  if (free === null) throw new HiveError("The tests are running in this checkout already. Wait until they end.");
  try {
    const run = readRun(checkout);
    const test = () => justTest(checkout);
    const inStep = run !== null && isLocked(checkout);
    const { code } = inStep ? await logTests(run, position(readFactory(run.factory), run).next, test) : await test();
    return code;
  } finally {
    free();
  }
}

/** Every repo runs its tests with just test, so hive needn't know how. */
async function justTest(folder: string): Promise<Tested> {
  const tests = spawn("just", ["test"], { cwd: folder, stdio: "inherit" });
  // Whoever stops hive test stops the tests, which would otherwise go on with no one waiting for them.
  let stopped = false;
  const stop = (signal: NodeJS.Signals) => {
    stopped = true;
    tests.kill(signal);
  };
  for (const signal of STOPS) process.on(signal, stop);
  try {
    const [code] = (await once(tests, "exit")) as [number | null];
    return { code: stopped ? code || 1 : (code ?? 1), stopped };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new HiveError("just isn't installed, or isn't on your PATH");
  } finally {
    for (const signal of STOPS) process.off(signal, stop);
  }
}
