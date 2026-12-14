import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { SessionError } from "../src/claude.ts";
import { readFactory } from "../src/factory.ts";
import { runStep } from "../src/step.ts";
import { answered, fakeClaude, newRun, setEnv } from "./fake-claude.ts";

const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));

test("the main agent is told the step, the card and how to end, and may change files", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "The plan." }, 0.25)]);
  const handoff = await runStep(factory, factory.steps.plan!, newRun("Add a --json flag", claude.folder));
  assert.deepEqual(handoff, { step: "plan", text: "The plan.", next: "build", needsHuman: false, session: "s1", sessionCost: 0.25, answers: [] });

  const { args, message, cwd } = claude.calls()[0]!;
  assert.equal(cwd, claude.folder);
  assert.ok(args.includes("--permission-mode=acceptEdits"));
  assert.ok(args.includes("--allowedTools=Bash(just test),Bash(git:*),Bash(gh:*)"));
  assert.ok(args.some((arg) => arg.startsWith("--append-system-prompt=") && arg.includes(factory.agents.foreman!.prompt)));
  for (const text of [factory.steps.plan!.prompt, "Add a --json flag", "needs-human when you can't go on without an answer"]) {
    assert.ok(message.includes(text), `the message says: ${text.slice(0, 60)}`);
  }
});

test("any other agent may only read, and a step with more than one way on chooses", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Met.", next: "pr" })]);
  await runStep(factory, factory.steps.review!, newRun("Add a --json flag", claude.folder));
  const { args, message } = claude.calls()[0]!;
  assert.ok(message.includes("- build: Something must be fixed."));
  assert.ok(args.includes("--permission-mode=manual"));
  assert.ok(args.includes("--disallowedTools=Edit,Write,NotebookEdit"));
  assert.ok(!args.some((arg) => arg.startsWith("--allowedTools")));
});

test("a step with one way on takes it without asking, and a step that isn't done goes nowhere", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Built." })]);
  assert.equal((await runStep(factory, factory.steps.build!, newRun("A card", claude.folder))).next, "review");
  assert.doesNotMatch(claude.calls()[0]!.message, /\*\*next:\*\*/);

  for (const status of ["failed", "needs-human"] as const) {
    const stopping = fakeClaude(t, [answered("s1", { status, handoff: "It can't be reviewed.", next: "pr" })]);
    const { next, needsHuman } = await runStep(factory, factory.steps.review!, newRun("A card", stopping.folder));
    assert.deepEqual([next, needsHuman], [null, status === "needs-human"]);
  }
});

test("a session isn't given the key that hive reads cards with", async (t) => {
  setEnv(t, "LINEAR_API_KEY", "lin_api_secret");
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done.", next: "pr" })]);
  for (const step of ["plan", "review"]) await runStep(factory, factory.steps[step]!, newRun("A card", claude.folder));
  assert.deepEqual(claude.calls().map(({ hadKey }) => hadKey), [false, false]);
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
