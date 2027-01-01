// Starts hive: none
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { inspect } from "node:util";
import { SessionError } from "../src/agent/claude.ts";
import { HiveError } from "../src/error.ts";
import { readFactory } from "../src/factory/factory.ts";
import type { Step } from "../src/factory/factory.ts";
import type { Entry } from "../src/card/log.ts";
import { appendLine, logStep, logTests, readLog } from "../src/card/log.ts";
import { runStep } from "../src/card/step.ts";
import { logSummary } from "../src/card/log-summary.ts";
import { runCard } from "../src/card/run.ts";
import { git } from "../src/git/git.ts";
import { readRun } from "../src/card/run-file.ts";
import { makeWorktree } from "../src/git/worktree.ts";
import { FACTORY, answered, clonedRepo, commitAll, event, fakeClaude, loseClaude, modeOf, newRun } from "./fake-claude.ts";

const factory = readFactory(FACTORY);

test("every step is logged as it starts and as it ends, with its own cost, and the log outlives the worktree", async (t) => {
  fakeClaude(t, [
    answered("main", { status: "done", handoff: "The plan." }, 0.5),
    JSON.stringify({ type: "result", session_id: "main", total_cost_usd: 0.75, result: "Out of usage" }),
    "", // It ends before it says anything.
    answered("main", { status: "done", handoff: "Built." }, 2),
    answered("review", { status: "done", handoff: "No test.", next: "build" }, 0.3),
    answered("main", { status: "failed", handoff: "It can't be tested." }, 1.9), // Less than before, as after a session that was stopped.
    answered("main", { status: "needs-human", handoff: "Which test?" }, 2.1),
  ]);
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const run = newRun("A card", folder);
  await assert.rejects(runCard(factory, run), SessionError);
  await assert.rejects(runCard(factory, run), SessionError);
  assert.equal(await runCard(factory, run), "failed");
  assert.equal(await runCard(factory, run), "gate");
  git(checkout, "worktree", "remove", folder);

  const lines = readFileSync(path.join(checkout, ".git/hive-log.jsonl"), "utf8").trim().split("\n");
  const entries = lines.map((line) => JSON.parse(line) as Entry);
  for (const { time, card, run: began, event, seconds } of entries) {
    assert.equal(new Date(time).toISOString(), time);
    assert.deepEqual([card, began], ["a-card", run.started]);
    assert.equal(typeof seconds, event === "started" ? "undefined" : "number");
  }
  const ends = entries.filter(({ event }) => event !== "started");
  assert.deepEqual(entries.map(({ step, event }) => [step, event]), ends.flatMap(({ step, event }) => [[step, "started"], [step, event]]));
  assert.deepEqual(
    ends.map(({ time, card, run: began, seconds, ...rest }) => rest),
    [
      { step: "plan", event: "done", next: "build", cost: 0.5, session: "main" },
      { step: "build", event: "crashed", cost: 0.25, session: "main", why: "the session ended with no answer: Out of usage" },
      { step: "build", event: "crashed", why: "the session ended with no answer: claude exited with 0" },
      { step: "build", event: "done", next: "review", cost: 1.25, session: "main" },
      { step: "review", event: "done", next: "build", cost: 0.3, session: "review" },
      { step: "build", event: "failed", cost: 0, session: "main" },
      { step: "build", event: "needs-human", cost: 0.1, session: "main" },
    ],
  );
});

const RESETS = "2026-12-21T06:00:00.000Z";

/** Each row is what a session prints that stops at a limit, and what the crashed line says of the limit. */
const LIMITED: [what: string, output: string, limit: Partial<Entry>][] = [
  [
    "a usage limit, which resets at a time it gives",
    [
      { type: "system", subtype: "api_retry", attempt: 1, usage_limit: { resets_at: Date.parse(RESETS) / 1000, rate_limit_type: "five_hour" } },
      { type: "assistant", message: { content: [{ type: "text", text: "You've hit your limit" }] }, error: "rate_limit" },
      { type: "result", session_id: "main", total_cost_usd: 0.5, is_error: true, result: "You've hit your limit" },
    ].map((line) => JSON.stringify(line)).join("\n"),
    { limit: "usage", resets: RESETS },
  ],
  [
    "no credit left",
    [
      { type: "assistant", message: { content: [{ type: "text", text: "Credit balance is too low" }] }, error: "billing_error" },
      { type: "result", session_id: "main", total_cost_usd: 0, is_error: true, result: "Credit balance is too low" },
    ].map((line) => JSON.stringify(line)).join("\n"),
    { limit: "credits" },
  ],
];

for (const [what, output, limit] of LIMITED) {
  test(`a step whose session stops at ${what} is logged as crashed, with the limit`, async (t) => {
    fakeClaude(t, [output], 1);
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    await assert.rejects(runCard(factory, newRun("A card", folder)), SessionError);
    const lines = readFileSync(path.join(checkout, ".git/hive-log.jsonl"), "utf8").trim().split("\n");
    const { event, limit: kind, resets, why, ...rest } = JSON.parse(lines.at(-1)!) as Entry;
    assert.deepEqual({ event, limit: kind, resets }, { event: "crashed", resets: undefined, ...limit });
    assert.match(why!, /^the session stopped/);
    assert.deepEqual(["code", "path"].filter((key) => key in rest), [], "claude was started");
  });
}

/** Each row is why claude can't be started, what makes it so for a card in a worktree, and the system's code, or null when the system wasn't asked, and the why that the crashed line then has. */
const UNSTARTED: [what: string, set: (t: TestContext, folder: string) => void, code: string | null, why: RegExp][] = [
  ["there is none on the PATH", (t) => void loseClaude(t), "ENOENT", /^claude isn't installed, or isn't on your PATH$/],
  ["it may not be run", (t) => writeFileSync(loseClaude(t), "#!/bin/sh\n", { mode: 0o644 }), "EACCES", /^\/\S+\/claude isn't a program that you may run, and there is no other claude on your PATH$/],
  [
    "the repo's CLAUDE.md is too long for the arguments of a command",
    (t, folder) => (fakeClaude(t, [answered("main", { status: "done", handoff: "The plan." })]), writeFileSync(path.join(folder, "CLAUDE.md"), "x".repeat(2 * 1024 * 1024))),
    "E2BIG",
    /^spawn E2BIG$/,
  ],
  [
    "the repo's CLAUDE.md has a NUL in it, which Node refuses before it asks the system",
    (t, folder) => (fakeClaude(t, [answered("main", { status: "done", handoff: "The plan." })]), writeFileSync(path.join(folder, "CLAUDE.md"), "Write\0 for the beekeeper.")),
    null,
    /must be a string without null bytes/,
  ],
];

for (const [what, set, code, why] of UNSTARTED) {
  test(`a step whose claude can't be started, since ${what}, is logged as crashed, with ${code === null ? "no code and no PATH" : "the system's code and the PATH, which hive doesn't print"}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    set(t, folder);
    const looked = `${path.join(import.meta.dirname, "../bin")}${path.delimiter}${process.env.PATH}`;
    await assert.rejects(runCard(factory, newRun("A card", folder)), (error: Error) => {
      const printed = error instanceof HiveError ? error.message : inspect(error); // As src/cli.ts prints it.
      assert.ok(!printed.includes(looked), printed);
      return true;
    });
    const { time, card, run, seconds, why: said, ...rest } = readLog(path.join(checkout, ".git/hive-log.jsonl")).at(-1)!;
    assert.deepEqual(rest, { step: "plan", event: "crashed", ...(code !== null && { code, path: looked }) });
    assert.match(said!, why);
  });
}

test("a step that crashed on a file has neither the code nor the path of that error on its line", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const gone = path.join(folder, "gone.txt");
  await assert.rejects(logStep(newRun("A card", folder), "plan", async () => readFileSync(gone) as never), { code: "ENOENT", path: gone });
  const { time, card, run, seconds, why, ...rest } = readLog(path.join(checkout, ".git/hive-log.jsonl")).at(-1)!;
  assert.deepEqual(rest, { step: "plan", event: "crashed" });
  assert.match(why!, /^ENOENT/);
});

/** Each row is the log before a step, which an older hive has written so that all can read it. */
const BEFORE: [what: string, text: string | null][] = [
  ["that hive makes", null],
  ["that was there before", '{"time":"2026-12-13T10:00:00.000Z","card":"b-card","step":"plan","event":"started"}\n'],
];

for (const [what, text] of BEFORE) {
  test(`only the user can read or write a log ${what}, and what git wrote keeps its permissions`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("code.txt");
    const { folder } = makeWorktree(checkout, "A card");
    const log = path.join(checkout, ".git/hive-log.jsonl");
    if (text !== null) {
      writeFileSync(log, text);
      chmodSync(log, 0o644);
    }
    const others = [".git", ".git/HEAD", ".git/config"].map((name) => path.join(checkout, name)).concat(folder, path.join(folder, "code.txt"));
    const before = others.map(modeOf);
    fakeClaude(t, [answered("main", { status: "needs-human", handoff: "Which?" })]);
    assert.equal(await runCard(factory, newRun("A card", folder)), "gate");
    assert.equal(modeOf(log), 0o600);
    assert.ok(readFileSync(log, "utf8").startsWith(text ?? '{"time"'));
    assert.deepEqual(others.map(modeOf), before);
  });
}

test("each run of the tests is logged with the tree of what the checkout had, committed or not, and a run that failed with the tests that did, which hive log counts as flaky when the same tree passed next", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const run = newRun("A card", folder);
  const tests = (code: number, report?: string) => logTests(folder, run, "build", async () => ({ code, stopped: false, seconds: 1, tests: 1, ...(report === undefined ? {} : { report }) }));
  /** What git says of the checkout's own index and files. */
  const state = () => [git(folder, "status", "--porcelain", "--untracked-files=all"), git(folder, "ls-files", "--stage")];

  writeFileSync(path.join(folder, "code.txt"), "Mine\n");
  const before = state();
  await tests(1, "passed one\nfailed a test\n  test/a.test.ts:12:3\n  it broke\nfailed a file that crashed\n  it gave no answer\n");
  assert.deepEqual(state(), before, "the checkout's index and files are as they were");
  commitAll(folder);
  await tests(0, "passed one\n");
  appendFileSync(path.join(checkout, ".git/info/exclude"), "ignored\n");
  writeFileSync(path.join(folder, "ignored"), "");
  await tests(1, "passed one\n");
  writeFileSync(path.join(folder, "new.txt"), "");
  const withNew = state();
  await tests(0);
  assert.deepEqual(state(), withNew, "a new file stays out of the checkout's own index");

  const lines = readLog(path.join(checkout, ".git/hive-log.jsonl"));
  const committed = git(folder, "rev-parse", "HEAD^{tree}");
  const newTree = lines.at(-1)?.tree;
  assert.deepEqual(
    lines.map(({ event, tree, failedTests }) => [event, tree, failedTests]),
    [
      ["started", committed, undefined],
      ["failed", committed, [{ name: "a test", file: "test/a.test.ts" }, { name: "a file that crashed" }]],
      ["started", committed, undefined],
      ["passed", committed, undefined],
      ["started", committed, undefined],
      ["failed", committed, undefined],
      ["started", newTree, undefined],
      ["passed", newTree, undefined],
    ],
  );
  assert.match(newTree!, /^[0-9a-f]{40}$/);
  assert.notEqual(newTree, committed);
  assert.equal(logSummary(folder).split("\n").at(-1), "Flaky runs: 1, on 1 card", "the third run failed on a tree that passed only before it");
});

/** Each row is what is wrong with the log by the time that a step ends. */
const SPOILED: [what: string, spoil: (log: string) => void][] = [
  ["was deleted", (log) => rmSync(log)],
  ["has a line that was cut off, with the next one after it", (log) => writeFileSync(log, '{"time":"2026-12-13T10:00:00.000Z","ca{"step":"plan","cost":1,"session":"main"}\n')],
  ["can't be written", (log) => (rmSync(log), mkdirSync(log))],
];

for (const [what, spoil] of SPOILED) {
  test(`what a step did isn't lost when the log ${what}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    fakeClaude(t, [event("assistant", { type: "text", text: "Planning." }) + answered("main", { status: "done", handoff: "The plan." }, 2), answered("main", { status: "needs-human", handoff: "Which?" }, 3)]);
    const run = newRun("A card", folder);
    assert.equal(await runCard(factory, run, { doing: () => spoil(path.join(checkout, ".git/hive-log.jsonl")) }), "gate");
    assert.deepEqual(readRun(folder)!.handoffs.map(({ text }) => text), ["The plan.", "Which?"]);
  });
}

const missing = { grade: "Important", class: "missing error check" };
const notMet = { grade: "Not met", class: "test missing" };

/** Each row is how a step with x-findings ends, the findings it gives, and those that its end line then has. */
const FOUND: [what: string, answer: object, line: Partial<Entry>][] = [
  ["done with two findings, padded with spaces", { status: "done", handoff: "Sent back.", next: "build", findings: [{ grade: " Important ", class: "  missing error check\t" }, { grade: "Not met", class: " test missing" }] }, { event: "done", next: "build", findings: [missing, notMet] }],
  ["done with one that says who found it first, padded with spaces, and one that doesn't", { status: "done", handoff: "Sent back.", next: "build", findings: [{ ...missing, by: " defects\t" }, notMet] }, { event: "done", next: "build", findings: [{ ...missing, by: "defects" }, notMet] }],
  ["needs-human with one", { status: "needs-human", handoff: "Build again?", findings: [missing] }, { event: "needs-human", findings: [missing] }],
  ["failed with one", { status: "failed", handoff: "It can't be checked.", findings: [notMet] }, { event: "failed", findings: [notMet] }],
  ["an empty list", { status: "done", handoff: "All met.", next: "qa", findings: [] }, { event: "done", next: "qa" }],
  ["no list", { status: "done", handoff: "All met.", next: "qa" }, { event: "done", next: "qa" }],
];

for (const [what, answer, line] of FOUND) {
  test(`the end line of a step with x-findings keeps them, trimmed and in order, when it ends ${what}`, async (t) => {
    fakeClaude(t, [JSON.stringify({ type: "result", session_id: "review", total_cost_usd: 0.3, result: "", structured_output: answer })]);
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    const run = newRun("A card", folder);
    await logStep(run, "review", () => runStep(factory, factory.steps.review!, run));
    const { time, card, run: began, seconds, ...rest } = readLog(path.join(checkout, ".git/hive-log.jsonl")).at(-1)!;
    assert.deepEqual(rest, { step: "review", cost: 0.3, session: "review", ...line });
  });
}

const build = factory.steps.build!;
const GATED: Step = { ...build, gates: [{ name: "approval", prompt: "Approve the build.", outputs: "Approved." }] };
const BRIEF = "Export orders as CSV.\nThe button is there.\nShould the file have a header line?";

/** Each row is how a step ends, which step it is, what it answers, the brief that its hand-off keeps, and what its end line then has. */
const ASKED: [what: string, step: Step, answer: object, kept: string | undefined, line: Partial<Entry>][] = [
  [
    "asks with a brief of seven lines, and a yes takes what it recommends",
    build,
    { status: "needs-human", brief: "\n  One  \n\nTwo\n Three\n\n\nFour \nFive\nSix\nSeven\n", recommends: true },
    "One\nTwo\nThree\nFour\nFive",
    { event: "needs-human", brief: "One\nTwo\nThree\nFour\nFive", recommends: true },
  ],
  ["asks with a brief, and a yes takes nothing", build, { status: "needs-human", brief: BRIEF, recommends: false }, BRIEF, { event: "needs-human", brief: BRIEF }],
  ["asks with no brief, and a yes takes what it recommends", build, { status: "needs-human", recommends: true }, undefined, { event: "needs-human", recommends: true }],
  ["asks with neither", build, { status: "needs-human" }, undefined, { event: "needs-human" }],
  ["is done at a gate with both", GATED, { status: "done", brief: BRIEF, recommends: true }, BRIEF, { event: "done", next: "review" }],
  ["is done at a gate with both, and slices that hive refuses", GATED, { status: "done", brief: BRIEF, recommends: true, slices: [{ title: "A slice", text: "It needs itself.", needs: [1] }] }, BRIEF, { event: "failed" }],
];

for (const [what, step, answer, kept, line] of ASKED) {
  test(`the end line of a step has its brief and its recommends only where it asked the human and gave them, as when it ${what}`, async (t) => {
    fakeClaude(t, [JSON.stringify({ type: "result", session_id: "main", total_cost_usd: 0.3, result: "", structured_output: { handoff: "All of it.", ...answer } })]);
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    const run = newRun("A card", folder);
    const handoff = await logStep(run, "build", () => runStep(factory, step, run));
    assert.equal(handoff.brief, kept);
    const { time, card, run: began, seconds, ...rest } = readLog(path.join(checkout, ".git/hive-log.jsonl")).at(-1)!;
    assert.deepEqual(rest, { step: "build", cost: 0.3, session: "main", ...line });
  });
}

test("hive log counts a step that an older hive skipped, whose lines have no session and no cost, as a run for no dollars", (t) => {
  const { checkout } = clonedRepo(t);
  const file = path.join(checkout, ".git/hive-log.jsonl");
  const qa = { time: "2026-01-01T10:00:00.000Z", card: "a-card", run: "2026-01-01T09:00:00.000Z", step: "qa" };
  const lines = [{ ...qa, event: "started" }, { ...qa, event: "done", next: "pr", seconds: 0, skipped: true }];
  for (const line of lines) appendLine(file, line);
  assert.deepEqual(readLog(file), lines);
  assert.ok(logSummary(checkout).startsWith("qa: 1 runs, 0 minutes, $0.00\n"), logSummary(checkout));
});
