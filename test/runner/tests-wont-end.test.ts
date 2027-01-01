// Starts hive: test
// Every test that has hive end a run here as overdue is in this file, so that no
// two of them run at once. All test files share one process group, and hive takes
// a process in it whose parent has ended for one of the run's own. So such a run
// would also stop what the tests of another one left.

import assert from "node:assert/strict";
import { appendFileSync, existsSync, lstatSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { testsReport } from "../../src/runner/tests-report.ts";
import { RUNS_HERE, isGoing, repoWithFile, startTest } from "../dispatching.ts";
import { TAKES_AREAS, commands, until } from "../fake-claude.ts";
import { HERE, NONE_FOR_LONG, STILL_RUNNING, UNTIL_GO, clock, overdue, overdueLoad, overdueWithoutPs } from "../fake-machines.ts";
import "../leftovers.ts";
import { SIGN, hasOlder, saidOf, withOlder } from "../pictures-made.ts";

overdue(HERE);
overdueWithoutPs(HERE);
overdueLoad(HERE);

/** Each row is what else comes of a run that hive ends, and whether hive test is stopped once its tests have ended, while hive still stops a process that they left and that goes on after a TERM. */
const ENDED: [what: string, isStopped: boolean][] = [
  ["", false],
  [", also when hive test is stopped while hive still stops what the tests left", true],
];

for (const [what, isStopped] of ENDED) {
  test(`a run here that hive ends as overdue leaves the pictures of the run before, and nothing of its own${what}`, async (t) => {
    const setAhead = clock(t);
    // While there is a file "holds" beside it, ps waits, and so does hive with the KILL.
    const holds = path.join(commands(t, { ps: `while [ -e "$(dirname "$0")/holds" ]; do sleep 0.05; done\nPATH="${process.env.PATH}" exec ps "$@"` }), "holds");
    const home = await HERE[1](
      t,
      `echo "\${HIVE_TESTS_PICTURES:?}" > "$HOME/folder"
${SIGN} > "$HIVE_TESTS_PICTURES/new.png"
printf "total 1\\npassed one\\n" >> "$HIVE_TESTS_REPORT"
${isStopped ? `(trap "" TERM; exec sleep 1004) > /dev/null 2>&1 & echo $! > "$HOME/left"; trap 'touch "${holds}"; exit 1' TERM` : ""}
echo "$$ $PPID" > "$HOME/own.new"; mv "$HOME/own.new" "$HOME/own"
while :; do sleep 0.05; done`,
    );
    const noted = (name: string) => readFileSync(path.join(home, name), "utf8").trim();
    const { process: running, checkout, said, ended } = startTest(t, withOlder(repoWithFile(t).checkout));
    await until("the tests run", () => existsSync(path.join(home, "own")));
    assert.ok(existsSync(path.join(noted("folder"), "new.png")));
    await setTimeout(2500); // It has looked at them.
    setAhead(61);
    if (isStopped) {
      await until("the tests have ended", () => !noted("own").split(" ").some(isGoing));
      assert.ok(isGoing(noted("left")), "what they left still goes on");
      // Nothing shows when hive has seen that the tests have ended, and waits only for what they left. So it is stopped for 3 seconds, which also leaves room for a machine that stalls.
      for (let times = 0; times < 10; times++) {
        running.kill("SIGINT");
        await setTimeout(300);
        assert.deepEqual([running.exitCode, running.signalCode], [null, null], said());
      }
      rmSync(holds);
    }
    const code = await ended;
    assert.ok(code !== null && code !== 0, `it ended with ${code}: ${said()}`); // It is null when the signal ended hive.
    assert.deepEqual(saidOf(said()), []);
    hasOlder(checkout);
    assert.equal(lstatSync(noted("folder"), { throwIfNoEntry: false }), undefined);
  });
}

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
