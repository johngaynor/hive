import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { END, readFactory } from "../src/factory.ts";
import { MOST_TIMES, answerGate, approves, position, runCard } from "../src/run.ts";
import { readRun } from "../src/store.ts";
import { answered, fakeClaude, newRun } from "./fake-claude.ts";

const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));

const plan = answered("main", { status: "done", handoff: "The plan.", next: "build" });
const build = answered("main", { status: "done", handoff: "Built." });
const sentBack = answered("review-1", { status: "done", handoff: "No test.", next: "build" });
const passed = answered("review-2", { status: "done", handoff: "All met.", next: "pr" });
const noGitHub = answered("main", { status: "failed", handoff: "Not signed in." });
const pr = answered("main", { status: "done", handoff: "The link." });

test("a card goes from its plan to its pull request, as the hand-offs and the answers say", async (t) => {
  const claude = fakeClaude(t, [plan, plan, build, sentBack, build, passed, noGitHub, pr]);
  let run = newRun("A card", claude.folder);
  /** Goes on from the run as it was kept, as a new command would. */
  const goOn = async (answer?: string) => {
    run = readRun(claude.folder) ?? run;
    if (answer !== undefined) answerGate(factory, run, answer);
    return runCard(factory, run);
  };

  assert.equal(await goOn(), "gate");
  assert.equal(await goOn("Print a bare number."), "gate", "the changed plan is asked about again");
  assert.equal(await goOn("approve"), "failed");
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
  told(1, "## 1. plan\n\nThe plan.\n\n**The human answered:** Print a bare number.", "hand off the whole of it again");
  told(2, "**The human answered:** approve");
  told(5, "## 3. build\n\nBuilt.", "## 4. review\n\nNo test.", "This step has run once on this card already.");
  told(7, "## 7. pr (could not be done)\n\nNot signed in.");
});

test("only a plain approval approves", () => {
  for (const answer of ["approve", "Approved.", "APPROVE"]) assert.ok(approves(answer), answer);
  for (const answer of ["approve, but print a bare number", "don't approve", "looks good", "no"]) assert.ok(!approves(answer), answer);
});

test("a run that keeps going round stops", async (t) => {
  const rounds = Array.from({ length: MOST_TIMES }, () => [build, sentBack]).flat();
  const claude = fakeClaude(t, [plan, ...rounds, build]);
  const run = newRun("A card", claude.folder);
  await runCard(factory, run);
  answerGate(factory, run, "approve");
  assert.equal(await runCard(factory, run), "looping");
  assert.equal(run.handoffs.length, 1 + 2 * MOST_TIMES);
});

test("an answer is refused when nothing is asked, and a run whose step is gone can't go on", () => {
  const run = newRun("A card", ".");
  assert.throws(() => answerGate(factory, run, "approve"), /isn't waiting for an answer/);
  run.handoffs.push({ step: "ship", text: "", next: END, session: "s1", answers: [] });
  assert.throws(() => position(factory, run), /no step ship any more/);
});
