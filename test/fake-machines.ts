// Stands in for the other machines that hive test can send a run to, and for a
// clock that is ahead. The tests that are too slow to share a file are here too,
// so that each file can run them for one of the places where tests run.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { macs } from "../herdr/mods/hive/macs.ts";
import { lineOf } from "../herdr/mods/hive/tests.ts";
import { takeMachine } from "../src/line.ts";
import { lockRun, readTests, save, saveRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CLI, hiveTest, logOf, repoWithFile, startDispatcher, uses } from "./dispatching.ts";
import { TAKES_AREAS, commands, fakeGh, newRun, setEnv, until } from "./fake-claude.ts";

/** Ends the run that otherMachines has going on this machine. */
export const freeHere = () => rmSync(path.join(process.env.HOME!, ".hive/tests/machines/this one"));

/** For the ssh of otherMachines: what it does when it is given a run, and not only asked how the machine stands. */
export const onRun = (script: string) => `case "$3" in *"'check'") ;; *) ${script};; esac`;

/**
 * Puts an ssh on the PATH that runs what it is given here, as if on one of `names`, and hive test sends runs to them all,
 * since this machine has a run going. Each has a home folder of its own, and `ssh` can do otherwise for "$machine". just
 * says which machine it runs on, then runs `just` there, and exits with 4 when it runs here. Gives back the home folder
 * of each of the others.
 */
export function otherMachines(t: TestContext, names: string[], just: string, ssh = ""): Record<string, string> {
  const homes = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-homes-")));
  t.after(() => rmSync(homes, { recursive: true }));
  for (const name of names) mkdirSync(path.join(homes, name));
  setEnv(t, "HOME", path.join(homes, "here"));
  takeMachine(null, homes);
  commands(t, {
    ssh: `while [ "$1" != -- ]; do shift; done; export machine="$2" HOME="${homes}/$2" SHELL="$(dirname "$0")/shell"; unset HIVE_FOR_AGENT; ${ssh}\nexec sh -c "$3"`, // A real ssh gives the other machine none of hive's environment.
    shell: 'exec sh -c "$2"', // A real login shell would set the PATH again.
    just: `echo "$@ on \${machine:-here}"; [ -n "$machine" ] || exit 4; ${just}`,
    uptime: 'echo "up 1 day, 2 users, load average: $(cat "$HOME/load" 2>/dev/null || echo 1.00), 9.00, 9.00"',
  });
  setEnv(t, "HIVE_TESTS_ON", names.join(" "));
  return Object.fromEntries(names.map((name) => [name, path.join(homes, name)]));
}

export const otherMachine = (t: TestContext, just: string, ssh?: string) => otherMachines(t, ["mini"], just, ssh).mini!;

/** Where the tests run, and what puts them there. It gives back the PATH's folder or the machine's home, where `just` reads a file "totals" and waits for a file "go". */
export type Where = [where: string, set: (t: TestContext, just: string) => string | Promise<string>];

export const HERE: Where = ["here", (t, just) => commands(t, { just: `${TAKES_AREAS}HOME=$(dirname "$0"); ${just}` })];
export const ON_ANOTHER: Where = ["on another machine", otherMachine];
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

    /** A run of some areas, which only runs here can have. It says nothing of how many tests the others have, nor they of it. */
    const ofAreas: [code: string, totals: string, says: string, ...areas: string[]][] = where === "here" ? [["0", "", "3 so far, 1 failed", "one", "two"]] : [];
    // The run that failed doesn't count, since it may have ended early.
    const runs: typeof ofAreas = [...ofAreas, ["0", "", "3 so far, 1 failed"], ["1", "", "3 of about 4, 1 failed"], ...ofAreas, ["0", "", "3 of about 4, 1 failed"], ["0", "total 5\ntotal 2\n", "3 of 7, 1 failed"], ["0", "total 2\n", "3 so far, 1 failed"]];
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

export const NONE_FOR_LONG = "No test has reported for 10 minutes. So hive ends the run as failed, and stops these processes:\n";

export const STILL_RUNNING = "These test files were still running:\n";

/** Each row is what a run hasn't done, what its tests report and how many that is, how many seconds later it still goes on and how many later it is ended, and what hive then says, with the files it names. */
const OVERDUE: [what: string, reports: string, tests: number, goesOn: number, ends: number, says: string, files: string[]][] = [
  ["hasn't ended a minute after its last test", "total 2\\nstarted test/hangs.test.ts\\npassed one\\npassed two\\n", 2, 30, 61, "Every test has reported, but a minute later the run still hadn't ended. So hive ends it as failed, and stops these processes:\n", []],
  [
    "has a test left and no report for 10 minutes",
    "total 2\\nstarted test/hangs.test.ts\\nstarted test/ends.test.ts\\nstarted test/also hangs.test.ts\\npassed one\\nended test/ends.test.ts\\n",
    1, 540, 601, NONE_FOR_LONG, ["test/hangs.test.ts", "test/also hangs.test.ts"],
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
    const { rows } = lineOf((await macs()).map((mac) => ({ ...mac, since: 0 })));
    assert.notEqual(rows.find(({ name }) => name === "mini")?.state, "busy");
    if (where !== "here") assert.deepEqual(readdirSync(path.join(home, "hive-tests")), []);
    writeFileSync(path.join(home, "again"), "");
    assert.equal(hiveTest(card.folder).status, 0, "the next run goes there, and ends as its tests do"); // It would be 4 here, with another machine.
  });
}
