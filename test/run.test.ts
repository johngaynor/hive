import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { END, readFactory } from "../src/factory.ts";
import { MOST_TIMES, answerGate, approves, position, runCard } from "../src/run.ts";
import type { Handoff } from "../src/step.ts";
import { fileOf, readRun } from "../src/store.ts";
import type { Run } from "../src/store.ts";
import type { Factory } from "../src/factory.ts";
import { answered, fakeClaude, modeOf, newRun } from "./fake-claude.ts";

const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));

const asks = answered("main", { status: "needs-human", handoff: "Text or a number?" });
const plan = answered("main", { status: "done", handoff: "The plan." });
const build = answered("main", { status: "done", handoff: "Built." });
const sentBack = answered("review-1", { status: "done", handoff: "No test.", next: "build" });
const passed = answered("review-2", { status: "done", handoff: "All met.", next: "pr" });
const noGitHub = answered("main", { status: "failed", handoff: "Not signed in." });
const pr = answered("main", { status: "done", handoff: "The link.", next: END });

test("a card goes from its plan to its pull request, and stops only where a step asks or fails", async (t) => {
  const claude = fakeClaude(t, [asks, plan, build, sentBack, build, passed, noGitHub, pr]);
  let run = newRun("A card", claude.folder);
  /** Goes on from the run as it was kept, as a new command would. */
  const goOn = async (answer?: string) => {
    run = readRun(claude.folder) ?? run;
    if (answer !== undefined) answerGate(factory, run, answer);
    return runCard(factory, run);
  };

  assert.equal(await goOn(), "gate");
  assert.equal(await goOn(), "gate", "it still waits for the answer");
  assert.equal(await goOn("A number."), "failed");
  assert.equal(await goOn(), "end");
  assert.deepEqual(run.handoffs.map(({ step }) => step), ["plan", "plan", "build", "review", "build", "review", "pr", "pr"]);

  const calls = claude.calls();
  const resumed = calls.map(({ args }) => args.find((arg) => arg.startsWith("--resume=")));
  const main = "--resume=main";
  assert.deepEqual(resumed, [undefined, main, main, undefined, main, undefined, main, main], "only the main agent carries on its session");

  const told = (call: number, ...texts: string[]) => {
    for (const text of texts) assert.ok(calls[call]!.message.includes(text), `call ${call} is told: ${text}`);
  };
  assert.doesNotMatch(calls[0]!.message, /handed off/);
  told(1, "## 1. plan (asked the human)\n\nText or a number?\n\n**The human answered:** A number.", "It stopped to ask the human, who has answered.");
  told(5, "## 3. build\n\nBuilt.", "## 4. review\n\nNo test.", "This step has run once on this card already.");
  told(7, "## 7. pr (could not be done)\n\nNot signed in.");
});

test("only the user can read or write the run, also when a hive that was killed left a part of one that all can read", async (t) => {
  const { folder } = fakeClaude(t, [asks]);
  const file = fileOf(folder);
  writeFileSync(`${file}.new`, "{");
  chmodSync(`${file}.new`, 0o644);
  assert.equal(await runCard(factory, newRun("A card", folder)), "gate");
  assert.equal(modeOf(file), 0o600);
  assert.deepEqual(readRun(folder)!.handoffs.map(({ text }) => text), ["Text or a number?"]);
});

test("a gate in the spec asks after its step every time, and only approving goes on", async (t) => {
  const gate = { name: "approval", prompt: "Approve the plan, or say what to change.", outputs: "Approved." };
  const gated: Factory = { ...factory, steps: { ...factory.steps, plan: { ...factory.steps.plan!, gates: [gate] } } };
  const claude = fakeClaude(t, [plan, plan, noGitHub]);
  const run = newRun("A card", claude.folder);

  assert.equal(await runCard(gated, run), "gate");
  answerGate(gated, run, "Print a bare number.");
  assert.equal(await runCard(gated, run), "gate", "the changed plan is asked about again");
  answerGate(gated, run, "approve");
  assert.equal(await runCard(gated, run), "failed");
  assert.deepEqual(run.handoffs.map(({ step }) => step), ["plan", "plan", "build"]);
  const messages = claude.calls().map(({ message }) => message);
  assert.ok(messages[0]!.includes(`Once you hand off, a human is asked: "${gate.prompt}"`));
  assert.ok(messages[1]!.includes("hand off the whole of it again"));
});

test("a card is broken down only after the gates of its step, and until that is finished an answer sends it back", async (t) => {
  const gate = { name: "approval", prompt: "Approve the plan, or say what to change.", outputs: "Approved." };
  const gated: Factory = { ...factory, steps: { ...factory.steps, plan: { ...factory.steps.plan!, gates: [gate] } } };
  const slice = { title: "Download a CSV", text: "A button.", needs: [] };
  const claude = fakeClaude(t, [answered("main", { status: "done", handoff: "It is more than one slice.", slices: [slice] })]);
  const run = { ...newRun("A card", claude.folder), issue: "https://github.com/acme/api/issues/12" };

  assert.equal(await runCard(gated, run), "gate");
  answerGate(gated, run, "approve");
  assert.equal(await runCard(gated, run), "sliced");
  answerGate(gated, run, "Do it in one piece.");
  assert.equal(position(gated, run).next, "plan");

  assert.equal(await runCard(gated, run), "gate");
  assert.equal(claude.calls().length, 2);
});

test("only a plain approval approves", () => {
  for (const answer of ["approve", "Approved.", "APPROVE"]) assert.ok(approves(answer), answer);
  for (const answer of ["approve, but print a bare number", "don't approve", "looks good", "no"]) assert.ok(!approves(answer), answer);
});

test("a run that keeps going round stops", async (t) => {
  const rounds = Array.from({ length: MOST_TIMES }, () => [build, sentBack]).flat();
  const claude = fakeClaude(t, [plan, ...rounds, build]);
  const run = newRun("A card", claude.folder);
  assert.equal(await runCard(factory, run), "looping");
  assert.equal(run.handoffs.length, 1 + 2 * MOST_TIMES);
});

/** Each row is what the human says to research in the end, where the card goes then, how the run stops, and the steps that ran after the rounds. */
const RESEARCHED: [answer: string, next: string, stop: string, after: string[]][] = [
  ["Do 1", "plan", "gate", ["research", "plan"]],
  ["none", END, "end", ["research"]],
];
for (const [answer, next, stop, after] of RESEARCHED) {
  test(`a card that starts at research can be looked into any number of times, and goes on to ${next} on "${answer}"`, async (t) => {
    const rounds = MOST_TIMES + 2;
    const claude = fakeClaude(t, [...Array.from({ length: rounds }, () => asks), answered("main", { status: "done", handoff: "The research.", next }), asks]);
    const run = { ...newRun("A card", claude.folder), start: "research" };
    for (let round = 1; round <= rounds; round++) {
      assert.equal(await runCard(factory, run), "gate", `it asks in round ${round}`);
      answerGate(factory, run, round < rounds ? "Look further" : answer);
    }
    assert.equal(await runCard(factory, run), stop);
    assert.deepEqual(run.handoffs.map(({ step }) => step), [...Array(rounds).fill("research"), ...after]);
  });
}

test("what a step with the web read stays in its own session, and the steps after it share another, which starts from its hand-off", async (t) => {
  const claude = fakeClaude(t, [
    answered("research", { status: "needs-human", handoff: "Do which?" }),
    answered("research", { status: "done", handoff: "The research.", next: "plan" }),
    plan,
    build,
    passed,
    pr,
  ]);
  const run = { ...newRun("A card", claude.folder), start: "research" };
  assert.equal(await runCard(factory, run), "gate");
  answerGate(factory, run, "Do 1");
  assert.equal(await runCard(factory, run), "end");

  const calls = claude.calls();
  const resumed = calls.map(({ args }, i) => [run.handoffs[i]!.step, args.find((arg) => arg.startsWith("--resume="))]);
  assert.deepEqual(resumed, [
    ["research", undefined],
    ["research", "--resume=research"],
    ["plan", undefined],
    ["build", "--resume=main"],
    ["review", undefined],
    ["pr", "--resume=main"],
  ]);
  assert.ok(calls[2]!.message.includes("## 2. research\n\nThe research."), calls[2]!.message);
});

test("what the watch saw sends a finished card back to its last step, which has its own five runs to settle it", async (t) => {
  const claude = fakeClaude(t, [pr]);
  const run = newRun("A card", claude.folder);
  run.handoffs.push({ step: "pr", text: "The link.", next: END, session: "main", answers: [] });
  assert.equal(await runCard(factory, run), "end");
  assert.equal(claude.calls().length, 0, "a finished card stays finished");

  for (let times = 1; times <= MOST_TIMES; times++) {
    run.handoffs.at(-1)!.note = { problem: "conflict", commit: `c${times}`, text: "The pull request conflicts." };
    assert.equal(await runCard(factory, run), "end");
  }
  const { message } = claude.calls()[0]!;
  assert.ok(message.includes("## 1. pr\n\nThe link.\n\n**The watch saw:** The pull request conflicts."), message);
  assert.ok(message.includes("Put right what the watch saw"));
  assert.doesNotMatch(message, /The human answered|The human read its/);
});

const handoff = (step: string, next: string | null, more: Partial<Handoff> = {}): Handoff => ({ step, text: `What ${step} said.`, next, session: "main", answers: [], ...more });

/** Each row is how a card got stuck, its hand-offs, the step it is stuck at, and whether that one crashes first. */
const STUCK: [what: string, handoffs: Handoff[], step: string, crashes: boolean][] = [
  ["failed", [handoff("plan", "build"), handoff("build", null)], "build", false],
  ["crashed", [handoff("plan", "build")], "build", true],
  ["crashed as the card's first", [], "plan", true],
  ["stopped before it was done", [handoff("build", "review")], "review", false],
  ["ran five times", Array.from({ length: MOST_TIMES }, () => [handoff("build", "review"), handoff("review", "build")]).flat(), "build", false],
];
for (const [what, handoffs, step, crashes] of STUCK) {
  test(`a step that ${what} runs again with what the human says to do differently, and has its five runs again`, async (t) => {
    const round = answered("main", { status: "done", handoff: "Again.", next: step });
    const claude = fakeClaude(t, [...(crashes ? [""] : []), round]);
    const run = { ...newRun("A card", claude.folder), handoffs };
    if (crashes) await assert.rejects(runCard(factory, run), /no answer/);
    const before = claude.calls().length;

    answerGate(factory, run, " Print a bare number.\n");
    const kept = readRun(claude.folder)!;
    assert.equal(await runCard(factory, kept), "looping");
    const messages = claude.calls().slice(before).map(({ message }) => message);
    assert.equal(messages.length, MOST_TIMES);
    for (const message of messages) assert.ok(message.includes(`# The ${step} step`), "it is the step that was stuck");
    assert.ok(messages[0]!.includes("The card was stuck at this step, and the human has said what to do differently."), messages[0]);
    assert.ok(messages[0]!.includes("**The human said:** Print a bare number.\n"), messages[0]);
    assert.ok(messages[1]!.includes(`## ${handoffs.length + 1}. ${step}\n\n**The human had said what to do differently:** Print a bare number.\n\nAgain.`), "the steps after it see it too");
    assert.doesNotMatch(messages[1]!, /The card was stuck/);
  });
}

/** Each row is a card that no step is left to run for, and why an answer to it is refused. */
const REFUSED: [what: string, last: Handoff, why: RegExp][] = [
  ["has ended", handoff("pr", END), /been through all its steps/],
  ["was broken down", handoff("plan", END, { slices: [{ title: "Download a CSV", text: "A button.", needs: [], linked: true }] }), /was broken down into sub-issues/],
];
for (const [what, last, why] of REFUSED) {
  test(`an answer is refused for a card that ${what}`, () => {
    const run = { ...newRun("A card", "."), handoffs: [last] };
    assert.throws(() => answerGate(factory, run, "Do it in one piece."), why);
    assert.deepEqual(last.answers, []);
  });
}

/** Each row is a run that names the step `ship`, which the factory doesn't have. */
const GONE: [what: string, differs: Partial<Run>][] = [
  ["a step that ran", { handoffs: [handoff("ship", END)] }],
  ["the step it starts at", { start: "ship" }],
];
for (const [what, differs] of GONE) {
  test(`a run can't go on when ${what} is gone`, () => {
    assert.throws(() => position(factory, { ...newRun("A card", "."), ...differs }), /no step ship any more/);
  });
}
