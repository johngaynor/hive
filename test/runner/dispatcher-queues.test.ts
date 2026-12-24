// Starts hive: dispatcher, worker, test
// The runs that the dispatcher's queues hand out: how a run goes and is kept, in
// which order runs go, and what a run leaves behind for the next one.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { dispatch } from "../../src/runner/dispatcher.ts";
import { saveRun } from "../../src/card/run-file.ts";
import { CLI, HERE, LIMIT, NAMED, WAITS, cardAt, didIn, dispatcherIn, hasBegun, hiveTest, isGoing, letEnd, logOf, otherComputer, ownHome, ownTokenOf, portOf, repoWithFile, rowsIn, runsOn, startDispatcher, startNamed, startTest, startWorker, startedBy, tokenOf, uses } from "../dispatching.ts";
import type { Named } from "../dispatching.ts";
import { KEY, commands, commitAll, newRun, setEnv, until } from "../fake-claude.ts";
import { HEADING } from "../last-part.ts";
import { remember } from "../leftovers.ts";
import { butTurns, holdIn, ofRoutine, startAll, test } from "./dispatcher-shared.ts";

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

test("a run of the fast step stops none that is running, and goes out next, before one that waited already", async (t) => {
  const { home } = await startDispatcher(t, NAMED);
  const [a, b] = (await startAll(t, home, ["a", "b"])) as [Named, Named];
  const began = startedBy(home, "a");
  const urgent = startTest(t, cardAt(t, "urgent", undefined, undefined, "fast").folder);
  await until("the fast step's run is handed in", () => urgent.said() === WAITS);
  const statuses = () => rowsIn(home).map(([, status]) => status);
  assert.deepEqual(statuses(), ["running", "waiting", "waiting"]);
  assert.equal(startedBy(home, "a"), began);
  assert.ok(isGoing(began), "the tests that were running go on");

  letEnd(home, "a");
  assert.equal(await a.ended, 0, a.said());
  assert.equal(butTurns(a.said()), "a is done\n");
  assert.equal(startedBy(home, "a"), began, "its tests began only once");
  await until("the fast step's run has its turn", () => hasBegun(home, "urgent"));
  assert.ok(!hasBegun(home, "b"), "the one that waited already still waits");
  assert.deepEqual(statuses(), ["passed", "waiting", "running"]);
  letEnd(home, "urgent");
  assert.equal(await urgent.ended, 0, urgent.said());
  await until("the one that waited has its turn", () => hasBegun(home, "b"));
  letEnd(home, "b");
  assert.equal(await b.ended, 0, b.said());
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
  // Its environment is made from nothing, so the worker doesn't find it by the run's mark, and doesn't stop it.
  const leaver = 'const left = require("node:child_process").spawn("/bin/sleep", ["30"], { detached: true, stdio: "inherit", env: {} }); left.unref(); console.log(left.pid)';
  const { home } = await startDispatcher(t, `"${process.execPath}" -e '${leaver}'`);
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0);
  const left = /^(\d+)$/m.exec(said())![1]!;
  const wasGoing = isGoing(left);
  spawnSync("kill", ["-KILL", left]);
  assert.ok(wasGoing, "the run ended first");
  assert.deepEqual(rowsIn(home).map(([, status]) => status), ["passed"]);
});

/** Each row is how the tests exit, what they report, what the run ends as, and what hive test says of it. */
const LEFT_AT_END: [code: number, report: string, status: string, says: RegExp][] = [
  [0, "passed one\\n", "passed", /^(?![\s\S]*The tests that failed)/],
  [1, "failed a test\\n  a.test.ts:1\\n", "failed", /The tests that failed:\n {2}a test\n {4}a\.test\.ts:1\n$/],
];

/** What node runs for a process that only goes on, far longer than any test. */
const GOES_ON = "setTimeout(() => {}, 300000)";

for (const [code, report, status, says] of LEFT_AT_END) {
  test(`when the tests exit with ${code} by themselves, what they left running in a group of its own is stopped, also what lost its parent at once, the run ends as ${status}, and a process that the run didn't start goes on, also with the mark of another run`, async (t) => {
    // Its parent ends at once, before the worker's first look, so the worker knows it only by the run's mark, which comes after a variable of two lines.
    const loser = `const left = require("node:child_process").spawn(process.execPath, ["-e", "${GOES_ON}"], { detached: true, stdio: "ignore", env: { TWO_LINES: "one\\ntwo", ...process.env } }); left.unref(); require("node:fs").writeFileSync(process.env.HOME + "/orphan", String(left.pid))`;
    // Its parent stays 2 seconds, so the worker has seen the process as the run's by then.
    const leaver = 'const left = require("node:child_process").spawn("sleep", ["300"], { detached: true, stdio: "ignore" }); left.unref(); require("node:fs").writeFileSync(process.env.HOME + "/left", String(left.pid)); setTimeout(() => {}, 2000)';
    const { home } = await startDispatcher(t, `"${process.execPath}" -e '${loser}'; "${process.execPath}" -e '${leaver}'; printf "${report}" >> "$HIVE_TESTS_REPORT"; exit ${code}`);
    // No other test file has a run of this name, since they run side by side.
    const other = spawn(process.execPath, ["-e", GOES_ON], { detached: true, stdio: "ignore", env: { ...process.env, HIVE_TEST_RUN_1000000002_0: "1" } });
    other.unref();
    remember(other.pid!);
    t.after(() => spawnSync("kill", ["-KILL", String(other.pid)]));
    const { said, ended } = startTest(t);
    assert.equal(await ended, code, said());
    const left = ["orphan", "left"].map((name) => startedBy(home, name));
    for (const pid of left) assert.match(pid, /^\d+$/);
    remember(...left.map(Number));
    await until("what the tests left has stopped", () => !left.some(isGoing));
    assert.ok(isGoing(other.pid!), "what the run didn't start goes on");
    assert.match(said(), says);
    assert.deepEqual(rowsIn(home).map(([, how]) => how), [status]);
  });
}

/** Each row is where the process is that starts another one once it gets the TERM, and how just starts it. */
const STARTS_AT_TERM: [where: string, just: string][] = [
  ["in the tests' own group", `exec "${process.execPath}" "$HOME/starts.cjs"`],
  ["in a session of its own", `"${process.execPath}" -e 'require("node:child_process").spawn(process.execPath, [process.env.HOME + "/starts.cjs"], { detached: true, stdio: "ignore" })'`],
];

/** Notes each TERM in the file "terms". Half a second after the first, it starts a process in a session of its own, notes that in the file "left", and ends at once. */
const STARTS = `const { spawn } = require("node:child_process");
const { appendFileSync, renameSync, writeFileSync } = require("node:fs");
process.chdir(process.env.HOME);
process.on("SIGTERM", () => appendFileSync("terms", "TERM\\n"));
process.once("SIGTERM", () => setTimeout(() => {
  const left = spawn(process.execPath, ["-e", "${GOES_ON}"], { detached: true, stdio: "ignore" });
  writeFileSync("left.new", String(left.pid));
  renameSync("left.new", "left");
  process.exit();
}, 500));
${GOES_ON};
writeFileSync("waits", "");
`;

for (const [where, just] of STARTS_AT_TERM) {
  test(`when a run is stopped, what a process ${where} starts only once it got the TERM, and leaves in a session of its own, gets a TERM too, and no process gets two`, async (t) => {
    const { home } = await startDispatcher(t, just);
    writeFileSync(path.join(home, "starts.cjs"), STARTS);
    const { process: running, said, ended } = startTest(t);
    await until("it waits for the TERM", () => existsSync(path.join(home, "waits")));
    remember();
    running.kill("SIGTERM");
    assert.equal(await ended, 1, said());
    await until("it has started the other one", () => existsSync(path.join(home, "left")));
    const since = Date.now();
    const left = startedBy(home, "left");
    assert.match(left, /^\d+$/);
    remember(Number(left));
    await until("what it started has stopped", () => !isGoing(left));
    assert.ok(Date.now() - since < 5000, "by a TERM, as the KILL comes only 10 seconds after the first TERM");
    assert.equal(readFileSync(path.join(home, "terms"), "utf8"), "TERM\n");
  });
}

/** Notes its id in the file "keeper", and goes on after a TERM. It starts another process, which it notes in the file "kept", and again one in place of each that ends. */
const KEEPER = `const { spawn } = require("node:child_process");
const { appendFileSync, writeFileSync } = require("node:fs");
process.chdir(process.env.HOME);
process.on("SIGTERM", () => {});
const start = () => {
  const kept = spawn(process.execPath, ["-e", "${GOES_ON}"], { stdio: "ignore" });
  appendFileSync("kept", kept.pid + "\\n");
  kept.on("exit", start);
};
start();
writeFileSync("keeper", String(process.pid));
`;

test("what the tests left that goes on after its TERM gets a KILL, with what it has started since, which gets no TERM while its parent runs", async (t) => {
  const { home } = await startDispatcher(t, `"${process.execPath}" -e 'require("node:child_process").spawn(process.execPath, [process.env.HOME + "/keeper.cjs"], { detached: true, stdio: "ignore" }).unref()'; until [ -s "$HOME/keeper" ]; do sleep 0.05; done`);
  writeFileSync(path.join(home, "keeper.cjs"), KEEPER);
  const { said, ended } = startTest(t);
  await until("it runs", () => existsSync(path.join(home, "keeper")) && startedBy(home, "keeper") !== "");
  const keeper = startedBy(home, "keeper");
  remember(Number(keeper));
  assert.equal(await ended, 0, said());
  await until("it has stopped", () => !isGoing(keeper));
  const kept = startedBy(home, "kept").split("\n");
  remember(...kept.map(Number));
  await until("all that it started has stopped", () => !kept.some(isGoing), 5);
  assert.ok(kept.length > 1, "the first of them got the TERM too, as it ran by then");
  assert.ok(kept.length < 5, `it started ${kept.length}, so what it started got a TERM, and not only the KILL`);
});

/** Each row is how often ps fails once the tests have ended, for how many calls, whether what they left is still stopped, and what hive test says. */
const PS_FAILS: [often: string, calls: number, isStopped: boolean, says: RegExp][] = [
  ["a few times", 5, true, /^(?![\s\S]*ps )/],
  ["each time", 1_000_000, false, /^this Mac: ps can't tell what the tests left running, so some of it may go on\n$/m],
];

for (const [often, calls, isStopped, says] of PS_FAILS) {
  test(`when ps fails ${often} as a run ends, what the tests left ${isStopped ? "is stopped all the same" : "may go on, and hive test says so"}, and the run ends as they did`, async (t) => {
    commands(t, { ps: `calls=$(cat "$HOME/ps-fails" 2> /dev/null)\nif [ "\${calls:-0}" -gt 0 ]; then echo $((calls - 1)) > "$HOME/ps-fails"; echo "ps: no more processes" >&2; exit 1; fi\nPATH="${process.env.PATH}" exec ps "$@"` });
    const leaver = `const left = require("node:child_process").spawn(process.execPath, ["-e", "${GOES_ON}"], { detached: true, stdio: "ignore" }); left.unref(); require("node:fs").writeFileSync(process.env.HOME + "/left", String(left.pid))`;
    const { home } = await startDispatcher(t, `"${process.execPath}" -e '${leaver}'; echo ${calls} > "$HOME/ps-fails"; exit 3`);
    const { said, ended } = startTest(t);
    assert.equal(await ended, 3, said());
    const left = startedBy(home, "left");
    assert.match(left, /^\d+$/);
    remember(Number(left));
    if (isStopped) await until("what the tests left has stopped", () => !isGoing(left));
    else assert.ok(isGoing(left));
    assert.match(said(), says);
  });
}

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
