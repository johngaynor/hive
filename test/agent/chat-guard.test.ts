// What the hook of a chat in Telegram says of each command, run as Claude Code
// runs it, from the settings that runChat gives.
// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { runChat } from "../../src/agent/chat.ts";
import { settingsIn } from "../card/step-shared.ts";
import { fakeClaude } from "../fake-claude.ts";

/** The id of the call that each command is of. */
const CALL = "toolu_1";

/** The taps that a session can start with, by what each is of. */
const TAPS = {
  none: undefined,
  approved: { call: CALL, approved: true },
  denied: { call: CALL, approved: false },
  other: { call: "toolu_0", approved: true },
};

/** The hooks that run before a tool in the session of a chat that is started with `tap`. */
async function hooksWith(t: TestContext, tap: (typeof TAPS)[keyof typeof TAPS]): Promise<{ matcher: string; hooks: { type: string; command: string; onFailure: string }[] }[]> {
  const { folder, calls } = fakeClaude(t, [JSON.stringify({ type: "result", session_id: "s1", result: "Done." })]);
  const message = tap === undefined ? "What is it?" : null;
  await runChat({ folder, repos: [], prompt: "You are in a chat.", message, ...(tap !== undefined && { tap, resume: "s1" }), account: null, session: () => {} });
  const [call] = calls();
  assert.equal(call!.message, message ?? "");
  return settingsIn(call!.args).hooks.PreToolUse;
}

const RUNS_NOTIFIER = "No chat may run hive notifier, and this command does, or hive can't tell that it doesn't. Write each hive command out plainly, with no variable or wrapper, or ask the user to run hive notifier at the computer.";
const has = (text: string) => `This command has the text ${text}, which is of the bot that the user reads this chat through, so it isn't run and the user isn't asked. Leave that text out.`;

/** The call to Linear that the chat's prompt has. */
const LINEAR = `printf 'Authorization: %s\\n' "$(security find-generic-password -s hive-linear -w)" | curl -sS -H @- -H 'Content-Type: application/json' --data '{"query":"{ viewer { name } }"}' https://api.linear.app/graphql`;

const OUTSIDE = { dangerouslyDisableSandbox: true };

/** Each row is a call of Bash, the tap that the session was started with, what the hook decides, or null when it says nothing, and why, when it gives a reason. */
const CALLS: [input: Record<string, unknown>, tap: keyof typeof TAPS, decides: "defer" | "allow" | "deny" | null, why?: string][] = [
  [{ command: "ls" }, "none", null],
  [{ command: "hive notifier pair" }, "none", null], // The sandbox keeps it from what it needs.
  [{ command: "ls", dangerouslyDisableSandbox: false }, "approved", null],
  [{ command: "ls", ...OUTSIDE }, "none", "defer"],
  [{ command: "ls", ...OUTSIDE }, "other", "defer"],
  [{ command: "ls", ...OUTSIDE }, "approved", "allow"],
  [{ command: "ls", ...OUTSIDE }, "denied", "deny", "The user tapped Deny, so this command wasn't run."],
  [{ command: "ls", dangerouslyDisableSandbox: "yes" }, "none", "defer"],
  [{ command: 'hive run "Say what hive notifier does"', ...OUTSIDE }, "none", "defer"],
  [{ command: "hive test runner", ...OUTSIDE }, "none", "defer"],
  [{ command: "git push origin main", ...OUTSIDE }, "none", "defer"],
  [{ command: LINEAR, ...OUTSIDE }, "none", "defer"],
  [{ ...OUTSIDE }, "none", "deny", "This call has no command."],
  [{ command: " ", ...OUTSIDE }, "none", "deny", "This call has no command."],
  [{ command: 'echo "$HIVE_TELEGRAM_TOKEN"', ...OUTSIDE }, "none", "deny", has("HIVE_TELEGRAM_TOKEN")],
  [{ command: "security find-generic-password -s hive-telegram -w", ...OUTSIDE }, "none", "deny", has("hive-telegram")],
  [{ command: "cat ~/.hive/notifier/chat", ...OUTSIDE }, "none", "deny", has(".hive/notifier")],
  [{ command: 'hive run "Say where hive-telegram is saved"', ...OUTSIDE }, "none", "deny", has("hive-telegram")],
  [{ command: "cat ~/.hive/notifier/chat", ...OUTSIDE }, "approved", "deny", has(".hive/notifier")],
  [{ command: "hive notifier pair", ...OUTSIDE }, "none", "deny", RUNS_NOTIFIER],
  [{ command: "hive notifier pair", ...OUTSIDE }, "approved", "deny", RUNS_NOTIFIER],
  [{ command: "ls && ~/projects/hive/bin/hive notifier", ...OUTSIDE }, "none", "deny", RUNS_NOTIFIER],
  [{ command: "nice hive notifier", ...OUTSIDE }, "none", "deny", RUNS_NOTIFIER],
  [{ command: "sh -c 'hive notifier unpair'", ...OUTSIDE }, "none", "deny", RUNS_NOTIFIER],
  [{ command: "X=notifier; hive $X", ...OUTSIDE }, "none", "deny", RUNS_NOTIFIER],
];

test("the hook of a chat has each command outside the sandbox wait for a tap, but for those on the bot's token and its pairing, which it refuses", async (t) => {
  for (const tap of Object.keys(TAPS) as (keyof typeof TAPS)[]) {
    const [entry, ...others] = await hooksWith(t, TAPS[tap]);
    assert.deepEqual([others, entry!.matcher, entry!.hooks.length, entry!.hooks[0]!.type, entry!.hooks[0]!.onFailure], [[], "Bash|Monitor", 1, "command", "block"]);
    for (const [input, , decides, why] of CALLS.filter(([, one]) => one === tap)) {
      const what = `${JSON.stringify(input)}, with the tap ${tap}`;
      const { status, stdout, stderr } = spawnSync("sh", ["-c", entry!.hooks[0]!.command], { encoding: "utf8", input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: input, tool_use_id: CALL }) });
      assert.deepEqual([status, stderr], [0, ""], what);
      if (decides === null) assert.equal(stdout, "", what);
      else assert.deepEqual(JSON.parse(stdout), { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decides, ...(why !== undefined && { permissionDecisionReason: why }) } }, what);
    }
  }
});

/** Each row is what is wrong with the result of a claude that stopped for a command. */
const ODD: [what: string, call: unknown][] = [
  ["no call", undefined],
  ["no id", { name: "Bash", input: { command: "ls" } }],
  ["no command", { id: CALL, name: "Bash", input: {} }],
];
for (const [what, call] of ODD) {
  test(`a claude that stops for a command with ${what} in its result gives no reply`, async (t) => {
    const { folder } = fakeClaude(t, [JSON.stringify({ type: "result", session_id: "s1", result: "", stop_reason: "tool_deferred", deferred_tool_use: call })]);
    await assert.rejects(runChat({ folder, repos: [], prompt: "You are in a chat.", message: "What is it?", account: null, session: () => {} }), { message: "claude stopped to ask for a command, but didn't say which" });
  });
}
