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
import { BENCHES, SUITE, atStart, benchRepo, claudeThat, done, inBenches, keptIn, linesIn, oneTask, printedIn, textIn, writeSuite } from "./suite-shared.ts";

/** A suite whose trials are judged. */
const SCORED = `${SUITE}correctnessScorer: { model: opus }\n`;

/** Has a claude whose steps answer at once, and whose judge is at work until there is a file `go` in `box`, and then gives right. Gives back whether the judge is at work. */
function workingJudge(t: TestContext, box: string): () => boolean {
  claudeThat(t, [done(1), judged("right")], `case "$*" in *'"label"'*)\ntrap 'exit 1' INT\ntouch "${box}/judging"\nwhile [ -d "${box}" ] && [ ! -e "${box}/go" ]; do sleep 0.05; done ;;\nesac`);
  return () => existsSync(path.join(box, "judging"));
}

/** What a stand-in for just does for tests that go on until they are interrupted, which it says by the file `testing` in `box`. */
const goesOn = (box: string) => `trap 'exit 1' INT\ntouch "${box}/testing"\nwhile [ -d "${box}" ]; do sleep 0.05; done`;

/** Starts hive bench with a process group of its own, as in a terminal, or the interrupt would reach these tests. */
function running(checkout: string, ...args: string[]) {
  const bench = spawn(process.execPath, [CLI, "bench", ...args], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const said = { out: "", err: "" };
  bench.stdout.setEncoding("utf8").on("data", (text) => (said.out += text));
  bench.stderr.setEncoding("utf8").on("data", (text) => (said.err += text));
  /** Does `act`, and gives the exit code of hive bench once it has ended. */
  const endsBy = async (act: () => void): Promise<number | null> => {
    remember();
    const closed = once(bench, "close", { signal: AbortSignal.timeout(60_000) });
    closed.catch(() => {}); // What fails before it is awaited is what there is to say.
    act();
    const [code] = (await closed) as [number | null];
    return code;
  };
  return { pid: bench.pid!, said, endsBy };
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
  /** Whether the tests at the commit that the task starts from are under way too. Otherwise they have ended by then. */
  atStart?: boolean;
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
      commands(t, { just: `${TAKES_AREAS}${atStart("exit 0")}[ -e "${box}/ran" ] || { touch "${box}/ran"; exit; }\n${goesOn(box)}` });
      return () => existsSync(path.join(box, "testing"));
    },
    stop: CTRL_C,
    nth: 2,
  },
  { what: "Ctrl-C while a trial's judge is at work", suite: SCORED, set: workingJudge, stop: CTRL_C, nth: 1 },
  {
    what: "Ctrl-C while the tests at a task's commit run and its trial's agent is at work",
    set: (t, box) => {
      const isAtWork = AT_AGENT(t, box);
      commands(t, { just: `${TAKES_AREAS}${atStart(goesOn(box))}` });
      return () => isAtWork() && existsSync(path.join(box, "testing"));
    },
    stop: CTRL_C,
    nth: 1,
    atStart: true,
  },
  {
    // The clone is made all the same, so that only the interrupt itself says that the tests aren't to run. Those would go on, since they never got it.
    what: "Ctrl-C while the repo for the tests at a task's commit is made",
    set: (t, box) => {
      fakeClaude(t, [done(1)]);
      const git = `PATH="${process.env.PATH}"\ncase "$*" in *clone*-start/repo) git "$@" || exit\ntrap 'exit 0' INT\ntouch "${box}/cloned"\nwhile [ -d "${box}" ]; do sleep 0.05; done ;; esac\nexec git "$@"`;
      commands(t, { git, just: `${TAKES_AREAS}${atStart(goesOn(box))}` });
      return () => existsSync(path.join(box, "cloned"));
    },
    stop: CTRL_C,
    nth: 1,
    atStart: true,
  },
];
for (const { what, suite: text, set, stop, nth, atStart: isAtStart = false } of STOPPING) {
  test(`${what} stops the whole benchmark: no other trial starts, what is under way gets no line, and no repo of it is left`, async (t) => {
    const repo = benchRepo(t);
    const { checkout } = repo;
    const suite = oneTask(repo, text);
    const box = path.dirname(checkout);
    commands(t, { just: TAKES_AREAS, git: `case " $* " in *" clone "*) echo "$*" >> "${box}/clones" ;; esac\nPATH="${process.env.PATH}" exec git "$@"` });
    const isThere = set(t, box);
    const { pid, said, endsBy } = running(checkout, suite, "--runs", "3");
    const kept = () => keptIn(checkout)[0] ?? "none";
    const started = () => linesIn(checkout, "hive-bench", kept(), "starts.jsonl");
    await until("the trial has got there", () => isThere() && (isAtStart || started().length === 1), 60);
    const code = await endsBy(() => stop(pid, path.join(BENCHES, kept(), `one-as-is-${nth}`, "repo-worktrees/lab-1-the-card-one")));
    assert.equal(code, 130, said.err);
    assert.equal(textIn(path.join(box, "clones")).trim().split("\n").length, nth + 1, "the start and each trial that starts have a clone made for them, and none came after the one that was stopped");
    const [id, ...others] = keptIn(checkout);
    assert.deepEqual(others, []);
    const ended = Array.from({ length: nth - 1 }, (_, i) => i + 1);
    assert.deepEqual(linesIn(checkout, "hive-bench", id!, "trials.jsonl").map(({ n, ended }) => [n, ended]), ended.map((n) => [n, "done"]));
    assert.deepEqual(started(), isAtStart ? [] : [{ task: "one", testsPassed: true }]);
    assert.deepEqual(printedIn(said.out).starts, isAtStart ? [] : ["one, at its start: tests passed"]);
    const names = readdirSync(path.join(checkout, ".git/hive-bench", id!)).filter((name) => !name.endsWith(".jsonl"));
    assert.deepEqual(names.sort(), [...ended.map((n) => `one-as-is-${n}`), ...(isAtStart ? [] : ["one-start"])], "nothing is kept of what was stopped");
    assert.deepEqual(linesIn(checkout, "hive-bench.jsonl").map(({ ended }) => ended), [undefined, "stopped"]);
    assert.equal(said.err, `${id} was stopped, when ${nth - 1} of its 3 trials had ended.\n`);
    assert.deepEqual(inBenches(), []);
  });
}

/** Each row is the task whose start's tests run as Ctrl-C comes, those whose have ended by then, and what hive says of the others. */
const ONLY_STARTS: [at: string, before: string[], says: string][] = [
  ["one", [], "2 tasks, which have no line in starts.jsonl."],
  ["two", ["one"], "1 task, which has no line in starts.jsonl."],
];
for (const [at, before, says] of ONLY_STARTS) {
  test(`Ctrl-C once all trials have ended, while the tests at the commit of the task ${at} run, stops only those, and the benchmark is done`, async (t) => {
    const { checkout, commitToOrigin, suite } = benchRepo(t);
    const box = path.dirname(checkout);
    const commit = commitToOrigin("hive.yaml", "commands: 5\n"); // hive starts no card there, so that each trial ends at once and runs no tests, which would wait until those at the start have ended.
    writeSuite(suite, { one: { commit }, two: { commit } });
    commands(t, { just: `${TAKES_AREAS}case "$PWD" in *"/${at}-start/repo") ;; *) exit 0 ;; esac\n${goesOn(box)}` });
    const { pid, said, endsBy } = running(checkout, suite);
    const lines = (file: string) => linesIn(checkout, "hive-bench", keptIn(checkout)[0] ?? "none", file);
    await until("only the tests at the start run", () => existsSync(path.join(box, "testing")) && lines("trials.jsonl").length === 2, 60);
    const code = await endsBy(() => CTRL_C(pid));
    assert.equal(said.err, `hive was stopped before it had run the tests at the start of ${says}\n`);
    assert.equal(code, 0);
    const [id] = keptIn(checkout);
    assert.deepEqual(lines("starts.jsonl"), before.map((task) => ({ task, testsPassed: true })));
    assert.deepEqual(lines("trials.jsonl").map(({ task, ended }) => [task, ended]), [["one", "failed"], ["two", "failed"]]);
    const { starts, others } = printedIn(said.out);
    assert.deepEqual(starts, before.map((task) => `${task}, at its start: tests passed`));
    assert.ok(others.at(-2)!.startsWith(`${id} has ended. `), said.out);
    const names = readdirSync(path.join(checkout, ".git/hive-bench", id!)).filter((name) => !name.endsWith(".jsonl"));
    assert.deepEqual(names, before.map((task) => `${task}-start`));
    assert.deepEqual(linesIn(checkout, "hive-bench.jsonl").map(({ ended }) => ended), [undefined, "done"]);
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
  const { said, endsBy } = running(checkout, suite);
  await until("the judge is at work", isThere, 60);
  const [id] = keptIn(checkout);
  const { status, stdout, stderr } = hive(path.join(BENCHES, id!, "one-as-is-1/repo-worktrees/lab-1-the-card-one"), "stop");
  assert.deepEqual([status, stdout, stderr], [1, "", "This trial has ended, so there is nothing to stop.\n"]);
  const code = await endsBy(() => writeFileSync(path.join(box, "go"), ""));
  assert.deepEqual([code, said.err], [0, ""]);
  assert.deepEqual(linesIn(checkout, "hive-bench", id!, "trials.jsonl").map(({ ended, correct }) => [ended, correct]), [["done", "right"]]);
  assert.deepEqual(inBenches(), []);
});
