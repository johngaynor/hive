// How Ctrl-C and hive stop end a hive bench that is under way.
// Starts hive: bench, stop, test
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { holdOf, runnerOf } from "../../src/card/run-file.ts";
import { readServicesWait } from "../../src/services/wait.ts";
import { SERVICES_YAML, TAKES_AREAS, commands, fakeClaude, fakeDocker, until } from "../fake-claude.ts";
import { CLI, hive, workingClaude } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";
import { BENCHES, benchRepo, done, inBenches, keptIn, linesIn, oneTask, textIn } from "./suite-shared.ts";

interface Stopping {
  what: string;
  /** Sets what is at work, and gives back whether the trial that is to be stopped has got to it, by its worktree. */
  set: (t: TestContext, box: string) => (worktree: string) => boolean;
  stop: (pid: number, worktree: string) => void;
  /** The files that the task's commit has. */
  files?: Record<string, string>;
  /** Which of the 3 trials is stopped, from 1. Those before it have ended. */
  nth: number;
}
const CTRL_C = (pid: number) => process.kill(-pid, "SIGINT"); // As a terminal does, to all that runs in it.
const AT_AGENT: Stopping["set"] = (t) => {
  const { started } = workingClaude(t);
  return () => existsSync(started);
};
const STOPPING: Stopping[] = [
  { what: "Ctrl-C while a trial's agent is at work", set: AT_AGENT, stop: CTRL_C, nth: 1 },
  {
    what: "hive stop in the worktree of a trial whose agent is at work",
    set: AT_AGENT,
    stop: (_, worktree) => {
      const { status, stdout, stderr } = hive(worktree, "stop");
      assert.deepEqual([status, stdout, stderr], [0, "The whole benchmark that this trial is of was stopped with it. Its hive bench removes the trials' repos, and says so when it can't.\n", ""]);
    },
    nth: 1,
  },
  {
    what: "Ctrl-C while a later trial's tests run",
    set: (t, box) => {
      fakeClaude(t, [done(1)]);
      commands(t, { just: `${TAKES_AREAS}[ -e "${box}/ran" ] || { touch "${box}/ran"; exit; }\ntrap 'exit 1' INT\ntouch "${box}/testing"\nwhile [ -d "${box}" ]; do sleep 0.05; done` });
      return () => existsSync(path.join(box, "testing"));
    },
    stop: CTRL_C,
    nth: 2,
  },
  {
    what: "Ctrl-C while a trial waits for a slot for its services",
    set: (t) => {
      fakeClaude(t, [done(1)]);
      fakeDocker(t).memory({ pressure: 4 });
      return (worktree) => existsSync(worktree) && readServicesWait(worktree) !== null;
    },
    stop: CTRL_C,
    files: { "hive.yaml": SERVICES_YAML },
    nth: 1,
  },
];
for (const { what, set, stop, files = {}, nth } of STOPPING) {
  test(`${what} stops the whole benchmark: no other trial starts, the one under way gets no line, and no trial's repo is left`, async (t) => {
    const repo = benchRepo(t);
    const { checkout, commitToOrigin } = repo;
    for (const [name, text] of Object.entries(files)) commitToOrigin(name, text);
    const suite = oneTask(repo);
    const box = path.dirname(checkout);
    commands(t, { just: TAKES_AREAS, git: `case " $* " in *" clone "*) echo "$*" >> "${box}/clones" ;; esac\nPATH="${process.env.PATH}" exec git "$@"` });
    const isThere = set(t, box);
    // It has a process group of its own, as in a terminal, or the interrupt would reach these tests.
    const running = spawn(process.execPath, [CLI, "bench", suite, "--runs", "3"], { cwd: checkout, stdio: ["ignore", "ignore", "pipe"], detached: true });
    let said = "";
    running.stderr.setEncoding("utf8").on("data", (text) => (said += text));
    const worktree = () => path.join(BENCHES, keptIn(checkout)[0] ?? "none", `one-as-is-${nth}`, "repo-worktrees/lab-1-the-card-one");
    await until("the trial has got there", () => isThere(worktree()), 60);
    remember();
    const closed = once(running, "close", { signal: AbortSignal.timeout(60_000) });
    closed.catch(() => {}); // What fails before it is awaited is what there is to say.
    stop(running.pid!, worktree());
    const [code] = (await closed) as [number | null];
    assert.equal(code, 130, said);
    assert.equal(textIn(path.join(box, "clones")).trim().split("\n").length, nth, "each trial that starts has a clone made for it, and none came after the one that was stopped");
    const [id, ...others] = keptIn(checkout);
    assert.deepEqual(others, []);
    const ended = Array.from({ length: nth - 1 }, (_, i) => i + 1);
    assert.deepEqual(linesIn(checkout, "hive-bench", id!, "trials.jsonl").map(({ n, ended }) => [n, ended]), ended.map((n) => [n, "done"]));
    const names = readdirSync(path.join(checkout, ".git/hive-bench", id!)).filter((name) => name !== "trials.jsonl");
    assert.deepEqual(names, ended.map((n) => `one-as-is-${n}`), "nothing is kept of the one that was stopped");
    assert.deepEqual(linesIn(checkout, "hive-bench.jsonl").map(({ ended }) => ended), [undefined, "stopped"]);
    assert.equal(said, `${id} was stopped, when ${nth - 1} of its 3 trials had ended.\n`);
    assert.deepEqual(inBenches(), []);
  });
}

test("hive stop in the worktree of a trial that ends once hive stop has looked at it says so, and the benchmark goes on, while its hive bench is still bringing the trial's services down", async (t) => {
  const repo = benchRepo(t);
  const { checkout } = repo;
  const { started, finish } = workingClaude(t, [done(1)]);
  // hive stop looks for the hold once it has looked at the run, and waits there until hive bench runs docker, after it saved how the trial ended. That docker goes on until hive stop has ended.
  const here = commands(t, {
    just: TAKES_AREAS,
    docker: `touch "$(dirname "$0")/down"\nwhile [ -e "$0" ] && [ ! -e "$(dirname "$0")/over" ]; do sleep 0.05; done`,
    git: `case "$STOPPING $*" in "yes "*hive-stopped*) touch "$(dirname "$0")/looked"; while [ -e "$0" ] && [ ! -e "$(dirname "$0")/down" ]; do sleep 0.05; done ;; esac\nPATH="${process.env.PATH}" exec git "$@"`,
  });
  const running = spawn(process.execPath, [CLI, "bench", oneTask(repo), "--runs", "2"], { cwd: checkout, stdio: ["ignore", "ignore", "pipe"], detached: true });
  let said = "";
  running.stderr.setEncoding("utf8").on("data", (text) => (said += text));
  await until("the trial's agent is at work", () => existsSync(started), 60);
  remember();
  const closed = once(running, "close", { signal: AbortSignal.timeout(60_000) });
  closed.catch(() => {}); // What fails before it is awaited is what there is to say.
  const worktree = path.join(BENCHES, keptIn(checkout)[0]!, "one-as-is-1/repo-worktrees/lab-1-the-card-one");
  writeFileSync(path.join(worktree, ".hive-services.env"), ""); // hive bench then brings them down as the trial stops.
  const stopping = promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: worktree, env: { ...process.env, STOPPING: "yes" } });
  stopping.catch(() => {});
  await until("hive stop has looked at the run", () => existsSync(path.join(here, "looked")));
  finish();
  await assert.rejects(stopping, { code: 1, stdout: "", stderr: "This trial has ended, so there is nothing to stop.\n" });
  assert.equal(holdOf(worktree).isOn(), false);
  assert.equal(runnerOf(worktree), running.pid, "hive bench still had the trial");
  writeFileSync(path.join(here, "over"), "");
  assert.deepEqual([await closed, said], [[0, null], ""]);
  assert.deepEqual(linesIn(checkout, "hive-bench", keptIn(checkout)[0]!, "trials.jsonl").map(({ n, ended }) => [n, ended]), [[1, "done"], [2, "done"]]);
  assert.deepEqual(inBenches(), []);
});
