// What the tests of a card's step, in test/card/step-*.test.ts, share: the
// default factory, what each session is kept from, and how to read what an
// agent was given. It calls no test(), since test/count.ts loads it only once.

import assert from "node:assert/strict";
import path from "node:path";
import { readFactory } from "../../src/factory/factory.ts";

export const factory = readFactory(path.join(import.meta.dirname, "../../factories/default"));

// These move where gh's, git's and Claude Code's sign-ins are, which a session then hides too. Whoever runs the tests may have them set, as an agent's session has CLAUDE_CONFIG_DIR, so the tests start without them, as if the sign-ins were at their default places.
for (const name of ["GH_CONFIG_DIR", "XDG_CONFIG_HOME", "CLAUDE_CONFIG_DIR"]) delete process.env[name];

/** The rules that keep every session's file tools from the keys and sign-ins. Not all of ~/.hive, where an account's folder is Claude Code's own. */
export const SECRETS = ["Read(~/.ssh/**)", "Read(~/.config/gh/**)", "Read(~/.hive/dispatcher/**)", "Read(~/.hive/notifier/**)", "Read(~/.hive/accounts/*/.credentials.json*)", "Read(~/.claude/.credentials.json*)"];

/** The rules for Bash in what claude was given, without the `Bash()` around each. */
export function rulesIn(args: string[]): string[] {
  const tools = args.find((arg) => arg.startsWith("--allowedTools=")) ?? "";
  return [...tools.matchAll(/Bash\(([^)]+)\)/g)].map((match) => match[1]!);
}

/** Whether one of the rules allows the command, as Claude Code reads them: `git log:*` is git log with any arguments, and one with no `:*` is that command alone. */
export function allows(rules: string[], command: string): boolean {
  return rules.some((rule) => (rule.endsWith(":*") ? `${command} `.startsWith(`${rule.slice(0, -2)} `) : command === rule));
}

/** Checks that what an agent is told it may do, by what claude was given, is what Claude Code allows it. Gives back its prompt. */
export function toldAsAllowed(args: string[]): string {
  const given = (flag: string) => args.find((arg) => arg.startsWith(`--${flag}=`))?.slice(flag.length + 3) ?? "";
  const prompt = given("append-system-prompt");
  const told = /You may run [^.]*\./.exec(prompt);
  assert.ok(told, "it says what the agent may run");
  const [exact = "", withAny = ""] = told[0].split("with any arguments");
  const namedIn = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]!);
  const named = [...namedIn(exact), ...namedIn(withAny).map((command) => `${command}:*`)];
  assert.deepEqual(named.sort(), rulesIn(args).sort(), "it names the commands that are allowed, and no others, and says which take any arguments");

  const mayEdit = given("permission-mode") === "acceptEdits" && !/Edit|Write/.test(given("disallowedTools"));
  assert.equal(prompt.includes("You may read and change files in this folder"), mayEdit);
  assert.equal(/\b(Edit|Write)\b/.test(prompt), mayEdit, "only an agent that has the edit tools is told to use them");
  return prompt;
}

/** The branch of the card in `cardSession`. */
export const CARD = "card/a-card";

/** The settings that claude was given. */
export const settingsIn = (args: string[]) => JSON.parse(args.find((arg) => arg.startsWith("--settings="))!.slice("--settings=".length));

/** A card that a step gives, as the tests of hand-offs and of the app's line in one have it. */
export const timer = { title: "Fix the test of the timer", text: "It printed:\n\n    3 is not 4", case: "test/timer.test.ts: counts to four" };

export const ARTBOARD = "https://claude.ai/public/artifacts/abc-123?x=1#artboard-HiveV1MachinesTab";
