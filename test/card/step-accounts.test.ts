// Starts hive: none
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { readCard } from "../../src/card/card.ts";
import { SessionError } from "../../src/agent/claude.ts";
import { readLimitWait } from "../../src/agent/limit-wait.ts";
import type { LimitWait } from "../../src/agent/limit-wait.ts";
import { clock as resetClock } from "../../src/agent/resets.ts";
import { readFactory } from "../../src/factory/factory.ts";
import { runStep } from "../../src/card/step.ts";
import { API_KEY, KEY, answered, breakPs, clonedRepo, commands, copyOfFactoryWithNoModels, event, fakeClaude, fakeKeychain, fakeLinear, linearIssue, loseClaude, newRun, setAccount, setApiKey, setBilling, setEnv, swap, until } from "../fake-claude.ts";
import { factory } from "./step-shared.ts";

test("when Claude Code no longer has the main agent's session, a new one takes its place, and the steps after that carry it on", async (t) => {
  const claude = fakeClaude(t, []);
  const resumed = path.join(claude.folder, "resumed");
  // It knows only the session called new, and notes which one it is asked for each time.
  writeFileSync(
    path.join(claude.folder, "claude"),
    `#!/bin/sh
case "$*" in
  *--resume=old*) echo old >> "${resumed}"; echo "No conversation found with session ID: old" >&2; exit 1;;
  *--resume=new*) echo new >> "${resumed}";;
  *) echo none >> "${resumed}";;
esac
echo '${answered("new", { status: "done", handoff: "Done." })}'
`,
  );
  const run = newRun("A card", claude.folder);
  run.handoffs.push({ step: "plan", text: "The plan.", next: "build", session: "old", answers: [] });
  for (const step of ["build", "pr"]) {
    const handoff = await runStep(factory, factory.steps[step]!, run);
    assert.equal(handoff.session, "new");
    run.handoffs.push(handoff);
  }
  assert.equal(readFileSync(resumed, "utf8"), "old\nnone\nnew\n");
});

test("each step runs on its own model, and the main agent carries on one session when that changes", async (t) => {
  const folder = copyOfFactoryWithNoModels(t);
  swap(folder, "factory.yaml", "to: build\n", "to: build\n      x-model: opus\n");
  swap(folder, "factory.yaml", "to: review\n", "to: review\n      x-model: sonnet\n");
  const mixed = readFactory(folder);
  const claude = fakeClaude(t, ["main", "main", "other", "main", "main"].map((session) => answered(session, { status: "done", handoff: "Done." })));
  const run = newRun("A card", claude.folder);
  for (const step of ["plan", "build", "review", "pr", "pr"]) run.handoffs.push(await runStep(mixed, mixed.steps[step]!, run));

  const flags = claude.calls().map(({ args }) => args.filter((arg) => /^--(resume|model)=/.test(arg)));
  assert.deepEqual(flags, [
    ["--model=opus"],
    ["--resume=main", "--model=sonnet"],
    [],
    ["--resume=main", "--model=default"], // Claude Code would go on with sonnet if it were told nothing.
    ["--resume=main"],
  ]);
});

test("each step works at its agent's effort, also in a session that is carried on, and never at the one in hive's own environment", async (t) => {
  const folder = copyOfFactoryWithNoModels(t);
  swap(folder, "factory.yaml", 'model: ""', 'model: "", reasoningLevel: high');
  swap(folder, "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nharness: { reasoningLevel: null }");
  const mixed = readFactory(folder);
  setEnv(t, "CLAUDE_CODE_EFFORT_LEVEL", "max");
  const claude = fakeClaude(t, ["main", "main", "other"].map((session) => answered(session, { status: "done", handoff: "Done." })));
  const run = newRun("A card", claude.folder);
  for (const step of ["plan", "build", "review"]) run.handoffs.push(await runStep(mixed, mixed.steps[step]!, run));

  const given = claude.calls().map(({ args, effortLevel }) => [args.filter((arg) => /^--(resume|effort)\b/.test(arg)), effortLevel]);
  assert.deepEqual(given, [
    [["--effort=high"], null],
    [["--resume=main", "--effort=high"], null],
    [[], null],
  ]);
});

test("what the agent says and does is told as it goes, a short line at a time", async (t) => {
  const { checkout } = clonedRepo(t);
  const use = (name: string, input: object) => event("assistant", { type: "tool_use", name, input });
  const output = [
    event("assistant", { type: "thinking", thinking: "" }, { type: "text", text: "I'll read the code.\n\nThen I'll change it." }),
    use("Read", { file_path: `${checkout}/src/cli.ts` }),
    event("user", { type: "tool_result", content: "The file" }),
    use("Grep", { pattern: "json", path: "src" }),
    use("Bash", { command: `git add ${checkout}/src\ngit commit`, description: "Commit" }),
    event("user", { type: "tool_result", is_error: true, content: "Exit code 1\nNothing to commit" }),
    event("user", { type: "tool_result", is_error: true, content: [{ type: "text", text: "No such file" }] }),
    use("TodoWrite", { todos: [] }),
    use("Bash", { command: "a".repeat(200) }),
    event("user", { type: "text", text: "Give your answer now." }),
    use("StructuredOutput", { status: "done" }),
    `${answered("s1", { status: "done", handoff: "Built." })}\n`,
    `${JSON.stringify({ type: "system", subtype: "task_summary" })}\n`, // The result isn't always the last event.
  ];
  fakeClaude(t, [output.join("")]);
  const seen: string[] = [];
  const { text } = await runStep(factory, factory.steps.build!, newRun("A card", checkout), { doing: (line) => seen.push(line) });
  assert.equal(text, "Built.");
  assert.deepEqual(seen, ["I'll read the code.", "Read src/cli.ts", "Grep json", "Bash git add src", "failed: Exit code 1", "failed: No such file", "TodoWrite", `Bash ${"a".repeat(94)}…`]);
});

test("a session isn't given the key that hive reads cards with, nor a secret for agents", async (t) => {
  setEnv(t, "LINEAR_API_KEY", KEY);
  setEnv(t, "HIVE_SECRET_MADE_UP", "made-up");
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done.", next: "pr" })]);
  for (const step of ["plan", "review"]) await runStep(factory, factory.steps[step]!, newRun("A card", claude.folder));
  fakeLinear(t, { data: { issue: linearIssue({ number: 12, title: "Keep the filters" }) } }, 200, null);
  fakeKeychain(t, KEY);
  await readCard("LAB-12"); // So that hive has had the key from the keychain.
  await runStep(factory, factory.steps.plan!, newRun("A card", claude.folder));
  assert.deepEqual(claude.calls().map(({ hadKey, secrets }) => [hadKey, ...secrets]), [[false], [false], [false]]);
});

/** The keys in the keychain, by item: the default one, and one called work. */
const WORK_KEY = "sk-ant-work-secret";
const KEYCHAIN = { "hive-anthropic": API_KEY, "hive-anthropic/work": WORK_KEY };

/** Each row is a step that starts after the one above it: what ~/.hive/billing has then, or null when it isn't there, what ~/.hive/api-key has, or null when it isn't there, the ANTHROPIC_API_KEY of hive's own environment, the keychain item that is asked, or null when none is, and the key that the agent gets. */
const BILLED: [file: string | null, apiKey: string | null, own: string | undefined, item: string | null, key: string | null][] = [
  [null, null, undefined, null, null],
  [null, "work", "sk-ant-own", null, null],
  ["api\n", null, "sk-ant-own", "hive-anthropic", API_KEY],
  ["api", null, undefined, "hive-anthropic", API_KEY],
  ["api", "work\n", undefined, "hive-anthropic/work", WORK_KEY],
  ["api", "default\n", "sk-ant-own", "hive-anthropic", API_KEY],
  ["api", " work ", undefined, "hive-anthropic/work", WORK_KEY],
  ["api", "", undefined, "hive-anthropic", API_KEY],
  ["api", "\n", undefined, "hive-anthropic", API_KEY],
  ["subscription\n", "../x", "sk-ant-own", null, null],
  ["subscription", null, undefined, null, null],
];

test("each step goes by what ~/.hive/billing and ~/.hive/api-key say as it starts, whatever key hive's own environment has, and the keychain is asked only for api", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "The plan." })]);
  const asked = fakeKeychain(t, KEYCHAIN);
  for (const [i, [file, apiKey, own, item, key]] of BILLED.entries()) {
    const before = asked().length;
    setBilling(t, file);
    setApiKey(t, apiKey);
    setEnv(t, "ANTHROPIC_API_KEY", own);
    await runStep(factory, factory.steps.plan!, newRun("A card", claude.folder));
    assert.equal(claude.calls()[i]!.billedTo, key, `row ${i}`);
    assert.deepEqual(asked().slice(before), item === null ? [] : [`find-generic-password -s ${item} -w`], `row ${i}`);
  }
});

const TOKENS = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN"];

/** The folder that the accounts' folders are in, and that of the account called second, which a chat on it hands down to the hive that it runs. */
const ACCOUNTS = path.join(process.env.HOME!, ".hive/accounts");
const SECOND = path.join(ACCOUNTS, "second");
const WORK = path.join(ACCOUNTS, "my work");

/** Each row is a step that starts after the one above it: what ~/.hive/account has then, or null when it isn't there, what ~/.hive/billing has, the CLAUDE_CONFIG_DIR of hive's own environment, the one that the agent gets, or null when it gets none, the user's own that a chat on an account handed on beside its folder, if any, and the user's own that the agent is handed on beside an account's folder, if any. */
const ON_ACCOUNT: [account: string | null, billing: string | null, own: string | undefined, gets: string | null, handed?: string, handsOn?: string][] = [
  [null, null, undefined, null],
  [null, null, "/own", "/own"],
  ["", null, "/own", "/own"],
  ["\n", "subscription", undefined, null],
  ["second\n", null, "/own", SECOND, undefined, "/own"],
  ["my work", "subscription", undefined, WORK],
  ["second", "api", "/own", "/own"],
  ["../nope", "api", undefined, null],
  [null, null, SECOND, null],
  [null, null, `${SECOND}/`, null],
  ["second", "api", SECOND, null],
  ["my work", null, SECOND, WORK],
  [null, null, `${ACCOUNTS}-own`, `${ACCOUNTS}-own`],
  [null, null, SECOND, "/own", "/own"],
  ["second", "api", SECOND, "/own", "/own"],
  ["my work", null, SECOND, WORK, "/own", "/own"],
  [null, null, SECOND, null, WORK],
  [null, null, "/other", "/other", "/own"],
];

test("each step runs on the account that ~/.hive/account names as it starts, whatever sign-in hive's own environment has, also that of a chat on another account, and in API mode the file isn't read", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "The plan." })]);
  fakeKeychain(t, API_KEY);
  for (const name of TOKENS) setEnv(t, name, "a-token");
  for (const [i, [account, billing, own, gets, handed, handsOn]] of ON_ACCOUNT.entries()) {
    setAccount(t, account, "second", "my work");
    setBilling(t, billing);
    setEnv(t, "CLAUDE_CONFIG_DIR", own);
    setEnv(t, "HIVE_OWN_CLAUDE_CONFIG_DIR", handed);
    await runStep(factory, factory.steps.plan!, newRun("A card", claude.folder));
    const { configDir, ownConfigDir, tokens } = claude.calls()[i]!;
    assert.equal(configDir, gets, `row ${i}`);
    assert.equal(ownConfigDir, handsOn ?? null, `row ${i}: the tests that the agent runs couldn't tell what to hide`);
    assert.deepEqual(tokens, gets === SECOND || gets === WORK ? [] : TOKENS, `row ${i}: Claude Code would go by a token and not by the folder's sign-in`);
  }
});

/** Each row is a step that starts after the one above it: what ~/.hive/billing has then, what ~/.hive/account has, or null when it isn't there, and the CLAUDE_CODE_RETRY_WATCHDOG of hive's own environment. */
const WATCHDOG: [billing: string, account: string | null, own: string | undefined][] = [
  ["subscription", null, undefined],
  ["subscription", null, "0"],
  ["subscription", "second", undefined],
  ["subscription", "second", "0"],
  ["api", null, undefined],
  ["api", null, "0"],
];

test("each step's session has Claude Code's retry watchdog on, so that it waits out a usage limit, whatever hive's own environment says", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "The plan." })]);
  fakeKeychain(t, API_KEY);
  for (const [i, [billing, account, own]] of WATCHDOG.entries()) {
    setBilling(t, billing);
    setAccount(t, account, "second");
    setEnv(t, "CLAUDE_CODE_RETRY_WATCHDOG", own);
    await runStep(factory, factory.steps.plan!, newRun("A card", claude.folder));
    assert.equal(claude.calls()[i]!.watchdog, "1", `row ${i}`);
  }
});

/** Each row is a step that starts after the one above it: what ~/.hive/billing has then, the CLAUDE_CODE_SUBPROCESS_ENV_SCRUB of hive's own environment, and the one and the key that Claude Code gets, each null when it gets none. */
const SCRUBBED: [billing: string, own: string | undefined, scrub: string | null, key: string | null][] = [
  ["api", undefined, "1", API_KEY],
  ["api", "0", "1", API_KEY],
  ["subscription", undefined, null, null],
  ["subscription", "0", "0", null],
];

test("in API mode, Claude Code gets the key and is told to keep it from what it runs, whatever hive's own environment says, and in Subscription mode hive doesn't tell it", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "The plan." })]);
  fakeKeychain(t, API_KEY);
  for (const [i, [billing, own, scrub, key]] of SCRUBBED.entries()) {
    setBilling(t, billing);
    setEnv(t, "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB", own);
    await runStep(factory, factory.steps.plan!, newRun("A card", claude.folder));
    const call = claude.calls()[i]!;
    assert.deepEqual([call.scrub, call.billedTo], [scrub, key], `row ${i}`);
  }
});

/** Each row is what a step starts with and the human changes meanwhile: what ~/.hive/billing has, the command that changes a file, the key and the account that both sessions get, and how often the keychain is asked. */
const CHANGED: [what: string, billing: string, change: string, key: string, account: string, asked: number][] = [
  ["billing", "api", 'echo subscription > "$HOME/.hive/billing"', API_KEY, "", 1],
  ["account", "subscription", 'echo third > "$HOME/.hive/account"', "", "second", 0],
  ["api-key", "api", 'echo work > "$HOME/.hive/api-key"', API_KEY, "", 1],
];

for (const [what, billing, change, key, account, times] of CHANGED) {
  test(`a step whose session Claude Code no longer has goes on in a new one with the ${what} it started with`, async (t) => {
    const claude = fakeClaude(t, []);
    const got = path.join(claude.folder, "got");
    // The human makes the change while the first session is being looked for.
    writeFileSync(
      path.join(claude.folder, "claude"),
      `#!/bin/sh
echo "$ANTHROPIC_API_KEY $CLAUDE_CONFIG_DIR" >> "${got}"
case "$*" in *--resume=old*) ${change}; echo "No conversation found with session ID: old" >&2; exit 1;; esac
echo '${answered("new", { status: "done", handoff: "Done." })}'
`,
    );
    const asked = fakeKeychain(t, KEYCHAIN);
    setEnv(t, "CLAUDE_CONFIG_DIR", undefined);
    const accounts = setAccount(t, "second", "second", "third");
    setBilling(t, billing);
    setApiKey(t, null);
    const run = newRun("A card", claude.folder);
    run.handoffs.push({ step: "plan", text: "The plan.", next: "build", session: "old", answers: [] });
    await runStep(factory, factory.steps.build!, run);
    const line = `${key} ${account && path.join(accounts, account)}\n`;
    assert.equal(readFileSync(got, "utf8"), line + line);
    assert.equal(asked().length, times);
  });
}

const NO_KEY = /hive-anthropic[^]*Claude section of Herdr's settings[^]*security add-generic-password -U -s hive-anthropic -a "\$USER" -w/;
const NO_MODE = /\.hive\/billing[^]*\bapi\b[^]*\bsubscription\b/;
/** What a step says when the key that ~/.hive/api-key picks, `name`, isn't to be had. */
const NO_NAMED_KEY = (name: string) => new RegExp(`\\.hive/api-key[^]*hive-anthropic/${name}\\b[^]*\\n {2}security add-generic-password -U -s hive-anthropic/${name} -a "\\$USER" -w$`);
const NO_KEY_NAME = /\.hive\/api-key has something other than the name of a key/;
/** A key as the Claude Console makes them, which is too long to be a name. */
const LONG_KEY = `sk-ant-api03-${"a".repeat(95)}`;

/** Each row is why a step can't tell how to bill: what ~/.hive/billing has, or null when it is a folder, what ~/.hive/api-key has, or null when it is a folder, what the keychain gives in the item that it names, or null when it has no such item, and what the step says. */
const NOT_BILLED: [what: string, file: string | null, apiKey: string | null, key: string | null, says: RegExp][] = [
  ["the keychain has no such item", "api", "default", null, NO_KEY],
  ["the key is blank", "api", "", " ", NO_KEY],
  ["the key has a space in it", "api", "default", "sk-ant secret", NO_KEY],
  ["the key has a line break in it", "api", "default", "sk-ant\nsecret", NO_KEY],
  ["the keychain has no item for the key that ~/.hive/api-key picks", "api", "gone", null, NO_NAMED_KEY("gone")],
  ["the key that ~/.hive/api-key picks is blank", "api", "work", " ", NO_NAMED_KEY("work")],
  ["the key that ~/.hive/api-key picks has a space in it", "api", "work", "sk-ant secret", NO_NAMED_KEY("work")],
  ["~/.hive/api-key has a key in it", "api", LONG_KEY, API_KEY, NO_KEY_NAME],
  ["~/.hive/api-key has a path", "api", "../x", API_KEY, NO_KEY_NAME],
  ["~/.hive/api-key has two lines", "api", "work\nother", API_KEY, NO_KEY_NAME],
  ["~/.hive/api-key can't be read", "api", null, API_KEY, /can't be read from [^\n]*\.hive\/api-key:/],
  ["the file has something else, such as the key itself", API_KEY, "default", API_KEY, NO_MODE],
  ["the file is empty", "", "default", API_KEY, NO_MODE],
  ["the file can't be read", null, "default", API_KEY, NO_MODE],
];

for (const [what, file, apiKey, key, says] of NOT_BILLED) {
  test(`when ${what}, a step stops before its agent starts and says how to put it right`, async (t) => {
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "The plan." })]);
    setEnv(t, "ANTHROPIC_API_KEY", "sk-ant-own");
    // The keychain has the key only in the item that the file picks, so that no other is fallen back to.
    const item = apiKey === null || /^\s*(default)?\s*$/.test(apiKey) ? "hive-anthropic" : `hive-anthropic/${apiKey.trim()}`;
    fakeKeychain(t, key === null ? {} : { [item]: key });
    setBilling(t, file);
    if (file === null) mkdirSync(path.join(process.env.HOME!, ".hive/billing"));
    setApiKey(t, apiKey);
    if (apiKey === null) mkdirSync(path.join(process.env.HOME!, ".hive/api-key"));
    await assert.rejects(runStep(factory, factory.steps.plan!, newRun("A card", claude.folder)), (error) => {
      assert.ok(error instanceof SessionError);
      assert.match(error.message, says);
      assert.doesNotMatch(error.message, /sk-ant|secret/);
      return true;
    });
    assert.equal(claude.calls().length, 0);
  });
}

const NO_FOLDER = /^[^\n]*~\/\.hive\/accounts\/nope\b[^]*\n {2}CLAUDE_CONFIG_DIR=~\/\.hive\/accounts\/nope claude auth login$/;
const NO_NAME = /\.hive\/account has something other than the name of a folder/;

/** Each row is why a step can't tell which account to run on: what ~/.hive/account has, or null when it is a folder, and what the step says. */
const NO_ACCOUNT: [what: string, account: string | null, says: RegExp][] = [
  ["names a folder that isn't there", "nope", NO_FOLDER],
  ["names a missing folder with a space and a quote in it", "bob's work", /\n {2}CLAUDE_CONFIG_DIR=~\/\.hive\/accounts\/'bob'\\''s work' claude auth login$/],
  ["names a file", "file", /\n {2}CLAUDE_CONFIG_DIR=~\/\.hive\/accounts\/file claude auth login$/],
  ["can't be read", null, /can't be read from [^\n]*\.hive\/account:/],
  ["has the path of a folder", "/tmp", NO_NAME],
  ["has a path within the accounts", "second/projects", NO_NAME],
  ["has .", ".", NO_NAME],
  ["has ..", "..", NO_NAME],
  ["has two lines", "second\nthird", NO_NAME],
];

for (const [what, account, says] of NO_ACCOUNT) {
  test(`when ~/.hive/account ${what}, a step stops before its agent starts and says why`, async (t) => {
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "The plan." })]);
    const accounts = setAccount(t, account, "second/projects", "third");
    writeFileSync(path.join(accounts, "file"), "");
    if (account === null) mkdirSync(path.join(process.env.HOME!, ".hive/account"));
    await assert.rejects(runStep(factory, factory.steps.plan!, newRun("A card", claude.folder)), (error) => {
      assert.ok(error instanceof SessionError);
      assert.match(error.message, says);
      return true;
    });
    assert.equal(claude.calls().length, 0);
  });
}

test("an agent that hive can't note, since ps fails, is stopped before it is told what to do", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "The plan." })]);
  breakPs(t);
  await assert.rejects(runStep(factory, factory.steps.plan!, newRun("A card", claude.folder)), (error) => {
    assert.ok(error instanceof SessionError);
    assert.match(error.message, /ps failed: ps: no more processes$/);
    return true;
  });
  assert.equal(claude.calls().length, 0);
});

/** When a usage limit starts again in the rows below, to the second, as Claude Code says it, and as hive says it. */
const RESETS = new Date(Math.floor(Date.now() / 3_600_000 + 75) * 3_600_000);
const RESETS_AT = RESETS.getTime() / 1000;
const RESET = resetClock(RESETS, new Date());

/** What claude prints when the agent's request is refused with `error`, as Claude Code says it, and the session ends there, with `more` in its result. */
function refused(error: string, text: string, more: object = {}): string {
  const said = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] }, error });
  return `${said}\n${JSON.stringify({ type: "result", subtype: "success", session_id: "s1", is_error: true, result: text, ...more })}`;
}

const WEEKLY = "You've hit your weekly limit · resets Mon 12:00am";
const FIVE_HOUR = "You've hit your session limit · resets 3:00pm";

/** A session that answers, and then has one more turn, as when a wakeup fires, that ends with only prose and the session's total cost. */
const ANSWERED_THEN_PROSE = `${answered("s1", { status: "done", handoff: "Built." }, 0.25)}\n${JSON.stringify({ type: "result", session_id: "s1", total_cost_usd: 0.5, result: "The wakeup fired." })}`;

test("a session that answers and then ends a later turn with only prose hands off its answer, with the cost at its end", async (t) => {
  const claude = fakeClaude(t, [ANSWERED_THEN_PROSE], 0);
  const handoff = await runStep(factory, factory.steps.build!, newRun("A card", claude.folder));
  assert.equal(handoff.text, "Built.");
  assert.equal(handoff.session, "s1");
  assert.equal(handoff.sessionCost, 0.5);
});

/** Each row is a session that gives no answer: what it prints, how it exits, the reason given, and the limit that it stopped at, if any. */
const NO_ANSWER: [what: string, output: string, code: number, reason: RegExp, limit?: object][] = [
  ["fails with a reason", JSON.stringify({ type: "result", session_id: "s1", is_error: true, result: "Not logged in" }), 1, /no answer: Not logged in$/],
  ["ends without the answer it was asked for", JSON.stringify({ type: "result", session_id: "s1", result: "Hello" }), 0, /no answer: Hello$/],
  ["answers, then ends a later turn with only prose, and exits with 1", ANSWERED_THEN_PROSE, 1, /no answer: The wakeup fired\.$/],
  ["prints nothing", "", 3, /no answer: claude exited with 3$/],
  ["is cut off", `${event("assistant", { type: "text", text: "I'll start." })}{"type":"resu`, 1, /no answer: claude exited with 1$/],
  [
    "stops at the weekly limit, which its retries said resets when",
    `${JSON.stringify({ type: "system", subtype: "api_retry", attempt: 1, error: "rate_limit", usage_limit: { resets_at: RESETS_AT, rate_limit_type: "seven_day" } })}\n${refused("rate_limit", WEEKLY, { api_error_status: 429 })}`,
    1,
    new RegExp(`^the session stopped at the weekly limit, which resets ${RESET}\nthe session ended with no answer: ${WEEKLY}$`),
    { kind: "usage", resets: RESETS, name: "weekly" },
  ],
  [
    "stops at the 5-hour limit, which its retries said resets when",
    `${JSON.stringify({ type: "system", subtype: "api_retry", attempt: 1, error: "rate_limit", usage_limit: { resets_at: RESETS_AT, rate_limit_type: "five_hour" } })}\n${refused("rate_limit", FIVE_HOUR, { api_error_status: 429 })}`,
    1,
    new RegExp(`^the session stopped at the 5-hour limit, which resets ${RESET}\nthe session ended with no answer: ${FIVE_HOUR}$`),
    { kind: "usage", resets: RESETS, name: "5-hour" },
  ],
  [
    "stops at a usage limit, which a refused request said resets when",
    `${JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", resetsAt: RESETS_AT - 3600 } })}\n${JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: RESETS_AT } })}\n${refused("rate_limit", WEEKLY)}`,
    1,
    new RegExp(`^the session stopped at a usage limit, which resets ${RESET}\n`),
    { kind: "usage", resets: RESETS },
  ],
  ["stops at a usage limit, with no word of when it resets but its own", refused("rate_limit", WEEKLY), 1, new RegExp(`^the session stopped at a usage limit: ${WEEKLY}\nthe session ended with no answer: ${WEEKLY}$`), { kind: "usage" }],
  [
    "ends with a 429 alone",
    JSON.stringify({ type: "result", subtype: "success", session_id: "s1", is_error: true, api_error_status: 429, result: "API Error: Rate limit reached" }),
    1,
    /^the session stopped at a usage limit: API Error: Rate limit reached\n/,
    { kind: "usage" },
  ],
  [
    "has no credit left to pay for it",
    refused("billing_error", "Credit balance is too low"),
    1,
    /^the session stopped, since the account or API key has no credit left to pay for it: Credit balance is too low\nthe session ended with no answer: Credit balance is too low$/,
    { kind: "credits" },
  ],
];

test("a session that ends with no result, as when claude is killed, is known by what it said as it began, with no word of its cost", async (t) => {
  const began = `${JSON.stringify({ type: "system", subtype: "init", session_id: "s1" })}\n${event("assistant", { type: "text", text: "I'll start." })}`;
  const claude = fakeClaude(t, [began], 137);
  await assert.rejects(runStep(factory, factory.steps.build!, newRun("A card", claude.folder)), (error) => {
    assert.ok(error instanceof SessionError);
    assert.match(error.message, /no answer: claude exited with 137$/);
    assert.deepEqual(error.session, { id: "s1" });
    return true;
  });
});

for (const [what, output, code, reason, limit] of NO_ANSWER) {
  test(`a session that ${what} is an error, not a hand-off`, async (t) => {
    const claude = fakeClaude(t, [output], code);
    await assert.rejects(runStep(factory, factory.steps.build!, newRun("A card", claude.folder)), (error) => {
      assert.ok(error instanceof SessionError);
      assert.match(error.message, reason);
      assert.deepEqual(error.limit, limit);
      return true;
    });
  });
}

/** Each row is what the only claude on the PATH is, how it is made at a path, and what a step says of the one there. */
const NOT_STARTED: [what: string, make: (file: string) => void, says: (file: string) => string][] = [
  ["isn't there", () => {}, () => "claude isn't installed, or isn't on your PATH"],
  ["may not be run", (file) => writeFileSync(file, "#!/bin/sh\n", { mode: 0o644 }), (file) => `${file} isn't a program that you may run, and there is no other claude on your PATH`],
  ["is a script whose interpreter is gone", (file) => writeFileSync(file, "#!/gone/sh\n", { mode: 0o755 }), (file) => `${file} can't be started, since what runs it isn't there, such as the program that its first line names`],
];

for (const [what, make, says] of NOT_STARTED) {
  test(`when the claude on the PATH ${what}, a step says so`, async (t) => {
    const { checkout } = clonedRepo(t);
    const file = loseClaude(t);
    make(file);
    await assert.rejects(runStep(factory, factory.steps.build!, newRun("A card", checkout)), (error) => {
      assert.ok(error instanceof SessionError);
      assert.equal(error.message, says(file));
      return true;
    });
  });
}

/** Each row is how a session that is signed out says so: as its result, or with none, as its error. */
const SIGNED_OUT: [how: string, output: string | Error][] = [
  ["its result", JSON.stringify({ type: "result", session_id: "s1", is_error: true, result: "Not logged in" })],
  ["its error", new Error("Not logged in")],
];

for (const [how, output] of SIGNED_OUT) {
  test(`a session on a chosen account that gives no answer, with why in ${how}, says which folder it ran on and how to sign in, and no other starts`, async (t) => {
    const claude = fakeClaude(t, [output], 1);
    setAccount(t, "second", "second");
    await assert.rejects(runStep(factory, factory.steps.build!, newRun("A card", claude.folder)), (error) => {
      assert.ok(error instanceof SessionError);
      const [first, ...rest] = error.message.split("\n");
      assert.match(first!, /~\/\.hive\/accounts\/second\b.*: Not logged in$/, "the panel shows only the first line");
      assert.equal(rest.at(-1), "  CLAUDE_CONFIG_DIR=~/.hive/accounts/second claude auth login");
      return true;
    });
    assert.equal(claude.calls().length, 1);
  });
}

/** An event that Claude Code's retry watchdog prints before a retry, with the usage limit that it waits for, if any. */
const retry = (usage?: object) => JSON.stringify({ type: "system", subtype: "api_retry", attempt: 1, max_retries: 10, retry_delay_ms: 60_000, error: "rate_limit", ...(usage === undefined ? {} : { usage_limit: usage }) });
/** When the weekly limit resets in LIMIT_RETRIES, in Unix seconds: in three days. */
const WEEKLY_RESETS = Math.floor(Date.now() / 1000) + 3 * 24 * 3600;
const WEEK_LIMIT = { resets_at: WEEKLY_RESETS, rate_limit_type: "seven_day" };
/** Each row is what the session prints before it waits for the test, and whether that is a wait for a usage limit. */
const LIMIT_RETRIES: [what: string, retries: string[], waits: boolean][] = [
  ["an api_retry with a usage_limit", [retry(WEEK_LIMIT)], true],
  ["the same api_retry twice", [retry(WEEK_LIMIT), retry(WEEK_LIMIT)], true],
  ["an api_retry with no usage_limit", [retry()], false],
];

for (const [what, retries, waits] of LIMIT_RETRIES) {
  test(`a session that prints ${what} ${waits ? "notes one wait for the limit, says so once, and clears it when it goes on" : "notes no wait and says nothing of it"}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const bin = commands(t, {});
    const [go, printed] = [path.join(bin, "go"), path.join(bin, "printed")];
    const said = event("assistant", { type: "text", text: "Going on." }).trim();
    commands(t, {
      claude: [
        "cat > /dev/null",
        ...retries.map((line) => `echo '${line}'`),
        `touch "${printed}"`,
        `while [ ! -e "${go}" ]; do sleep 0.05; done`,
        `echo '${said}'`,
        `echo '${answered("s1", { status: "done", handoff: "Built.", next: "review" })}'`,
      ].join("\n"),
    });
    const doing: string[] = [];
    const waited: LimitWait[] = [];
    const ran = runStep(factory, factory.steps.build!, newRun("A card", checkout), { doing: (text) => doing.push(text), waiting: (wait) => waited.push(wait) });
    const resets = new Date(Math.round(WEEKLY_RESETS / 60) * 60_000);
    const line = `waits for the weekly limit, until ${resetClock(resets, new Date())}`;
    if (waits) await until("the wait is noted", () => readLimitWait(checkout) !== null);
    else {
      await until("the session has printed its retry", () => existsSync(printed));
      await sleep(300); // For hive to read it.
    }
    const wait = readLimitWait(checkout);
    assert.deepEqual(wait === null ? null : { limit: wait.limit, resets: wait.resets }, waits ? { limit: "weekly", resets } : null);
    assert.deepEqual(doing, waits ? [line] : []);
    writeFileSync(go, "");
    await ran;
    assert.equal(readLimitWait(checkout), null, "the note is gone once the session goes on");
    assert.deepEqual(doing, waits ? [line, "Going on."] : ["Going on."]);
    assert.deepEqual(waited, waits ? [{ limit: "weekly", resets }] : []);
  });
}
