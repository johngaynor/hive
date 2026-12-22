// Starts hive: none
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { SessionError } from "../../src/agent/claude.ts";
import { subagentName } from "../../src/agent/subagents.ts";
import { agentIn } from "../../src/card/run-file.ts";
import { runStep } from "../../src/card/step.ts";
import { fileOf } from "../../src/git/git.ts";
import { thisProcess } from "../../src/lock.ts";
import { factory } from "../card/step-shared.ts";
import { answered, clonedRepo, commands, event, fakeClaude, newRun, subagentEnded, subagentEvent, subagentStarted, until } from "../fake-claude.ts";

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
    subagentEnded("one"),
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

/** A step whose session prints each of `turns`, and then ends as `end` does in sh. It waits before each, and before it ends, until `next` is called, which gives back once hive has read that turn. */
function stepInTurns(t: TestContext, turns: string[], end: string) {
  const { checkout } = clonedRepo(t);
  const bin = commands(t, {});
  const waitFor = (n: number) => `while [ ! -e "${path.join(bin, `go-${n}`)}" ]; do sleep 0.05; done`;
  // What the agent says after a turn tells that hive has read the turn.
  const printed = turns.map((turn, n) => `${waitFor(n)}\nprintf '%s' '${turn}${event("assistant", { type: "text", text: `Turn ${n}.` })}'`);
  commands(t, { claude: ["cat > /dev/null", ...printed, waitFor(turns.length), end].join("\n") });
  const seen: string[] = [];
  const ran = runStep(factory, factory.steps.build!, newRun("A card", checkout), { doing: (line) => seen.push(line) });
  ran.catch(() => {}); // The test looks at how it ended only later.
  let n = 0;
  const next = async () => {
    writeFileSync(path.join(bin, `go-${n}`), "");
    if (n < turns.length) await until(`hive has read turn ${n}`, () => seen.includes(`Turn ${n}.`));
    n++;
  };
  return { checkout, file: fileOf(checkout, "hive-subagents.txt"), ran, next };
}

const ANSWER = `printf '%s' '${answered("s1", { status: "done", handoff: "Reviewed." })}'`;

/** Each row is what a session prints, turn by turn, and after each turn how many subagents the note says were started and which are open, or null for no note. */
const TURNS: [what: string, turns: [printed: string, noted: [count: number, open: string[]] | null][]][] = [
  ["subagents that start and end one by one, and a second round", [
    [subagentStarted("one", "Read for defects").repeat(2), [1, ["Read for defects"]]],
    [subagentStarted("two", "Read for tests\nAll of them"), [2, ["Read for defects", "Read for tests"]]],
    [subagentEnded("one"), [2, ["Read for tests"]]],
    [subagentStarted("three", "Read for security"), [3, ["Read for tests", "Read for security"]]],
    [subagentEnded("two", "failed"), [3, ["Read for security"]]],
    [subagentEnded("three", "stopped"), null],
    [subagentStarted("four", "Read again"), [1, ["Read again"]]],
    [subagentEnded("four"), null],
  ]],
  ["a task of another type", [
    [subagentStarted("one", "A command in the background", "local_bash"), null],
    [subagentStarted("two", "Read for tests"), [1, ["Read for tests"]]],
    [subagentEnded("one"), [1, ["Read for tests"]]],
    [subagentEnded("two"), null],
  ]],
];

for (const [what, turns] of TURNS) {
  test(`the note of open subagents follows ${what}`, async (t) => {
    const began = Date.now();
    const { file, ran, next } = stepInTurns(t, turns.map(([printed]) => printed), ANSWER);
    const startedAt = new Map<string, number>();
    for (const [n, [, noted]] of turns.entries()) {
      await next();
      if (noted === null) {
        assert.equal(existsSync(file), false, `no note after turn ${n}`);
        continue;
      }
      const [by, count, ...lines] = readFileSync(file, "utf8").split("\n");
      const open = lines.map((line) => JSON.parse(line) as { description: string; started: number });
      assert.deepEqual([by, Number(count), open.map(({ description }) => description)], [thisProcess(), ...noted], `after turn ${n}`);
      for (const { description, started } of open) {
        assert.ok(started >= began && started <= Date.now(), `${description} started at ${started}`);
        assert.equal(started, startedAt.get(description) ?? started, "it keeps when it started");
        startedAt.set(description, started);
      }
    }
    await next();
    await ran;
  });
}

/** Each row is a way that a session ends with a subagent open, how it does so in sh, whether the step then has an answer, and whether its process is stopped from outside. */
const ENDS: [what: string, end: string, answers: boolean, stopped: boolean][] = [
  ["an answer", ANSWER, true, false],
  ["a failure", "echo 'Out of memory.' >&2\nexit 1", false, false],
  ["a stop", "while :; do sleep 0.05; done", false, true],
];

for (const [what, end, answers, stopped] of ENDS) {
  test(`the note of open subagents is gone once the session ends with ${what}`, async (t) => {
    const { checkout, file, ran, next } = stepInTurns(t, [subagentStarted("one", "Read for defects")], end);
    await next();
    assert.equal(existsSync(file), true, "the subagent is open");
    await next();
    if (stopped) process.kill(agentIn(checkout)!, "SIGTERM");
    if (answers) await ran;
    else await assert.rejects(ran, SessionError);
    assert.equal(existsSync(file), false);
  });
}

const LIMIT_RETRY = `${JSON.stringify({ type: "system", subtype: "api_retry", usage_limit: { resets_at: Math.floor(Date.now() / 1000) + 3600, rate_limit_type: "seven_day" } })}\n`;
/** Each row is when a session would change a note, the note's file, and what the session prints, turn by turn. */
const UNWRITABLE: [when: string, name: string, turns: string[]][] = [
  ["a subagent starts and ends", "hive-subagents.txt", [subagentStarted("one", "Read for defects"), subagentEnded("one")]],
  ["the session ends with a subagent open", "hive-subagents.txt", [subagentStarted("one", "Read for defects")]],
  ["a wait for a usage limit starts and ends", "hive-limit-wait.txt", [LIMIT_RETRY]],
];

for (const [when, name, turns] of UNWRITABLE) {
  test(`with a folder in the place of ${name}, the step still gives its answer when ${when}`, async (t) => {
    const { checkout, ran, next } = stepInTurns(t, turns, ANSWER);
    const file = fileOf(checkout, name);
    mkdirSync(file); // Neither a rename over it nor an rm without recursive works on a folder.
    for (const _ of turns) await next();
    await next();
    assert.equal((await ran).text, "Reviewed.");
    assert.equal(statSync(file).isDirectory(), true, "the folder was there all along");
  });
}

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
