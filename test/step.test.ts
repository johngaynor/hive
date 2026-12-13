import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { SessionError } from "../src/claude.ts";
import { readFactory } from "../src/factory.ts";
import { runStep } from "../src/step.ts";
import { answered, fakeClaude, newRun } from "./fake-claude.ts";

const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));

test("the main agent is told the step, the card and how to end, and may change files", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "The plan.", next: "build" })]);
  const handoff = await runStep(factory, factory.steps.plan!, newRun("Add a --json flag", claude.folder));
  assert.deepEqual(handoff, { step: "plan", text: "The plan.", next: "build", session: "s1", answers: [] });

  const { args, message, cwd } = claude.calls()[0]!;
  assert.equal(cwd, claude.folder);
  assert.ok(args.includes("--permission-mode=acceptEdits"));
  assert.ok(args.includes("--allowedTools=Bash(just test),Bash(git:*),Bash(gh:*)"));
  assert.ok(args.some((arg) => arg.startsWith("--append-system-prompt=") && arg.includes(factory.agents.foreman!.prompt)));
  for (const text of [factory.steps.plan!.prompt, "Add a --json flag", "- build: The plan is approved.", "Choose next as if they approve."]) {
    assert.ok(message.includes(text), `the message says: ${text.slice(0, 60)}`);
  }
});

test("any other agent may only read and run the tests", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Met.", next: "pr" })]);
  await runStep(factory, factory.steps.review!, newRun("Add a --json flag", claude.folder));
  const { args } = claude.calls()[0]!;
  assert.ok(args.includes("--permission-mode=manual"));
  assert.ok(args.includes("--disallowedTools=Edit,Write,NotebookEdit"));
  assert.ok(args.includes("--allowedTools=Bash(just test)"));
});

test("a step with one way on takes it without asking, and a failed step goes nowhere", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Built." })]);
  assert.equal((await runStep(factory, factory.steps.build!, newRun("A card", claude.folder))).next, "review");
  assert.doesNotMatch(claude.calls()[0]!.message, /\*\*next:\*\*/);

  const failing = fakeClaude(t, [answered("s1", { status: "failed", handoff: "It can't be planned.", next: "build" })]);
  assert.equal((await runStep(factory, factory.steps.plan!, newRun("A card", failing.folder))).next, null);
});

/** Each row is a session that gives no answer: what it prints, how it exits, and the reason given. */
const NO_ANSWER: [what: string, output: string, code: number, reason: RegExp][] = [
  ["fails with a reason", JSON.stringify({ session_id: "s1", is_error: true, result: "Not logged in" }), 1, /no answer: Not logged in$/],
  ["ends without the answer it was asked for", JSON.stringify({ session_id: "s1", result: "Hello" }), 0, /no answer: Hello$/],
  ["prints nothing", "", 3, /no answer: claude exited with 3$/],
];

for (const [what, output, code, reason] of NO_ANSWER) {
  test(`a session that ${what} is an error, not a hand-off`, async (t) => {
    const claude = fakeClaude(t, [output], code);
    await assert.rejects(runStep(factory, factory.steps.build!, newRun("A card", claude.folder)), (error) => {
      assert.ok(error instanceof SessionError);
      assert.match(error.message, reason);
      return true;
    });
  });
}
