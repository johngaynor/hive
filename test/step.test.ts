import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { SessionError } from "../src/claude.ts";
import { readFactory } from "../src/factory.ts";
import { runStep } from "../src/step.ts";

const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));

/** Puts a stand-in claude first on the PATH, which prints `output`, and gives the folder it works in and what it was given. */
function fakeClaude(t: TestContext, output: string, code = 0) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  const given = path.join(folder, "given.json");
  writeFileSync(
    path.join(folder, "claude"),
    `#!${process.execPath}
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(given)}, JSON.stringify({ args: process.argv.slice(2), message: fs.readFileSync(0, "utf8"), cwd: process.cwd() }));
process.stdout.write(${JSON.stringify(output)});
process.exitCode = ${code};
`,
  );
  chmodSync(path.join(folder, "claude"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${folder}${path.delimiter}${before}`;
  t.after(() => {
    process.env.PATH = before;
    rmSync(folder, { recursive: true });
  });
  return { folder, given: (): { args: string[]; message: string; cwd: string } => JSON.parse(readFileSync(given, "utf8")) };
}

const answered = (answer: object) => JSON.stringify({ session_id: "s1", result: "", structured_output: answer });

test("the main agent is told the step, the card and how to end, and may change files", async (t) => {
  const claude = fakeClaude(t, answered({ status: "done", handoff: "The plan.", next: "build" }));
  const result = await runStep(factory, factory.steps.plan!, "Add a --json flag", claude.folder);
  assert.deepEqual(result, { status: "done", handoff: "The plan.", next: "build", session: "s1" });

  const { args, message, cwd } = claude.given();
  assert.equal(cwd, claude.folder);
  assert.ok(args.includes("--permission-mode=acceptEdits"));
  assert.ok(args.includes("--allowedTools=Bash(git:*),Bash(gh:*)"));
  assert.ok(args.some((arg) => arg.startsWith("--append-system-prompt=") && arg.includes(factory.agents.foreman!.prompt)));
  for (const text of [factory.steps.plan!.prompt, "Add a --json flag", "- build: The plan is approved.", "Choose next as if they approve."]) {
    assert.ok(message.includes(text), `the message says: ${text.slice(0, 60)}`);
  }
});

test("any other agent may only read", async (t) => {
  const claude = fakeClaude(t, answered({ status: "done", handoff: "Met.", next: "pr" }));
  await runStep(factory, factory.steps.review!, "Add a --json flag", claude.folder);
  const { args } = claude.given();
  assert.ok(args.includes("--permission-mode=manual"));
  assert.ok(args.includes("--disallowedTools=Edit,Write,NotebookEdit"));
  assert.ok(!args.some((arg) => arg.startsWith("--allowedTools")));
});

test("a step with one way on takes it without asking, and a failed step goes nowhere", async (t) => {
  const claude = fakeClaude(t, answered({ status: "done", handoff: "Built." }));
  assert.equal((await runStep(factory, factory.steps.build!, "A card", claude.folder)).next, "review");
  assert.doesNotMatch(claude.given().message, /\*\*next:\*\*/);

  const failing = fakeClaude(t, answered({ status: "failed", handoff: "The plan can't be built.", next: "build" }));
  assert.equal((await runStep(factory, factory.steps.plan!, "A card", failing.folder)).next, null);
});

/** Each row is a session that gives no answer: what it prints, how it exits, and the reason given. */
const NO_ANSWER: [what: string, output: string, code: number, reason: RegExp][] = [
  ["fails with a reason", JSON.stringify({ session_id: "s1", is_error: true, result: "Not logged in" }), 1, /no answer: Not logged in$/],
  ["ends without the answer it was asked for", JSON.stringify({ session_id: "s1", result: "Hello" }), 0, /no answer: Hello$/],
  ["prints nothing", "", 3, /no answer: claude exited with 3$/],
];

for (const [what, output, code, reason] of NO_ANSWER) {
  test(`a session that ${what} is an error, not a hand-off`, async (t) => {
    const claude = fakeClaude(t, output, code);
    await assert.rejects(runStep(factory, factory.steps.build!, "A card", claude.folder), (error) => {
      assert.ok(error instanceof SessionError);
      assert.match(error.message, reason);
      return true;
    });
  });
}
