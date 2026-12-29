// Starts hive: test
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { testsReport } from "../../src/runner/tests-report.ts";
import { RUNS_HERE, startTest } from "../dispatching.ts";
import { TAKES_AREAS, commands, until } from "../fake-claude.ts";
import { UNTIL_GO, clock } from "../fake-machines.ts";
import "../leftovers.ts";

/** Each row is what a run's tests report, 4 minutes apart. */
const GOES_ON: [what: string, reports: string[]][] = [
  ["each takes 4 minutes", ["total 4\npassed\n", "passed\n", "failed\n"]],
  ["they report nothing", []],
];

test("a run whose tests report within every 5 minutes, or never, is never stopped, however long it takes", async (t) => {
  commands(t, { just: TAKES_AREAS + UNTIL_GO });
  const setAhead = clock(t);
  const runs = GOES_ON.map(([what, reports]) => ({ what, reports, ...startTest(t, undefined, "x") })); // Runs of all the tests would take turns.
  for (const { what, doing } of runs) await until(`the tests run when ${what}`, () => doing() === "running the tests");
  for (const turn of [0, 1, 2]) {
    for (const { reports, checkout } of runs) appendFileSync(testsReport(checkout), reports[turn] ?? "");
    await setTimeout(2500); // It has looked at them.
    setAhead((turn + 1) * 240);
    await setTimeout(2500);
  }
  for (const { what, process: running, checkout, said, ended } of runs) {
    assert.equal(running.exitCode, null, what);
    writeFileSync(path.join(checkout, "go"), "");
    assert.deepEqual([await ended, said()], [0, RUNS_HERE], what);
  }
});
