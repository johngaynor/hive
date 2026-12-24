// Starts hive: run, resume, stop
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { readLog } from "../../src/card/log.ts";
import type { Entry } from "../../src/card/log.ts";
import { logSummary } from "../../src/card/log-summary.ts";
import { runCard } from "../../src/card/run.ts";
import { isLocked, readRun, saveRun } from "../../src/card/run-file.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { isSampled } from "../../src/card/score.ts";
import { END, readFactory } from "../../src/factory/factory.ts";
import { git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { answered, clonedRepo, commitAll, copyOfFactory, event, fakeClaude, fakeGh, newRun, setEnv, until, withoutApp } from "../fake-claude.ts";
import { CLI, asks, hive } from "../fake-cli.ts";
import { drawing } from "../fake-random.ts";
import { remember } from "../leftovers.ts";

/** Gives the factory in `folder` a scorer that says good, which passes, or bad, and gives back `folder`. `more` is further settings of it, each on a line. */
function withScorer(folder: string, slug: string, stages: string, ...more: string[]): string {
  const scorer = path.join(folder, "scorers", slug);
  mkdirSync(scorer, { recursive: true });
  const labels = "labels:\n  - { value: good, score: 1, description: It says who it is for. }\n  - { value: bad, score: 0.5 }\npassingScore: 0.8";
  writeFileSync(path.join(scorer, "scorer.md"), `---\nname: The ${slug}\nstages: [${stages}]\n${[labels, ...more].join("\n")}\n---\nIs the ${slug} right?\n`);
  return folder;
}

const done = (handoff: string, next?: string) => answered("main", { status: "done", handoff, ...(next !== undefined && { next }) });
const judged = (label: string, cost = 0.09) => answered("judge", { label, why: "It says so." }, cost);
const handedOff = (step: string, next: string): Handoff => ({ step, text: `The ${step}.`, next, session: "main", answers: [] });

/** The value of an argument that claude was given, or undefined when it wasn't. */
const given = (args: string[], flag: string) => args.find((arg) => arg.startsWith(`--${flag}=`))?.slice(flag.length + 3);
const schemaIn = (args: string[]) => JSON.parse(given(args, "json-schema")!) as { properties: Record<string, unknown> };
const isJudge = ({ args }: { args: string[] }) => "label" in schemaIn(args).properties;

/** The lines of the log on scores, without what no test can know. */
function scoresIn(checkout: string): Partial<Entry>[] {
  const lines = readLog(path.join(checkout, ".git/hive-log.jsonl")).filter(({ step }) => step.endsWith("/score"));
  return lines.map(({ time, card, run, seconds, ...rest }) => {
    assert.equal(card, "a-card");
    assert.equal(typeof run, "string");
    assert.equal(typeof seconds, rest.event === "started" ? "undefined" : "number");
    return rest;
  });
}

/** A card in a worktree, to go through the factory in `folder` from after `handoffs`. */
function cardIn(t: TestContext, folder: string, ...handoffs: Handoff[]) {
  const { checkout } = clonedRepo(t);
  const { folder: worktree } = makeWorktree(checkout, "A card");
  const run = { ...newRun("A card", worktree), factory: folder, handoffs };
  return { checkout, worktree, run, factory: readFactory(folder) };
}

test("each scorer of a step has a judge of its own grade it before the next step, which only reads, on the scorer's model, and is given the work and hive's own word on its tests", async (t) => {
  const folder = withScorer(withScorer(copyOfFactory(t), "length", "plan", "model: haiku"), "tone", "review, plan", "model: sonnet");
  const claude = fakeClaude(t, [event("assistant", { type: "text", text: "Planning." }) + done("The plan of it."), judged("good"), judged("bad"), asks]);
  const { checkout, worktree, run, factory } = cardIn(t, folder);
  const log = path.join(checkout, ".git/hive-log.jsonl");
  const tested = (tests: number) => appendFileSync(log, `${JSON.stringify({ time: "2026-01-01T00:00:01.000Z", card: "a-card", run: run.started, step: "plan/tests", event: "passed", tests })}\n`);
  tested(111); // As of an earlier time that the step ran.
  const from = git(worktree, "rev-parse", "HEAD");
  const doing = (text: string) => {
    if (text !== "Planning.") return;
    writeFileSync(path.join(worktree, "plan.txt"), "A plan\n");
    commitAll(worktree);
    tested(222);
  };
  assert.equal(await runCard(factory, run, { doing }), "gate");
  const to = git(worktree, "rev-parse", "HEAD");
  assert.notEqual(from, to);

  const calls = claude.calls();
  assert.deepEqual(calls.map(isJudge), [false, true, true, false]);
  for (const [i, [slug, model]] of ([["length", "haiku"], ["tone", "sonnet"]] as const).entries()) {
    const { args, message } = calls[i + 1]!;
    assert.deepEqual(schemaIn(args), { type: "object", properties: { label: { enum: ["good", "bad"] }, why: { type: "string" } }, required: ["label", "why"], additionalProperties: false });
    assert.equal(given(args, "model"), model);
    assert.equal(given(args, "permission-mode"), "manual");
    for (const flag of ["resume", "allowedTools", "effort"]) assert.equal(given(args, flag), undefined, flag);
    const refused = given(args, "disallowedTools")!.split(",");
    for (const tool of ["Edit", "Write", "NotebookEdit", "WebSearch", "WebFetch", "Agent", "Workflow"]) assert.ok(refused.includes(tool), tool);
    for (const part of [`Is the ${slug} right?`, "- `good`: It says who it is for.", "- `bad`", "A card", "The plan of it.", `${from}..${to}`, '"tests":222']) assert.ok(message.includes(part), `${part} is in:\n${message}`);
    assert.ok(!message.includes('"tests":111'), "a line of an earlier time that the step ran is left out");
    assert.doesNotMatch(message, /0\.5|0\.8/, "it isn't told the scores");
    assert.doesNotMatch(given(args, "append-system-prompt")!, /hand-off ends|hive\.yaml/);
  }
});

/** Each row is how the step build, which has a scorer, ends, what claude prints in turn, and how many judges that starts. */
const ENDINGS: [how: string, outputs: string[], judges: number][] = [
  ["done", [done("Built."), judged("good"), asks], 1],
  ["done, and then done again once it was sent back", [done("Built."), judged("good"), done("No test.", "build"), done("Tested."), judged("good"), asks], 2],
  ["needs-human", [asks], 0],
  ["failed", [answered("main", { status: "failed", handoff: "It can't be built." })], 0],
];

for (const [how, outputs, judges] of ENDINGS) {
  test(`a step with a scorer that ends ${how} starts ${judges} of its judges`, async (t) => {
    const claude = fakeClaude(t, outputs);
    const { run, factory } = cardIn(t, withScorer(copyOfFactory(t), "build", "build"), handedOff("plan", "build"));
    await runCard(factory, run);
    assert.equal(claude.calls().length, outputs.length);
    assert.equal(claude.calls().filter(isJudge).length, judges);
  });
}

test("a step that hive skipped starts no judge, since no agent did anything there", async (t) => {
  const claude = fakeClaude(t, [asks]);
  const { checkout, run, factory } = cardIn(t, withScorer(withoutApp(t), "check", "qa"), handedOff("review", "qa"));
  assert.equal(await runCard(factory, run), "gate");
  assert.deepEqual(run.handoffs.map(({ step, skipped }) => [step, skipped]), [["review", undefined], ["qa", true], ["pr", undefined]]);
  assert.deepEqual(claude.calls().map(isJudge), [false]);
  assert.deepEqual(scoresIn(checkout), []);
});

for (const [label, score, passed] of [["good", 1, true], ["bad", 0.5, false]] as const) {
  test(`a step that its judge finds ${label} is logged with that label, its score and that it ${passed ? "passed" : "didn't pass"}, and hive log sums that up`, async (t) => {
    fakeClaude(t, [done("The plan."), judged(label), asks]);
    const { checkout, run, factory } = cardIn(t, withScorer(copyOfFactory(t), "plan", "plan"));
    assert.equal(await runCard(factory, run), "gate");
    const of = { step: "plan/score", scorer: "The plan", scope: "stage" };
    assert.deepEqual(scoresIn(checkout), [
      { ...of, event: "started" },
      { ...of, event: "scored", label, score, passing: 0.8, passed, cost: 0.09, session: "judge" },
    ]);
    assert.match(logSummary(checkout), /^plan\/score: 1 runs, 0 minutes, \$0\.09$/m);
  });
}

/** Each row is how a judge gives no score, what claude prints then, and what the line has beside why. */
const CRASHES: [how: string, output: string | Error, line: Partial<Entry>, why: RegExp][] = [
  ["fails", new Error("Overloaded"), {}, /^the session ended with no answer: Overloaded/],
  ["gives no answer", JSON.stringify({ type: "result", session_id: "judge", total_cost_usd: 0.02, result: "I can't say." }), { cost: 0.02, session: "judge" }, /I can't say\./],
  ["answers outside the labels", judged("superb"), { cost: 0.09, session: "judge" }, /"superb".*good, bad/],
  [
    "has no credit left",
    [
      { type: "assistant", message: { content: [] }, error: "billing_error" },
      { type: "result", session_id: "judge", total_cost_usd: 0, result: "Credit balance is too low" },
    ].map((line) => JSON.stringify(line)).join("\n"),
    { cost: 0, session: "judge", limit: "credits" },
    /^the session stopped/,
  ],
];

for (const [how, output, line, why] of CRASHES) {
  test(`a judge that ${how} is logged as crashed, isn't tried again, and the next step runs`, async (t) => {
    const claude = fakeClaude(t, [done("The plan."), output, asks]);
    const { checkout, run, factory } = cardIn(t, withScorer(copyOfFactory(t), "plan", "plan"));
    assert.equal(await runCard(factory, run), "gate");
    assert.deepEqual(claude.calls().map(isJudge), [false, true, false]);
    assert.deepEqual(run.handoffs.map(({ step }) => step), ["plan", "build"]);
    const [started, { why: said, ...crashed }, ...rest] = scoresIn(checkout) as [Partial<Entry>, Partial<Entry>];
    assert.deepEqual(crashed, { ...started, event: "crashed", ...line });
    assert.match(said!, why);
    assert.deepEqual(rest, []);
  });
}

const stopCard = async (_pid: number, folder: string) => {
  await promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder });
};

/** Each row is a way to stop hive while a judge is at work, the step that it grades, what the card did before that, how hive ends, and what it says. */
const STOPPED: [how: string, stop: (pid: number, folder: string) => unknown, step: string, before: Handoff[], next: string, ends: unknown[], says: RegExp][] = [
  ["hive stop", stopCard, "plan", [], "build", [130, null], /\nStopped before build was done\. To run it again/],
  ["hive stop", stopCard, "pr", [handedOff("qa", "pr")], END, [130, null], /\nStopped after pr was done\. To go on with it:\n.* resume\n$/],
  ["Ctrl-C", (pid) => process.kill(-pid, "SIGINT"), "plan", [], "build", [130, null], /\nStopped before build was done\. To run it again/],
  ["SIGTERM", (pid) => process.kill(pid, "SIGTERM"), "plan", [], "build", [null, "SIGTERM"], /^$/],
];

for (const [how, stop, step, before, next, ends, says] of STOPPED) {
  test(`a judge of ${step} that ${how} stops is logged as killed, and the step stays done`, async (t) => {
    fakeGh(t); // hive stop asks it whether GitHub may still merge a card at its end.
    const claude = fakeClaude(t, [done("It is done.")]);
    const [answers, started] = ["answers", "started"].map((name) => path.join(claude.folder, name)) as [string, string];
    renameSync(path.join(claude.folder, "claude"), answers);
    // A judge waits until it is stopped, and ends too once the test has, which takes the folder away.
    const wait = `trap 'exit 1' INT; touch "${started}"; while [ -d "${claude.folder}" ]; do sleep 0.05; done; exit 1`;
    writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\ncase "$*" in *'"enum":["good","bad"]'*) ${wait} ;; esac\nexec "${answers}" "$@"\n`, { mode: 0o755 });
    const { checkout, worktree, run } = cardIn(t, withScorer(copyOfFactory(t), step, step), ...before);
    saveRun(run);

    // It has a process group of its own, as in a terminal, or the interrupt would reach these tests.
    const running = spawn(process.execPath, [CLI, "resume"], { cwd: worktree, stdio: ["ignore", "ignore", "pipe"], detached: true });
    let printed = "";
    running.stderr.on("data", (text) => (printed += text));
    await until("the judge is at work", () => existsSync(started));
    remember();
    const closed = once(running, "close", { signal: AbortSignal.timeout(10_000) });
    closed.catch(() => {}); // What fails before it is awaited is what there is to say.
    await stop(running.pid!, worktree);
    assert.deepEqual(await closed, ends);
    await until("the judge has ended", () => !isLocked(worktree));

    assert.match(printed, says);
    assert.deepEqual(readRun(worktree)!.handoffs.slice(before.length).map(({ step, next }) => [step, next]), [[step, next]]);
    const lines = readLog(path.join(checkout, ".git/hive-log.jsonl"));
    assert.deepEqual(lines.map(({ step, event }) => [step, event]), [[step, "started"], [step, "done"], [`${step}/score`, "started"], [`${step}/score`, "killed"]]);
    const [began, killed] = scoresIn(checkout);
    assert.deepEqual(killed, { ...began, event: "killed" });
  });
}

for (const [rate, draw, scores] of [[0, 0, false], [25, 2499, true], [25, 2500, false], [100, 9999, true]] as const) {
  test(`at a samplingRate of ${rate}, a draw of ${draw} ${scores ? "has the step scored" : "leaves the step unscored"}`, () => {
    assert.equal(isSampled(rate, draw), scores);
  });
}

test("hive run draws for a scorer each time that a step of its ends done, and scores the step when the draw is below its samplingRate, and draws nothing for one at 0", (t) => {
  const folder = withScorer(withScorer(copyOfFactory(t), "a-never", "plan, build", "samplingRate: 0"), "b-sometimes", "plan, build", "samplingRate: 25");
  const claude = fakeClaude(t, [done("The plan."), judged("good"), done("Built."), asks]);
  const { checkout } = clonedRepo(t);
  setEnv(t, "NODE_OPTIONS", drawing(2499, 2500));
  const { stdout, stderr } = hive(checkout, "run", folder, "A card");
  assert.deepEqual(claude.calls().map(isJudge), [false, true, false, false], stderr);
  assert.deepEqual(scoresIn(checkout).map(({ step, event, scorer }) => [step, event, scorer]), [["plan/score", "started", "The b-sometimes"], ["plan/score", "scored", "The b-sometimes"]]);
  assert.match(stdout, /The b-sometimes gives plan the label good: It says so\./);
  assert.match(readFileSync(path.join(checkout, ".git/hive-log.jsonl"), "utf8"), /"step":"review","event":"needs-human"/);
});
