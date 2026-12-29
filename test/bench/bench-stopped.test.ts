// How Ctrl-C and hive stop end a hive bench that is under way.
// Starts hive: bench, stop, test
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { TAKES_AREAS, commands, fakeClaude, until } from "../fake-claude.ts";
import { CLI, hive, workingClaude } from "../fake-cli.ts";
import { judged } from "../fake-scorer.ts";
import { remember } from "../leftovers.ts";
import { BENCHES, SUITE, benchRepo, claudeThat, done, inBenches, keptIn, linesIn, oneTask, textIn } from "./suite-shared.ts";

/** A suite whose trials are judged. */
const SCORED = `${SUITE}correctnessScorer: { model: opus }\n`;

/** Has a claude whose steps answer at once, and whose judge is at work until there is a file `go` in `box`, and then gives right. Gives back whether the judge is at work. */
function workingJudge(t: TestContext, box: string): () => boolean {
  claudeThat(t, [done(1), judged("right")], `case "$*" in *'"label"'*)\ntrap 'exit 1' INT\ntouch "${box}/judging"\nwhile [ -d "${box}" ] && [ ! -e "${box}/go" ]; do sleep 0.05; done ;;\nesac`);
  return () => existsSync(path.join(box, "judging"));
}

interface Stopping {
  what: string;
  /** The text of the suite, when it isn't SUITE. */
  suite?: string;
  /** Sets what is at work, and gives back whether the trial that is to be stopped has got to it. */
  set: (t: TestContext, box: string) => () => boolean;
  stop: (pid: number, worktree: string) => void;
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
  { what: "Ctrl-C while a trial's judge is at work", suite: SCORED, set: workingJudge, stop: CTRL_C, nth: 1 },
];
for (const { what, suite: text, set, stop, nth } of STOPPING) {
  test(`${what} stops the whole benchmark: no other trial starts, the one under way gets no line, and no trial's repo is left`, async (t) => {
    const repo = benchRepo(t);
    const { checkout } = repo;
    const suite = oneTask(repo, text);
    const box = path.dirname(checkout);
    commands(t, { just: TAKES_AREAS, git: `case " $* " in *" clone "*) echo "$*" >> "${box}/clones" ;; esac\nPATH="${process.env.PATH}" exec git "$@"` });
    const isThere = set(t, box);
    // It has a process group of its own, as in a terminal, or the interrupt would reach these tests.
    const running = spawn(process.execPath, [CLI, "bench", suite, "--runs", "3"], { cwd: checkout, stdio: ["ignore", "ignore", "pipe"], detached: true });
    let said = "";
    running.stderr.setEncoding("utf8").on("data", (text) => (said += text));
    const worktree = () => path.join(BENCHES, keptIn(checkout)[0] ?? "none", `one-as-is-${nth}`, "repo-worktrees/lab-1-the-card-one");
    await until("the trial has got there", isThere, 60);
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

test("hive stop in the worktree of a trial whose judge is at work says that the trial has ended, and the judge and the benchmark go on", async (t) => {
  const repo = benchRepo(t);
  const { checkout } = repo;
  const suite = oneTask(repo, SCORED);
  const box = path.dirname(checkout);
  commands(t, { just: TAKES_AREAS });
  const isThere = workingJudge(t, box);
  const running = spawn(process.execPath, [CLI, "bench", suite], { cwd: checkout, stdio: ["ignore", "ignore", "pipe"], detached: true }); // As above.
  let said = "";
  running.stderr.setEncoding("utf8").on("data", (text) => (said += text));
  await until("the judge is at work", isThere, 60);
  const closed = once(running, "close", { signal: AbortSignal.timeout(60_000) });
  closed.catch(() => {}); // As above.
  const [id] = keptIn(checkout);
  const { status, stdout, stderr } = hive(path.join(BENCHES, id!, "one-as-is-1/repo-worktrees/lab-1-the-card-one"), "stop");
  assert.deepEqual([status, stdout, stderr], [1, "", "This trial has ended, so there is nothing to stop.\n"]);
  writeFileSync(path.join(box, "go"), "");
  const [code] = (await closed) as [number | null];
  assert.deepEqual([code, said], [0, ""]);
  assert.deepEqual(linesIn(checkout, "hive-bench", id!, "trials.jsonl").map(({ ended, correct }) => [ended, correct]), [["done", "right"]]);
  assert.deepEqual(inBenches(), []);
});
