// A hook that Claude Code runs before each command of a chat in Telegram. A
// command in the sandbox can only read, so it has no word on one. One that is to
// run outside it, with the user's full rights, waits for the user's tap: the hook
// answers `defer`, which ends claude with the call left open. The tap then has
// hive start claude again, which asks the hook about that same call. The session
// is given the tap in the hook's own arguments, as `--approved=<call>` or
// `--denied=<call>`, so it counts for that one call and for no later session.
//
// The few that only look at cards and pull requests, in the forms that
// chat-looks.ts has, run with no tap. For these, the hook is given the space's
// folder and the main folders of its repos, as `--space=` and a `--repo=` for each.
//
// It refuses by itself, with a tap too, what reaches the bot that the user reads
// the chat through: its token, and what hive keeps of its pairing. That goes by
// the text of the command, so another spelling can get past it. The user sees the
// whole command before it runs, and that one is theirs to deny.

import { readFileSync } from "node:fs";
import { onlyLooks } from "./chat-looks.ts";
import type { ChatPlace } from "./chat-looks.ts";
import { couldRunNotifier, isRun } from "./guard.ts";

/** What the user answered to a command that Claude asked for: the id of that call, and whether it may run. */
export interface Tap {
  call: string;
  approved: boolean;
}

/** What no command of a chat may have in it: the variable and the keychain item that hold the bot's token, and the folder of the notifier's files. */
const OF_THE_BOT = ["HIVE_TELEGRAM_TOKEN", "hive-telegram", ".hive/notifier"];

/** The entry of this hook in the settings of a chat at `place`, for a session that starts with `tap`, if any. When the hook crashes, can't start or takes too long, `onFailure` has Claude Code refuse the command, from v2.1.295. An older one runs it, with no tap. */
export function chatGuard({ space, repos }: ChatPlace, tap: Tap | undefined): object {
  const args = [import.meta.filename, `--space=${space}`, ...repos.map((repo) => `--repo=${repo}`), ...(tap === undefined ? [] : [`--${tap.approved ? "approved" : "denied"}=${tap.call}`])];
  const command = [process.execPath, ...args].map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`).join(" ");
  return { matcher: "Bash|Monitor", hooks: [{ type: "command", command, onFailure: "block" }] };
}

/** What the hook says of a call, and why, or null when it has no word on it. */
type Decision = { permissionDecision: "defer" | "allow" } | { permissionDecision: "deny"; permissionDecisionReason: string } | null;

/** The chat's place, from the hook's arguments. */
function placeFrom(args: string[]): ChatPlace {
  const given = (name: string) => args.filter((arg) => arg.startsWith(`--${name}=`)).map((arg) => arg.slice(name.length + 3));
  return { space: given("space")[0] ?? "", repos: given("repo") };
}

/** What the hook says of the call `id` of Bash or Monitor with `input`, from the folder `cwd`, in a session that started with `args`. */
function decide(input: Record<string, unknown>, id: unknown, cwd: unknown, args: string[]): Decision {
  const deny = (why: string): Decision => ({ permissionDecision: "deny", permissionDecisionReason: why });
  const { command, dangerouslyDisableSandbox: leaves = false } = input;
  if (leaves === false) return null;
  if (typeof command !== "string" || command.trim() === "") return deny("This call has no command.");
  const text = OF_THE_BOT.find((one) => command.includes(one));
  if (text !== undefined) return deny(`This command has the text ${text}, which is of the bot that the user reads this chat through, so it isn't run and the user isn't asked. Leave that text out.`);
  if (couldRunNotifier(command)) return deny("No chat may run hive notifier, and this command does, or hive can't tell that it doesn't. Write each hive command out plainly, with no variable or wrapper, or ask the user to run hive notifier at the computer.");
  if (args.includes(`--approved=${id}`)) return { permissionDecision: "allow" };
  if (args.includes(`--denied=${id}`)) return deny("The user tapped Deny, so this command wasn't run.");
  return { permissionDecision: onlyLooks(command, cwd, placeFrom(args)) ? "allow" : "defer" };
}

if (isRun(import.meta.filename)) {
  const { tool_input: input = {}, tool_use_id: id, cwd } = JSON.parse(readFileSync(0, "utf8")) as { tool_input?: Record<string, unknown>; tool_use_id?: unknown; cwd?: unknown };
  const decision = decide(input, id, cwd, process.argv.slice(2));
  if (decision !== null) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", ...decision } }));
}
