// Starts hive: test
// Every test that has hive end a run here as overdue is in this file, so that no
// two of them run at once. All test files share one process group, and hive takes
// a process in it whose parent has ended for one of the run's own. So such a run
// would also stop what the tests of another one left.

import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { testsReport } from "../../src/runner/tests-report.ts";
import { RUNS_HERE, startTest } from "../dispatching.ts";
import { TAKES_AREAS, commands, until } from "../fake-claude.ts";
import { HERE, NONE_FOR_LONG, STILL_RUNNING, UNTIL_GO, clock, overdue, overdueLoad, overdueWithoutPs } from "../fake-machines.ts";
import "../leftovers.ts";

overdue(HERE);
overdueWithoutPs(HERE);
overdueLoad(HERE);

/** Each row is another way to report that doesn't say that all the tests have ended. */
const REPORTS: [what: string, report: string][] = [
  ["they give no total", "passed\npassed\n"],
  ["more have ended than the total", "total 1\npassed\npassed\n"],
  ["only the total is reported", "total 2\n"],
];

test("a run in which no test has reported for 5 minutes is ended, whatever was reported before", async (t) => {
  commands(t, { just: TAKES_AREAS + UNTIL_GO });
  const setAhead = clock(t);
  const runs = REPORTS.map(([what, report]) => ({ what, report, ...startTest(t, undefined, "x") })); // Runs of all the tests would take turns.
  for (const { what, doing } of runs) await until(`the tests run when ${what}`, () => doing() === "running the tests");
  for (const { report, checkout } of runs) appendFileSync(testsReport(checkout), report);
  await setTimeout(2500); // It has looked at them.
  setAhead(240);
  await setTimeout(2500);
  for (const { what, process: running } of runs) assert.equal(running.exitCode, null, what);
  setAhead(301);
  for (const { what, process: running, said } of runs) {
    await until(`the run ends when ${what}`, () => running.exitCode !== null);
    assert.notEqual(running.exitCode, 0, what);
    assert.ok(said().startsWith(RUNS_HERE + NONE_FOR_LONG), `${what}: ${said()}`);
    assert.ok(!said().includes(STILL_RUNNING), `${what}: ${said()}`); // They report no files.
  }
});
