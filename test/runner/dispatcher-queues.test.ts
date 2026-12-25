// Starts hive: dispatcher, worker, test
// The runs that the dispatcher's queues hand out: how a run goes and is kept, in
// which order runs go, and what a run leaves behind for the next one.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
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

/** Puts a ps first on the PATH that does `first` in the home folder, and then what the real one does. */
const putPs = (t: TestContext, first: string) => commands(t, { ps: `cd "$HOME"\n${first}\nPATH="${process.env.PATH}" exec ps "$@"` });

/** What a call of ps has, in a pattern of sh, when worker.sh looks with it for the mark of the run, as it does first in each look at the end of a run, and when it looks for the parent and the group of each process. */
const FOR_MARK = '*"-o lstart= -o args="*';
const FOR_PARENTS = '*"-o ppid= -o pgid= -o stat="*';

/** What a ps does that fails. */
const FAILS = 'echo "ps: it failed" >&2; exit 1';

const IN_GROUP = `exec "${process.execPath}" "$HOME/starts.cjs"`;

/** Each row is where the process is that starts another one once it gets the TERM, how just starts it, and whether it leaves the tests' own group then. Node can't do that by itself, so ps says so of it. */
const STARTS_AT_TERM: [where: string, just: string, leaves: boolean][] = [
  ["in the tests' own group", IN_GROUP, false],
  ["in the tests' own group, which it then leaves for one of its own,", IN_GROUP, true],
  ["in a session of its own", `"${process.execPath}" -e 'require("node:child_process").spawn(process.execPath, [process.env.HOME + "/starts.cjs"], { detached: true, stdio: "ignore" })'`, false],
];

/** Notes itself in the file "waits" once it waits for a TERM, and each TERM in the file "terms". Half a second after the first, it starts LATE in a session of its own, and ends once that waits for a TERM. */
const STARTS = `const { spawn } = require("node:child_process");
const { appendFileSync, existsSync, writeFileSync } = require("node:fs");
process.chdir(process.env.HOME);
process.on("SIGTERM", () => appendFileSync("terms", "the first\\n"));
process.once("SIGTERM", () => setTimeout(() => {
  spawn(process.execPath, ["late.cjs"], { detached: true, stdio: "ignore" });
  setInterval(() => existsSync("left") && process.exit(), 20);
}, 500));
${GOES_ON};
writeFileSync("waits", String(process.pid));
`;

/** Notes itself in the file "left" and each TERM in the file "terms", and takes a second to end after the first, as one that cleans up does. */
const LATE = `const { appendFileSync, renameSync, writeFileSync } = require("node:fs");
process.on("SIGTERM", () => appendFileSync("terms", "the late one\\n"));
process.once("SIGTERM", () => setTimeout(() => process.exit(), 1000));
${GOES_ON};
writeFileSync("left.new", String(process.pid));
renameSync("left.new", "left");
`;

for (const [where, just, leaves] of STARTS_AT_TERM) {
  test(`when a run is stopped, what a process ${where} starts only once it got the TERM, and leaves in a session of its own, gets a TERM too, and no process gets two`, async (t) => {
    if (leaves) putPs(t, `case "$*" in ${FOR_PARENTS}) [ ! -e terms ] || { PATH="${process.env.PATH}" ps "$@" | awk -v pid="$(cat waits)" '$1 == pid { $3 = pid } 1'; exit; } ;; esac`);
    const { home } = await startDispatcher(t, just);
    writeFileSync(path.join(home, "starts.cjs"), STARTS);
    writeFileSync(path.join(home, "late.cjs"), LATE);
    const { process: running, said, ended } = startTest(t);
    await until("it waits for the TERM", () => existsSync(path.join(home, "waits")));
    remember();
    running.kill("SIGTERM");
    assert.equal(await ended, 1, said());
    await until("it has started the other one", () => existsSync(path.join(home, "left")));
    const left = startedBy(home, "left");
    assert.match(left, /^\d+$/);
    remember(Number(left));
    await until("what it started has stopped", () => !isGoing(left));
    assert.equal(readFileSync(path.join(home, "terms"), "utf8"), "the first\nthe late one\n");
  });
}

/** Notes its id in the file "keeper", and goes on after a TERM, of which it notes the time in the file "termed". It starts another process, which it notes in the file "kept", and again one in place of each that ends. */
const KEEPER = `const { spawn } = require("node:child_process");
const { appendFileSync, writeFileSync } = require("node:fs");
process.chdir(process.env.HOME);
process.on("SIGTERM", () => {});
process.once("SIGTERM", () => writeFileSync("termed", String(Date.now())));
const start = () => {
  const kept = spawn(process.execPath, ["-e", "${GOES_ON}"], { stdio: "ignore" });
  appendFileSync("kept", kept.pid + "\\n");
  kept.on("exit", start);
};
start();
writeFileSync("keeper", String(process.pid));
`;

/**
 * A ps for the end of a run that has a KEEPER. The first look takes 6 seconds.
 * One that begins 8 seconds or more after the TERM lasts until the KILL is due.
 * The two looks after that one fail, the second only after 6 seconds, which is
 * longer than the worker goes on after a KILL.
 */
const SLOW_AND_FAILS = `case "$*" in
  ${FOR_MARK})
    rm -f failing
    if [ ! -e slowed ]; then
      : > slowed
      sleep 6
    elif [ ! -e due ]; then
      if [ -s termed ] && [ $(($(date +%s) - $(cat termed) / 1000)) -ge 9 ]; then : > due; sleep 4; fi
    elif [ ! -e failed ]; then
      : > failing
      if [ -e failed-once ]; then : > failed; sleep 6; else : > failed-once; fi
      ${FAILS}
    fi ;;
  ${FOR_PARENTS}) [ ! -e failing ] || { ${FAILS}; } ;;
esac`;

/**
 * A ps for the end of a run that has a KEEPER, which fails from the TERM until
 * 14 seconds or more after it, so also for a while once the KILL is due. In the
 * first 8 of those it fails at once, so that far more than 20 looks do. After
 * that, a look takes about a second, so that far fewer than 20 do from when the
 * KILL is due.
 */
const FAILS_FROM_TERM = `case "$*" in ${FOR_MARK} | ${FOR_PARENTS})
  if [ -s termed ]; then
    since=$(($(date +%s) - $(cat termed) / 1000))
    if [ "$since" -lt 15 ]; then
      : > failed
      [ "$since" -lt 8 ] || sleep 0.3
      ${FAILS}
    fi
  fi ;;
esac`;

/** A ps for the end of a run that has a KEEPER, which fails at the look after the first KILL, and only after 6 seconds, which is longer than the worker goes on after a KILL. */
const FAILS_AFTER_KILL = `case "$*" in
  ${FOR_MARK})
    rm -f failing
    if [ -e killed ] && [ ! -e failed ]; then
      : > failed
      : > failing
      sleep 6
      ${FAILS}
    fi ;;
  ${FOR_PARENTS}) [ ! -e failing ] || { ${FAILS}; } ;;
esac`;

/**
 * A ps for the end of a run that has a KEEPER, with NOTES_KILL. In the look after
 * the first KILL, it first says again what ran before that, as when a big process
 * is still ending. Then the rest of that look takes 6 seconds, which is longer
 * than the worker goes on after a KILL.
 */
const SLOW_AFTER_KILL = `case "$*" in ${FOR_PARENTS})
  if [ ! -e killed ]; then
    PATH="${process.env.PATH}" ps "$@" > ran
    cat ran
    exit
  elif [ ! -e said-again ]; then
    : > said-again
    cat ran
    exit
  elif [ ! -e failed ]; then
    : > failed
    sleep 6
  fi ;;
esac`;

/** A kill for the worker's bash, which makes the file "killed" just before the first KILL goes to a KEEPER. */
const NOTES_KILL = `kill() {
  local IFS=" "
  if [ "$1" = -KILL ] && [ -s "$HOME/keeper" ] && [[ " $* " = *" $(cat "$HOME/keeper") "* ]]; then : > "$HOME/killed"; fi
  builtin kill "$@"
}
`;

/** A kill for the worker's bash, which has a KEEPER start another process just before the first KILL goes to that one, so after the look that the KILL goes by. */
const STARTS_BEFORE_KILL = `kill() {
  local kept tries IFS=" "
  if [ "$1" = -KILL ] && [ ! -e "$HOME/killed" ] && [ -s "$HOME/keeper" ] && [[ " $* " = *" $(cat "$HOME/keeper") "* ]]; then
    kept=$(wc -l < "$HOME/kept")
    builtin kill -KILL "$(tail -n 1 "$HOME/kept")"
    for tries in {1..200}; do
      [ "$(wc -l < "$HOME/kept")" = "$kept" ] || break
      sleep 0.05
    done
    : > "$HOME/killed"
  fi
  builtin kill "$@"
}
`;

/** Has the worker's bash read that script before its own, such as for a kill of the test's. */
function putInBash(t: TestContext, home: string, script: string): void {
  writeFileSync(path.join(home, "before.sh"), script);
  setEnv(t, "BASH_ENV", path.join(home, "before.sh"));
}

/** Starts a process that the tests leave at once, in a session of its own, from the script of that name in the home folder. */
const leaves = (script: string) => `"${process.execPath}" -e 'require("node:child_process").spawn(process.execPath, [process.env.HOME + "/${script}"], { detached: true, stdio: "ignore" }).unref()'`;

/** Each row is what goes wrong before the worker has seen all that the tests left end by its KILL, the ps that does it, which makes the file "failed" then, and a kill for the worker's bash, which makes the file "killed". */
const GETS_KILL: [when: string, ps: string, kill: string][] = [
  ["the look before the TERM took long, and ps fails twice as the KILL is due", SLOW_AND_FAILS, ""],
  ["ps has failed at more than 20 looks before the KILL is due, and still fails then", FAILS_FROM_TERM, ""],
  ["one of them starts another just before its KILL, and ps then fails for longer than the worker goes on after a KILL", FAILS_AFTER_KILL, STARTS_BEFORE_KILL],
  ["the look right after the KILL still finds it, and then takes longer than the worker goes on after a KILL", SLOW_AFTER_KILL, NOTES_KILL],
];

for (const [when, ps, kill] of GETS_KILL) {
  test(`what the tests left that goes on after its TERM gets a KILL 10 seconds after that, with what it has started since, which gets no TERM while its parent runs, also when ${when}`, async (t) => {
    putPs(t, ps);
    const home = ownHome(t, `${leaves("keeper.cjs")}; until [ -s "$HOME/keeper" ]; do sleep 0.05; done`);
    putInBash(t, home, kill);
    await dispatcherIn(home);
    writeFileSync(path.join(home, "keeper.cjs"), KEEPER);
    const { said, ended } = startTest(t);
    await until("it runs", () => existsSync(path.join(home, "keeper")) && startedBy(home, "keeper") !== "");
    const keeper = startedBy(home, "keeper");
    remember(Number(keeper));
    assert.equal(await ended, 0, said());
    const kept = startedBy(home, "kept").split("\n");
    remember(...kept.map(Number));
    await until("it has stopped", () => !isGoing(keeper), 5);
    await until("all that it started has stopped", () => !kept.some(isGoing), 5);
    assert.equal(butTurns(said()), "");
    assert.ok(existsSync(path.join(home, "failed")), "ps did what this row is about");
    assert.equal(existsSync(path.join(home, "killed")), kill !== "", "the kill of this row had its KILL");
    assert.ok(existsSync(path.join(home, "termed")), "it got a TERM first");
    // It would be 5 seconds if they counted from before a slow look. A busy machine may note the TERM late.
    const had = Date.now() - Number(startedBy(home, "termed"));
    assert.ok(had > 7000, `it had ${had} milliseconds after its TERM`);
    assert.ok(kept.length > 1, "the first of them got the TERM too, as it ran by then");
    assert.ok(kept.length < 5, `it started ${kept.length}, so what it started got a TERM, and not only the KILL`);
  });
}

/** Notes itself in the file "left" of the folder that it is given, and each TERM in the file "terms" there, with which it ends. */
const SERVER = `const { appendFileSync, writeFileSync } = require("node:fs");
process.chdir(process.argv[2]);
process.on("SIGTERM", () => {
  appendFileSync("terms", "TERM\\n");
  process.exit();
});
${GOES_ON};
writeFileSync("left", String(process.pid));
`;

/** How just starts SERVER, by how the worker can know that one once its parent has ended: only by the run's mark, since the parent ends at once, or only since it saw the parent, which stays until there is a file "go", as the environment is made from nothing. */
const KNOWN_BY = {
  mark: 'require("node:child_process").spawn(process.execPath, ["server.cjs", process.cwd()], { detached: true, stdio: "ignore" }).unref()',
  parent: 'require("node:child_process").spawn(process.execPath, ["server.cjs", process.cwd()], { detached: true, stdio: "ignore", env: {} }); setInterval(() => require("node:fs").existsSync("go") && process.exit(), 20)',
};

const CANT_TELL = "this Mac: ps can't tell what the tests left running, so some of it may go on\n";

/**
 * Each row is when ps fails, how the worker can know what the tests left, and
 * what hive test says, which is nothing when that is stopped. As a run ends,
 * each look calls ps up to three times: for the run's mark, for the children of
 * what is known, and for which of all those are outside the tests' own group.
 * `calls` has the numbers of those that fail, or "each", or "before" for one call while the tests still run.
 */
const PS_FAILS: [when: string, calls: string, by: keyof typeof KNOWN_BY, says: string][] = [
  ["once while the tests run, after the parent of what they left has ended", "before", "parent", ""],
  ["at the first 20 looks as a run ends, after which the tests' own group gets its TERM anyway", Array.from({ length: 60 }, (_, i) => i + 1).join(" "), "parent", ""],
  ["only as the worker first looks for the run's mark", "1", "mark", ""],
  ["only as the worker first looks for the children of what it knows", "2", "parent", ""],
  ["only as the worker first looks what is outside the tests' own group", "3", "parent", ""],
  ["each time as a run ends, and the worker knows of nothing that they left", "each", "mark", CANT_TELL],
  ["each time as a run ends, and the worker has seen what they left", "each", "parent", CANT_TELL],
];

/** What the worker noted at its last look at the one run in that home folder: the processes, and a sign of when that was. */
function notedIn(home: string): { processes: string; at: string } {
  const books = path.join(home, ".hive/test-runs");
  const file = path.join(books, readdirSync(books)[0]!, "ours");
  if (!existsSync(file)) return { processes: "", at: "" };
  const { ino, mtimeMs } = statSync(file);
  return { processes: readFileSync(file, "utf8"), at: `${ino} ${mtimeMs}` };
}

for (const [when, calls, by, says] of PS_FAILS) {
  test(`when ps fails ${when}, what the tests left ${says === "" ? "gets its TERM all the same" : "may go on, and hive test says so"}, and the run ends as they did`, async (t) => {
    putPs(t, `case "$*" in
  ${FOR_MARK}) [ -e calls ] || echo 0 > calls ;;
  ${FOR_PARENTS}) [ ! -e before ] || { rm before; ${FAILS}; } ;;
  *) PATH="${process.env.PATH}" exec ps "$@" ;;
esac
if [ -e calls ]; then
  call=$(($(cat calls) + 1))
  echo $call > calls
  case " ${calls} " in " each " | *" $call "*) ${FAILS} ;; esac
fi`);
    const { home } = await startDispatcher(t, `cd "$HOME"; "${process.execPath}" -e '${KNOWN_BY[by]}'; : > parted; until [ -e end ]; do sleep 0.05; done; exit 3`);
    const make = (name: string) => writeFileSync(path.join(home, name), "");
    const has = (name: string) => existsSync(path.join(home, name));
    writeFileSync(path.join(home, "server.cjs"), SERVER);
    const { said, ended } = startTest(t);
    await until("the tests have started it", () => has("left") && startedBy(home, "left") !== "");
    const left = startedBy(home, "left");
    remember(Number(left));
    if (by === "parent") await until("the worker has seen it", () => new RegExp(`^${left} `, "m").test(notedIn(home).processes));
    make("go");
    await until("its parent has ended", () => has("parted"));
    if (calls === "before") {
      make("before");
      await until("ps has failed", () => !has("before"));
      const { at } = notedIn(home);
      await until("the worker has noted what it knows after that", () => notedIn(home).at !== at);
    }
    make("end");
    assert.equal(await ended, 3, said());
    if (says === "") await until("what the tests left has stopped", () => !isGoing(left));
    else assert.ok(isGoing(left));
    assert.equal(has("terms") ? readFileSync(path.join(home, "terms"), "utf8") : "", says === "" ? "TERM\n" : "");
    assert.equal(butTurns(said()), says);
  });
}

/** Notes its id in the file "keeper", and goes on after a TERM. With a file "next", which it takes away, it starts another of itself in a session of its own, and only goes on. The other gets the variables in the file "marks" too, when there is one. */
const NEXT = `const { spawn } = require("node:child_process");
const { existsSync, readFileSync, renameSync, rmSync, writeFileSync } = require("node:fs");
process.chdir(process.env.HOME);
process.on("SIGTERM", () => {});
const marks = existsSync("marks") ? JSON.parse(readFileSync("marks", "utf8")) : {};
writeFileSync("keeper.new", String(process.pid));
renameSync("keeper.new", "keeper");
const waits = setInterval(() => {
  try {
    rmSync("next");
  } catch {
    return;
  }
  clearInterval(waits);
  spawn(process.execPath, [__filename], { detached: true, stdio: "ignore", env: { ...process.env, ...marks } });
  ${GOES_ON};
}, 10);
`;

/** What sh does to put the id of the last NEXT in "id", and to have that one start another of itself and wait until the other has noted its id. */
const STARTS_NEXT = `id=$(cat "$HOME/keeper")
: > "$HOME/next"
tries=0
until [ "$(cat "$HOME/keeper")" != "$id" ] || [ "$tries" = 200 ]; do
  tries=$((tries + 1))
  /bin/sleep 0.05
done`;

/** Notes its id in the file "keeper", and goes on after a TERM. Two seconds after there is a file "killed", it starts a process that only goes on, in a session of its own, and adds its id there. Until it has done that, there is a file "starting". */
const STARTS_ONE = `const { spawn } = require("node:child_process");
const { appendFileSync, existsSync, rmSync, writeFileSync } = require("node:fs");
process.chdir(process.env.HOME);
process.on("SIGTERM", () => {});
writeFileSync("starting", "");
appendFileSync("keeper", process.pid + "\\n");
${GOES_ON};
const waits = setInterval(() => {
  if (!existsSync("killed")) return;
  clearInterval(waits);
  setTimeout(() => {
    const second = spawn(process.execPath, ["-e", "${GOES_ON}"], { detached: true, stdio: "ignore" });
    appendFileSync("keeper", second.pid + "\\n");
    rmSync("starting");
  }, 2000);
}, 10);
`;

/**
 * A kill for the worker's bash that sends nothing to the processes in the file
 * "keeper", as if they were another user's, which the tests can't start. It makes
 * the file "killed" at the first KILL that would go to one. So that no row goes by
 * how fast the machine is, each KILL after that waits until STARTS_ONE has noted
 * the one that it starts, and one that goes to what a KEEPER started last lasts
 * until that has started the next. When the real kill fails, this returns 1, and not
 * with a return that has no number: the worker's finish is a trap, in which that one
 * gives what the script was to exit with in bash 5.2. After tests that passed, that
 * is 0, by which finish would take a group that has gone for one that is there.
 */
const SPARES = `kill() {
  local one last tries IFS=" "
  local -a to=()
  if [ "$1" = -KILL ] && [ -e "$HOME/killed" ]; then
    for tries in {1..200}; do
      [ -e "$HOME/starting" ] || break
      sleep 0.05
    done
  fi
  for one in "$@"; do
    if ! grep -qxF -e "$one" "$HOME/keeper"; then to+=("$one"); elif [ "$1" = -KILL ]; then : > "$HOME/killed"; fi
  done
  last=$(tail -n 1 "$HOME/kept" 2> /dev/null)
  builtin kill "\${to[@]}" || return 1
  if [ "$1" = -KILL ] && [ -n "$last" ] && [[ " \${to[*]} " = *" $last "* ]]; then
    for tries in {1..200}; do
      [ "$(tail -n 1 "$HOME/kept")" = "$last" ] || break
      sleep 0.05
    done
  fi
}
`;

/** A kill for the worker's bash that has NEXT start another of itself just before each KILL of its own, so after the look that the KILL goes by. */
const OUTRUNS = `kill() {
  local id tries IFS=" "
  if [ "$1" = -KILL ] && [ -s "$HOME/keeper" ] && [[ " $* " = *" $(cat "$HOME/keeper") "* ]]; then
    ${STARTS_NEXT}
  fi
  builtin kill "$@"
}
`;

const CANT_BE_STOPPED = "this Mac: what the tests left running can't be stopped, which is process";
const STARTS_MORE = "this Mac: what the tests left running still starts new processes, so some of it may go on";

/** Each row is which process that the tests left goes on, its script, which notes the id in the file "keeper", with those of others that go on, a kill for the worker's bash, and what hive test then says. ID stands there for each of the ids in that file, and N for one or more that aren't. */
const CANT_STOP: [which: string, script: string, kill: string, says: string][] = [
  ["that can't be stopped, such as one of another user,", `require("node:fs").writeFileSync(process.env.HOME + "/keeper", String(process.pid)); ${GOES_ON}`, SPARES, `${CANT_BE_STOPPED} ID\n`],
  ["that can't be stopped, with another that it starts 2 seconds after its KILL and that can't be either,", STARTS_ONE, SPARES, `${CANT_BE_STOPPED} ID ID\n`],
  ["that can't be stopped, and starts another in place of each that is,", KEEPER, SPARES, `${CANT_BE_STOPPED} ID\n${STARTS_MORE}, last seen as process N\n`],
  ["that starts another each time before it is stopped", NEXT, OUTRUNS, `${STARTS_MORE}, last seen as process N\n`],
];

for (const [which, script, kill, says] of CANT_STOP) {
  test(`a process that the tests left ${which} goes on, and hive test says so with the cause`, async (t) => {
    const home = ownHome(t, `${leaves("keeper.cjs")}; until [ -s "$HOME/keeper" ]; do sleep 0.05; done; exit 3`);
    writeFileSync(path.join(home, "keeper.cjs"), script);
    putInBash(t, home, kill);
    await dispatcherIn(home);
    const { said, ended } = startTest(t);
    assert.equal(await ended, 3, said());
    const keepers = startedBy(home, "keeper").split("\n");
    for (const keeper of keepers) assert.match(keeper, /^\d+$/);
    remember(...keepers.map(Number));
    assert.ok(keepers.every(isGoing));
    const named: string[] = [];
    const without = butTurns(said())
      .replace(/\b\d+\b/g, (id) => (keepers.includes(id) ? (named.push(id), "ID") : "N"))
      .replace(/N( N)+/g, "N"); // On a busy machine, the one before may still be ending.
    assert.equal(without, says, said());
    if (says.includes("ID")) assert.deepEqual(named.sort(), keepers.sort());
  });
}

/**
 * A ps for the end of a run that has a NEXT. In each look of the worker whose
 * number is in `ends`, the last NEXT starts another of itself and ends, once the
 * worker has looked for the run's mark and before it looks for the children of what
 * it knows. So that look can't find the other. After each look whose number is in
 * `jumps`, the clock of JUMPS jumps. Both are patterns of sh.
 */
const endsInLook = (ends: string, jumps: string) => `case "$*" in
  ${FOR_MARK})
    look=$(($(cat look 2> /dev/null || echo 0) + 1))
    echo "$look" > look
    case $look in ${ends}) : > ending ;; esac
    case $look in ${jumps}) : > jump ;; esac ;;
  ${FOR_PARENTS})
    if [ -e ending ]; then
      rm ending
      ${STARTS_NEXT}
      kill -KILL "$id"
      while kill -0 "$id"; do sleep 0.05; done 2> /dev/null
      echo "$id" >> ended
    fi ;;
esac`;

/**
 * A sleep for the worker's bash, after which the seconds that this counts are as
 * many as before, but 60 more when there is a file "jump", as when the machine was
 * asleep. That is far longer than each time that the worker waits for as a run
 * ends, and without a jump none of those passes, also when the machine stalls. It
 * names the real sleep by its path, since with "command" the worker's counter
 * ended after its first one on a Mac.
 */
const JUMPS = `sleep() {
  clock=\${clock:-$SECONDS}
  /bin/sleep "$@"
  [ ! -e "$HOME/jump" ] || { rm "$HOME/jump"; clock=$((clock + 60)); }
  SECONDS=$clock
}
`;

/** A kill for the worker's bash that sends no signal to the tests' own group, as if all in it were another user's. The first KILL that goes to a NEXT by its own id comes only once that has started another of itself. */
const SPARES_GROUP = `kill() {
  local one id tries IFS=" "
  local -a to=()
  for one in "$@"; do
    [ "$1" != -0 ] && [ "$one" = "-\${job-}" ] || to+=("$one")
  done
  if [ "$1" = -KILL ] && [ ! -e "$HOME/killed" ] && [ -s "$HOME/keeper" ] && [[ " \${to[*]} " = *" $(cat "$HOME/keeper") "* ]]; then
    : > "$HOME/killed"
    ${STARTS_NEXT}
  fi
  builtin kill "\${to[@]}"
}
`;

/** How just starts a NEXT, with those options of spawn. Its parent stays until there is a file "go", and notes the run's mark in the file "marks". */
const startsNext = (options: string) => `cd "$HOME"; "${process.execPath}" -e 'const { existsSync, writeFileSync } = require("node:fs"); writeFileSync("marks", JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith("HIVE_TEST_RUN_"))))); require("node:child_process").spawn(process.execPath, ["keeper.cjs"], { stdio: "ignore", ${options} }); setInterval(() => existsSync("go") && process.exit(), 20)'`;

/**
 * Each row is which process starts another and ends in the middle of a look, how
 * just starts it, in which looks that is, after which looks the clock jumps, and
 * what hive test says. The first look sends the TERM. With a jump after it, the
 * second sends the KILL, and with one after that, the third comes later than what a
 * KILL reaches has to end. STUCK stands for the id in the file "stuck".
 */
const ENDS_IN_LOOK: [which: string, just: string, ends: string, jumps: string, says: string][] = [
  ["which the worker knows only by its parent,", startsNext("detached: true, env: { HOME: process.env.HOME }"), "1", "2", ""],
  ["in their own group, which its KILL hasn't stopped,", startsNext("detached: false"), "3", "1 | 2", ""],
  ["beside one in their own group that can't be stopped", `sleep 300 < /dev/null > /dev/null 2>&1 & echo $! > "$HOME/stuck"; ${startsNext("detached: true")}`, "3", "1 | 2", `${CANT_BE_STOPPED} STUCK\n`],
  ["which the worker knows only by the run's mark,", startsNext("detached: true"), "3 | 4 | 5", "1 | 2 | 4", `${STARTS_MORE}\n`],
];

for (const [which, just, ends, jumps, says] of ENDS_IN_LOOK) {
  const goesOn = says.startsWith(STARTS_MORE);
  test(`when a process that the tests left ${which} starts another and ends in the middle of ${goesOn ? "each look" : "a look"} of the worker, the other ${goesOn ? "goes on, and hive test says that it may" : "is stopped too"}`, async (t) => {
    putPs(t, endsInLook(ends, jumps));
    const home = ownHome(t, `${just}; exit 3`);
    writeFileSync(path.join(home, "keeper.cjs"), NEXT);
    putInBash(t, home, SPARES_GROUP + JUMPS);
    await dispatcherIn(home);
    const { said, ended } = startTest(t);
    await until("it runs", () => existsSync(path.join(home, "keeper")));
    const keeper = startedBy(home, "keeper");
    await until("the worker has seen it", () => new RegExp(`^${keeper} `, "m").test(notedIn(home).processes));
    writeFileSync(path.join(home, "go"), "");
    assert.equal(await ended, 3, said());
    const [last, stuck] = [startedBy(home, "keeper"), says.includes("STUCK") ? startedBy(home, "stuck") : ""];
    remember(...[last, stuck].filter((id) => id !== "").map(Number));
    assert.equal(startedBy(home, "ended").split("\n").length, ends.split("|").length, "one ended in the middle of each of those looks");
    if (goesOn) assert.ok(isGoing(last));
    else await until("the other has stopped", () => !isGoing(last), 5);
    assert.equal(butTurns(said()), says.replace("STUCK", stuck));
  });
}

test("tests that exit with 255, with which the worker's script says that it couldn't run them, have failed, and run only once", async (t) => {
  const { home } = await startDispatcher(t, 'echo run >> "$HOME/runs"; exit 255');
  const { status, stdout, stderr } = hiveTest(repoWithFile(t).checkout);
  assert.deepEqual([status, stdout, butTurns(stderr)], [1, "", ""]);
  assert.equal(readFileSync(path.join(home, "runs"), "utf8"), "run\n");
  assert.deepEqual(rowsIn(home).map(([, how]) => how), ["failed"]);
});

/**
 * Goes on in the folder that its script is in, as what the tests of the run of that
 * name left. It notes its id in the file "waits-<run>" once it waits for a TERM, and
 * each TERM in the file "terms-<run>". With the name of a run after that, it ends at
 * its TERM once there is that file of the other run too, which can be its own. With
 * none, it goes on, and starts another of itself then, as of the run "<run>-late".
 * While one of the folders that come last isn't there, it notes that in "outlived".
 */
const LEFT_BY = `const { spawn } = require("node:child_process");
const { appendFileSync, existsSync, renameSync, writeFileSync } = require("node:fs");
const [, , run, other, ...folders] = process.argv;
process.chdir(__dirname);
const look = () => folders.forEach((folder) => existsSync(folder) || appendFileSync("outlived", run + " " + folder + "\\n"));
setInterval(look, 20);
process.on("SIGTERM", () => {
  look();
  appendFileSync("terms-" + run, "TERM\\n");
  if (other !== "") setInterval(() => existsSync("terms-" + other) && process.exit(), 20);
  else spawn(process.execPath, [__filename, run + "-late", "", ...folders], { detached: true, stdio: "ignore" });
});
${GOES_ON};
writeFileSync("new-" + run, String(process.pid));
renameSync("new-" + run, "waits-" + run);
`;

/** Starts a LEFT_BY with the mark of that run, and waits until it waits for a TERM. */
async function leftBy(home: string, run: string, other = "", folders: string[] = []): Promise<ChildProcess> {
  const script = path.join(home, "left-by.cjs");
  writeFileSync(script, LEFT_BY);
  const mark = `HIVE_TEST_RUN_${run.replace("-", "_")}`;
  const left = spawn(process.execPath, [script, run, other, ...folders], { detached: true, stdio: "ignore", env: { ...process.env, [mark]: "1" } });
  await until(`what ${run} left waits for a TERM`, () => existsSync(path.join(home, `waits-${run}`)));
  return left;
}

/** The TERMs that the LEFT_BY of that run has had. */
const termsOf = (home: string, run: string) => (existsSync(path.join(home, `terms-${run}`)) ? readFileSync(path.join(home, `terms-${run}`), "utf8") : "");

/** How it ended, by its exit code or the signal that ended it, or null while it goes on. */
const howEnded = ({ exitCode, signalCode }: ChildProcess) => exitCode ?? signalCode;

/** The name of the nth of the earlier runs of a test, which come before all real ones. No other test file has runs of these names, and no other run of this file at the same time, since each would stop the other's processes. */
const earlier = (n: number) => `100000000${n}-${process.pid}`;

/** The folder in which hive keeps what it notes of that run. */
const bookOf = (home: string, run: string) => path.join(home, ".hive/test-runs", run);

/** The folder of that run's tests. */
const testsOf = (home: string, run: string) => path.join(home, "hive-tests", run);

/** Makes the folders of a run whose script has gone, and gives them back. By the holder that it has when none is given, another process has the script's id by now. */
function cutOffIn(home: string, run: string, holder = "1 at some other time\n"): string[] {
  const folders = [bookOf(home, run), testsOf(home, run)];
  for (const folder of folders) mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(bookOf(home, run), "holder"), holder);
  return folders;
}

/** Makes the folder of a run that goes on for as long as the test does. */
function goesOnIn(home: string, run: string, hold = holdIn): void {
  mkdirSync(bookOf(home, run), { recursive: true });
  hold(bookOf(home, run));
}

/** Removes that folder, as the run does as it ends. */
const endsIn = (home: string, run: string) => rmSync(bookOf(home, run), { recursive: true });

const WAITS_FOR_ONE = "this Mac: waiting for the test runs ahead of this one: 1\n";

test("a worker's run waits for an earlier one that still goes on in its folder, as after a worker that was killed, and those that were cut off there are cleared away, once all that has their marks was stopped together", async (t) => {
  const { home, said: says } = await startDispatcher(t, "echo ran");
  await until("the worker has looked", () => says().includes("this Mac: takes runs.\n"));
  const [one, two, goesOn] = [earlier(1), earlier(2), earlier(3)];
  const folders = [one, two].flatMap((run) => cutOffIn(home, run));
  goesOnIn(home, goesOn);
  const ends = await leftBy(home, one, two, folders);
  const needsKill = await leftBy(home, two, "", folders);
  const ofAhead = await leftBy(home, goesOn);

  const { said, ended } = startTest(t);
  await until("the second has started another at its TERM", () => existsSync(path.join(home, `waits-${two}-late`)), 30);
  const late = startedBy(home, `waits-${two}-late`);
  remember(Number(late));
  await until("it waits there", () => butTurns(said()) === WAITS_FOR_ONE, 40); // Two of them get their KILL only 10 seconds after the TERM.
  assert.deepEqual(folders.filter((folder) => existsSync(folder)), [], "the folders of their tests go too");
  await until("what they left has stopped", () => howEnded(ends) !== null && howEnded(needsKill) !== null && !isGoing(late), 5);
  assert.deepEqual([howEnded(ends), howEnded(needsKill)], [0, "SIGKILL"], "the first ended by itself, since the second had its TERM meanwhile");
  assert.deepEqual([one, two, `${two}-late`].map((run) => termsOf(home, run)), ["TERM\n", "TERM\n", ""], "what started after the TERM got only the KILL");
  assert.ok(!existsSync(path.join(home, "outlived")), "no folder went before all of it had stopped");

  endsIn(home, goesOn);
  assert.equal(await ended, 0);
  assert.equal(butTurns(said()), `${WAITS_FOR_ONE}ran\n`);
  assert.deepEqual([howEnded(ofAhead), termsOf(home, goesOn)], [null, ""], "what the run that went on has started goes on");
});

test("what the tests of a run go on with once its script was killed outright is stopped by the next run, before that removes the run's folders", async (t) => {
  const { home } = await startDispatcher(t, `[ ! -e "$HOME/again" ] || { echo ran; exit 0; }; exec "${process.execPath}" "$HOME/left-by.cjs" killed killed "$PWD"`);
  writeFileSync(path.join(home, "left-by.cjs"), LEFT_BY);
  const killed = startTest(t);
  await until("its tests go on", () => existsSync(path.join(home, "waits-killed")), 30);
  const left = startedBy(home, "waits-killed");
  const run = readdirSync(path.join(home, ".hive/test-runs"))[0]!;
  const folders = [bookOf(home, run), testsOf(home, run)];
  remember();
  process.kill(Number(readFileSync(path.join(bookOf(home, run), "holder"), "utf8").split(" ")[0]), "SIGKILL");
  assert.equal(await killed.ended, 1, killed.said());
  assert.ok(isGoing(left), "it goes on");
  assert.deepEqual(folders.filter((folder) => !existsSync(folder)), [], "the run has removed none of its folders");

  writeFileSync(path.join(home, "again"), "");
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0, said());
  assert.equal(butTurns(said()), "ran\n");
  await until("it has stopped", () => !isGoing(left), 5);
  assert.equal(termsOf(home, "killed"), "TERM\n");
  assert.deepEqual(folders.filter((folder) => existsSync(folder)), []);
  assert.ok(!existsSync(path.join(home, "outlived")), "the folder of its tests was there until then");
});

/** What hive test says while ps can't tell whether so many earlier runs go on. */
const cantTellRuns = (count: number) => `this Mac: waiting for the test runs ahead of this one, since ps can't tell whether they go on: ${count}\n`;

/** A ps that does that at the first look at the earlier runs. It makes the file "looked" then, and "looked-again" at each later one. */
const atFirstLook = (does: string) => `if [ "$*" = "-A -o pid= -o lstart=" ]; then
  if [ -e looked ]; then
    : > looked-again
  else
    : > looked
    ${does}
  fi
fi`;

/** What a ps does that is cut short at a look at the earlier runs, before it has told of any process of a test. */
const CUT_SHORT = 'echo "1 Thu Jan  1 00:00:00 2026"; exit 1';

/** A ps that does that at each look for the marks of the runs of CUT_OFF, until those are cleared away. */
const atMarks = (does: string) => `case "$*" in ${FOR_MARK}) if [ -e ".hive/test-runs/${earlier(1)}" ]; then
  ${does}
fi ;; esac`;

/** A ps that fails partway through what it prints at the first three looks for those marks. At the third, it has told of what the first run left, and not of what the second did, and makes the file "told". */
const PARTWAY = atMarks(`if [ ! -e partly ]; then
    echo look >> looks
    echo "1 Thu Jan  1 00:00:00 2026 init"
    if [ "$(grep -c . looks)" = 3 ]; then
      PATH="${process.env.PATH}" ps "$@" | awk '/left-by[.]cjs ${earlier(1)} / { print; exit }' > partly
      cat partly
      [ ! -s partly ] || : > told
    fi
    exit 1
  fi`);

/** A ps that fails at each look from the TERM on, at more than 20 of them, until both runs' LEFT_BY have started another. Then it has the KILL be due, with JUMPS, and makes the file "failed". */
const FAILS_UNTIL_KILL = atMarks(`if [ -e "terms-${earlier(1)}" ] && [ ! -e failed ]; then
    echo look >> looks
    if [ "$(grep -c . looks)" -ge 25 ] && [ -e "waits-${earlier(1)}-late" ] && [ -e "waits-${earlier(2)}-late" ]; then
      : > failed
      : > jump
    fi
    ${FAILS}
  fi`);

/** How it goes as a worker stops what two runs that were cut off have left. */
interface CutOff {
  /** What becomes of that. */
  what: string;
  /** The worker's check of its machine finds the runs, before another run does. */
  isCheck?: true;
  /** What their holders say, when that isn't what cutOffIn writes. */
  holder?: string;
  /** Their folders in .hive/test-runs can't be removed. */
  isKept?: true;
  ps?: string;
  /** What the worker's bash reads first. */
  bash?: string;
  /** How each of the two processes ends, or null when they go on. */
  ends: 0 | "SIGKILL" | null;
  /** What hive test says before the run starts. */
  says?: string;
  /** The file that shows that it went as the row says. */
  shows?: string;
}

const CUT_OFF: CutOff[] = [
  { what: "is stopped by the worker as it checks its machine", isCheck: true, ends: 0 },
  { what: "is stopped, also when their holders have no start time, and an id that no process has", holder: "99999999 \n", ends: 0 },
  { what: "is stopped once, also when their folders can't be removed after that", isKept: true, ends: 0 },
  { what: "is stopped once ps works, when that fails at the first look at the earlier runs", ps: atFirstLook(CUT_SHORT), ends: 0, says: cantTellRuns(2), shows: "looked-again" },
  { what: "is stopped all at once, also when ps fails partway through what it prints at the first looks for it", ps: PARTWAY, ends: 0, shows: "told" },
  { what: "gets its KILL, also when ps fails at more than 20 looks between the TERM and that", ps: FAILS_UNTIL_KILL, bash: JUMPS, ends: "SIGKILL", shows: "failed" },
  { what: "goes on when ps fails at each look for it", ps: atMarks(`: > failed; ${FAILS}`), ends: null, shows: "failed" },
  { what: "goes on when it can't be stopped", ps: atMarks(": > jump"), bash: SPARES + JUMPS, ends: null, shows: "killed" },
];

for (const { what, isCheck = false, holder, isKept = false, ps = "", bash = "", ends, says = "", shows = "left-by.cjs" } of CUT_OFF) {
  const tells = isKept ? "only what rm does of the folders" : says === "" ? "nothing of it" : "that ps can't tell whether they go on";
  test(`what two runs that were cut off have left ${what}, and hive test says ${tells}`, async (t) => {
    putPs(t, ps);
    const home = ownHome(t, "echo ran");
    if (bash !== "") putInBash(t, home, bash);
    const runs = [earlier(1), earlier(2)];
    const there = (folders: string[]) => folders.filter((folder) => existsSync(folder));
    const leave = async () => {
      const folders = runs.flatMap((run) => cutOffIn(home, run, holder));
      const left: ChildProcess[] = [];
      for (const run of runs) left.push(await leftBy(home, run, ends === "SIGKILL" ? "" : run, ends === null ? [] : folders));
      writeFileSync(path.join(home, "keeper"), left.map(({ pid }) => `${pid}\n`).join("")); // For SPARES.
      return { folders, left };
    };
    const before = isCheck ? await leave() : null;
    const { said: dispatcherSays } = await dispatcherIn(home);
    await until("the worker has looked", () => dispatcherSays().includes("this Mac: takes runs.\n"), 30);
    if (before !== null) assert.deepEqual(there(before.folders), [], "the check has cleared them away");
    const { folders, left } = before ?? (await leave());
    const books = runs.map((run) => bookOf(home, run));
    if (isKept) for (const book of books) chmodSync(book, 0o500);

    const { said, ended } = startTest(t);
    const late = ends === "SIGKILL" ? runs.map((run) => `waits-${run}-late`) : [];
    await until("each that goes on after its TERM has started another", () => late.every((name) => existsSync(path.join(home, name))), 30);
    const others = late.map((name) => startedBy(home, name));
    remember(...others.map(Number));
    const code = await ended;
    if (isKept) for (const book of books) chmodSync(book, 0o700); // So that the test's own cleanup can remove them.
    assert.equal(code, 0, said());
    const lines = butTurns(said()).split(/(?<=\n)/);
    const ofRm = lines.filter((line) => line.startsWith("rm: "));
    assert.deepEqual(books.map((book) => ofRm.some((line) => line.includes(book))), [isKept, isKept], said());
    assert.equal(lines.filter((line) => !ofRm.includes(line)).join(""), `${says}ran\n`);
    assert.deepEqual(there(folders), isKept ? books : []);
    if (ends !== null) await until("they have ended", () => left.every((one) => howEnded(one) !== null) && !others.some(isGoing), 5);
    assert.deepEqual(left.map(howEnded), [ends, ends]);
    assert.deepEqual(runs.map((run) => termsOf(home, run)), Array(2).fill(ends === null ? "" : "TERM\n"));
    assert.ok(!existsSync(path.join(home, "outlived")), "no folder went before both had stopped");
    assert.ok(existsSync(path.join(home, shows)), "it went as this row says");
  });
}

/** Each row is what an earlier run does while what one that was cut off has left is being stopped, what is done for that in the home folder, what hive test says before the run starts, and whether the worker's check of its machine is what stops it. */
const MEANWHILE: [what: string, does: (home: string) => void, says: string, isCheck: boolean][] = [
  ["ends isn't waited for", (home) => endsIn(home, earlier(2)), "", false],
  ["is cut off too is cleared away as well, and isn't waited for", (home) => cutOffIn(home, earlier(2)), "", false],
  ["ends as another earlier one begins isn't waited for, and that one is", (home) => (endsIn(home, earlier(2)), goesOnIn(home, earlier(3))), WAITS_FOR_ONE, false],
  ["is cut off too is left to the next run when that is the worker's check of its machine, which has only 30 seconds", (home) => cutOffIn(home, earlier(2)), "", true],
];

for (const [what, does, says, isCheck] of MEANWHILE) {
  test(`an earlier run that, while what another one left is being stopped, ${what}`, async (t) => {
    const home = ownHome(t, "echo ran");
    const [cutOff, goesOn, begins] = [earlier(1), earlier(2), earlier(3)];
    const leave = () => {
      cutOffIn(home, cutOff);
      goesOnIn(home, goesOn);
      return leftBy(home, cutOff, goesOn);
    };
    const before = isCheck ? await leave() : null;
    const { said: dispatcherSays } = await dispatcherIn(home);
    const hasLooked = () => until("the worker has looked", () => dispatcherSays().includes("this Mac: takes runs.\n"), 30);
    if (!isCheck) await hasLooked();
    const left = before ?? (await leave());
    const started = isCheck ? null : startTest(t);
    await until("what the first left has had its TERM", () => termsOf(home, cutOff) !== "", 30);
    does(home);
    writeFileSync(path.join(home, `terms-${goesOn}`), ""); // With which what the first left ends.
    if (isCheck) {
      await hasLooked();
      assert.deepEqual([cutOff, goesOn].map((run) => existsSync(bookOf(home, run))), [false, true], "the check has cleared away only the first");
    }
    const { said, ended } = started ?? startTest(t);
    if (says !== "") {
      await until("it waits for the one that began", () => butTurns(said()) === says, 30);
      endsIn(home, begins);
    }
    assert.equal(await ended, 0, said());
    assert.equal(butTurns(said()), `${says}ran\n`);
    assert.equal(howEnded(left), 0);
    assert.deepEqual([cutOff, goesOn].filter((run) => existsSync(bookOf(home, run))), []);
  });
}

/** Each row is why ps can't tell whether an earlier run goes on, what it does then at the first look at the earlier runs, what notes the run's holder in its folder, and what hive test says before it waits for that run. */
const CANT_TELL_RUN: [why: string, first: string, hold: (folder: string) => void, says: string][] = [
  ["fails partway through what it prints", CUT_SHORT, holdIn, cantTellRuns(1)],
  ["failed as that one began, so that its holder has no start time", "", (folder) => writeFileSync(path.join(folder, "holder"), `${process.pid} \n`), ""],
];

for (const [why, first, hold, before] of CANT_TELL_RUN) {
  test(`a worker's run waits for an earlier one that goes on, and stops nothing of it, also when ps ${why}`, async (t) => {
    putPs(t, atFirstLook(first));
    const { home, said: says } = await startDispatcher(t, "echo ran");
    await until("the worker has looked", () => says().includes("this Mac: takes runs.\n"));
    const run = earlier(1);
    goesOnIn(home, run, hold);
    const left = await leftBy(home, run);

    const { said, ended } = startTest(t);
    await until("it waits there", () => butTurns(said()) === before + WAITS_FOR_ONE, 30);
    await until("it has looked again", () => existsSync(path.join(home, "looked-again")));
    assert.ok(existsSync(bookOf(home, run)), "its folder is still there");
    endsIn(home, run);
    assert.equal(await ended, 0);
    assert.equal(butTurns(said()), `${before}${WAITS_FOR_ONE}ran\n`);
    assert.deepEqual([howEnded(left), termsOf(home, run)], [null, ""], "what it has started goes on");
  });
}

test("when a run has waited for an earlier one and then can't start, the dispatcher says why it can't, and not that it waited", async (t) => {
  putPs(t, atFirstLook(CUT_SHORT));
  commands(t, { tar: `[ "$1" != -xzf ] || { echo "tar: it failed" >&2; exit 1; }\nPATH="${process.env.PATH}" exec tar "$@"` });
  const { home, said: dispatcherSays } = await startDispatcher(t, "echo ran");
  await until("the worker has looked", () => dispatcherSays().includes("this Mac: takes runs.\n"));
  goesOnIn(home, earlier(1));
  const { said, ended } = startTest(t);
  await until("it waits there", () => butTurns(said()) === cantTellRuns(1) + WAITS_FOR_ONE, 30);
  endsIn(home, earlier(1));
  assert.equal(await ended, 1, said());
  assert.ok(said().includes(`${WAITS_FOR_ONE}this Mac: couldn't unpack the checkout: tar: it failed\n`), said());
  await until("the dispatcher says why", () => dispatcherSays().includes("this Mac: couldn't start a run: "));
  assert.match(dispatcherSays(), /^this Mac: couldn't start a run: couldn't unpack the checkout: tar: it failed$/m);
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
