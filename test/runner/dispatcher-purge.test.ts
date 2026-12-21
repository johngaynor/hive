// Starts hive: dispatcher, worker, test
// hive dispatcher purge cancels every run that the dispatcher of this computer
// has, waiting or running, and each hive test of those says why and ends as failed.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { ServerResponse } from "node:http";
import type { TestContext } from "node:test";
import { USAGE } from "../../src/cli/usage.ts";
import { HiveError } from "../../src/error.ts";
import { plain } from "../../src/plain.ts";
import { PURGED } from "../../src/runner/dispatcher.ts";
import { NO_DISPATCHER, purgeRuns } from "../../src/runner/purge.ts";
import { CLI, LIMIT, NAMED, butTurns, cardAt, didFor, dispatcherIn, hasBegun, isGoing, letEnd, ownHome, portOf, rowsIn, startAll, startNamed, startTest, startUnfit, startedBy, statuses, test, until } from "../dispatching.ts";
import type { Named, Started } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { HEADING } from "../last-part.ts";

/** Runs hive dispatcher with those arguments on this computer. */
function purge(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "dispatcher", ...args], { encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  return { status, stdout, stderr };
}

/** What the Dispatcher tab says of a run that was purged. */
const CANCELLED = "Cancelled, since the dispatcher's runs were purged";

const TOTAL = "runs cancelled. Each hive test has ended as failed, and says to run the tests again.";

/** What it prints on stdout alone, from now on. */
function stdoutOf({ process: running }: Started): () => string {
  let said = "";
  running.stdout!.on("data", (chunk: Buffer) => (said += chunk));
  return () => said;
}

/** A run of hive test in a card of its own, which the Dispatcher tab calls `<name>-card`. */
function ofOwnCard(t: TestContext, name: string): Named {
  const { repo, folder } = cardAt(t, name, undefined, `${name.toUpperCase()} card`);
  return { name, repo, ...startTest(t, folder) };
}

test("hive dispatcher purge cancels the runs that wait and the one that runs, each hive test says why and fails, and the dispatcher goes on", async (t) => {
  const home = ownHome(t, NAMED);
  await dispatcherIn(home);
  const runs = await startAll(t, home, ["c", "a", "b"], ofOwnCard);
  const stdouts = runs.map(stdoutOf);
  const tests = startedBy(home, "c");

  assert.deepEqual(purge("purge"), { status: 0, stdout: `a-card: 1 run cancelled\nb-card: 1 run cancelled\nc-card: 1 run cancelled\n3 ${TOTAL}\n`, stderr: "" });
  for (const [i, { name, ended, said }] of runs.entries()) {
    assert.equal(await ended, 1, said());
    assert.equal(butTurns(said()), `${PURGED}\n`, `${name} says why, and not that the tests failed`);
    assert.ok(!stdouts[i]!().includes(HEADING), stdouts[i]!());
  }
  await until("the tests that ran have stopped", () => !isGoing(tests));
  assert.deepEqual(statuses(home), ["cancelled", "cancelled", "cancelled"]);
  assert.deepEqual(didFor(home, "c-card"), ["c-card: Started on this Mac", `c-card: ${CANCELLED}`]);
  for (const name of ["a", "b"]) assert.deepEqual(didFor(home, `${name}-card`), [`${name}-card: ${CANCELLED}`]);

  const next = startNamed(t, "d");
  await until("the next run starts", () => hasBegun(home, "d"));
  letEnd(home, "d");
  assert.equal(await next.ended, 0, next.said());
  assert.equal(statuses(home).at(-1), "passed");
});

test("a hive test that runs in shards says once that they were purged, and each of its shards is cancelled", async (t) => {
  const home = ownHome(t, NAMED);
  const { said } = await dispatcherIn(home);
  // Two more machines that are free when hive test asks, so that it splits the run in 3, but that can't start a run. So their shards wait for the dispatcher's own worker.
  await startUnfit(t, home, portOf(home), said, "mini");
  await startUnfit(t, home, portOf(home), said, "studio");
  const run = startTest(t, cardAt(t, "a", 3).folder);
  const stdout = stdoutOf(run);
  await until("one shard runs on the only worker and the others wait",() => hasBegun(home, "a") && rowsIn(home).length === 3);

  assert.deepEqual(purge("purge"), { status: 0, stdout: `a-card: 3 runs cancelled\n3 ${TOTAL}\n`, stderr: "" });
  assert.equal(await run.ended, 1, run.said());
  assert.equal(run.said().split(PURGED).length - 1, 1, run.said());
  assert.ok(!stdout().includes(HEADING), stdout());
  assert.deepEqual(statuses(home), ["cancelled", "cancelled", "cancelled"]);
  assert.deepEqual(didFor(home, "a-card").filter((line) => line.endsWith(CANCELLED)).length, 3);
});

/** Each row is the arguments after hive dispatcher, whether a dispatcher runs, and what it prints and ends with. */
const ASKED: [args: string[], dispatcher: boolean, stdout: string, stderr: string, status: number][] = [
  [["purge"], true, "The dispatcher has no runs to cancel.\n", "", 0],
  [["purge"], false, "", `${NO_DISPATCHER}\n`, 1],
  [["purge", "--all"], true, "", `${plain(USAGE)}\n`, 2],
  [["purge", "x"], false, "", `${plain(USAGE)}\n`, 2],
];

/** Each row is how what listens on the dispatcher's port answers POST /purge, or null when it doesn't, and what hive dispatcher purge says then. */
const ANSWERS: [what: string, answer: ((to: ServerResponse) => void) | null, says: string][] = [
  ["is of an older hive, which has no such route", (to) => to.writeHead(404).end(), "The dispatcher is of an older hive, so it can't purge its runs. Stop it, then start it again."],
  ["refuses the token", (to) => to.writeHead(401).end(), "The dispatcher refused to purge its runs, since it is of an older hive or its own token has changed since it started. Stop it, then start it again."],
  ["is closing", (to) => to.writeHead(503).end(), "The dispatcher didn't purge its runs. It answered with 503."],
  ["breaks the connection", (to) => to.destroy(), "The dispatcher can't be reached: socket hang up"],
  ["gives no answer", null, "The dispatcher gave no answer in 0.5 seconds."],
];

for (const [what, answer, says] of ANSWERS) {
  test(`when the dispatcher ${what}, hive dispatcher purge says so`, async (t) => {
    await fakeDispatcher(t, (to) => answer?.(to));
    await assert.rejects(purgeRuns(500), (error: Error) => error instanceof HiveError && error.message === says);
  });
}

for (const [args, dispatcher, stdout, stderr, status] of ASKED) {
  test(`hive dispatcher ${args.join(" ")} ${dispatcher ? "with a dispatcher and no runs" : "with no dispatcher"} ends with ${status}`, async (t) => {
    const home = ownHome(t, NAMED);
    if (dispatcher) await dispatcherIn(home);
    assert.deepEqual(purge(...args), { status, stdout, stderr });
    if (dispatcher) assert.deepEqual(rowsIn(home), []);
  });
}
