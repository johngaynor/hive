// Runs the Claude Code session of a chat in Telegram for one message, from the
// folder of a hive space, where it can only read by itself. For a command that
// has to leave the sandbox, but for a few in chat-looks.ts, and for a change to a
// file, the session ends with that call left open, and it is started again with no
// message once the user has tapped Approve or Deny, as chat-guard.ts has it. The
// chat's next message goes on with that session. A card's agent has a
// worktree, a guard and an answer of a set shape, as claude.ts has it. A chat has
// none of these, and shares with it what keeps a session from keys, from the web
// and from changing anything by itself.

import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { whenKilled } from "../card/stop.ts";
import { HiveError } from "../error.ts";
import { gitFoldersOf } from "../git/place.ts";
import { CHANGE_TOOLS, changeOf } from "./chat-change.ts";
import { chatGuard } from "./chat-guard.ts";
import type { Tap } from "./chat-guard.ts";
import { EDIT_TOOLS, KEY_FILES, SANDBOXED, SEARCH_TOOLS, SHIELDED,SUBAGENT_TOOLS, WEB_TOOLS, eventIn, isGone, limitIn, noAnswer, onAccount, secrets, unchanged, withOwnHive } from "./claude.ts";
import type { Event, Result } from "./claude.ts";
import { hidden } from "./hidden.ts";
import { keylessEnv } from "./keys.ts";

export interface ChatSpec {
  /** The folder of the hive space that it works in. */
  folder: string;
  /** The main folders of the space's repos, which it may read, but for their KEY_FILES, and change only by an Edit or a Write that the user approved, in no file that SHIELDED has. None is in `folder`: whoever gives them sees to that, since what a command may read there goes before what it may not. */
  repos: string[];
  /** Added to Claude Code's own system prompt. */
  prompt: string;
  /** What the human asks, or null with a `tap`. */
  message: string | null;
  /** The human's answer to the command or the change that the session to go on with asked for last. */
  tap?: Tap | undefined;
  /** The folder of the account that it runs on, or null for the sign-in that claude itself has. */
  account: string | null;
  /** The session that it goes on with, or null for a new one. */
  resume?: string | null;
  /** Told the process of claude, before that is given the message. When it throws, claude is never given it. */
  started?: (pid: number) => void;
  /** Told the session's id, once, as soon as Claude Code says it. */
  session: (id: string) => void;
  /** Told what Claude has written so far, each time that this grows. It is the piece that Claude writes now: after a command it begins another one, and only the last one is in the reply. */
  wrote?: (text: string) => void;
}

/** An event that Claude Code prints while a message is being written, as far as hive reads it. */
interface Streamed {
  type?: string;
  event?: { type?: string; content_block?: { type?: string }; delta?: { type?: string; text?: string } };
}

/** What a session ended with: what Claude said, and what it asks for, by the id of that call, or null when it asks for nothing. That is a command to run outside the sandbox, or a change to a file, as the user is to read it, with what tells the file from another version of it. With either, what it said is what came right before it, which can be nothing. */
export interface Reply {
  said: string;
  asks: { call: string; command: string } | { call: string; change: string; seen: string } | null;
}

/** What Claude Code says when it has the session to go on with no more. */
export class SessionGone extends HiveError {}

/** A reply that a signal cut off, after Claude Code had said its session. */
export class CutOff extends HiveError {}

/** The exit codes that stand for SIGHUP, SIGINT, SIGKILL and SIGTERM, as a claude that hears one can end with, or a shell script that runs it. */
const BY_SIGNAL: (string | number | null)[] = [129, 130, 137, 143];

/** Runs the session until it ends, and gives back its reply. Throws a HiveError that says why when there is none: a SessionGone when the session to go on with is gone, and a CutOff when a signal ended claude partway through its reply. */
export async function runChat(spec: ChatSpec): Promise<Reply> {
  const { folder, message, account } = spec;
  const running = promisify(execFile)("claude", chatArgs(spec), { cwd: folder, env: chatEnv(account), maxBuffer: Infinity });
  // Claude Code prints its result when it fails too, so a failure is read the same way.
  const ended = running.then(
    (output) => ({ ...output, code: 0, signal: null }),
    (error: { stdout?: string; stderr?: string; code?: string | number; signal?: string | null }) => ({ stdout: "", stderr: "", code: 1, signal: null, ...error }),
  );
  // Otherwise it would go on alone once hive is killed, with no one to send its reply.
  void ended.then(whenKilled((signal) => running.child.kill(signal)));
  running.child.stdin?.on("error", () => {}); // It may end without reading the message. How it ended says why.
  try {
    if (running.child.pid !== undefined) spec.started?.(running.child.pid);
  } catch (error) {
    // If hive were killed, no one would know of this claude. It has no message yet, so it has done nothing.
    running.child.kill("SIGKILL");
    await ended;
    throw new HiveError(`the session was stopped before it began, since hive couldn't note its process: ${(error as Error).message}`);
  }
  running.child.stdin?.end(message ?? "");
  let isTold = false;
  let piece = "";
  createInterface({ input: running.child.stdout! }).on("line", (line) => {
    const told = eventIn(line);
    const id = told?.session_id;
    if (!isTold && typeof id === "string") {
      isTold = true;
      spec.session(id);
    }
    const { type, event } = (told ?? {}) as Streamed;
    if (type !== "stream_event") return;
    if (event?.type === "content_block_start" && event.content_block?.type === "text") piece = "";
    if (event?.type !== "content_block_delta" || event.delta?.type !== "text_delta" || !event.delta.text) return;
    piece += event.delta.text;
    spec.wrote?.(piece);
  });
  const { code, signal, stdout, stderr } = await ended;
  if (code === "ENOENT") throw new HiveError("claude isn't installed, or isn't on your PATH");
  if (typeof spec.resume === "string" && isGone(code, stderr)) throw new SessionGone(stderr.trim());
  const events = stdout.split("\n").map((line) => eventIn(line));
  const result = events.findLast((event) => event?.type === "result") as Result | undefined;
  if (result === undefined && isTold && (signal !== null || BY_SIGNAL.includes(code))) throw new CutOff("a signal ended claude before its reply was there");
  if (result?.stop_reason === "tool_deferred") return askIn(events, result);
  const said = result?.result?.trim() ?? "";
  if (code === 0 && result?.is_error !== true && said !== "") return { said, asks: null };
  const how = signal === null ? `claude exited with ${code}` : `claude was ended by ${signal}`;
  const why = result === undefined ? stderr.trim() || how : said || "claude gave no reason";
  throw new HiveError(noAnswer(why, account, limitIn(events)));
}

/** What the session stopped for, by its `result`, and what Claude said right before it: what the session's own agent said since it was last told something, such as what another tool gave back. */
function askIn(events: (Event | null)[], result: Result): Reply {
  const { id: call, name, input } = result.deferred_tool_use ?? {};
  if (typeof call !== "string") throw new HiveError(UNSAID);
  const asks = typeof name === "string" && CHANGE_TOOLS.includes(name) ? changeIn(call, name, input) : commandIn(call, input);
  const own = events.flatMap((event) => {
    const content = event?.message?.content;
    if (event === null || typeof (event.parent_tool_use_id ?? null) === "string") return [];
    return event.type === "user" ? [null] : event.type === "assistant" && Array.isArray(content) ? content : [];
  });
  const at = own.findLastIndex((block) => block?.type === "tool_use" && block.id === call);
  const before = own.slice(0, Math.max(at, 0));
  const texts = before.slice(before.lastIndexOf(null) + 1).flatMap((block) => (block?.type === "text" ? [block.text?.trim() ?? ""] : []));
  return { said: texts.filter((text) => text !== "").join("\n\n"), asks };
}

const UNSAID = "claude stopped to ask for something, but didn't say what";

/** The command that `call`, a call of Bash or Monitor with `input`, asks for. */
function commandIn(call: string, { command }: Record<string, unknown> = {}): Reply["asks"] {
  if (typeof command !== "string" || command.trim() === "") throw new HiveError(UNSAID);
  return { call, command };
}

/** The change that `call`, a call of `tool` with `input`, asks for. The hook took it just now, so it can't be shown only when its file has changed since. */
function changeIn(call: string, tool: string, input: Record<string, unknown> = {}): Reply["asks"] {
  const change = changeOf(tool, input);
  if ("refused" in change) throw new HiveError(`claude stopped to ask for a change to a file, but hive can't show it: ${change.refused}`);
  return { call, change: change.text, seen: change.seen };
}

/** This process's environment without hive's keys, for a claude on `account`, with this hive as its `hive`. It is marked as a chat, as one in Herdr is. Claude Code's retry watchdog is off, since the human waits for the reply, so at a usage limit it ends at once and says so. */
function chatEnv(account: string | null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...keylessEnv(), PATH: withOwnHive(), HIVE_CHAT: "1" };
  delete env.CLAUDE_CODE_RETRY_WATCHDOG;
  return onAccount(env, account);
}

/**
 * The settings of the session. Its working folders are the space's, which it runs
 * in, and those of `repos`. No command in the sandbox can change a file in them,
 * and the Edit and Write tools none in the space's folder, nor what SHIELDED has
 * in a repo, by rules that hold for an approved change too. Neither the Read tool
 * nor a command can read a repo's KEY_FILES as they are on disk. The rules for the space's folder also cover a repo's keys by its link there. A
 * repo's git folder can be read, since `git log` needs it, as in a card's own
 * repo: its settings too, and any of the KEY_FILES that was ever committed, as
 * with `git show`. hidden() keeps the commands from all of `~/.hive`, so the
 * space's folder is opened to them again, with the KEY_FILES of whatever else is
 * in it. It can be a link to somewhere else, so both paths count. None of this
 * holds for a command that Claude asks to run outside the sandbox, which the
 * hook has wait for the user's tap, but for the few that chat-looks.ts knows to
 * only look at cards and pull requests. Any other change to a file waits for one too.
 */
function chatSettings({ folder, repos, tap }: ChatSpec): object {
  const space = [...new Set([folder, realpathSync.native(folder)])];
  return {
    permissions: {
      deny: [...secrets(), ...space.flatMap((one) => [unchanged(one), ...unread(one)]), ...repos.flatMap((one) => [...keptIn(one), ...unread(one)])],
      additionalDirectories: repos,
    },
    sandbox: {
      ...SANDBOXED,
      allowUnsandboxedCommands: true, // So that Claude can ask for one.
      excludedCommands: [],
      filesystem: { denyRead: [...hidden(), ...repos.flatMap(keysIn)], allowRead: space, denyWrite: [...space, ...repos] },
    },
    hooks: { PreToolUse: [chatGuard({ space, repos }, tap)] },
  };
}

/** The rules that keep the Read tool from the KEY_FILES in `folder`. */
const unread = (folder: string) => keysIn(folder).map((glob) => `Read(/${glob})`);

/** The rules that keep the Edit and Write tools from what SHIELDED has in the repo in `folder`, from a `.git` that is a file, and from its git folder when that has another name. */
const keptIn = (folder: string) => [
  ...[...SHIELDED, ".git"].map((file) => `Edit(/${folder}/**/${file})`),
  ...gitFoldersOf(folder).filter((gitDir) => path.basename(gitDir) !== ".git").map(unchanged),
];

/** The KEY_FILES in `folder`, as paths for the sandbox. */
const keysIn = (folder: string) => KEY_FILES.map((file) => `${folder}/**/${file}`);

function chatArgs(spec: ChatSpec): string[] {
  return [
    "--print",
    "--output-format=stream-json",
    "--verbose", // Claude Code gives its events only with this.
    "--include-partial-messages", // And what it writes, as it writes it, only with this.
    ...(typeof spec.resume === "string" ? [`--resume=${spec.resume}`] : []),
    `--append-system-prompt=${spec.prompt}`,
    "--setting-sources=", // None of the user's own settings, nor of the space's, could then allow it more.
    `--settings=${JSON.stringify(chatSettings(spec))}`,
    "--strict-mcp-config",
    // Commands that only read run, and one outside the sandbox that the user approved or that the hook allows, and a change that the user approved. All else is refused, since there is no one to ask.
    "--permission-prompts=none",
    "--permission-mode=manual",
    `--disallowedTools=${[...EDIT_TOOLS.filter((tool) => !CHANGE_TOOLS.includes(tool)), "ScheduleWakeup", ...SEARCH_TOOLS, ...SUBAGENT_TOOLS, ...WEB_TOOLS].join(",")}`,
  ];
}
