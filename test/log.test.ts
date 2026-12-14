import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { SessionError } from "../src/claude.ts";
import { readFactory } from "../src/factory.ts";
import type { Entry } from "../src/log.ts";
import { runCard } from "../src/run.ts";
import { git } from "../src/store.ts";
import { makeWorktree } from "../src/worktree.ts";
import { answered, clonedRepo, fakeClaude, newRun } from "./fake-claude.ts";

const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));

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
