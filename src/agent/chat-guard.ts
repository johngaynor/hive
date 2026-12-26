// A hook that Claude Code runs before each command of a chat in Telegram, and
// before each change to a file. A command in the sandbox can only read, so it has
// no word on one. One that is to run outside it, with the user's full rights, and
// a change wait for the user's tap: the hook answers `defer`, which ends claude
// with the call left open. The tap then has hive start claude again, which asks
// the hook about that same call. The session is given the tap in the hook's own
// arguments, as `--approved=<call>` or `--denied=<call>`, so it counts for that
// one call and for no later session.
//
// The few that only look at cards and pull requests, in the forms that
// chat-looks.ts has, run with no tap. For these, and to tell which files a chat may
// change, the hook is given the space's folder and the main folders of its repos,
// as `--space=`, twice for one that is a link, and a `--repo=` for each.
//
// It refuses by itself, with a tap too, what reaches the bot that the user reads
// the chat through: its token, and what hive keeps of its pairing. That goes by
// the text of the command, so another spelling can get past it. The user sees the
// whole command before it runs, and that one is theirs to deny. It also refuses a
// change to a file that chat-change.ts keeps from a chat, or that can't be shown,
// and an approved one whose file is no longer the one that the user saw it of.

import { readFileSync } from "node:fs";
import type { Folders } from "./chat-change.ts";
import { onlyLooks } from "./chat-looks.ts";
import { couldRunNotifier, isRun } from "./guard.ts";

/** What the user answered to a call that Claude asked for: the id of that call, and whether it may go on. */
export interface Tap {
  call: string;
  approved: boolean;
  /** Of a change, what told its file from another version of it as the user was shown the change, as seenOf gives that. */
  seen?: string | undefined;
}

/** What no command of a chat may have in it: the variable and the keychain item that hold the bot's token, and the folder of the notifier's files. */
const OF_THE_BOT = ["HIVE_TELEGRAM_TOKEN", "hive-telegram", ".hive/notifier"];

/** The entry of this hook in the settings of a chat in `folders`, for a session that starts with `tap`, if any. When the hook crashes, can't start or takes too long, `onFailure` has Claude Code refuse the call, from v2.1.295. An older one goes on with it, with no tap. */
export function chatGuard({ space, repos }: Folders, tap: Tap | undefined): object {
  const where = [...space.map((folder) => `--space=${folder}`), ...repos.map((folder) => `--repo=${folder}`)];
  const answer = tap === undefined ? [] : [`--${tap.approved ? "approved" : "denied"}=${tap.call}`, ...(tap.seen === undefined ? [] : [`--seen=${tap.seen}`])];
  const command = [process.execPath, import.meta.filename, ...where, ...answer].map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`).join(" ");
  return { matcher: "Bash|Monitor|Edit|Write", hooks: [{ type: "command", command, onFailure: "block" }] };
}

/** What the hook says of a call, and why, or null when it has no word on it. */
type Decision = { permissionDecision: "defer" | "allow" } | { permissionDecision: "deny"; permissionDecisionReason: string } | null;

const deny = (why: string): Decision => ({ permissionDecision: "deny", permissionDecisionReason: why });

/** What each `--<name>=` of the hook's arguments gives, in order. */
const givenIn = (args: string[], name: string): string[] => args.filter((arg) => arg.startsWith(`--${name}=`)).map((arg) => arg.slice(name.length + 3));

/** The chat's folders, from the hook's arguments. */
const foldersFrom = (args: string[]): Folders => ({ space: givenIn(args, "space"), repos: givenIn(args, "repo") });

/** What the hook says of the call `id` of Bash or Monitor with `input`, from the folder `cwd`, in a session that started with `args`. */
function decide(input: Record<string, unknown>, id: unknown, cwd: unknown, args: string[]): Decision {
  const { command, dangerouslyDisableSandbox: leaves = false } = input;
  if (leaves === false) return null;
  if (typeof command !== "string" || command.trim() === "") return deny("This call has no command.");
  const text = OF_THE_BOT.find((one) => command.includes(one));
  if (text !== undefined) return deny(`This command has the text ${text}, which is of the bot that the user reads this chat through, so it isn't run and the user isn't asked. Leave that text out.`);
  if (couldRunNotifier(command)) return deny("No chat may run hive notifier, and this command does, or hive can't tell that it doesn't. Write each hive command out plainly, with no variable or wrapper, or ask the user to run hive notifier at the computer.");
  if (args.includes(`--approved=${id}`)) return { permissionDecision: "allow" };
  if (args.includes(`--denied=${id}`)) return deny("The user tapped Deny, so this command wasn't run.");
  const { space, repos } = foldersFrom(args);
  return { permissionDecision: onlyLooks(command, cwd, { space: space[0] ?? "", repos }) ? "allow" : "defer" }; // Both paths of a space's folder lead to the same one.
}

/** What the hook says of the call `id` of `tool`, which is Edit or Write, with `input`, in a session that started with `args`. */
async function decideChange(tool: string, input: Record<string, unknown>, id: unknown, args: string[]): Promise<Decision> {
  const { NOT_READ, changeOf, seenOf, whyKept } = await import("./chat-change.ts"); // Only here, since it loads much that a command doesn't need.
  const kept = whyKept(input.file_path, foldersFrom(args));
  if (kept !== null) return deny(kept);
  if (args.includes(`--denied=${id}`)) return deny("The user tapped Deny, so this change wasn't made.");
  const isApproved = args.includes(`--approved=${id}`);
  if (isApproved) {
    const seen = seenOf(input.file_path as string);
    if (seen === null) return deny(NOT_READ);
    if (!givenIn(args, "seen").includes(seen)) return deny("The file has changed since the user saw this change, so it wasn't made. Read the file again, and ask for the change anew.");
  }
  const change = changeOf(tool, input);
  if ("refused" in change) return deny(change.refused);
  return { permissionDecision: isApproved ? "allow" : "defer" };
}

if (isRun(import.meta.filename)) {
  const { tool_name: tool, tool_input: input = {}, tool_use_id: id, cwd } = JSON.parse(readFileSync(0, "utf8")) as { tool_name?: string; tool_input?: Record<string, unknown>; tool_use_id?: unknown; cwd?: unknown };
  const args = process.argv.slice(2);
  const decision = tool === "Edit" || tool === "Write" ? await decideChange(tool, input, id, args) : decide(input, id, cwd, args);
  if (decision !== null) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", ...decision } }));
}
