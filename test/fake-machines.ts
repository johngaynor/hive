// The places where tests run, which are here and a worker of the dispatcher's, and
// a clock that is ahead. The tests that are too slow to share a file are here too,
// so that each file can run them for one of the places.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { lineNow } from "../herdr/mods/hive/tests.ts";
import { save } from "../src/files.ts";
import { lockRun, saveRun } from "../src/card/run-file.ts";
import { readTests } from "../src/runner/tests-report.ts";
import { newWatch, pass } from "../src/watch/watch.ts";
import { makeWorktree } from "../src/git/worktree.ts";
import { runRoutine } from "../src/routine/routine.ts";
import { CLI, hiveTest, logOf, repoWithFile, startDispatcher, uses } from "./dispatching.ts";
import { TAKES_AREAS, answered, clonedRepo, commands, fakeGh, newRun, setEnv, until } from "./fake-claude.ts";

const FLAKY = path.join(import.meta.dirname, "../routines/flaky-tests");

/** Where the tests run, and what puts them there. It gives back the PATH's folder or the worker's home, where `just` reads a file "totals" and waits for a file "go". */
export type Where = [where: string, set: (t: TestContext, just: string) => string | Promise<string>];

export const HERE: Where = ["here", (t, just) => commands(t, { just: `${TAKES_AREAS}HOME=$(dirname "$0"); ${just}` })];
export const DISPATCHED: Where = ["through a dispatcher", async (t, just) => (await startDispatcher(t, just)).home];

/** Tests what the watch says of how many tests have ended in that place. */
export function counts([where, set]: Where): void {
  test(`the watch says how many tests have ended ${where}, of how many they report, or else the last run that passed had`, async (t) => {
    const home = await set(t, 'cat "$HOME/totals" >> "$HIVE_TESTS_REPORT"; printf "started a.test.ts\\npassed one\\nfailed two\\npassed three\\nended a.test.ts\\nstarted b.test.ts\\n" >> "$HIVE_TESTS_REPORT"; until [ -e "$HOME/go" ]; do sleep 0.05; done; echo passed >> "$HIVE_TESTS_REPORT"; exit "$(cat "$HOME/go")"');
    fakeGh(t);
    const { checkout } = repoWithFile(t);
    const card = makeWorktree(checkout, "A card");
    saveRun(newRun("A card", card.folder));
    t.after(lockRun(card.folder)!);
    const report = path.join(checkout, ".git/worktrees/a-card/hive-tests-report.txt");
    const watch = newWatch(checkout);
    const stands = async () => (await pass(watch))[0]!.text.replace(/ on (mini|this Mac)|, since \d\d:\d\d/g, "");

    /** A run of some areas. It says nothing of how many tests the others have, nor they of it. */
    const ofAreas: [code: string, totals: string, says: string, ...areas: string[]] = ["0", "", "3 so far, 1 failed", "one", "two"];
    // The run that failed doesn't count, since it may have ended early.
    const runs: (typeof ofAreas)[] = [ofAreas, ["0", "", "3 so far, 1 failed"], ["1", "", "3 of about 4, 1 failed"], ofAreas, ["0", "", "3 of about 4, 1 failed"], ["0", "total 5\ntotal 2\n", "3 of 7, 1 failed"], ["0", "total 2\n", "3 so far, 1 failed"]];
    for (const [code, totals, says, ...areas] of runs) {
      rmSync(path.join(home, "go"), { force: true });
      writeFileSync(path.join(home, "totals"), totals);
      const tests = spawn(process.execPath, [CLI, "test", ...areas], { cwd: card.folder, stdio: "ignore" });
      const ended = once(tests, "close");
      await until("three have ended", () => existsSync(report) && readFileSync(report, "utf8").match(/^(passed|failed)/gm)?.length === 3);
      assert.equal(await stands(), `plan is running the tests: ${says}`);
      utimesSync(report, new Date(), new Date(2026, 0, 5, 14, 2));
      assert.equal(await stands(), `plan is running the tests: ${says}, none since 14:02`);
      writeFileSync(path.join(home, "go"), code);
      assert.equal((await ended)[0], Number(code));
    }
    assert.equal(await stands(), "plan is running");
    assert.deepEqual(logOf(checkout).map(({ event, tests }) => [event, tests]), runs.flatMap(([code]) => [["started", undefined], [code === "0" ? "passed" : "failed", 4]]));
  });
}

/** Puts a date first on the PATH, whose clock is ahead by as many seconds as the function it gives back was last given. */
export function clock(t: TestContext): (seconds: number) => void {
  const folder = commands(t, { date: 'echo "$(($(/bin/date "$@") + $(cat "$(dirname "$0")/ahead")))"' });
  const setAhead = (seconds: number) => save(path.join(folder, "ahead"), String(seconds));
  setAhead(0);
  return setAhead;
}

export const UNTIL_GO = "until [ -e go ]; do sleep 0.05; done";

/** Leaves sleep 1003 in a process group of its own, and ends 3 seconds later. */
const LEAVER = `const left = require("node:child_process").spawn("sleep", ["1003"], { detached: true, stdio: "ignore" });
left.unref();
console.log(left.pid);
setTimeout(() => {}, 3000);`;

/** A just test that reports `reports`, and then waits for what its tests left running. It notes the processes in "left", and ends at once when there is a file "again". */
const wontEnd = (reports: string) => `[ ! -e "$HOME/again" ] || exit 0
printf "${reports}" >> "$HIVE_TESTS_REPORT"
sleep 1001 & echo $! >> "$HOME/left"
sh -c 'sleep 1002 & echo $!' >> "$HOME/left"
(trap "" TERM; exec sleep 1004) & echo $! >> "$HOME/left"
"${process.execPath}" -e '${LEAVER}' >> "$HOME/left"
touch "$HOME/waits"
wait`;

export const NONE_FOR_LONG = "No test has reported for 5 minutes. So hive ends the run as failed, and stops these processes:\n";

export const STILL_RUNNING = "These test files were still running:\n";

/** Each row is what a run hasn't done, what its tests report and how many that is, how many seconds later it still goes on and how many later it is ended, and what hive then says, with the files it names. */
const OVERDUE: [what: string, reports: string, tests: number, goesOn: number, ends: number, says: string, files: string[]][] = [
  ["hasn't ended a minute after its last test", "total 2\\nstarted test/hangs.test.ts\\npassed one\\npassed two\\n", 2, 30, 61, "Every test has reported, but a minute later the run still hadn't ended. So hive ends it as failed, and stops these processes:\n", []],
  [
    "has a test left and no report for 5 minutes",
    "total 2\\nstarted test/hangs.test.ts\\nstarted test/ends.test.ts\\nstarted test/also hangs.test.ts\\npassed one\\nended test/ends.test.ts\\n",
    1, 240, 301, NONE_FOR_LONG, ["test/hangs.test.ts", "test/also hangs.test.ts"],
  ],
];

/** Tests that hive ends a run in that place that won't end by itself. */
export function overdue([where, set]: Where): void {
  for (const [what, reports, reported, goesOn, ends, says, files] of OVERDUE) test(`a run ${where} that ${what} is stopped with all it started, and has failed`, async (t) => {
    const setAhead = clock(t); // First, so that a dispatcher has it too.
    const home = await set(t, wontEnd(reports));
    const before = uses().length;
    fakeGh(t);
    const { checkout } = repoWithFile(t);
    const card = makeWorktree(checkout, "A card");
    saveRun(newRun("A card", card.folder));
    t.after(lockRun(card.folder)!);
    const tests = spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    for (const output of [tests.stdout, tests.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
    let code: number | null | undefined;
    tests.on("close", (ended) => (code = ended));

    await until("only what the tests left is running", () => existsSync(path.join(home, "waits")));
    const left = readFileSync(path.join(home, "left"), "utf8").trim().split("\n");
    const running = () => left.filter((pid) => spawnSync("kill", ["-0", pid]).status === 0);
    t.after(() => {
      tests.kill("SIGKILL");
      for (const pid of running()) process.kill(Number(pid), "SIGKILL");
    });
    setAhead(goesOn);
    await setTimeout(2500); // It has looked again.
    assert.deepEqual([code, running()], [undefined, left]);
    assert.equal(left.length, 4);

    setAhead(ends);
    await until("the run ends", () => code !== undefined);
    assert.notEqual(code, 0);
    assert.ok(said.includes(says), said);
    await until("what the tests left is gone", () => running().length === 0); // The system may take a moment to clear them away.
    for (const n of [1001, 1002, 1003, 1004]) assert.match(said, new RegExp(`^  \\d+ sleep ${n}$`, "m"));
    const named = [...said.matchAll(new RegExp(`^${STILL_RUNNING}((?:  .+\n)*)`, "gm"))].map(([, list]) => list); // A shell may say after it that it was terminated.
    assert.deepEqual(named, files.length > 0 ? [files.map((file) => `  ${file}\n`).join("")] : [], said);
    assert.deepEqual(logOf(checkout).map(({ event, tests }) => [event, tests]), [["started", undefined], ["failed", reported]]);
    assert.equal(uses().length, before + 1, "it is counted");

    assert.equal(readTests(card.folder), null);
    assert.match((await pass(newWatch(checkout)))[0]!.text, /^plan is running, since \d\d:\d\d$/);
    assert.deepEqual((await lineNow()).rows.map(({ state }) => state), ["idle"]);
    if (where !== "here") assert.deepEqual(readdirSync(path.join(home, "hive-tests")), []);
    writeFileSync(path.join(home, "again"), "");
    assert.equal(hiveTest(card.folder).status, 0, "the next run goes there, and ends as its tests do");
  });
}

/** Tests that a routine's run in that place that hive ends as overdue keeps its load, as it keeps its output. */
export function overdueLoad([where, set]: Where): void {
  test(`a routine's run ${where} that hive ends as overdue keeps its load beside its output, with a line at its end`, async (t) => {
    setEnv(t, "HIVE_LOAD_EVERY", "1");
    const setAhead = clock(t); // First, so that a dispatcher has it too.
    const home = await set(t, 'printf "total 2\\npassed one\\npassed two\\n" >> "$HIVE_TESTS_REPORT"; touch "$HOME/waits"; while :; do sleep 0.05; done');
    const folder = commands(t, { claude: `here=$(dirname "$0"); hive test > "$here/said" 2>&1; cp -R .hive-runs "$here/given"; printf '%s' '${answered("s1", { report: "None is flaky.", card: null })}'` });
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("justfile");
    const routine = runRoutine(FLAKY, checkout);

    await until("the tests wait", () => existsSync(path.join(home, "waits")));
    await setTimeout(2500); // It has noted some of the load, and looked at the tests.
    setAhead(61);
    const report = (await routine)!;
    assert.match(report.text, /^1 run on \w{7}: 0 passed, 1 failed\./, report.text);
    assert.ok(readFileSync(path.join(folder, "said"), "utf8").startsWith("Run 1 failed"), "the run was ended, and kept");

    const kept = readFileSync(path.join(path.dirname(report.file), "run-1-load.txt"), "utf8");
    assert.equal(readFileSync(path.join(folder, "given/run-1-load.txt"), "utf8"), kept, "the agent's copy is the report's");
    const [first, ...lines] = kept.trimEnd().split("\n");
    assert.match(first!, /^processors \d+$/);
    const seconds = lines.map((line) => Number(/^(\d+) \d+\.\d\d$/.exec(line)?.[1]));
    assert.ok(seconds.length >= 2 && seconds[0]! < 61, `it was noted while the tests ran: ${kept}`);
    assert.ok(seconds.at(-1)! >= 61, `the last line is at the run's end, which the clock has ahead: ${kept}`);
    assert.deepEqual(seconds, seconds.toSorted((a, b) => a - b), kept);
  });
}
