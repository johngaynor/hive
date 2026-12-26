// Starts hive: dispatcher, worker, test
// hive dispatcher purge cancels every run that the dispatcher of this computer
// has, waiting or running, and hive dispatcher cancel only the one of a number.
// Each hive test of those says why and ends as failed.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { ServerResponse } from "node:http";
import path from "node:path";
import type { TestContext } from "node:test";
import { USAGE } from "../../src/cli/usage.ts";
import { HiveError } from "../../src/error.ts";
import { plain } from "../../src/plain.ts";
import { PURGED } from "../../src/runner/dispatcher.ts";
import { cancelOne, purgeRuns } from "../../src/runner/purge.ts";
import { CLI, LIMIT, NAMED, butTurns, cardAt, countedBefore, didFor, dispatcherIn, hasBegun, isGoing, letEnd, markedIn, ownHome, portOf, rowsIn, startAll, startNamed, startTest, startUnfit, startedBy, statuses, tableIn, test, until } from "../dispatching.ts";
import type { Named, Started } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { HEADING } from "../last-part.ts";

/** Runs hive dispatcher with those arguments on this computer. */
function purge(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "dispatcher", ...args], { encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  return { status, stdout, stderr };
}

/** What the Services tile says of a run that was purged. */
const CANCELLED = "Cancelled, since the dispatcher's runs were purged";

const TOTAL = "runs cancelled. Each hive test has ended as failed, and says to run the tests again.";

/** What it prints on stdout alone, from now on. */
function stdoutOf({ process: running }: Started): () => string {
  let said = "";
  running.stdout!.on("data", (chunk: Buffer) => (said += chunk));
  return () => said;
}

/** A run of hive test in a card of its own, which the Services tile calls `<name>-card`. */
function ofOwnCard(t: TestContext, name: string): Named {
  const { repo, folder } = cardAt(t, name, undefined, `${name.toUpperCase()} card`);
  return { name, repo, ...startTest(t, folder) };
}

/** Each row is the arguments after hive dispatcher, and whether the run that a runs goes on. a runs, and c and b wait, in that order. */
const PURGES: [args: string[], waiting: boolean][] = [
  [["purge"], false],
  [["purge", "--waiting"], true],
];

for (const [args, waiting] of PURGES) {
  test(`hive dispatcher ${args.join(" ")} cancels the runs that wait${waiting ? ", leaves the one that runs to pass" : " and the one that runs"}, each hive test that it cancels says why and fails, and the dispatcher goes on`, async (t) => {
    const home = ownHome(t, NAMED);
    await dispatcherIn(home);
    const runs = await startAll(t, home, ["a", "c", "b"], ofOwnCard);
    const stdouts = runs.map(stdoutOf);
    const tests = startedBy(home, "a");
    const purged = waiting ? runs.slice(1) : runs;

    assert.deepEqual(purge(...args), { status: 0, stdout: `${waiting ? "" : "a-card: 1 run cancelled\n"}b-card: 1 run cancelled\nc-card: 1 run cancelled\n${purged.length} ${TOTAL}\n`, stderr: "" });
    for (const { name, ended, said } of purged) {
      assert.equal(await ended, 1, said());
      assert.equal(butTurns(said()), `${PURGED}\n`, `${name} says why, and not that the tests failed`);
      assert.ok(!stdouts[runs.findIndex((run) => run.name === name)]!().includes(HEADING));
    }
    for (const name of ["b", "c"]) assert.deepEqual(didFor(home, `${name}-card`), [`${name}-card: Queued as one run`, `${name}-card: ${CANCELLED}`]);
    for (const name of ["b", "c"]) assert.ok(markedIn(home).includes(`${name}-card: ${CANCELLED}`), markedIn(home).join("\n"));
    if (waiting) {
      assert.ok(isGoing(tests), "the tests of the run that a machine has go on");
      assert.deepEqual(purge(...args), { status: 0, stdout: "The dispatcher has no runs to cancel.\n", stderr: "" });
      const [a] = runs;
      letEnd(home, "a");
      assert.equal(await a!.ended, 0, a!.said());
      assert.equal(butTurns(a!.said()), "a is done\n");
      assert.deepEqual(statuses(home), ["passed", "cancelled", "cancelled"]);
      assert.ok(!didFor(home, "a-card").some((line) => line.endsWith(CANCELLED)), didFor(home, "a-card").join("\n"));
    } else {
      await until("the tests that ran have stopped", () => !isGoing(tests));
      assert.deepEqual(statuses(home), ["cancelled", "cancelled", "cancelled"]);
      assert.deepEqual(didFor(home, "a-card"), ["a-card: Queued as one run", "a-card: Started on this Mac", `a-card: ${CANCELLED}`]);
    }

    const next = startNamed(t, "d");
    await until("the next run starts", () => hasBegun(home, "d"));
    letEnd(home, "d");
    assert.equal(await next.ended, 0, next.said());
    assert.equal(statuses(home).at(-1), "passed");
  });
}

test("a hive test that runs in shards says once that they were purged, and each of its shards is cancelled", async (t) => {
  const home = ownHome(t, NAMED);
  const { said } = await dispatcherIn(home);
  // Two more machines that are free when hive test asks, so that it splits the run in 3, but that can't start a run. So their shards wait for the dispatcher's own worker.
  await startUnfit(t, home, portOf(home), said, "mini");
  await startUnfit(t, home, portOf(home), said, "studio");
  countedBefore(600);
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

/** What the hive test of a run says that was cancelled by its number. It is written out, since agents go by its words. */
const SAYS_BY_HAND = "This run was cancelled by hand, with hive dispatcher cancel or the X in Herdr. Don't run the tests again. In a step, end the step as needs-human, and say that the run of the tests was cancelled.\n";

/** What hive dispatcher cancel prints and ends with for a run of that number, of the card with that name, and for a number that the dispatcher has no run of. */
const cancelledRun = (number: string, name: string) => ({ status: 0, stdout: `Cancelled run ${number}, of ${name}.\n`, stderr: "" });
const noRun = (number: string) => ({ status: 1, stdout: "", stderr: `The dispatcher has no run ${number}. It may have ended already.\n` });

/** The runs that wait or run, the oldest first, each with its number, its card and its status, by the query that docs/tests.md gives. */
function goingIn(home: string): { number: string; card: string; status: string }[] {
  const table = tableIn(home, true);
  try {
    const rows = table.prepare("SELECT id, checkout, status FROM runs WHERE status IN ('waiting', 'running')").all();
    return rows.sort((one, other) => Number(one.id) - Number(other.id)).map(({ id, checkout, status }) => ({ number: String(id), card: path.basename(String(checkout)), status: String(status) }));
  } finally {
    table.close();
  }
}

test("hive dispatcher cancel cancels only the run of its number, be it one that waits or one that runs, the hive test of each says so and fails, and another run goes on to pass", async (t) => {
  const home = ownHome(t, NAMED);
  await dispatcherIn(home);
  const [a, b, c] = (await startAll(t, home, ["a", "b", "c"], ofOwnCard)) as [Named, Named, Named];
  const tests = startedBy(home, "a");
  const going = goingIn(home);
  assert.deepEqual(going.map(({ card, status }) => [card, status]), [["a-card", "running"], ["b-card", "waiting"], ["c-card", "waiting"]]);
  const [ofA, ofB] = going.map(({ number }) => number) as [string, string];

  for (const number of ["999", "99999999999999999999"]) assert.deepEqual(purge("cancel", number), noRun(number));
  assert.deepEqual(goingIn(home), going, "no run is changed for a number that the dispatcher doesn't have");

  assert.deepEqual(purge("cancel", ofB), cancelledRun(ofB, "b-card"));
  assert.equal(await b.ended, 1, b.said());
  assert.equal(butTurns(b.said()), SAYS_BY_HAND);
  assert.deepEqual(statuses(home), ["running", "cancelled", "waiting"]);
  assert.ok(isGoing(tests), "the tests of the run that a machine has go on");

  assert.deepEqual(purge("cancel", ofA), cancelledRun(ofA, "a-card"));
  assert.equal(await a.ended, 1, a.said());
  assert.equal(butTurns(a.said()), SAYS_BY_HAND);
  await until("the tests that ran have stopped", () => !isGoing(tests));
  await until("c, which waited, runs", () => hasBegun(home, "c"));
  assert.deepEqual(purge("cancel", ofA), noRun(ofA));
  letEnd(home, "c");
  assert.equal(await c.ended, 0, c.said());
  assert.equal(butTurns(c.said()), "c is done\n");

  assert.deepEqual(statuses(home), ["cancelled", "cancelled", "passed"]);
  assert.deepEqual(didFor(home, "a-card"), ["a-card: Queued as one run", "a-card: Started on this Mac", "a-card: Cancelled by hand"]);
  assert.deepEqual(didFor(home, "b-card"), ["b-card: Queued as one run", "b-card: Cancelled by hand"]);
});

test("hive dispatcher cancel for one shard that waits cancels that one, and its hive test says so once, fails and cancels the shard that runs", async (t) => {
  const home = ownHome(t, NAMED);
  const { said } = await dispatcherIn(home);
  await startUnfit(t, home, portOf(home), said); // So the run goes as 2 shards, and one of them waits for the dispatcher's own worker.
  countedBefore(600);
  const run = startTest(t, cardAt(t, "a", 2).folder);
  const waiting = () => goingIn(home).filter(({ status }) => status === "waiting");
  await until("one shard runs, and the other waits since mini couldn't start it", () => said().includes("mini: couldn't start a run") && hasBegun(home, "a") && goingIn(home).length === 2 && waiting().length === 1);
  const tests = startedBy(home, "a");
  const { number } = waiting()[0]!;

  assert.deepEqual(purge("cancel", number), cancelledRun(number, "a-card"));
  assert.equal(await run.ended, 1, run.said());
  assert.equal(run.said().split(SAYS_BY_HAND).length - 1, 1, run.said());
  await until("the tests of the other shard have stopped", () => !isGoing(tests));
  const ends = () => didFor(home, "a-card").filter((line) => line.startsWith("a-card: Cancelled"));
  await until("the other shard is cancelled", () => ends().length === 2);
  assert.deepEqual(ends(), ["a-card: Cancelled by hand", "a-card: Cancelled, since its hive test has ended"]);
  assert.deepEqual(statuses(home), ["cancelled", "cancelled"]);
  assert.ok(!didFor(home, "a-card").some((line) => /shards (?:passed|failed) in/.test(line)), didFor(home, "a-card").join("\n"));
});

test("the usage has hive dispatcher cancel right after hive dispatcher purge", async () => {
  assert.match(USAGE, /\n {2}hive dispatcher purge \[--waiting\]\n(?: {30}\S.*\n)+ {2}hive dispatcher cancel <number>\n {30}\S/);
});

/** Why neither command does anything with no dispatcher, also one that is just starting itself again, whose runs on other machines go on meanwhile. */
const NO_DISPATCHER = "No dispatcher runs on this computer, so no run can be cancelled.";

/** Each row is the arguments after hive dispatcher, whether a dispatcher runs, and what it prints and ends with. */
const ASKED: [args: string[], dispatcher: boolean, stdout: string, stderr: string, status: number][] = [
  [["purge"], true, "The dispatcher has no runs to cancel.\n", "", 0],
  [["purge"], false, "", `${NO_DISPATCHER}\n`, 1],
  [["purge", "x"], false, "", `${plain(USAGE)}\n`, 2],
  [["purge", "--waiting", "x"], true, "", `${plain(USAGE)}\n`, 2],
  [["cancel", "1"], false, "", `${NO_DISPATCHER}\n`, 1],
  [["cancel"], false, "", `${plain(USAGE)}\n`, 2],
  [["cancel", "x"], false, "", `${plain(USAGE)}\n`, 2],
  [["cancel", "1", "2"], false, "", `${plain(USAGE)}\n`, 2],
];

/** What each command asks the dispatcher, with that limit for the answer. */
const ASKS = {
  "purge": (limit?: number) => purgeRuns(false, limit),
  "cancel 1": (limit?: number) => cancelOne("1", limit),
};

/** Each row is the command after hive dispatcher, how what listens on the dispatcher's port answers it, or null when it doesn't, and what the command says then. */
const ANSWERS: [command: keyof typeof ASKS, what: string, answer: ((to: ServerResponse) => void) | null, says: string][] = [
  ["purge", "is of an older hive, which has no such route", (to) => to.writeHead(404).end(), "The dispatcher is of an older hive, so it can't purge its runs. Stop it, then start it again."],
  ["cancel 1", "is of an older hive, which has no such route", (to) => to.writeHead(404).end(), "The dispatcher is of an older hive, so it can't cancel a run. Stop it, then start it again."],
  ["purge", "refuses the token", (to) => to.writeHead(401).end(), "The dispatcher refused to purge its runs, since it is of an older hive or its own token has changed since it started. Stop it, then start it again."],
  ["cancel 1", "refuses the token", (to) => to.writeHead(401).end(), "The dispatcher refused to cancel a run, since it is of an older hive or its own token has changed since it started. Stop it, then start it again."],
  ["purge", "is closing", (to) => to.writeHead(503).end(), "The dispatcher didn't purge its runs. It answered with 503."],
  ["cancel 1", "is closing", (to) => to.writeHead(503).end(), "The dispatcher didn't cancel a run. It answered with 503."],
  ["purge", "breaks the connection", (to) => to.destroy(), "The dispatcher can't be reached: socket hang up"],
  ["purge", "gives no answer", null, "The dispatcher gave no answer in 0.5 seconds."],
];

for (const [command, what, answer, says] of ANSWERS) {
  test(`when the dispatcher ${what}, hive dispatcher ${command} says so`, async (t) => {
    await fakeDispatcher(t, (to) => answer?.(to));
    // Only the case that waits for the limit has a short one. The fake runs in this process, so a stall of it could use up a short limit before the answer comes.
    await assert.rejects(ASKS[command](answer === null ? 500 : undefined), (error: Error) => error instanceof HiveError && error.message === says);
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
