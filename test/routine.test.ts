import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Use } from "../src/compute.ts";
import { readLines, readLog } from "../src/log.ts";
import { plain } from "../src/plain.ts";
import { runRoutine } from "../src/routine.ts";
import { git } from "../src/store.ts";
import { answered, clonedRepo, commands, fakeClaude, setEnv, until } from "./fake-claude.ts";
import { remember } from "./leftovers.ts";

const CLI = path.join(import.meta.dirname, "../src/cli.ts");

/** Runs hive in `cwd`, as a person would. */
function hive(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
}

/** What a routine is to leave as it was in the repo, beside its report. */
const stateOf = (checkout: string) => [
  git(checkout, "status", "--porcelain"),
  git(checkout, "branch", "--all"),
  git(checkout, "worktree", "list", "--porcelain"),
  existsSync(`${checkout}-worktrees`),
];

/** A script for just that numbers its runs, as $n from 1 on. `here` is the folder that it is in. */
const numbered = (script: string) => `here=$(dirname "$0"); echo run >> "$here/runs"; n=$(grep -c run "$here/runs"); ${script}`;

test("hive do runs the tests of origin's newest commit 10 times here, has an agent judge the runs, reports how many passed and what it says, logs and counts each run, and leaves only the report", (t) => {
  const says = "# One flaky test\n\nIt waits for a timer.\x1b[2J";
  const folder = commands(t, {
    just: numbered('cat new; touch left; echo "$@ $n"; echo "a warning" >&2; case $n in 2|5|9) exit 3;; esac'),
    claude: `here=$(dirname "$0"); cat > "$here/message"; cp -R .hive-runs "$here/given"; git status --porcelain > "$here/status"; echo "$HIVE_TESTS_ON" > "$here/on"; printf '%s' '${answered("s1", { report: says })}'`,
    gh: 'touch "$(dirname "$0")/asked"',
    ssh: 'touch "$(dirname "$0")/asked"',
  });
  setEnv(t, "HIVE_TESTS_ON", "mini");
  const { checkout, commitToOrigin } = clonedRepo(t);
  const full = commitToOrigin("new", "From origin\n");
  const commit = full.slice(0, 7);
  writeFileSync(path.join(checkout, "notes.txt"), "Mine");
  const before = stateOf(checkout);
  const uses = () => readLines<Use>(path.join(process.env.HOME!, ".hive/compute.jsonl"));
  const counted = uses().length;

  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.deepEqual(
    [...stdout.matchAll(/^Run (\d+) of 10 (passed|failed), in \d+ seconds?\.$/gm)].map(([, n, how]) => `${n} ${how}`),
    Array.from({ length: 10 }, (_, i) => `${i + 1} ${[2, 5, 9].includes(i + 1) ? "failed" : "passed"}`),
  );
  const file = /^The report is kept in (.*)$/m.exec(stdout)![1]!;
  const report = readFileSync(file, "utf8");
  assert.ok(stdout.includes(plain(report)), "the terminal doesn't act on what the agent wrote");
  assert.ok(report.startsWith(`10 runs on ${commit}: 7 passed, 3 failed.\n`), report);
  assert.ok(report.endsWith(`: run-10.txt\n\n${says}\n`), report);
  assert.equal(path.dirname(path.dirname(file)), path.join(checkout, ".git/hive-reports"));
  const message = readFileSync(path.join(folder, "message"), "utf8");
  assert.ok(message.includes(`10 runs on ${commit}: 7 passed, 3 failed.\n`), message);
  for (let n = 1; n <= 10; n++) {
    const how = new RegExp(`^- Run ${n} ${[2, 5, 9].includes(n) ? "failed" : "passed"}, .*: run-${n}\\.txt$`, "m");
    for (const text of [report, message]) assert.match(text, how);
    for (const runs of [path.dirname(file), path.join(folder, "given")]) assert.equal(readFileSync(path.join(runs, `run-${n}.txt`), "utf8"), `From origin\ntest ${n}\na warning\n`);
  }
  assert.equal(readFileSync(path.join(folder, "status"), "utf8"), "?? left\n", "git ignores the runs that the agent is given");
  assert.equal(readFileSync(path.join(folder, "on"), "utf8"), "\n", "the agent's own runs of the tests are here too");
  assert.deepEqual(stateOf(checkout), before);
  assert.ok(!existsSync(path.join(folder, "asked")), "it asks no tracker and no other machine");

  assert.deepEqual(uses().slice(counted).map(({ repo }) => repo), Array.from({ length: 10 }, () => path.basename(checkout)));
  const logged = readLog(path.join(checkout, ".git/hive-log.jsonl"));
  assert.deepEqual(
    logged.map(({ time: _, seconds, ...rest }) => ({ ...rest, timed: seconds !== undefined })),
    Array.from({ length: 10 }, (_, i) => {
      // The first run leaves a file, which git doesn't ignore here.
      const line = { step: "flaky-tests/tests", commit: full, ...(i > 0 ? { uncommitted: true } : {}) };
      return [{ ...line, event: "started", timed: false }, { ...line, event: [2, 5, 9].includes(i + 1) ? "failed" : "passed", timed: true }];
    }).flat(),
  );
});

/** Each row is how the two runs of a routine end, and what its report says of them. */
const ENDS: [what: string, script: string, says: RegExp][] = [
  ["passed", "exit 0", /: 2 passed, 0 failed\.\n\nEvery run passed\.\n/],
  ["failed", "exit 1", /: 0 passed, 2 failed\.\n\nEvery run failed, so the tests fail on this commit\.\n/],
  ["passed once and failed once", "exit $((n - 1))", /: 1 passed, 1 failed\.\n\nThe tests passed in some runs and failed in others, on the same commit\.\n/],
];

for (const [what, script, says] of ENDS) {
  test(`the report of tests that ${what} says so`, async (t) => {
    commands(t, { just: numbered(script) });
    const routine = mkdtempSync(path.join(tmpdir(), "hive-routine-"));
    t.after(() => rmSync(routine, { recursive: true }));
    writeFileSync(path.join(routine, "factory.yaml"), 'schemaVersion: "0.1"\nname: Twice\nrepositories: []\nworkerDefaults: { model: opus }\nx-test-runs: 2\n');
    const report = await runRoutine(routine, clonedRepo(t).checkout);
    assert.match(report!.text, says);
    if (what === "failed") assert.doesNotMatch(report!.text, /flaky/i);
  });
}

test("when the agent gives no answer, hive do says why and fails, and the counts and the output of the runs are kept", (t) => {
  commands(t, { just: numbered('echo "test $n"; [ "$n" != 4 ]') });
  fakeClaude(t, [JSON.stringify({ type: "result", session_id: "s1", is_error: true, result: "Not logged in" })], 1);
  const { checkout } = clonedRepo(t);
  const before = stateOf(checkout);
  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  const why = "The agent gave no report: the session ended with no answer: Not logged in\n";
  assert.deepEqual([status, stderr], [1, why]);
  const file = /^The report is kept in (.*)$/m.exec(stdout)![1]!;
  const report = readFileSync(file, "utf8");
  assert.match(report, /: 9 passed, 1 failed\.\n/);
  assert.ok(report.endsWith(`: run-10.txt\n\n${why}`), report);
  for (let n = 1; n <= 10; n++) assert.equal(readFileSync(path.join(path.dirname(file), `run-${n}.txt`), "utf8"), `test ${n}\n`);
  assert.deepEqual(stateOf(checkout), before);
});

const TESTS = "the second run is on";
const AGENT = "the agent is at work";

/** Each row is a way to stop hive do, when, and how many runs of the tests have ended by then. */
const STOPS: [how: string, when: string, ended: number, stop: (pid: number) => void][] = [
  ["Ctrl-C", TESTS, 1, (pid) => process.kill(-pid, "SIGINT")], // It reaches all that runs in the terminal.
  ["SIGTERM", TESTS, 1, (pid) => process.kill(pid, "SIGTERM")],
  ["SIGHUP", TESTS, 1, (pid) => process.kill(pid, "SIGHUP")],
  ["Ctrl-C", AGENT, 10, (pid) => process.kill(-pid, "SIGINT")],
  ["SIGTERM", AGENT, 10, (pid) => process.kill(pid, "SIGTERM")],
];

/** A claude that runs the tests in a process group of their own, as Claude Code does with any command, and leaves them when it is stopped. */
const TESTING = `const { spawn } = require("node:child_process");
const { writeFileSync } = require("node:fs");
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
  writeFileSync(process.argv[2], signal);
  process.exit(1);
});
spawn("hive", ["test"], { stdio: "ignore", detached: true });
`;

for (const [how, when, ended, stop] of STOPS) {
  test(`${how} while ${when} stops hive do, its tests and its agent, and nothing is left`, async (t) => {
    const folder = commands(t, {
      just: numbered(`[ "$n" -le ${ended} ] && exit 0; trap 'sleep 0.5; touch "$here/stopped"; exit 1' INT TERM HUP; touch "$here/began"; while :; do sleep 0.05; done`),
      claude: `here=$(dirname "$0"); exec "${process.execPath}" "$here/testing.cjs" "$here/agent-stopped"`,
    });
    writeFileSync(path.join(folder, "testing.cjs"), TESTING);
    const runs = () => (existsSync(path.join(folder, "runs")) ? readFileSync(path.join(folder, "runs"), "utf8") : "");
    const { checkout } = clonedRepo(t);
    const before = stateOf(checkout);
    const running = spawn(process.execPath, [CLI, "do", "flaky-tests"], { cwd: checkout, stdio: "ignore", detached: true });
    for (let n = 1; n <= ended; n++) await until(`run ${n} is on`, () => runs().length >= "run\n".length * n);
    await until(when, () => existsSync(path.join(folder, "began")));
    assert.notDeepEqual(stateOf(checkout), before, "it has a checkout of its own meanwhile");
    remember();
    stop(running.pid!);
    const [code] = await once(running, "exit");
    assert.equal(code, 130);
    assert.ok(existsSync(path.join(folder, "stopped")), "it waited for the tests to stop");
    assert.equal(existsSync(path.join(folder, "agent-stopped")), when === AGENT, "the agent was stopped, if there was one");
    assert.equal(runs(), "run\n".repeat(ended + 1), "no other run started");
    assert.deepEqual(stateOf(checkout), before);
    assert.ok(!existsSync(path.join(checkout, ".git/hive-reports")));
  });
}

test("Ctrl-C while git makes the routine's checkout leaves nothing of it", async (t) => {
  const { checkout } = clonedRepo(t);
  const [hook, began] = [path.join(checkout, ".git/hooks/post-checkout"), path.join(checkout, ".git/began")];
  mkdirSync(path.dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\ntouch "${began}"\nexec sleep 1000\n`, { mode: 0o755 });
  const before = stateOf(checkout);
  const running = spawn(process.execPath, [CLI, "do", "flaky-tests"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("git runs the hook", () => existsSync(began));
  remember();
  process.kill(-running.pid!, "SIGINT");
  const [code] = await once(running, "exit");
  assert.equal(code, 130);
  assert.deepEqual(stateOf(checkout), before);
});

test("when the tests can't be run, hive do says why, and leaves nothing", (t) => {
  const { checkout } = clonedRepo(t);
  const before = stateOf(checkout);
  const where = (name: string) => spawnSync("which", [name], { encoding: "utf8" }).stdout.trim();
  setEnv(t, "PATH", commands(t, Object.fromEntries(["git", "ps"].map((name) => [name, `exec "${where(name)}" "$@"`]))));
  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  assert.deepEqual([status, stdout, stderr], [1, "", "The tests couldn't be run: just isn't installed, or isn't on your PATH\n"]);
  assert.deepEqual(stateOf(checkout), before);
  assert.ok(!readdirSync(path.join(checkout, ".git")).includes("hive-reports"));
});

/** Each row is what hive do is given that is no routine, how it ends, and what it says before the list. */
const LISTED: [args: string[], status: number, says: string][] = [
  [[], 0, ""],
  [["nope"], 1, "There is no routine nope.\n"],
  [["../factories/default"], 1, "There is no routine ../factories/default.\n"],
];

for (const [args, expected, says] of LISTED) {
  test(`hive do ${args.join(" ") || "with no name"} lists the routines`, () => {
    const { status, stdout, stderr } = hive(import.meta.dirname, "do", ...args);
    const [said, other] = expected === 0 ? [stdout, stderr] : [stderr, stdout];
    assert.deepEqual([status, other], [expected, ""]);
    assert.ok(said.startsWith(`${says}The routines, each run with node ${CLI} do <routine>:\n`), said);
    assert.match(said, /^  flaky-tests +\S/m);
  });
}
