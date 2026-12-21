// What the tests of the dispatcher-*.test.ts files share, which were one file
// before. It calls no test() itself: test/count.ts loads it once for all of them.

import { mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { noteRoutine } from "../../src/routine/routine-note.ts";

/** A test that fails when it isn't done in time. Each one here waits for other processes, and one that never did what it waits for would hold up the whole run. */
export { test } from "../dispatching.ts";

export const MINUTE = 60_000;

/** Starts a run for each name, and what it said without the lines on its turn: they are in test/dispatching.ts, where the purge tests use them too. */
export { butTurns, startAll } from "../dispatching.ts";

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
