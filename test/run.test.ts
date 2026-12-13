import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { readFactory } from "../src/factory.ts";
import { MOST_TIMES, runCard } from "../src/run.ts";
import type { Handoff } from "../src/step.ts";
import { answered, fakeClaude } from "./fake-claude.ts";

const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));
/** The same factory with no gate, so that a run goes on past the plan. */
const ungated = { ...factory, steps: { ...factory.steps, plan: { ...factory.steps.plan!, gates: [] } } };

const plan = answered("main", { status: "done", handoff: "The plan.", next: "build" });
const build = answered("main", { status: "done", handoff: "Built." });
const sentBack = answered("review-1", { status: "done", handoff: "No test.", next: "build" });
const passed = answered("review-2", { status: "done", handoff: "All met.", next: "pr" });
const pr = answered("main", { status: "done", handoff: "The link." });

test("a card goes where each hand-off sends it, and each step gets what came before", async (t) => {
  const claude = fakeClaude(t, [plan, build, sentBack, build, passed, pr]);
  const steps: string[] = [];
  assert.equal(await runCard(ungated, "A card", claude.folder, (handoff) => steps.push(handoff.step)), "end");
  assert.deepEqual(steps, ["plan", "build", "review", "build", "review", "pr"]);

  const calls = claude.calls();
  const resumed = calls.map(({ args }) => args.find((arg) => arg.startsWith("--resume=")));
  assert.deepEqual(resumed, [undefined, "--resume=main", undefined, "--resume=main", undefined, "--resume=main"]);

  assert.doesNotMatch(calls[0]!.message, /handed off/);
  const secondReview = calls[4]!.message;
  for (const text of ["## 1. plan\n\nThe plan.", "## 2. build\n\nBuilt.", "## 3. review\n\nNo test.", "## 4. build", "This step has run once on this card already."]) {
    assert.ok(secondReview.includes(text), `the second review is told: ${text}`);
  }
});

test("a run stops at a gate, when a step fails, and when it keeps going round", async (t) => {
  const run = async (which: typeof factory, outputs: string[]) => {
    const claude = fakeClaude(t, outputs);
    const handoffs: Handoff[] = [];
    const stop = await runCard(which, "A card", claude.folder, (handoff) => handoffs.push(handoff));
    return [stop, handoffs.map((handoff) => handoff.step)];
  };
  assert.deepEqual(await run(factory, [plan]), ["gate", ["plan"]]);
  assert.deepEqual(await run(ungated, [plan, answered("main", { status: "failed", handoff: "Can't." })]), ["failed", ["plan", "build"]]);

  const rounds = Array.from({ length: MOST_TIMES }, () => [build, sentBack]).flat();
  const [stop, steps] = await run(ungated, [plan, ...rounds, build]);
  assert.equal(stop, "looping");
  assert.equal(steps!.length, 1 + 2 * MOST_TIMES);
});
