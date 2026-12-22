// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import { subagentName } from "../../src/agent/subagents.ts";
import { runStep } from "../../src/card/step.ts";
import { factory } from "../card/step-shared.ts";
import { answered, clonedRepo, event, fakeClaude, newRun, subagentEvent, subagentStarted } from "../fake-claude.ts";

test("each line on what a subagent does starts with its description, and the agent's own lines are as they are", async (t) => {
  const { checkout } = clonedRepo(t);
  const bash = (command: string) => ({ type: "tool_use", name: "Bash", input: { command } });
  const [defects, tests] = ["Read for defects", "Read for tests"];
  const output = [
    `${JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Agent", input: { description: defects } }] }, parent_tool_use_id: null })}\n`,
    subagentStarted("one", defects),
    subagentEvent("one", defects, "user", { type: "text", text: "Read the change." }),
    subagentStarted("two", tests),
    // The name is the one that it started with, also when its events have none, or another.
    subagentEvent("one", undefined, "assistant", bash("echo hi")),
    subagentEvent("two", undefined, "assistant", { type: "text", text: "\nI'll read the tests.\nAll of them." }, { type: "tool_use", name: "Read", input: { file_path: `${checkout}/test/a.ts` } }),
    subagentEvent("one", defects, "user", { type: "tool_result", is_error: true, content: "Exit code 1\nNo such file" }),
    subagentEvent("one", defects, "assistant", { type: "text", text: " \n" }),
    event("assistant", bash("git diff")),
    `${JSON.stringify({ type: "system", subtype: "task_notification", tool_use_id: "one", status: "completed" })}\n`,
    subagentEvent("one", "Another description", "assistant", bash("echo late")),
    subagentEvent("two", tests, "assistant", bash("a".repeat(200))),
    subagentEvent("three", "Not seen to start\nbut named", "assistant", bash("echo three")),
    subagentStarted("four", "A command in the background", "local_bash"),
    subagentEvent("four", undefined, "assistant", bash("echo four")),
    answered("s1", { status: "done", handoff: "Reviewed." }),
  ];
  fakeClaude(t, [output.join("")]);
  const seen: string[] = [];
  await runStep(factory, factory.steps.build!, newRun("A card", checkout), { doing: (line) => seen.push(line) });
  assert.deepEqual(seen, [
    "Agent Read for defects",
    "[Read for defects] Bash echo hi",
    "[Read for tests] I'll read the tests.",
    "[Read for tests] Read test/a.ts",
    "[Read for defects] failed: Exit code 1",
    "Bash git diff",
    "[Read for defects] Bash echo late",
    `[Read for tests] Bash ${"a".repeat(77)}…`,
    "[Not seen to start] Bash echo three",
    "[unnamed] Bash echo four",
  ]);
});

/** Each row is a subagent's description, and what the subagent is called. */
const NAMES: [what: string, description: string | undefined, name: string][] = [
  ["a short one", "Read for defects", "Read for defects"],
  ["one of exactly 40 characters, the last of them an emoji", `${"a".repeat(39)}🐝`, `${"a".repeat(39)}🐝`],
  ["one of 41 characters, with an emoji where it is cut", `${"a".repeat(38)}🐝bc`, `${"a".repeat(38)}🐝…`],
  ["one of several lines", "\n Read for defects \r\nand for tests", "Read for defects"],
  ["one with control characters", "Read\u001b[2K\rall\u0007 of it", "Read␛[2K␍all␇ of it"],
  ["none", undefined, "unnamed"],
  ["one of only spaces", " \n ", "unnamed"],
];

test("a subagent is called by the first line of its description, cut to 40 characters, with signs for control characters", () => {
  for (const [what, description, name] of NAMES) assert.equal(subagentName(description), name, what);
});
