// Starts hive: do, dispatcher
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { routinesOf } from "../../src/card/overview.ts";
import { listRoutines } from "../../src/cli/cards.ts";
import { importing, sharedRoutine, withImports } from "../factory/imports-shared.ts";
import { ROUTINES, fetchShipped, unfetchShipped } from "../factory/shipped-shared.ts";
import { isGoing, rowsIn, startDispatcher } from "../dispatching.ts";
import { ROUTINE, answered, clonedRepo, commands, holdWorktrees, letTestsRun, ownSpaceFolder, setEnv, until } from "../fake-claude.ts";
import { STOP } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";
import { HAS_SANDBOX, whereNoSandboxStarts } from "../mac-sandbox.ts";
import { CLI, cutShortIn, doneApart, hive, logOf, numbered, stateOf, uses } from "./routine-shared.ts";

const TESTS = "the second run is on";
const AGENT = "the agent has run no tests yet";
const AT_ONCE = "one of the runs that were started at once is on";
const QUEUED = "one of the runs that were started at once is on, through a dispatcher,";

/** Each row is a way to stop hive do, when, and how the panel says that the routine ended. With null, a chat does the routine, and the command that it is told stops it. */
const STOPS: [how: string, when: string, stop: ((pid: number) => void) | null, listed: "stopped" | "killed"][] = [
  ["Ctrl-C", TESTS, (pid) => process.kill(-pid, "SIGINT"), "stopped"], // It reaches all that runs in the terminal.
  ["SIGTERM", TESTS, (pid) => process.kill(pid, "SIGTERM"), "killed"],
  ["SIGHUP", TESTS, (pid) => process.kill(pid, "SIGHUP"), "killed"],
  ["Ctrl-C", AGENT, (pid) => process.kill(-pid, "SIGINT"), "stopped"],
  ["Ctrl-C", AT_ONCE, (pid) => process.kill(-pid, "SIGINT"), "stopped"],
  ["Ctrl-C", QUEUED, (pid) => process.kill(-pid, "SIGINT"), "stopped"],
  ["the panel's script for Stop", QUEUED, (pid) => void spawnSync(process.execPath, [STOP, String(pid)]), "stopped"],
  ["the command that a chat is told", QUEUED, null, "killed"],
];

/** What the agent does in TESTING in each case. */
const DOES: Record<string, string> = { [TESTS]: "busy", [AGENT]: "idle", [AT_ONCE]: "once", [QUEUED]: "once" };

/** What the log says of the runs then, whatever order it came in. */
const LOGGED: Record<string, string[]> = { [TESTS]: ["passed", "started", "started"], [AGENT]: [], [AT_ONCE]: ["passed", "started", "started"], [QUEUED]: ["passed", "started", "started", "started"] };

/** The runs of the tests that go on in the routine's checkout or wait, by the lock that each has in git's own folder. */
const lockedIn = (checkout: string) => readdirSync(path.join(checkout, ".git/worktrees"), { recursive: true }).filter((file) => /hive-tests-\d+\.lock$/.test(String(file))).length;

/** A claude that runs the tests again and again, each in a process group of its own, as Claude Code does with any command, and leaves them when it is stopped. With `idle`, it runs none, and with `once`, three at once, and notes their processes. */
const TESTING = `const { spawn } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const [, , here, what] = process.argv;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {
  writeFileSync(here + "/agent-stopped", signal);
  process.exit(1);
});
const test = () => spawn("hive", ["test"], { stdio: "ignore", detached: true }).on("exit", test);
if (what === "idle") {
  setInterval(() => {}, 1000);
  writeFileSync(here + "/began", "");
} else if (what === "once") {
  setInterval(() => {}, 1000);
  const start = () => spawn("hive", ["test"], { stdio: "ignore", detached: true }).pid;
  writeFileSync(here + "/pids", [start(), start(), start()].join(" "));
} else test();
`;

for (const [how, when, stop, listed] of STOPS) {
  test(`${how} while ${when} stops hive do, its agent and its tests, and only the log, the count of what ended and that it was ${listed} are left`, async (t) => {
    const folder = commands(t, {
      just: numbered(`[ "$n" = 1 ] && exit 0; trap 'sleep 0.5; touch "$here/stopped"; exit 1' INT TERM HUP; touch "$here/began"; while :; do sleep 0.05; done`),
      claude: `here=$(dirname "$0"); exec "${process.execPath}" "$here/testing.cjs" "$here" ${DOES[when]}`,
    });
    writeFileSync(path.join(folder, "testing.cjs"), TESTING);
    const dispatching = when === QUEUED ? await startDispatcher(t, `exec "${folder}/just"`) : null;
    if (dispatching !== null) fetchShipped(dispatching.home); // It has a home of its own.
    const { checkout, commitToOrigin } = clonedRepo(t);
    if (dispatching !== null) {
      commitToOrigin("justfile");
      cpSync(ownSpaceFolder(checkout), path.join(dispatching.home, ".hive/spaces/acme"), { recursive: true, verbatimSymlinks: true });
    }
    const [ran, atOnce] = [when !== AGENT, DOES[when] === "once"];
    const before = stateOf(checkout);
    const counted = uses().length;
    const began = Date.now();
    const apart = stop === null ? await doneApart(checkout) : null;
    const running = apart === null ? spawn(process.execPath, [CLI, "do", "flaky-tests"], { cwd: checkout, stdio: "ignore", detached: true }) : null;
    await until(when, () => existsSync(path.join(folder, "began")));
    if (atOnce) await until("the third run waits", () => lockedIn(checkout) === 2 && (dispatching === null || rowsIn(dispatching.home).length === 3));
    assert.notDeepEqual(stateOf(checkout), before, "it has a checkout of its own meanwhile");
    const { running: shown, ended } = await routinesOf(checkout);
    assert.deepEqual(ended, [], "it isn't listed as ended while it runs");
    assert.deepEqual(shown.map(({ since: _, ...rest }) => rest), [{ name: "flaky-tests", pid: running?.pid ?? apart!.pid, ended: ran ? 1 : 0, waiting: atOnce ? 1 : 0 }], "the panel has it");
    assert.ok(shown[0]!.since >= began && shown[0]!.since <= Date.now(), "since when it runs");
    remember();
    if (running !== null) {
      stop!(running.pid!);
      const [code] = await once(running, "exit");
      assert.equal(code, 130);
    } else {
      assert.equal(spawnSync("sh", ["-c", apart!.stop]).status, 0);
      await until("the routine has ended", () => !isGoing(apart!.pid), 30); // Its exit code is for its parent alone.
      assert.ok(existsSync(apart!.file), "what it printed is kept");
    }
    assert.ok(existsSync(path.join(folder, "agent-stopped")), "the agent was stopped");
    if (atOnce) for (const pid of readFileSync(path.join(folder, "pids"), "utf8").split(" ")) assert.notEqual(spawnSync("kill", ["-0", pid]).status, 0, "no hive test is left");
    if (dispatching !== null) {
      await until("the worker has stopped the tests", () => existsSync(path.join(folder, "stopped")));
      assert.deepEqual(rowsIn(dispatching.home).map(([, status]) => status), ["passed", "cancelled", "cancelled"]);
    }
    assert.equal(existsSync(path.join(folder, "stopped")), ran, "it waited for the tests to stop, if any ran here");
    assert.equal(existsSync(path.join(folder, "runs")) ? readFileSync(path.join(folder, "runs"), "utf8") : "", ran ? "run\nrun\n" : "", "no other run started");
    assert.deepEqual(stateOf(checkout), before);
    assert.deepEqual(await cutShortIn(checkout, began), { name: "flaky-tests", how: listed, timed: true, runs: ran ? 1 : 0, why: null });
    assert.ok(!existsSync(path.join(checkout, ".git/hive-reports")));
    assert.deepEqual(logOf(checkout).map(({ step, event }) => `${step} ${event}`).sort(), LOGGED[when]!.map((event) => `flaky-tests/tests ${event}`));
    assert.deepEqual(uses().slice(counted).map(({ repo }) => repo), ran ? [path.basename(checkout)] : []);
  });
}

test("a routine whose hive was killed with kill -9 is listed as killed, with when it began and not when it ended", async (t) => {
  const folder = commands(t, { claude: `here=$(dirname "$0"); exec "${process.execPath}" "$here/testing.cjs" "$here" idle` });
  writeFileSync(path.join(folder, "testing.cjs"), TESTING);
  const { checkout } = clonedRepo(t);
  const from = Date.now();
  const running = spawn(process.execPath, [CLI, "do", "flaky-tests"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("the agent is at work", () => existsSync(path.join(folder, "began")));
  remember();
  running.kill("SIGKILL");
  await once(running, "exit");
  assert.deepEqual(await cutShortIn(checkout, from), { name: "flaky-tests", how: "killed", timed: false, runs: null, why: null });
});

test("Ctrl-C while git makes the routine's checkout leaves nothing of it but that it was stopped", async (t) => {
  const { checkout } = clonedRepo(t);
  const began = path.join(checkout, ".git/began");
  holdWorktrees(t, began);
  const before = stateOf(checkout);
  const from = Date.now();
  const running = spawn(process.execPath, [CLI, "do", "flaky-tests"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("git has made the checkout", () => existsSync(began));
  remember();
  process.kill(-running.pid!, "SIGINT");
  const [code] = await once(running, "exit");
  assert.equal(code, 130);
  assert.deepEqual(stateOf(checkout), before);
  const { runs: _, ...listed } = await cutShortIn(checkout, from); // How much git made of the checkout says whether the runs can be read.
  assert.deepEqual(listed, { name: "flaky-tests", how: "stopped", timed: true, why: null });
});

test("when the tests can't be run, hive do says why, and leaves only that the routine failed, and why", async (t) => {
  const { checkout } = clonedRepo(t);
  const before = stateOf(checkout);
  const from = Date.now();
  const where = (name: string) => spawnSync("which", [name], { encoding: "utf8" }).stdout.trim();
  const real = Object.fromEntries(["git", "ps"].map((name) => [name, `exec "${where(name)}" "$@"`]));
  setEnv(t, "PATH", commands(t, { ...real, node: `exec "${process.execPath}" "$@"`, claude: `hive test; printf '%s' '${answered("s1", { report: "No tests.", card: null })}'` }));
  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  assert.deepEqual([status, stderr], [1, "The tests couldn't be run: just isn't installed, or isn't on your PATH\n"]);
  assert.doesNotMatch(stdout, /report/);
  assert.deepEqual(stateOf(checkout), before);
  assert.ok(!readdirSync(path.join(checkout, ".git")).includes("hive-reports"));
  assert.deepEqual(await cutShortIn(checkout, from), { name: "flaky-tests", how: "failed", timed: true, runs: 0, why: stderr.trim() });
});

if (HAS_SANDBOX) {
  test("when the tests can't be run on a Mac where the sandbox can't start, hive do says why too, with no report", async (t) => {
    const { checkout } = clonedRepo(t);
    const before = stateOf(checkout);
    const from = Date.now();
    const here = commands(t, { just: 'touch "$(dirname "$0")/ran"', claude: `hive test; printf '%s' '${answered("s1", { report: "No tests.", card: null })}'` });
    const { file, args, env } = whereNoSandboxStarts(t, [process.execPath, CLI, "do", "flaky-tests"], path.join(here, "just"), true);
    const { status, stdout, stderr } = spawnSync(file, args, { cwd: checkout, env, encoding: "utf8" });
    assert.deepEqual([status, stderr], [1, "The tests couldn't be run: The sandbox for the tests can't start: sandbox-exec: sandbox_apply: Operation not permitted\n"]);
    assert.doesNotMatch(stdout, /report/);
    assert.deepEqual(stateOf(checkout), before);
    assert.ok(!readdirSync(path.join(checkout, ".git")).includes("hive-reports"));
    assert.deepEqual(await cutShortIn(checkout, from), { name: "flaky-tests", how: "failed", timed: true, runs: 0, why: stderr.trim() });
    assert.equal(existsSync(path.join(here, "ran")), false);
  });
} else {
  test("when the tests can't be run on a computer with no sandbox, whose owner hasn't let them run without one, hive do says why too, with no report", async (t) => {
    const home = process.env.HOME!; // The tests of this file share it.
    t.after(() => letTestsRun(home));
    rmSync(path.join(home, ".hive/unsandboxed-tests"));
    const { checkout } = clonedRepo(t);
    const before = stateOf(checkout);
    const from = Date.now();
    const here = commands(t, { just: 'touch "$(dirname "$0")/ran"', claude: `hive test; printf '%s' '${answered("s1", { report: "No tests.", card: null })}'` });
    const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
    assert.deepEqual([status, stderr], [1, "The tests couldn't be run: This computer has no sandbox for the tests, so they would run with all your rights. To let them, make the file ~/.hive/unsandboxed-tests, then run them again.\n"]);
    assert.doesNotMatch(stdout, /report/);
    assert.deepEqual(stateOf(checkout), before);
    assert.ok(!readdirSync(path.join(checkout, ".git")).includes("hive-reports"));
    assert.deepEqual(await cutShortIn(checkout, from), { name: "flaky-tests", how: "failed", timed: true, runs: 0, why: stderr.trim() });
    assert.equal(existsSync(path.join(here, "ran")), false);
  });
}

test("when claude isn't installed, hive do in a chat says so and fails, as outside one, and doesn't say that the routine runs on", (t) => {
  const { checkout } = clonedRepo(t);
  const where = (name: string) => spawnSync("which", [name], { encoding: "utf8" }).stdout.trim();
  setEnv(t, "PATH", commands(t, Object.fromEntries(["git", "ps"].map((name) => [name, `exec "${where(name)}" "$@"`]))));
  /** All that it says, but for the name of the report's folder, which has the time in it. */
  const ended = () => {
    const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
    return [status, (stdout + stderr).replace(/flaky-tests-\d{4}-[^/]*/, "")];
  };
  const outside = ended();
  assert.equal(outside[0], 1);
  assert.match(String(outside[1]), /\nThe report is kept in [^]*claude isn't installed, or isn't on your PATH\n$/);
  setEnv(t, "HIVE_CHAT", "1");
  assert.deepEqual(ended(), outside);
  assert.deepEqual(readdirSync(path.join(checkout, ".git")).filter((name) => name.startsWith("hive-output")), []);
});

/** Each row is a routine that extends an import, by whether the commit that it names is there, and what the list of the routines ends with after the one that can be read. */
const IMPORTING: [what: string, isThere: boolean, ends: (folder: string) => string][] = [
  ["whose import isn't fetched yet fetches that, and has the routine in it", true, () => "  my-dead-code"],
  ["whose import can't be fetched still has the others, and says why that one can't be used", false, (folder) => `\n${folder} can't be used:\n- imports/base.yaml: git couldn't fetch ${"1".repeat(40)} of acme/parts: `],
];

for (const [what, isThere, ends] of IMPORTING) {
  test(`the list of hive do with a routine ${what}`, (t) => {
    const { folder, sha, kept } = sharedRoutine(t);
    if (!isThere) withImports(folder, { "base.yaml": importing("1".repeat(40), "dead-code", "finder", "routines/dead-code") });
    const [head, other, ...rest] = listRoutines(isThere ? [ROUTINE, folder] : [folder, ROUTINE]).split("\n");
    assert.match(head!, /^The routines, each run with .* do <routine>:$/);
    assert.match(other!, /^ {2}routine +Finds what the repo no longer uses, /);
    const [said, expected] = [rest.join("\n"), ends(folder)];
    assert.equal(isThere ? said : said.slice(0, expected.length), expected);
    assert.deepEqual(kept(), isThere ? [sha] : []);
  });
}

/** Why hive can't tell the factory of a space whose import can't be fetched, whose one line on that ends as git says it. */
const UNFETCHED = "The factory default that the space names [^\\n]*\\n\\S*/factories/default can't be used:\\n- imports/base\\.yaml: git couldn't fetch [0-9a-f]{40} of \\S+: [^\\n]+\\n$";

test("while the import of the repo's factory can't be fetched, hive do of one of its routines says only that and fails, starts no agent, and leaves nothing", (t) => {
  const { checkout } = clonedRepo(t);
  const here = commands(t, { claude: 'touch "$(dirname "$0")/started"' });
  const before = stateOf(checkout);
  unfetchShipped(t);
  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  assert.deepEqual([status, stdout], [1, ""]);
  assert.match(stderr, new RegExp(`^hive knows of no routine flaky-tests here, and can't tell whether a routine or an automation is called that:\\n${UNFETCHED}`));
  assert.ok(!existsSync(path.join(here, "started")), "no agent starts");
  assert.deepEqual(stateOf(checkout), before);
  assert.deepEqual(readdirSync(path.join(checkout, ".git")).filter((name) => /^hive-(reports|routines)/.test(name)), [], "no report, and no line in the record");
});

test("while the import of the repo's factory can't be fetched, hive do lists nothing, and says only why", (t) => {
  const { checkout } = clonedRepo(t);
  unfetchShipped(t);
  const { status, stdout, stderr } = hive(checkout, "do");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, new RegExp(`^${UNFETCHED}`));
});

/** Each row is what hive do is given that is no routine, how it ends, and what it says before the list. */
const LISTED: [args: string[], status: number, says: string][] = [
  [[], 0, ""],
  [["nope"], 1, "There is no routine or automation nope.\n"],
  [["../../factories/default"], 1, "There is no routine or automation ../../factories/default.\n"],
];

for (const [args, expected, says] of LISTED) {
  test(`hive do ${args.join(" ") || "with no name"} lists the routines`, (t) => {
    const { status, stdout, stderr } = hive(clonedRepo(t).checkout, "do", ...args);
    const [said, other] = expected === 0 ? [stdout, stderr] : [stderr, stdout];
    assert.deepEqual([status, other], [expected, ""]);
    const lines = Object.entries(ROUTINES).map(([name, { description }]) => `  ${name.padEnd("test-analysis".length)}   ${description}\n`);
    assert.equal(lines.length, 7);
    assert.equal(said, `${says}The routines, each run with node ${CLI} do <routine>:\n${lines.join("")}`);
  });
}

/** Each row is what hive do is given in a folder that is in no checkout and is no space's, how it ends, and what it says before why it can tell of nothing. */
const NOWHERE: [args: string[], status: number, says: string][] = [
  [[], 0, ""],
  [["nope"], 1, "hive knows of no routine nope here, and can't tell whether a routine or an automation is called that:\n"],
];

for (const [args, expected, says] of NOWHERE) {
  test(`hive do ${args.join(" ") || "with no name"} in a folder that is in no checkout and is no space's lists nothing, and says only why`, () => {
    const { status, stdout, stderr } = hive(tmpdir(), "do", ...args);
    const [said, other] = expected === 0 ? [stdout, stderr] : [stderr, stdout];
    assert.deepEqual([status, other], [expected, ""]);
    assert.equal(said, `${says}This folder is in no checkout and isn't a space's, so there is no factory to take routines and automations from. Run this from a checkout of the repo.\n`);
  });
}
