// What the tests of the dispatcher-*.test.ts files share, which were one file
// before. It calls no test() itself: test/count.ts loads it once for all of them.

import { existsSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import type { TestContext } from "node:test";
import { noteRoutine } from "../../src/routine/routine-note.ts";
import { HERE, WAITS, startNamed } from "../dispatching.ts";
import type { Named } from "../dispatching.ts";
import { until } from "../fake-claude.ts";

/** A test that fails when it isn't done in time. Each one here waits for other processes, and one that never did what it waits for would hold up the whole run. */
export { test } from "../dispatching.ts";

export const MINUTE = 60_000;

/** Starts a run for each name, one after another. The first has begun by then, and the others wait. */
export async function startAll(t: TestContext, home: string, names: string[]): Promise<Named[]> {
  const runs: Named[] = [];
  for (const name of names) {
    const run = startNamed(t, name);
    await until(`${name} ${runs.length === 0 ? "runs" : "waits"}`, () => (runs.length === 0 ? existsSync(path.join(home, name)) : run.said() === WAITS));
    runs.push(run);
  }
  return runs;
}

/** What it said without the lines on its turn. It may have had to wait, when the worker hadn't asked for a run yet. */
export const butTurns = (said: string) => said.replace(WAITS, "").replace(HERE, "");

/** Notes that `checkout` is of the routine flaky-tests, as hive do does, whose report is in `home`. */
export function ofRoutine(home: string, checkout: string): void {
  const kept = path.join(home, "kept");
  mkdirSync(kept);
  noteRoutine(checkout, { name: "flaky-tests", kept });
}

/** Puts in `folder` a holder that names this process, which goes on while the test does. */
export function holdIn(folder: string): void {
  spawnSync("sh", ["-c", `echo "$0 $(LC_ALL=C TZ=UTC ps -o lstart= -p "$0")" > holder`, String(process.pid)], { cwd: folder });
}
