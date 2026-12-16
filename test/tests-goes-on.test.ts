import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { testsReport } from "../src/store.ts";
import { RUNS_HERE, startTest } from "./dispatching.ts";
import { commands, until } from "./fake-claude.ts";
import { NONE_FOR_LONG, STILL_RUNNING, clock } from "./fake-machines.ts";
import "./leftovers.ts";

const UNTIL_GO = "until [ -e go ]; do sleep 0.05; done";

/** Each row is another way to report that doesn't say that all the tests have ended. */
const REPORTS: [what: string, report: string][] = [
  ["they give no total", "passed\npassed\n"],
  ["more have ended than the total", "total 1\npassed\npassed\n"],
  ["only the total is reported", "total 2\n"],
];

test("a run in which no test has reported for 10 minutes is ended, whatever was reported before", async (t) => {
  commands(t, { just: UNTIL_GO });
  const setAhead = clock(t);
  const runs = REPORTS.map(([what, report]) => ({ what, report, ...startTest(t) }));
  for (const { what, doing } of runs) await until(`the tests run when ${what}`, () => doing() === "running the tests");
  for (const { report, checkout } of runs) appendFileSync(testsReport(checkout), report);
  await setTimeout(2500); // It has looked at them.
  setAhead(540);
  await setTimeout(2500);
  for (const { what, process: running } of runs) assert.equal(running.exitCode, null, what);
  setAhead(601);
  for (const { what, process: running, said } of runs) {
    await until(`the run ends when ${what}`, () => running.exitCode !== null);
    assert.notEqual(running.exitCode, 0, what);
    assert.ok(said().startsWith(RUNS_HERE + NONE_FOR_LONG), `${what}: ${said()}`);
    assert.ok(!said().includes(STILL_RUNNING), `${what}: ${said()}`); // They report no files.
  }
});

/** Each row is what a run's tests report, 9 minutes apart. */
const GOES_ON: [what: string, reports: string[]][] = [
  ["each takes 9 minutes", ["total 4\npassed\n", "passed\n", "failed\n"]],
  ["they report nothing", []],
];

test("a run whose tests report within every 10 minutes, or never, is never stopped, however long it takes", async (t) => {
  commands(t, { just: UNTIL_GO });
  const setAhead = clock(t);
  const runs = GOES_ON.map(([what, reports]) => ({ what, reports, ...startTest(t) }));
  for (const { what, doing } of runs) await until(`the tests run when ${what}`, () => doing() === "running the tests");
  for (const turn of [0, 1, 2]) {
    for (const { reports, checkout } of runs) appendFileSync(testsReport(checkout), reports[turn] ?? "");
    await setTimeout(2500); // It has looked at them.
    setAhead((turn + 1) * 540);
    await setTimeout(2500);
  }
  for (const { what, process: running, checkout, said, ended } of runs) {
    assert.equal(running.exitCode, null, what);
    writeFileSync(path.join(checkout, "go"), "");
    assert.deepEqual([await ended, said()], [0, RUNS_HERE], what);
  }
});
