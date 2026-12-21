// Starts hive: dispatcher, worker, test
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import { dispatch } from "../../src/tests/dispatcher.ts";
import { openQueue } from "../../src/tests/queue.ts";
import { DISPATCHING, HOST, PROTOCOL, asText, dispatcherFile } from "../../src/tests/reach.ts";
import { lock } from "../../src/lock.ts";
import { saveRun } from "../../src/card/run-file.ts";
import { noteRoutine } from "../../src/routine/routine-note.ts";
import { CLI, HERE, LIMIT, LOST, NAMED, RUNS_HERE, SAYS_SHARD, WAITS, answerAt, cardAt, didFor, didIn, dispatchHere, dispatcherIn, hasBegun, hiveTest, isGoing, letEnd, logOf, otherComputer, ownAddresses, ownHome, ownTokenOf, portOf, repoWithFile, rowsIn, runsOn, shardsIn, startDispatcher, startNamed, startTest, startUnfit, startWorker, startedBy, statuses, tokenOf, uses } from "../dispatching.ts";
import type { Named } from "../dispatching.ts";
import { KEY, commitAll, newRun, setEnv, until } from "../fake-claude.ts";
import { NONE_FOR_LONG, clock } from "../fake-machines.ts";
import { HEADING } from "../last-part.ts";
import { remember } from "../leftovers.ts";

/** A test that fails when it isn't done in time. Each one here waits for other processes, and one that never did what it waits for would hold up the whole run. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: LIMIT }, work);

const MINUTE = 60_000;

/** Starts a run for each name, one after another. The first has begun by then, and the others wait. */
async function startAll(t: TestContext, home: string, names: string[]): Promise<Named[]> {
  const runs: Named[] = [];
  for (const name of names) {
    const run = startNamed(t, name);
    await until(`${name} ${runs.length === 0 ? "runs" : "waits"}`, () => (runs.length === 0 ? existsSync(path.join(home, name)) : run.said() === WAITS));
    runs.push(run);
  }
  return runs;
}

/** What it said without the lines on its turn. It may have had to wait, when the worker hadn't asked for a run yet. */
const butTurns = (said: string) => said.replace(WAITS, "").replace(HERE, "");

/** Notes that `checkout` is of the routine flaky-tests, as hive do does, whose report is in `home`. */
function ofRoutine(home: string, checkout: string): void {
  const kept = path.join(home, "kept");
  mkdirSync(kept);
  noteRoutine(checkout, { name: "flaky-tests", kept });
}

test("with a dispatcher running, hive test has its worker run the tests in a fresh folder, on the checkout as it stands, and shows, counts and logs them as ever", async (t) => {
  setEnv(t, "LINEAR_API_KEY", KEY);
  const just = 'env > "$HOME/env"; git status --porcelain; git log --format=%s; ls; cat kept "a new file"; printf "\\377\\n"; echo "a warning" >&2; printf "passed\\nfailed a test\\n  test/a.test.ts:3\\n  it broke\\n" >> "$HIVE_TESTS_REPORT"; until [ -e "$HOME/go" ]; do sleep 0.05; done; exit 3';
  const { home, process: dispatcher, said } = await startDispatcher(t, just);
  const { repo, folder } = cardAt(t, "a");
  writeFileSync(path.join(folder, ".gitignore"), "ignored\n");
  for (const name of ["kept", "gone"]) writeFileSync(path.join(folder, name), "as committed\n");
  commitAll(folder);
  rmSync(path.join(folder, "gone"));
  for (const name of ["kept", "a new file", "ignored"]) writeFileSync(path.join(folder, name), `${name}, not committed\n`);

  const tests = spawn(process.execPath, [CLI, "test"], { cwd: folder, stdio: ["ignore", "pipe", "pipe"] });
  let [stdout, stderr] = ["", ""];
  tests.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("latin1")));
  tests.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
  const ended = once(tests, "close");
  await until("the output shows while the tests run", () => stdout.endsWith("\xff\n"));
  writeFileSync(path.join(home, "go"), "");
  assert.deepEqual(await ended, [3, null]);
  assert.equal(stdout, "The checkout as it stood\na new file\njustfile\nkept\nname\nkept, not committed\na new file, not committed\n\xff\n\nThe tests that failed:\n  a test\n    test/a.test.ts:3\n    it broke\n");
  assert.equal(stderr.replace(WAITS, ""), `${HERE}a warning\n`); // The worker may not have asked for a run yet.
  for (const folder of ["hive-tests", ".hive/test-runs"]) assert.deepEqual(readdirSync(path.join(home, folder)), [], `it leaves nothing in ${folder}`);
  assert.deepEqual(
    logOf(repo).map(({ step, event, on, tests: count, uncommitted, failedTests, waited, cpu }) => [step, event, on, count, uncommitted, failedTests, typeof waited, typeof cpu]),
    [
      ["plan/tests", "started", undefined, undefined, true, undefined, "undefined", "undefined"],
      ["plan/tests", "failed", undefined, 2, true, [{ name: "a test", file: "test/a.test.ts" }], "number", "number"],
    ],
  );
  const [use, ...more] = uses();
  assert.deepEqual([use!.on, use!.passed, use!.tests, use!.card, typeof use!.waited, typeof use!.cpu, more], [undefined, false, 2, { id: null, title: "A card" }, "number", "number", []]);

  for (const file of ["token", "own-token"]) assert.equal(statSync(path.join(home, ".hive/dispatcher", file)).mode & 0o777, 0o600, file);
  const environment = readFileSync(path.join(home, "env"), "utf8");
  for (const [what, text] of Object.entries({ "the dispatcher": said(), "hive test": stdout + stderr, "the tests' environment": environment })) {
    for (const token of [tokenOf(home), ownTokenOf(home)]) assert.ok(!text.includes(token), `${what} has no token`);
    assert.doesNotMatch(text, /Warning/);
  }
  assert.doesNotMatch(environment, /LINEAR_API_KEY/, "nor a key that no agent is given");

  const second = spawnSync(process.execPath, [CLI, "dispatcher"], { cwd: home, encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  assert.equal(second.status, 1);
  assert.match(second.stderr, /^A dispatcher is running already on this computer/);
  assert.equal(dispatcher.exitCode, null);
});

test("each card has a queue, and each checkout where the human runs the tests", async (t) => {
  const { home } = await startDispatcher(t, "exit 0");
  const { repo, folder } = cardAt(t, "a");
  assert.equal(hiveTest(folder).status, 0);
  rmSync(path.join(repo, ".git/worktrees/a-card/hive-run.lock")); // No step runs there any more.
  assert.equal(hiveTest(folder).status, 0);
  assert.equal(hiveTest(repo).status, 0);
  const rows = rowsIn(home);
  assert.equal(new Set(rows.map(([queue]) => queue)).size, 3);
  assert.deepEqual(rows.map(([, status]) => status), ["passed", "passed", "passed"]);
});

/** Each row is a run that goes as one, as it did before shards: whether its repo's hive.yaml on origin splits the tests, the areas that it runs, whether it is a routine's, and whether a dispatcher runs. */
const AS_ONE: [what: string, shards: number | undefined, areas: string[], routine: boolean, dispatcher: boolean][] = [
  ["a run of a repo with no test-shards", undefined, [], false, true],
  ["a run of some areas", 3, ["tests"], false, true],
  ["a routine's run", 3, [], true, true],
  ["a run with no dispatcher", 3, [], false, false],
];

for (const [what, shards, areas, routine, dispatcher] of AS_ONE) {
  test(`${what} goes as one, and its tests get no TEST_SHARD, also when hive's own environment has one`, async (t) => {
    setEnv(t, "TEST_SHARD", "9/9");
    const home = dispatcher ? (await startDispatcher(t, SAYS_SHARD)).home : ownHome(t, SAYS_SHARD);
    const { checkout } = repoWithFile(t, shards);
    if (routine) ofRoutine(home, checkout);
    const { status, stdout, stderr } = hiveTest(checkout, ...areas);
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual(shardsIn(home), ["none"]);
    if (dispatcher) assert.deepEqual(statuses(home), ["passed"]);
  });
}

/** Tests that say which shard they are, report one test that passed, and wait for a file "go" in the home folder. */
const SHARD_WAITS = `${SAYS_SHARD}; echo passed >> "$HIVE_TESTS_REPORT"; echo "printed by $TEST_SHARD"; until [ -e "$HOME/go" ]; do sleep 0.05; done`;

/** Tests that are SHARD_WAITS in the checkout whose name is "t", and NAMED in the others, which keep the dispatcher's worker busy or wait. */
const SHARD_WAITS_OR_NAMED = `if [ "$(cat name)" = t ]; then
${SHARD_WAITS}
else
${NAMED}
fi`;

/** Each row is how the machines stand when hive test asks, in a repo with test-shards: 3: the names of the free workers beside the dispatcher's own, how many runs wait, the TEST_SHARD of each run that the run goes as, and what hive test says of that. */
const SPLITS: [what: string, others: string[], waiting: number, shards: string[], says: string][] = [
  ["3 workers are free, it goes as 3 shards side by side", ["mini", "studio"], 0, ["1/3", "2/3", "3/3"], "The tests run as 3 shards, as the repo's hive.yaml says, and what they print shows once all have ended."],
  ["2 workers are free, it goes as 2 shards side by side", ["mini"], 0, ["1/2", "2/2"], "The tests run as 2 shards, one for each machine that is free, and what they print shows once all have ended."],
  ["only the dispatcher's own worker is free, it goes as one", [], 0, ["none"], "The tests run as one, since fewer than 2 machines are free."],
  ["1 run waits for a machine, it goes as one", [], 1, ["none"], "The tests run as one, since 1 run waits for a machine."],
  ["2 runs wait for a machine, it goes as one", [], 2, ["none"], "The tests run as one, since 2 runs wait for a machine."],
];

for (const [what, others, waiting, shards, says] of SPLITS) {
  test(`with test-shards: 3, when ${what}, each run of it in the queue has its TEST_SHARD, and hive test says so and gives one result with the sum of their tests`, async (t) => {
    const { home, said } = await startDispatcher(t, SHARD_WAITS_OR_NAMED);
    const computers = others.map((name) => {
      const computer = otherComputer(t, tokenOf(home));
      startWorker(computer, portOf(home), name);
      return computer;
    });
    for (const name of others) await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
    const homes = [home, ...computers.map((computer) => computer.home)];
    const before = waiting === 0 ? [] : await startAll(t, home, ["a", "b", "c"].slice(0, waiting + 1));
    const { repo, folder } = cardAt(t, "t", 3);
    const run = startTest(t, folder);
    const kinds = shards.length > 1 ? `${shards.length} shards` : "one";
    await until(`hive test says that the tests run as ${kinds}`, () => run.said().includes("The tests run as "));
    if (shards.length > 1) await until("each worker runs a shard at once", () => homes.every((one) => shardsIn(one).length === 1));
    for (const one of homes) writeFileSync(path.join(one, "go"), "");
    for (const { name } of before) letEnd(home, name);
    for (const { ended, said } of before) assert.equal(await ended, 0, said());
    assert.equal(await run.ended, 0, run.said());

    const printed = run.said();
    assert.deepEqual(printed.match(/^The tests run as .*$/gm), [says]);
    assert.deepEqual(homes.flatMap(shardsIn).sort(), shards);
    assert.deepEqual(statuses(home), [...before, ...shards].map(() => "passed"), "each shard reached the queue as a run of its own");
    assert.deepEqual(logOf(repo).map(({ event, tests }) => [event, tests]), [["started", undefined], ["passed", shards.length]]);
    if (waiting > 0) return; // The runs before it are counted, and named, as its are.
    assert.deepEqual(uses().map(({ tests, passed }) => [tests, passed]), shards.map(() => [1, true]), "each shard is counted by itself");
    const started = didFor(home, "a-card").filter((line) => line.includes("Started on"));
    const each = shards.length > 1 ? shards.map((shard) => `a-card: Started on X (shard ${shard.replace("/", " of ")})`) : ["a-card: Started on X"];
    assert.deepEqual(started.map((line) => line.replace(/ on (this Mac|mini|studio)\b/, " on X")).sort(), each);
    if (shards.length === 1) return;
    const at = shards.map((shard) => printed.indexOf(`Shard ${shard.replace("/", " of ")}:\n`));
    assert.ok(at.every((place, i) => place >= 0 && (i === 0 || place > at[i - 1]!)), printed);
    for (const shard of shards) assert.ok(printed.includes(`printed by ${shard}\n`), printed);
  });
}

/** Tests that report one of their two, and then report nothing more, and don't end. */
const STUCK = 'printf "total 2\\nstarted a.test.ts\\npassed one\\n" >> "$HIVE_TESTS_REPORT"; touch "$HOME/waits"; sleep 1000';

/** Each row is what ends a shard: what hive test says of it, how the dispatcher has the shard then, and what starts the dispatcher with STUCK and mini as startUnfit does, and gives back its home and what makes that happen. */
const ENDED_EARLY: [what: string, says: string, status: string, set: (t: TestContext) => Promise<{ home: string; end: () => void }>][] = [
  [
    "the dispatcher's hour",
    "The run went on for 1 hour. So hive ended it as failed, with all that it started.\n",
    "timed out",
    async (t) => {
      const home = ownHome(t, STUCK);
      const began = Date.now();
      t.mock.timers.enable({ apis: ["Date"], now: began }); // The dispatcher is in this process, and all else goes by the real time.
      const { port, said } = await dispatchHere(t, {});
      await startUnfit(t, home, port, said);
      return { home, end: () => t.mock.timers.setTime(began + 60 * MINUTE) };
    },
  ],
  [
    "the silence of its tests",
    NONE_FOR_LONG,
    "failed",
    async (t) => {
      const setAhead = clock(t);
      const { home, said } = await startDispatcher(t, STUCK);
      await startUnfit(t, home, portOf(home), said);
      return { home, end: () => setAhead(301) };
    },
  ],
];

for (const [what, says, status, set] of ENDED_EARLY) {
  test(`a shard that ${what} ends has the run fail, with why, and cancels the other shards, also one whose machine was taken after hive test asked`, async (t) => {
    const { home, end } = await set(t);
    const { repo, folder } = cardAt(t, "a", 2);
    const run = startTest(t, folder);
    await until("a shard runs, and the other waits", () => existsSync(path.join(home, "waits")) && statuses(home).length === 2 && statuses(home).includes("waiting"));
    assert.ok(run.said().includes("The tests run as 2 shards, as the repo's hive.yaml says"), run.said());
    await setTimeout(2500); // What watches over the run has seen its report.
    remember();
    end();
    assert.equal(await run.ended, 1);
    assert.ok(run.said().includes(says), run.said());
    await until("the other shard is cancelled", () => statuses(home).includes("cancelled"));
    assert.deepEqual(statuses(home).sort(), [status, "cancelled"].sort());
    assert.deepEqual(logOf(repo).map(({ event }) => event), ["started", "failed"]);
  });
}

test("stopping a hive test whose run is in shards cancels every shard, and stops the tests of those that run", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  const { repo, folder } = cardAt(t, "a", 2);
  const run = startTest(t, folder);
  await until("both shards run", () => hasBegun(home, "a") && hasBegun(mini.home, "a") && statuses(home).length === 2);
  const started = [startedBy(home, "a"), startedBy(mini.home, "a")];
  remember();
  run.process.kill("SIGTERM");
  assert.equal(await run.ended, 1);
  assert.equal(run.said().replaceAll(WAITS, "").replace(/^The tests run as 2 shards.*\n/, ""), "", "it ends with no error of its own");
  await until("the tests of each shard have stopped", () => !started.some(isGoing));
  await until("each shard is cancelled", () => statuses(home).every((one) => one === "cancelled"));
  assert.equal(statuses(home).length, 2);
  assert.deepEqual(logOf(repo).map(({ event }) => event), ["started"]);
  assert.equal(uses().length, 0, "none is counted");
});

test("what the dispatcher did is kept for the panel, when it has started again too, but only the newest 100 lines, each with the name of its card, checkout or machine", async (t) => {
  const home = ownHome(t, 'exit "$(cat name)"');
  const before = Array.from({ length: 100 }, (_, i) => ({ time: new Date(i).toISOString(), name: "mini", text: `${i}` }));
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  writeFileSync(path.join(home, ".hive/dispatcher/did.jsonl"), before.map((line) => `${JSON.stringify(line)}\n`).join(""));
  const { process: dispatcher, said } = await dispatcherIn(home);
  await until("its worker has looked", () => said().includes("this Mac: takes runs.\n"));
  const { folder } = cardAt(t, "0");
  saveRun(newRun("LAB-7 Export the orders\n\nLink: https://linear.app/acme/issue/LAB-7/export-the-orders", folder));
  assert.equal(hiveTest(folder).status, 0);
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), "3");
  assert.equal(hiveTest(checkout).status, 3);
  remember();
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  assert.equal((await ended)[0], 130);
  const did = ["this Mac: The dispatcher started", "this Mac: Takes runs", "LAB-7: Started on this Mac", "LAB-7: Passed on this Mac", "repo: Started on this Mac", "repo: Failed on this Mac", "this Mac: The dispatcher stopped"];
  assert.deepEqual(didIn(home), [...before.slice(did.length).map(({ name, text }) => `${name}: ${text}`), ...did]);

  await dispatcherIn(home);
  await until("its worker has looked, as the file says", () => didIn(home).at(-1) === "this Mac: Takes runs"); // It says so before it writes it.
  assert.deepEqual(didIn(home).slice(-did.length - 2), [...did, ...did.slice(0, 2)]);
});

test("a dispatcher that can't note what it did, as on a full disk, goes on with its runs all the same", async (t) => {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive/dispatcher/did.jsonl.new"), { recursive: true });
  const { process: dispatcher } = await dispatcherIn(home);
  assert.equal(hiveTest(repoWithFile(t).checkout).status, 0);
  remember();
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  assert.equal((await ended)[0], 130);
  assert.deepEqual([didIn(home), rowsIn(home).map(([, status]) => status)], [[], ["passed"]]);
});

test("runs that a routine starts at once from its one checkout go side by side on the free workers, and a card's run that comes meanwhile goes before those that still wait", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes("mini: takes runs.\n"));
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), "r");
  ofRoutine(home, checkout);
  const runs = [1, 2, 3].map(() => startTest(t, checkout));
  await until("both workers have a run, and the third is handed in too", () => hasBegun(home, "r") && hasBegun(mini.home, "r") && rowsIn(home).length === 3);
  const own = "routine flaky-tests";
  assert.deepEqual(rowsIn(home), [[own, "running"], [own, "running"], [own, "waiting"]]);

  const card = startNamed(t, "c");
  await until("the card's run waits", () => card.said() === WAITS);
  letEnd(mini.home, "r"); // Which frees the worker on mini, and the card's run is next.
  await until("the card's run is on mini, before the third of the routine's", () => hasBegun(mini.home, "c"));
  const [one, two, ...later] = rowsIn(home).map(([, status]) => status);
  assert.deepEqual([[one, two].sort(), later], [["passed", "running"], ["waiting", "running"]]); // Either of the first two can be the one on mini.
  assert.deepEqual(logOf(card.repo).map(({ event, on }) => [event, on]), [["started", undefined]]);
  letEnd(mini.home, "c");
  letEnd(home, "r");
  assert.equal(await card.ended, 0, card.said());
  assert.deepEqual(logOf(card.repo).map(({ event, on }) => [event, on]), [["started", undefined], ["passed", "mini"]]);
  await until("the third has its turn", () => rowsIn(home).every(([, status]) => status !== "waiting"));
  letEnd(mini.home, "r");
  for (const { ended, said } of runs) assert.equal(await ended, 0, said());
  for (const { said } of runs) assert.match(said(), /^Run [123] passed, in \d+ seconds?, on (mini|this Mac)\. All that it printed is in \.hive-runs\/run-[123]\.txt\.\n$/);
});

test("a worker that was told that nothing waits yet asks again, and gets a run at once", async (t) => {
  const home = ownHome(t, "exit 0");
  const stop = new AbortController();
  let port = 0;
  t.after(() => stop.abort()); // Or it would keep this file's process going when the test fails.
  const running = dispatch(0, { listening: (own) => (port = own) }, stop.signal, { hold: 50 });
  await until("it can take runs", () => port > 0);
  await setTimeout(1500); // It has asked many times.
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0, said());
  const [rows, { waited }] = [rowsIn(home), uses().at(-1)!];
  stop.abort();
  await running;
  assert.deepEqual([rows.map(([, status]) => status), waited], [["passed"], 0]);
});

/**
 * NAMED, where the tests called a also start a process that leaves another one,
 * in a group of its own, and ends. They note that one too before they say that
 * they began. They report nothing, so no other rule ends them.
 */
const LEAVES = `if [ "$(cat name)" = a ]; then
  "${process.execPath}" -e 'const left = require("node:child_process").spawn("sleep", ["300"], { detached: true, stdio: "ignore" }); left.unref(); console.log(left.pid); setTimeout(() => {}, 3000)' > "$HOME/left.new"
  mv "$HOME/left.new" "$HOME/left"
fi
${NAMED}`;

test("a run that a worker has had for 1 hour is ended as timed out, with all that it started, and the next one has an hour from when it starts", async (t) => {
  const home = ownHome(t, LEAVES);
  const began = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: began }); // The dispatcher is in this process, and all else goes by the real time.
  const stop = new AbortController();
  let port = 0;
  t.after(() => stop.abort());
  const running = dispatch(0, { listening: (own) => (port = own) }, stop.signal);
  await until("it can take runs", () => port > 0);
  const [a, b] = (await startAll(t, home, ["a", "b"])) as [Named, Named];
  const left = [startedBy(home, "a"), startedBy(home, "left")];
  remember(...left.map(Number));

  t.mock.timers.setTime(began + 59 * MINUTE);
  await setTimeout(2500); // The dispatcher has looked again.
  assert.deepEqual([a.process.exitCode, ...left.map(isGoing)], [null, true, true]);

  t.mock.timers.setTime(began + 60 * MINUTE);
  await until("the run ends", () => a.process.exitCode !== null);
  assert.equal(await a.ended, 1);
  assert.equal(butTurns(a.said()), "The run went on for 1 hour. So hive ended it as failed, with all that it started.\n");
  await until("the next one runs", () => existsSync(path.join(home, "b")));
  assert.deepEqual(left.map(isGoing), [false, false]);
  assert.deepEqual(logOf(a.repo).map(({ event }) => event), ["started", "failed"]);
  assert.equal(uses().length, 0, "it isn't counted");

  await setTimeout(2500);
  assert.equal(b.process.exitCode, null, "its hour in the queue doesn't count");
  letEnd(home, "b");
  assert.equal(await b.ended, 0, b.said());
  assert.deepEqual(rowsIn(home).map(([, status]) => status), ["timed out", "passed"]);
  const did = ["Started on this Mac", "Timed out on this Mac, after 1 hour", "Started on this Mac", "Passed on this Mac"];
  assert.deepEqual(didFor(home, "a-card"), did.map((text) => `a-card: ${text}`));
  stop.abort();
  await running;
});

/** Each row is how hive test ends early, where its run is then, and whose that is. */
const CUT_SHORT: ["SIGTERM" | "SIGKILL", which: "waits" | "runs", whose: "by hand" | "for an agent"][] = [
  ["SIGTERM", "waits", "by hand"],
  ["SIGKILL", "waits", "by hand"],
  ["SIGTERM", "runs", "by hand"],
  ["SIGTERM", "runs", "for an agent"],
  ["SIGKILL", "runs", "by hand"],
];

for (const [signal, which, whose] of CUT_SHORT) {
  test(`${signal} for a hive test ${whose} that ${which} cancels its run, and the worker goes on to the next one`, async (t) => {
    const home = ownHome(t, NAMED);
    setEnv(t, "HIVE_FOR_AGENT", whose === "for an agent" ? "yes" : undefined);
    await dispatchHere(t, signal === "SIGKILL" ? { alone: 2000 } : {}); // One that is stopped says so, and needs no such time.
    const [a, b, c] = (await startAll(t, home, ["a", "b", "c"])) as [Named, Named, Named];
    const [own, others] = which === "runs" ? [a, [b, c]] : [b, [a, c]];
    remember();
    own.process.kill(signal);
    assert.equal(await own.ended, signal === "SIGTERM" ? 1 : null);
    assert.equal(butTurns(own.said()), "", "it ends with no error of its own");
    if (signal === "SIGTERM") assert.ok(!existsSync(path.join(own.repo, ".git/worktrees/a-card/hive-tests.lock")), "it has cleared up after itself");
    if (which === "runs") await until("its tests have stopped", () => !isGoing(startedBy(home, "a")));
    await until("its run is cancelled", () => rowsIn(home)[which === "runs" ? 0 : 1]![1] === "cancelled");
    for (const { name, ended, said } of others) {
      await until(`${name} runs`, () => existsSync(path.join(home, name)));
      letEnd(home, name);
      assert.equal(await ended, 0);
      assert.ok(said().endsWith(`${name} is done\n`), said());
    }
    assert.equal(existsSync(path.join(home, "b")), which === "runs", "a run that was cancelled as it waited never starts");
    assert.deepEqual(rowsIn(home).map(([, status]) => status), [a, b, c].map((run) => (run === own ? "cancelled" : "passed")));
    const [started, passed, cancelled] = ["Started on this Mac", "Passed on this Mac", "Cancelled, since its hive test has ended"].map((text) => `a-card: ${text}`);
    const did = which === "runs" ? [started, cancelled, started, passed, started, passed] : [started, cancelled, passed, started, passed];
    assert.deepEqual(didFor(home, "a-card"), did);
    assert.deepEqual(logOf(own.repo).map(({ event }) => event), ["started"]);
    assert.equal(uses().length, 2, "it isn't counted");
    assert.deepEqual(readdirSync(path.join(home, "hive-tests")), []);
  });
}

/** Each row is how the dispatcher ends. Ctrl-C reaches all that runs in its terminal. */
const ENDS: [how: string, end: (pid: number) => void, code: number | null][] = [
  ["is stopped with Ctrl-C", (pid) => process.kill(-pid, "SIGINT"), 130],
  ["is killed", (pid) => process.kill(pid, "SIGKILL"), null],
];

for (const [how, end, code] of ENDS) {
  test(`when the dispatcher ${how}, each hive test waits for it until it is stopped, nothing is left running, and one that starts then runs the tests itself`, async (t) => {
    const { home, process: dispatcher, worker } = await startDispatcher(t, NAMED);
    const runs = await startAll(t, home, ["a", "b"]);
    const left = [worker(), startedBy(home, "a")];
    assert.deepEqual(left.map(isGoing), [true, true]);
    remember();
    const ended = once(dispatcher, "exit");
    end(dispatcher.pid!);
    for (const { said } of runs) await until("it waits", () => butTurns(said()) === LOST);
    assert.equal((await ended)[0], code);
    await until("nothing is left", () => !left.some(isGoing) && readdirSync(path.join(home, "hive-tests")).length === 0);
    assert.ok(!existsSync(path.join(home, "b")));

    letEnd(home, "c");
    assert.deepEqual(hiveTest(cardAt(t, "c").folder), { status: 0, stdout: "c is done\n", stderr: RUNS_HERE });
    for (const run of runs) {
      run.process.kill("SIGTERM");
      assert.equal(await run.ended, 1);
      assert.equal(butTurns(run.said()), LOST, "it ends with no error of its own");
    }
    assert.equal(uses().length, 1, "only the one that ran to its end is counted");
  });
}

/** Says that the dispatcher's own worker and one called mini are free, and that no run waits. */
const TWO_FREE = (answer: ServerResponse) => answer.writeHead(200).end(JSON.stringify({ workers: [{ name: "mini", state: "idle", why: null, since: 5, checkout: null }], waiting: [] }));

/** Has this process pass for the dispatcher, in a home folder of its own, where it sends `begins` as the start of each answer, when there is one, and then does `then`. `headers` has what else is in the answer to a request. A worker that only says how it stands is heard, and `state` answers who asks how the machines stand. */
async function standIn(t: TestContext, begins: string | null, then: (answer: ServerResponse, request: IncomingMessage) => void, headers: (request: IncomingMessage) => Record<string, string> = () => ({}), state = TWO_FREE): Promise<void> {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
  const server = createServer((request, answer) => {
    request.resume().on("end", () => {
      if (request.url!.startsWith("/work?") && !request.url!.includes("ready=")) return void answer.writeHead(204).end();
      if (request.method === "GET" && request.url!.split("?")[0] === "/state") return void state(answer);
      if (begins !== null) answer.writeHead(200, { "x-take": "1", "x-lease": "30000", "x-checkout": "here", ...headers(request) }).write(begins);
      then(answer, request);
    });
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server.listen(0, HOST), "listening");
  writeFileSync(dispatcherFile("token"), "a token");
  writeFileSync(dispatcherFile("port"), String((server.address() as AddressInfo).port));
}

/** Each row is when the connection to the dispatcher is reset, what that has answered by then, what hive test then says, and its exit code. */
const RESETS: [when: string, begins: string | null, says: string, code: number][] = [
  ["before it has answered that it has the run, so the tests run here", null, RUNS_HERE, 0],
  ["once an older one, which can't go on with a run, has it", asText({ waiting: true }), `${WAITS}The dispatcher has ended, and so the tests were stopped. Run them again.\n`, 1],
];

for (const [when, begins, says, code] of RESETS) {
  test(`the connection to the dispatcher is reset ${when}`, async (t) => {
    let reset: (() => void) | undefined;
    await standIn(t, begins, (answer) => (reset = () => void answer.socket!.resetAndDestroy()));
    const { said, ended } = startTest(t);
    await until("it has heard what there is", () => reset !== undefined && said() === (begins === null ? "" : WAITS));
    reset!();
    assert.equal(await ended, code);
    assert.equal(said(), says);
  });
}

const TOO_OLD = "The dispatcher runs an older hive, which can't run the tests by area. Start the dispatcher again, then run the tests again.\n";

/** Each row is when the dispatcher is one that knows no areas, the requests whose answer says that it does, what hive test then says, and what it has asked for. */
const OLDER: [when: string, knows: string[], says: string, asks: string[]][] = [
  ["takes a run", [], TOO_OLD, ["POST /runs", "DELETE /runs/7"]],
  ["is there after a newer one that took a run", ["POST"], `${WAITS}${LOST}${TOO_OLD}`, ["POST /runs", "GET /runs/7", "DELETE /runs/7"]],
];

for (const [when, knows, says, asks] of OLDER) {
  test(`hive test with areas cancels its run and says why when a dispatcher of an older hive ${when}`, async (t) => {
    const asked: string[] = [];
    const sent = new Set<string | undefined>();
    const answers = (answer: ServerResponse, { method, url, headers }: IncomingMessage) => {
      asked.push(`${method} ${url!.split("?")[0]}`);
      sent.add(headers.authorization);
      answer.end();
    };
    await standIn(t, asText({ waiting: true }), answers, ({ method }) => ({ "x-run": "7", ...(knows.includes(method!) ? { "x-areas": "yes" } : {}) }));
    const { said, ended } = startTest(t, undefined, "tests", "step");
    assert.equal(await ended, 1);
    assert.deepEqual([said(), asked], [says, asks]);
    assert.deepEqual([...sent], ["Bearer a token"], "the only token that an older dispatcher has");
  });
}

test("hive test cancels its shards and says why when a dispatcher of an older hive takes them", async (t) => {
  const asked: string[] = [];
  const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
    asked.push(`${method} ${url!.split("?")[0]}`);
    answer.end();
  };
  await standIn(t, asText({ waiting: true }), answers, () => ({ "x-run": "7", "x-areas": "yes" }));
  const { said, ended } = startTest(t, repoWithFile(t, 2).checkout);
  assert.equal(await ended, 1);
  assert.match(said(), /The dispatcher runs an older hive, which can't run the tests in shards\. Start the dispatcher again, then run the tests again\.\n$/);
  assert.ok(asked.includes("DELETE /runs/7"), asked.join(", "));
});

test("with test-shards, a run of all the tests goes as one when the dispatcher can't say which machines are free, and hive test says why", async (t) => {
  const asked: URL[] = [];
  const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
    if (method === "POST") asked.push(new URL(url!, "http://dispatcher"));
    answer.end();
  };
  await standIn(t, `${asText({ running: true })}${asText({ code: 0 })}`, answers, () => ({ "x-run": "7" }), (answer) => answer.writeHead(500).end());
  const { said, ended } = startTest(t, repoWithFile(t, 2).checkout);
  assert.equal(await ended, 0, said());
  assert.deepEqual(said().match(/^The tests run as .*$/gm), ["The tests run as one, since the dispatcher can't say which machines are free: The dispatcher didn't say how its machines stand. It answered with 500."]);
  assert.deepEqual(asked.map(({ pathname, searchParams }) => [pathname, searchParams.get("shard")]), [["/runs", null]], "one run reached the queue, and it is no shard");
});

test("a worker that is stopped while it is still being sent a run ends with no error", async (t) => {
  let sending = false;
  await standIn(t, "half of the files", () => (sending = true));
  const worker = spawn(process.execPath, [path.join(import.meta.dirname, "../../src/tests/own-worker.ts")], { stdio: ["ignore", "pipe", "pipe", "ipc"] });
  let said = "";
  for (const output of [worker.stdout!, worker.stderr!]) output.on("data", (chunk: Buffer) => (said += chunk));
  // Not its own "close", which node never gives when it is this side that disconnects.
  const ended = Promise.all([once(worker, "exit"), once(worker.stdout!, "close"), once(worker.stderr!, "close")]);
  await until("it is being sent a run", () => sending);
  await setTimeout(500); // It has the start of the answer.
  worker.disconnect();
  const [how] = await ended;
  assert.deepEqual([how, said], [[0, null], ""]);
});

/** Each row is whose run it is, what hive test is given for that, and how many starts of the tests it shows the output of. */
const DIES: [whose: string, forAgent: string | undefined, shows: number][] = [
  ["by hand", undefined, 2],
  ["of an agent's", "yes", 1],
];

for (const [whose, forAgent, shows] of DIES) {
  test(`when the dispatcher's own worker dies, its run ${whose} goes back with why, and starts again with another worker before the next one`, async (t) => {
    const { home, said, worker } = await startDispatcher(t, `echo "$(cat name) begins"; ${NAMED}`);
    setEnv(t, "HIVE_FOR_AGENT", forAgent);
    const [a, b] = (await startAll(t, home, ["a", "b"])) as [Named, Named];
    const begins = "a begins\n";
    if (forAgent === undefined) await until("a's output shows", () => a.said().includes(begins));
    const [first, began] = [worker(), startedBy(home, "a")];
    remember();
    process.kill(first, "SIGKILL");
    const why = "The worker on this Mac has died: SIGKILL ended it";
    await until("a runs again", () => startedBy(home, "a") !== began, 30);
    assert.ok(a.said().replaceAll(begins, "").endsWith(`${HERE}${why}, so the run goes back in the queue.\n${HERE}`), a.said());
    assert.ok(said().includes(`${why}.\n`), said());
    const vanished = "this Mac: Vanished: its worker has died: SIGKILL ended it";
    const did = didIn(home);
    assert.deepEqual(did.slice(did.indexOf(vanished)), [vanished, `a-card: Back in the queue: ${why}`, "this Mac: Takes runs", "a-card: Started on this Mac"]);
    assert.ok(!isGoing(began), "one run at a time, also then");
    assert.equal(b.said(), WAITS);
    for (const { name, ended } of [a, b]) {
      letEnd(home, name);
      assert.equal(await ended, 0);
    }
    assert.ok(a.said().endsWith(`${begins}a is done\n`), a.said());
    assert.equal(a.said().split(begins).length - 1, shows, a.said());
    assert.notEqual(worker(), first);
    assert.deepEqual(rowsIn(home).map(([, status]) => status), ["passed", "passed"]);
  });
}

test("two failed runs that a routine has at once from its one checkout each end with their own failed test", async (t) => {
  const { home, said } = await startDispatcher(t, `${NAMED}; printf "failed on %s\\n  a.test.ts:1\\n" "$(basename "$HOME")" >> "$HIVE_TESTS_REPORT"; exit 1`);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes("mini: takes runs.\n"));
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), "r");
  ofRoutine(home, checkout);
  setEnv(t, "HIVE_FOR_AGENT", "yes"); // As a routine's agent has it.
  const runs = [1, 2].map(() => startTest(t, checkout));
  const homes = [home, mini.home];
  await until("both workers have a run", () => homes.every((one) => hasBegun(one, "r")));
  for (const one of homes) letEnd(one, "r");
  for (const { ended, said } of runs) assert.equal(await ended, 1, said());
  const printed = [1, 2].map((n) => readFileSync(path.join(home, `kept/run-${n}.txt`), "utf8").replace(WAITS, ""));
  const expected = [HERE, runsOn("mini")].map((on, i) => `${on}r is done\n${HEADING}  on ${path.basename(homes[i]!)}\n    a.test.ts:1\n`);
  assert.deepEqual(printed.sort(), expected.sort());
});

test("a process that the tests leave with their output open keeps no other run waiting", async (t) => {
  // It ends by itself after a while, so that the test fails then, and doesn't hang, if the worker waits for it.
  const leaver = 'const left = require("node:child_process").spawn("sleep", ["30"], { detached: true, stdio: "inherit" }); left.unref(); console.log(left.pid)';
  const { home } = await startDispatcher(t, `"${process.execPath}" -e '${leaver}'`);
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0);
  const left = /^(\d+)$/m.exec(said())![1]!;
  const wasGoing = isGoing(left);
  spawnSync("kill", ["-KILL", left]);
  assert.ok(wasGoing, "the run ended first");
  assert.deepEqual(rowsIn(home).map(([, status]) => status), ["passed"]);
});

test("tests that exit with 255, with which the worker's script says that it couldn't run them, have failed, and run only once", async (t) => {
  const { home } = await startDispatcher(t, 'echo run >> "$HOME/runs"; exit 255');
  const { status, stdout, stderr } = hiveTest(repoWithFile(t).checkout);
  assert.deepEqual([status, stdout, butTurns(stderr)], [1, "", ""]);
  assert.equal(readFileSync(path.join(home, "runs"), "utf8"), "run\n");
  assert.deepEqual(rowsIn(home).map(([, how]) => how), ["failed"]);
});

test("a worker's run waits for an earlier one that still goes on in its folder, as after a worker that was killed, and one that was cut off there is cleared away", async (t) => {
  const { home, said: says } = await startDispatcher(t, "echo ran");
  await until("the worker has looked", () => says().includes("this Mac: takes runs.\n"));
  const [cutOff, ahead] = ["1000000000-0", "1000000000-1"].map((name) => path.join(home, ".hive/test-runs", name)) as [string, string];
  const cutOffTests = path.join(home, "hive-tests/1000000000-0");
  for (const folder of [cutOff, ahead, cutOffTests]) mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(cutOff, "holder"), "1 at some other time\n");
  holdIn(ahead);
  const { said, ended } = startTest(t);
  await until("it waits there", () => butTurns(said()) === "this Mac: waiting for the test runs ahead of this one: 1\n");
  assert.ok(!existsSync(cutOff));
  assert.ok(!existsSync(cutOffTests), "the folder of its tests goes too");
  rmSync(ahead, { recursive: true });
  assert.equal(await ended, 0);
  assert.ok(said().endsWith("ran\n"), said());
});

test("a holder that tests put in the folder of an earlier run, where they can write, holds up no later run", async (t) => {
  const { home, said: says } = await startDispatcher(t, "echo ran");
  await until("the worker has looked", () => says().includes("this Mac: takes runs.\n"));
  const planted = path.join(home, "hive-tests/1000000000-1");
  mkdirSync(planted, { recursive: true });
  holdIn(planted);
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0, said());
  assert.ok(!said().includes("waiting for the test runs ahead"), said());
  assert.ok(said().endsWith("ran\n"), said());
});

/** Puts in `folder` a holder that names this process, which goes on while the test does. */
function holdIn(folder: string): void {
  spawnSync("sh", ["-c", `echo "$0 $(LC_ALL=C TZ=UTC ps -o lstart= -p "$0")" > holder`, String(process.pid)], { cwd: folder });
}

test("a run whose output can't be kept, as on a full disk, fails with why, and the dispatcher goes on", async (t) => {
  const { home } = await startDispatcher(t, `${NAMED}; echo more`);
  const [a, b] = (await startAll(t, home, ["a", "b"])) as [Named, Named];
  chmodSync(path.join(home, ".hive/dispatcher/runs/1/log"), 0o400);
  letEnd(home, "a");
  assert.equal(await a.ended, 1);
  assert.match(butTurns(a.said()), /^What the tests print couldn't be kept: EACCES.*\n$/);
  await until("the next one runs", () => existsSync(path.join(home, "b")));
  letEnd(home, "b");
  assert.equal(await b.ended, 0, b.said());
  assert.deepEqual(rowsIn(home).map(([, status]) => status), ["failed", "passed"]);
});

test("when no worker can run the tests, hive test says why and fails, with no count, whether that is known already or only found with its run", async (t) => {
  const { home, said } = await startDispatcher(t, "exit 0");
  await until("the worker has looked", () => said().includes("this Mac: takes runs.\n"));
  writeFileSync(process.env.SHELL!, "#!/bin/sh\nexit 1\n");
  const { checkout } = repoWithFile(t);
  const why = "just isn't installed, or isn't on the PATH of a login shell\n";
  const found = hiveTest(checkout);
  assert.deepEqual([found.status, found.stderr.replace(WAITS, "")], [1, `${HERE}this Mac: ${why}The tests couldn't be run.\n`]);
  await until("the worker has looked again", () => said().includes(`this Mac: can't run the tests: ${why}`));
  assert.deepEqual(hiveTest(checkout), { status: 1, stdout: "", stderr: `The tests couldn't be run.\nthis Mac: ${why}` });
  const failed = "repo: Failed: The tests couldn't be run.";
  const did = ["repo: Started on this Mac", `repo: Back in the queue: The tests couldn't be run on this Mac: ${why.trim()}`, failed, `this Mac: Can't run the tests: ${why.trim()}`, failed];
  assert.deepEqual(didIn(home).slice(2), did);
  assert.deepEqual([uses().length, rowsIn(home).map(([, how]) => how)], [0, ["failed", "failed"]]);
});

test("when no worker can run a routine's tests, hive test says why for each machine, also for one that the run came back from", async (t) => {
  const { home, said } = await startDispatcher(t, "exit 0");
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  const names = ["mini", "this Mac"];
  await until("both workers have looked", () => names.every((name) => said().includes(`${name}: takes runs.\n`)));
  writeFileSync(process.env.SHELL!, "#!/bin/sh\nexit 1\n"); // Which both computers have.
  const { checkout } = repoWithFile(t);
  ofRoutine(home, checkout);
  const why = "just isn't installed, or isn't on the PATH of a login shell";
  for (const when of ["only found with its run", "known already"]) {
    const { status, stdout, stderr } = hiveTest(checkout);
    assert.deepEqual([status, stdout, stderr.trim().split("\n").sort()], [1, "", names.map((name) => `${name}: ${why}`)], when);
    await until("both workers have looked again", () => names.every((name) => said().includes(`${name}: can't run the tests: ${why}\n`)));
  }
  assert.deepEqual([uses().length, rowsIn(home).map(([, how]) => how)], [0, ["failed", "failed"]]);
});

/** Adds a run to the table in the file that it is given, and keeps that locked for a second before it commits. Only an exclusive lock keeps readers out too, as a commit does. */
const LOCKS = `const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const table = new DatabaseSync(process.argv[1]);
table.exec("BEGIN EXCLUSIVE; INSERT INTO runs (agent_id, status, created_at) VALUES ('B', 'waiting', 1)");
console.log("locked");
setTimeout(() => table.exec("COMMIT"), 1000);`;

test("a test that reads the dispatcher's rows while they are locked waits until they aren't", async (t) => {
  const home = ownHome(t, "exit 0");
  const file = dispatcherFile("runs.db");
  mkdirSync(path.dirname(file), { recursive: true });
  const queue = openQueue(file);
  queue.add("A");
  queue.close();
  const locks = spawn(process.execPath, ["-e", LOCKS, file], { stdio: ["ignore", "pipe", "ignore"] }); // Another process, since the read holds up this one.
  const ended = once(locks, "close");
  let said = "";
  locks.stdout.on("data", (chunk: Buffer) => (said += chunk));
  await until("the table is locked", () => said === "locked\n");
  assert.deepEqual(rowsIn(home), [["A", "waiting"], ["B", "waiting"]]);
  assert.deepEqual(await ended, [0, null]);
});

/** Who is heard on a route: this computer alone, with its own token or with either one, or any computer with the workers' token. */
type Heard = "own" | "either" | "workers";

/** Each row is a route with what would do something there, who is heard on it, and a request there that changes nothing, with the status that it gets when it is heard. */
const ROUTES: [method: string, route: string, heard: Heard, harmless: string, status: number, body?: string][] = [
  ["POST", "/runs?queue=mine&checkout=/tmp", "own", "/runs?queue=mine", 400, "files"],
  ["GET", "/state", "own", "/state", 200],
  ["GET", "/runs/none", "own", "/runs/none", 404],
  ["PUT", "/runs/1", "own", "/runs/1", 404],
  ["GET", "/runs/1?from=0", "either", "/runs/1?from=none", 400],
  ["DELETE", "/runs/1", "either", "/runs/999", 204],
  ["GET", `/work?worker=mini&id=1&version=${PROTOCOL}&ready=yes`, "workers", "/work", 400],
  ["POST", "/takes/1/output?from=0", "workers", "/takes/1/output?from=0", 410, '{"out":"aGk="}\n{"code":0}\n'],
  ["POST", "/takes/1/heartbeat", "workers", "/takes/1/heartbeat", 410],
  ["POST", "/leave?worker=mini&id=1", "workers", "/leave?worker=mini&id=1", 204],
  ["GET", "/nothing", "workers", "/nothing", 404],
  ["GET", "//", "workers", "//", 404], // Which is no URL.
];

test("each route hears only the token that is for it, and those of hive test and the panel only this computer, and a request that isn't heard does nothing", async (t) => {
  const other = (await ownAddresses()).find((host) => host !== "::1" && !host.startsWith("127."));
  assert.ok(other !== undefined, "this computer is on a network, so that a request can come from an address that isn't its own loopback");
  const home = ownHome(t, NAMED);
  setIn(home, "address", `${other}\n`); // So that it listens there too, where a request comes as from another computer.
  await dispatcherIn(home);
  const runs = await startAll(t, home, ["a", "b"]);
  const before = rowsIn(home);
  const [port, token, own] = [portOf(home), tokenOf(home), ownTokenOf(home)];
  const sends: [what: string, authorization: string | undefined][] = [
    ["no token", undefined],
    ["an empty token", "Bearer "],
    ["a wrong token", `Bearer ${"0".repeat(token.length)}`],
    ["the workers' token alone", token],
    ["its own token alone", own],
    ["the workers' token", `Bearer ${token}`],
    ["its own token", `Bearer ${own}`],
  ];
  const wrong: string[] = [];
  for (const [method, route, heard, harmless, status, body] of ROUTES) {
    for (const [from, host] of [["this computer", HOST], ["another", other]] as const) {
      for (const [what, authorization] of sends) {
        const isHeard = what === "the workers' token" ? heard === "workers" || (heard === "either" && host === HOST) : what === "its own token" && heard !== "workers" && host === HOST;
        const url = `http://${host.includes(":") ? `[${host}]` : host}:${port}${isHeard ? harmless : route}`;
        const answer = await fetch(url, { method, ...(body === undefined ? {} : { body }), headers: authorization === undefined ? {} : { authorization } });
        const text = answer.status === 401 ? await answer.text() : "";
        if (answer.status !== 401) await answer.body?.cancel(); // That of a run would go on for as long as the run does.
        const [got, expected] = [`${answer.status}${text}`, String(isHeard ? status : 401)];
        if (got !== expected) wrong.push(`${method} ${route} from ${from} with ${what}: ${got}, not ${expected}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(rowsIn(home), before);
  for (const { name, ended, said } of runs) {
    letEnd(home, name);
    assert.equal(await ended, 0);
    assert.equal(butTurns(said()), `${name} is done\n`);
  }
});

/** Puts `text` in the file with the name of the computer that has that home folder, or in the one with the address that its dispatcher listens on. */
function setIn(home: string, file: "name" | "address", text: string): void {
  mkdirSync(path.join(home, ".hive"));
  writeFileSync(path.join(home, ".hive", file), text);
}

/** What ownAddresses gave the first test that asked. */
let addresses: Promise<string[]> | undefined;

/** Each row is what ~/.hive/address has, or null when it isn't there, and the addresses of this computer that the dispatcher answers on then. */
const ANSWERS: [text: string | null, on: string[]][] = [
  [null, ["127.0.0.1"]],
  ["\n", ["127.0.0.1"]],
  ["::1\n", ["127.0.0.1", "::1"]],
  ["127.0.0.1\n", ["127.0.0.1"]],
];
for (const [text, on] of ANSWERS) {
  test(`the dispatcher answers on ${on.join(" and ")} alone when ~/.hive/address ${text === null ? "isn't there" : `has ${JSON.stringify(text)}`}`, async (t) => {
    const all = await (addresses ??= ownAddresses());
    for (const host of ["127.0.0.1", "::1"]) assert.ok(all.includes(host), host);
    const home = ownHome(t, "exit 0");
    if (text !== null) setIn(home, "address", text);
    const { port } = await dispatchHere(t, {});
    const answers = await Promise.all(all.map(async (host) => [host, await answerAt(host, port)]));
    assert.deepEqual(answers, all.map((host) => [host, on.includes(host) ? 401 : "ECONNREFUSED"]));
  });
}

for (const [why, text] of [["isn't there", null], ["is empty", "\n"]] as const) {
  test(`when ~/.hive/address ${why}, the dispatcher says that no other computer can reach it, and how to name an address`, async (t) => {
    const home = ownHome(t, "exit 0");
    if (text !== null) setIn(home, "address", text);
    const { said } = await dispatcherIn(home);
    const says = `Running what hive test hands in, one run at a time here. It listens on 127.0.0.1 alone, so no other computer can reach it. For other computers to take runs too, put an IP address of this one, such as its Tailscale address, in ${home}/.hive/address, and start the dispatcher again. Stop it with Ctrl-C`;
    assert.ok(said().includes(says), said());
  });
}

test("with an address to listen on, the dispatcher says it, a worker takes runs by it, and hive test, the dispatcher's own worker and the panel go on as ever", async (t) => {
  const home = ownHome(t, NAMED);
  setIn(home, "address", "::1\n");
  const { said } = await dispatcherIn(home);
  const at = `[::1]:${portOf(home)}`;
  assert.ok(said().includes(`hive worker ${at}.`), said());
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, at, "mini");
  await until("both workers take runs", () => ["this Mac", "mini"].every((name) => said().includes(`${name}: takes runs.\n`)));
  const runs = [startNamed(t, "a"), startNamed(t, "b")];
  const computers = [home, mini.home];
  await until("each has a run", () => computers.every((one) => runs.some(({ name }) => hasBegun(one, name))));
  assert.deepEqual((await lineNow()).rows.map(({ name, state }) => [name, state]), [["this Mac", "busy"], ["mini", "busy"]]);
  for (const { name, ended, said } of runs) {
    for (const one of computers) letEnd(one, name);
    assert.equal(await ended, 0, said());
  }
});

test("with a name for the dispatcher's own computer, hive test, the dispatcher and the log say that in place of this Mac, and the run is counted with no machine", async (t) => {
  const home = ownHome(t, NAMED);
  const name = "john-ms-m5m";
  setIn(home, "name", `${name}\n`);
  const { said, worker } = await dispatcherIn(home);
  await until("its worker has looked", () => said().includes(`${name}: takes runs.\n`));
  const a = startNamed(t, "a");
  await until("a runs", () => hasBegun(home, "a"));
  assert.equal(butTurns(a.said()), runsOn(name));
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  const b = startNamed(t, "b");
  await until("b keeps mini busy", () => hasBegun(mini.home, "b"));

  const ahead = path.join(home, ".hive/test-runs/1000000000-1");
  mkdirSync(ahead);
  holdIn(ahead);
  remember();
  process.kill(worker(), "SIGKILL");
  const died = `The worker on ${name} has died: SIGKILL ended it`;
  await until("a waits there for the earlier run", () => a.said().endsWith(`${name}: waiting for the test runs ahead of this one: 1\n`), 30);
  assert.ok(a.said().includes(`${died}, so the run goes back in the queue.\n${runsOn(name)}`), a.said());
  assert.ok(said().includes(`${died}.\n`), said());
  rmSync(ahead, { recursive: true });
  letEnd(home, "a");
  assert.equal(await a.ended, 0, a.said());
  assert.deepEqual(logOf(a.repo).map(({ event, on }) => [event, on]), [["started", undefined], ["passed", name]]);
  assert.deepEqual(uses().map(({ on }) => on), [undefined]);

  writeFileSync(process.env.SHELL!, "#!/bin/sh\nexit 1\n"); // Which both computers have.
  const why = "just isn't installed, or isn't on the PATH of a login shell\n";
  const c = startNamed(t, "c");
  await until("c is back from there", () => c.said().endsWith(`${runsOn(name)}${name}: ${why}The tests couldn't be run on ${name}, so the run goes back in the queue.\n`));
  letEnd(mini.home, "b");
  assert.equal(await b.ended, 0, b.said());
  assert.equal(await c.ended, 1, c.said());
  await until("both workers have looked again", () => [name, "mini"].every((one) => said().includes(`${one}: can't run the tests: ${why}`)));
  assert.ok(said().includes(`${name}: couldn't start a run: ${why}`), said());
  const { status, stderr } = hiveTest(repoWithFile(t).checkout);
  assert.deepEqual([status, stderr], [1, `The tests couldn't be run.\n${name}: ${why}mini: ${why}`]);
  for (const text of [said(), a.said(), b.said(), c.said()]) assert.ok(!text.includes("this Mac"), text);
});

/** Each row is why hive dispatcher can't start, what makes it so, where `taken` is a port that is in use, and what it says. */
const NO_START: [why: string, set: (t: TestContext, home: string, taken: number) => void | Promise<void>, says: (home: string) => string | RegExp][] = [
  ["its port is no port", (t) => setEnv(t, "HIVE_DISPATCHER_PORT", "70000"), () => "HIVE_DISPATCHER_PORT is to be a port, from 0 to 65535, and not 70000.\n"],
  ["something else listens on its port", (t, _, taken) => setEnv(t, "HIVE_DISPATCHER_PORT", String(taken)), () => /^The dispatcher can't listen on port \d+, since something else does\. Set HIVE_DISPATCHER_PORT to another port\.\n$/],
  ["its computer's name has a space", (_, home) => setIn(home, "name", "john ms\n"), (home) => `This computer can't be called john ms, which is the name in ${home}/.hive/name. Put one with no spaces there, such as john-ms-m5m, or remove the file.\n`],
  ["the file with its computer's name can't be read", (_, home) => mkdirSync(path.join(home, ".hive/name"), { recursive: true }), (home) => `This computer's name can't be read from ${home}/.hive/name: EISDIR: illegal operation on a directory, read\n`],
  ["its address is a name", (_, home) => setIn(home, "address", "mac.local\n"), (home) => `The dispatcher can't listen on mac.local, which is in ${home}/.hive/address, since that is no IP address. Put one of this computer's there, such as its Tailscale address, or remove the file to listen only on 127.0.0.1, for this computer alone.\n`],
  ...["0.0.0.0", "::", "::ffff:0.0.0.0"].map((every): (typeof NO_START)[number] => [`its address is ${every}`, (_, home) => setIn(home, "address", `${every}\n`), (home) => `${every}, which is in ${home}/.hive/address, isn't one address but stands for every network. Put one of this computer's IP addresses there, such as its Tailscale address, or remove the file to listen only on 127.0.0.1, for this computer alone.\n`]),
  ["the file with its address can't be read", (_, home) => mkdirSync(path.join(home, ".hive/address"), { recursive: true }), (home) => `The address to listen on can't be read from ${home}/.hive/address: EISDIR: illegal operation on a directory, read\n`],
  ["its computer doesn't have its address", (_, home) => setIn(home, "address", "192.0.2.1\n"), (home) => `The dispatcher can't listen on 192.0.2.1, which is in ${home}/.hive/address, since this computer doesn't have that address now. If it is a Tailscale address, see that Tailscale is on.\n`],
  ["something else listens on its port of 127.0.0.1 alone, and not of its address", async (t, home) => {
    const other = createServer();
    await once(other.listen(0, HOST), "listening");
    t.after(() => void other.close());
    setEnv(t, "HIVE_DISPATCHER_PORT", String((other.address() as AddressInfo).port));
    setIn(home, "address", "::1\n");
  }, () => /^The dispatcher can't listen on port [1-9]\d*, since something else does\. Set HIVE_DISPATCHER_PORT to another port\.\n$/],
];

for (const [why, set, says] of NO_START) {
  test(`hive dispatcher says so and ends when ${why}`, async (t) => {
    const { home } = await startDispatcher(t, "exit 0");
    const taken = portOf(home);
    const own = ownHome(t, "exit 0");
    await set(t, own, taken);
    const { status, stderr } = spawnSync(process.execPath, [CLI, "dispatcher"], { encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
    assert.equal(status, 1);
    const said = says(own);
    if (typeof said === "string") assert.equal(stderr, said);
    else assert.match(stderr, said);
  });
}
