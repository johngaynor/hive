// Runs one Claude Code session from start to finish, with no one at the
// keyboard, says what its agent does on the way, and gives back its answer. Or
// opens one in this terminal for the human, with the same limits, and waits
// until it has ended.

import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { inAccount, shownAccount, signIn, whoPays } from "./billing.ts";
import type { Payer } from "./billing.ts";
import type { Settings } from "../repo/commands.ts";
import { HiveError, saidBy } from "../error.ts";
import { GH_COMMANDS } from "./gh-commands.ts";
import { hidden, movedIn } from "./hidden.ts";
import { hooksFor, withHooksEntry, withoutHooksEntry } from "./hooks.ts";
import { ANTHROPIC_KEY, keylessEnv } from "./keys.ts";
import { everyValue } from "./secrets.ts";
import { allowed } from "../factory/mcp-allowed.ts";
import { hearInterrupt, hearNow, whenKilled } from "../card/stop.ts";
import { git } from "../git/git.ts";
import { gitFoldersOf } from "../git/place.ts";
import { inOneLine, quoted } from "../plain.ts";
import { agentNote } from "../card/run-file.ts";
import { clearLimitWait, limitWaitOf, limitWaitText, noteLimitWait } from "./limit-wait.ts";
import type { LimitWait } from "./limit-wait.ts";
import { limitLine } from "./resets.ts";
import type { Limit } from "./resets.ts";
import { clearSubagents, noteSubagents, subagentName } from "./subagents.ts";
import type { Subagent } from "./subagents.ts";

/** An MCP server that a session is given, which hive itself starts, or fills in the headers of, by the hash of its approved entry, as docs/mcp-servers.md says. So no secret that the factory names is here. A key that it writes out in the `url` itself is. */
export interface SessionServer {
  /** What Claude Code calls it, and its tools after it. */
  name: string;
  /** The hash that the approval of its entry goes by, as hashOf gives it. */
  hash: string;
  /** Where one with a `url` is. One with none has a `command`. */
  url?: string | undefined;
}

export interface SessionSpec {
  /** The folder it works in. */
  folder: string;
  /** The session to carry on, with all it has seen. A new one starts when there is none, or Claude Code no longer has it. */
  resume?: string | undefined;
  /** Empty leaves the choice to Claude Code. */
  model: string;
  /** How hard it thinks, as `claude --effort` takes it. Empty leaves the choice to Claude Code. */
  effort: string;
  /** Who the agent is, added to Claude Code's own system prompt. */
  prompt: string;
  /** What to do. */
  message: string;
  /** The shape its answer must have, as a JSON Schema. Claude Code holds it to this. */
  answer: object;
  /** What it may do beside reading: change files and run what allowedAt gives for `change` or for `edit`, run the tests, or nothing. */
  may: "change" | "edit" | "test" | "read";
  /** Whether it may search the web and read pages. */
  web: boolean;
  /** Whether it may start subagents, and load skills, since a skill can start one. */
  subagents: boolean;
  /** More commands that it may run, each exactly as it is here. */
  commands: string[];
  /** The card's branch, the one branch that it may push. It may push none without one. */
  push?: string | undefined;
  /** Given for a session in a benchmark's trial, which may open and edit no pull request: the folders that no command of it may read, as hiddenFrom gives them. Whoever gives it gives no `push`. */
  trial?: { hidden: string[] } | undefined;
  /** The repo's own settings for Claude Code, from its default branch. */
  settings: Settings;
  /** The main folders of the other repos of the card's space, which it may read, but for what shieldedIn has, and never change. */
  others?: string[] | undefined;
  /** A folder of skills for it to load, which it can only with `subagents`, and which it may read and never change: a plugin of Claude Code's, with `.claude-plugin/plugin.json` and `skills/<name>/SKILL.md` in it. Whoever gives it sees to it that it is there and an absolute path with no link in it, since nothing here checks that, as pluginOf does for a step of a card. No other session is given one. */
  skills?: string | undefined;
  /** The MCP servers that it has, whose tools it may use, but for one that a `deny` or `ask` rule of `settings` names. It is stopped when the `init` event that it begins with doesn't have each as connected, since the agent would work, and be paid for, without a tool that it was promised. With no such event, it goes on to its end, and only then its answer doesn't count. Whoever gives them sees to it that the entry of each is approved, since nothing here checks that: hive finds it out only as Claude Code runs it, and Claude Code may go on with one with a `url` whose headers it didn't get. The value that each secret of an approved entry has as the session starts is taken out of what Claude Code prints, as docs/mcp-servers.md says, with what stays in. The session doesn't start when an approval or such a secret can't be read. One that is missing stops nothing here. */
  servers?: SessionServer[] | undefined;
  /** Told the id of the session right before claude is started for it, whether that is a new one or `resume`, and again when a new one takes the place of `resume`. With it, hive gives a new session its id, and without it, Claude Code does. When it throws, no claude is started. */
  begins?: ((session: string) => void) | undefined;
  /** Told once the agent's process is there, which it never is when claude can't be started. */
  started?: (() => void) | undefined;
  /** Told what the agent does while it does it, a short line at a time. */
  doing?: ((text: string) => void) | undefined;
  /** Told once at the start of each wait for a usage limit to reset, which retries within that wait don't start again. */
  waiting?: ((wait: LimitWait) => void) | undefined;
  /** Whether to note which subagents it has open, for the watch and the panel to show on the card's line. */
  noteSubagents?: boolean | undefined;
  /** Ends the session, for a hive that goes on after a signal to clean up. Its reason is the signal. */
  stop?: AbortSignal | undefined;
}

interface Session {
  id: string;
  /** What it has cost so far, in US dollars, with every time it was carried on. */
  cost: number;
}

/** A session that gave no answer, with why. */
export class SessionError extends HiveError {
  /** The session, unless it ended before it said which it was, or with no result as hive stopped it for an MCP server that isn't connected. It has no cost when it ended with no result otherwise, as when claude was killed. */
  session: (Pick<Session, "id"> & Partial<Session>) | undefined;
  /** The limit that it stopped at, when that is why. */
  limit: Limit | undefined;
  /** The code and the PATH that claude couldn't be started with, when that is why. */
  unstarted: Unstarted | undefined;

  constructor(message: string, session?: SessionError["session"], limit?: Limit, unstarted?: Unstarted) {
    super(message);
    this.session = session;
    this.limit = limit;
    this.unstarted = unstarted;
  }
}

/** The code for why claude couldn't be started, such as ENOENT, and the whole PATH that it was looked for on. From runSession, which is all that the log has, the code is always the system's. For a session that the human opens, it can also be Node's, or the ENOENT that readyToOpen gives when it finds no claude. */
interface Unstarted {
  code: string | undefined;
  path: string | undefined;
}

/** That a session was interrupted before it began. For one that the human opens, that is by Ctrl-C or by hive stop in another terminal, which can't be told apart. */
export class NotBegun extends SessionError {}

/** What hive reads of the lines that Claude Code prints, each an event in JSON. */
export interface Event {
  type: string;
  message?: { content?: string | Block[] };
  /** Of an `assistant` event, why the API refused it, such as `rate_limit` or `billing_error`. */
  error?: string;
  /** Of a `system` event, which it is, such as `api_retry`. */
  subtype?: string;
  /** Of an `api_retry` while it waits for a usage limit: when that resets, in seconds since 1970, and which limit it is, such as `seven_day`. */
  usage_limit?: { resets_at?: number | null; rate_limit_type?: string };
  /** Of a `rate_limit_event`: whether the request was `rejected`, and when the limit resets. */
  rate_limit_info?: { status?: string; resetsAt?: number; rateLimitType?: string };
  /** Of a subagent's event, such as a tool that it uses: the call of the tool that started the subagent. Null or not there for the session's own agent. */
  parent_tool_use_id?: string | null;
  /** Beside a `parent_tool_use_id`, the subagent's description. */
  task_description?: string;
  /** Of a `task_started`: the call of the tool that started the task, what kind of task it is, which is `local_agent` for a subagent, and its description. A `task_notification`, which says that the task has ended, has the same call. */
  tool_use_id?: string;
  task_type?: string;
  description?: string;
  /** Of an `init`, which says what the session has as it begins: its MCP servers, each with whether it is `connected`. */
  mcp_servers?: unknown;
  /** The session that it is of. */
  session_id?: string;
}

/** A part of what the agent says, does or is told. */
interface Block {
  type: string;
  text?: string;
  /** A tool it uses, and with what, and the id of that call. */
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  /** What a tool gave back. */
  content?: string | Block[];
  is_error?: boolean;
}

/** The event that a session ends with. */
export interface Result extends Event {
  session_id: string;
  total_cost_usd: number;
  result?: string;
  /** Whether an error ended it, which `result` then says. */
  is_error?: boolean;
  structured_output?: unknown;
  /** The HTTP status of the API error that ended it, if one did. */
  api_error_status?: number | null;
  /** Why it stopped, which is `tool_deferred` when a hook answered `defer` to a call of a tool. */
  stop_reason?: string | null;
  /** The call that it stopped for then. */
  deferred_tool_use?: { id?: unknown; name?: unknown; input?: Record<string, unknown> } | null;
}

/** Runs a session until it ends. `billing` is the key or the account that it is billed to, and `values` what valuesOf gives for its MCP servers. Both are read as it starts. In all that it gives back, throws or tells `spec` of what Claude Code prints, that key and those values are taken out, but for the session's id and a word of the answer that hive gave to choose from. A session that is carried on can also say a value that isn't in `values` any more, such as one that a secret had before, and that stays in. `resumed` says whether it carried on the one of `spec.resume`, and is false when Claude Code no longer had that and a new one took its place. */
export async function runSession(spec: SessionSpec, billing = whoPays(spec.stop), values?: Promise<TakenOut>): Promise<Session & { answer: unknown; resumed: boolean }> {
  values ??= billing.then(() => valuesOf(spec.servers, spec.stop)); // After the key, since macOS can ask the user about each, and not at all when none can pay.
  await Promise.allSettled([billing, values]); // What is wrong with them is said only below, since an interrupt ends the keychain's command too.
  const note = agentNote(spec.folder);
  await hearInterrupt(); // An agent that starts after it would go on alone, and maybe without the repo's settings, when the git that looked for them was interrupted.
  const { begins, doing, stop, servers = [] } = spec;
  if (stop?.aborted) throw notBegun();
  const payer = await billing.catch((error: Error) => {
    throw new SessionError(error.message);
  });
  const takenOut = await values.catch((error: Error) => {
    throw new SessionError(`the session can't start, since ${inOneLine(error.message)}`);
  });
  const { key, folder: account } = payer;
  // The key comes last, so that it counts where a secret has the same value.
  const clean = cleaner(new Map([...takenOut, ...(key === null ? [] : [[key, "<the key>"] as const])]));
  const folders = gitFolders(spec.folder);
  const newId = begins === undefined || spec.resume !== undefined ? undefined : randomUUID();
  /** The environment and the arguments of claude, by what git's folders and settings hold now, such as the worktrees that there are. */
  const startWith = () => ({ env: sessionEnv(payer, gitEnv(spec.folder, folders)), args: sessionArgs(spec, folders, { newId }) });
  if (begins !== undefined) {
    startWith(); // Only for what it throws, since no session begins then.
    begins((spec.resume ?? newId)!);
    await hearInterrupt(); // As above, since it may run git too.
    if (stop?.aborted) throw notBegun();
  }
  const { env, args } = startWith(); // Not before that wait, or a worktree that is made meanwhile wouldn't be kept from the agent's commands.
  await hearNow(); // One that came as hive found that out.
  if (stop?.aborted) throw notBegun();
  const start = () => promisify(execFile)("claude", args, { cwd: spec.folder, env, maxBuffer: Infinity });
  let running: ReturnType<typeof start>;
  try {
    running = start();
  } catch (error) {
    throw withUnstarted(error, env); // Such as when its arguments are too long.
  }
  // Claude Code prints its result when it fails too, so a failure is read the same way.
  const ended = running.then(
    (output) => ({ ...output, code: 0 }),
    (error: { stdout?: string; stderr?: string; code?: string | number }) => ({ stdout: "", stderr: "", code: 1, ...error }),
  );
  // Otherwise it would go on alone once hive is killed, and keep the card from going on.
  const over = whenKilled((signal) => running.child.kill(signal));
  void ended.then(over);
  running.child.stdin?.on("error", () => {}); // It may end without reading the message. How it ended says why.
  try {
    if (running.child.pid !== undefined) {
      note(running.child.pid);
      spec.started?.();
    }
  } catch (error) {
    // If hive were killed, no one would know of this agent. It has no message yet, so it has done nothing.
    running.child.kill("SIGKILL");
    await ended;
    throw notNoted(error);
  }
  // Ctrl-C reaches the agent by itself, and a second SIGINT could cut short how it ends.
  const pass = () => stop?.reason !== "SIGINT" && running.child.kill("SIGTERM");
  stop?.addEventListener("abort", pass);
  running.child.stdin?.end(spec.message);
  const waits = limitWaits(spec);
  const opened = openSubagents(spec);
  /** The description of each subagent, by the call that started it. One that has ended stays, for an event of its that comes later. */
  const subagents = new Map<string, string | undefined>();
  let hasBegun = false;
  createInterface({ input: running.child.stdout! }).on("line", (line) => {
    const event = eventIn(line, clean);
    // Claude Code goes on without a server that didn't connect. Only the first counts, as below.
    if (!hasBegun && isInit(event)) {
      hasBegun = true;
      if (notConnected(servers, event).length > 0) running.child.kill("SIGTERM");
    }
    waits.seen(event);
    opened.seen(event);
    if (startsSubagent(event)) subagents.set(event.tool_use_id, event.description);
    const parent = event?.parent_tool_use_id ?? undefined;
    const by = parent === undefined ? undefined : subagentName(subagents.get(parent) ?? event?.task_description);
    if (doing !== undefined) for (const text of seenIn(event, spec.folder, by)) doing(text);
  });
  const { code, stdout, stderr: complaint } = await ended;
  waits.ended();
  opened.ended();
  const stderr = clean?.(complaint) ?? complaint;
  stop?.removeEventListener("abort", pass);
  if (typeof code === "string") throw notStarted(code, spec.folder, env); // The code of a session that did start is a number, or null once a signal ended it.
  // Claude Code clears old sessions away. The message holds all that the steps before handed off, so a new one can go on from there, billed as the step began.
  if (spec.resume !== undefined && isGone(code, complaint)) return runSession({ ...spec, resume: undefined }, billing, values);

  const events = stdout.split("\n").map((line) => eventIn(line, clean, spec.answer));
  const limit = limitIn(events);
  // It isn't always the last event.
  const result = events.findLast((event) => event?.type === "result") as Result | undefined;
  const session = result && { id: result.session_id, cost: result.total_cost_usd };
  const init = events.find(isInit);
  const off = init === undefined ? [] : notConnected(servers, init, clean);
  // Stopped as it began, it has done nothing to go on with. So it counts as a session only when it still gave a result.
  if (off.length > 0) throw new SessionError(`the session can't go on, since not every MCP server of the step is connected: ${off.join(", ")}`, session);
  if (result === undefined || session === undefined) {
    const id = events.find((event) => typeof event?.session_id === "string")?.session_id; // Each event says it, from the first on.
    throw new SessionError(noAnswer(stderr.trim() || `claude exited with ${code}`, account, limit), id === undefined ? undefined : { id }, limit);
  }
  // A later turn, as when a wakeup fires after the hand-off, may end with only prose. The answer is still the one given before it, and the cost the total at the end.
  const answered = events.findLast((event) => event?.type === "result" && (event as Result).structured_output !== undefined) as Result | undefined;
  if (code !== 0 || answered === undefined) throw new SessionError(noAnswer(result.result || "claude gave no reason", account, limit), session, limit);
  if (servers.length > 0 && init === undefined) throw new SessionError(`the session's answer doesn't count, since Claude Code didn't say whether the MCP servers of the step are connected: ${servers.map(({ name }) => name).join(", ")}`, session);
  return { ...session, answer: answered.structured_output, resumed: spec.resume !== undefined };
}

// Why a session hasn't begun, in the same words for one that runs by itself and one that the human opens.

/** Why no claude was started in `folder` with `env`, by the `code` for that, such as ENOENT, which the system also gives for a script whose interpreter is gone. */
function notStarted(code: string | undefined, folder: string, env: NodeJS.ProcessEnv): SessionError {
  const because = (why: string) => new SessionError(why, undefined, undefined, { code, path: env.PATH });
  const there = claudesOn(folder, env);
  const program = there.find(isProgram);
  if (program === undefined) {
    const other = there.find((file) => existsSync(file));
    return because(other === undefined ? "claude isn't installed, or isn't on your PATH" : `${inOneLine(other)} isn't a program that you may run, and there is no other claude on your PATH`);
  }
  if (code === "ENOENT") return because(`${inOneLine(program)} can't be started, since what runs it isn't there, such as the program that its first line names`);
  if (code === "E2BIG") return because("claude can't be started, since what hive gives it is too long, such as the repo's CLAUDE.md (E2BIG)");
  return because(`claude can't be started: ${code}`);
}

/** Gives back `error`, which starting claude with `env` threw, with what the log is to have of it when it is the system's. hive prints such an error whole, so that part isn't enumerable, which keeps the PATH out of what it prints. */
function withUnstarted(error: unknown, env: NodeJS.ProcessEnv): unknown {
  const { code, syscall } = error as NodeJS.ErrnoException;
  if (!syscall?.startsWith("spawn")) return error;
  const unstarted: Unstarted = { code, path: env.PATH };
  return Object.defineProperty(error as Error, "unstarted", { value: unstarted, enumerable: false });
}

/** How long claude may take to say its version, in milliseconds. One that is still at it then did start. */
const VERSION_PATIENCE = 10_000;

/** Whether a claude can be started in `folder`, with the PATH that a session gets, found out by asking one for its version: `why` not, in the words of runSession, or null when one started, however it ended. `slow` says that it was still running after VERSION_PATIENCE, and so was killed. `stop` kills it too, and then it counts as started. */
export async function claudeStarts(folder: string, stop?: AbortSignal): Promise<{ why: string | null; slow: boolean }> {
  const env = { ...keylessEnv(), PATH: withOwnHive() };
  const cant = (error: unknown) => ({ why: notStarted((error as NodeJS.ErrnoException).code, folder, env).message, slow: false });
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn("claude", ["--version"], { cwd: folder, env, stdio: "ignore" });
  } catch (error) {
    return cant(error);
  }
  const kill = () => void child.kill("SIGKILL");
  const over = whenKilled(kill);
  stop?.addEventListener("abort", kill);
  if (stop?.aborted) kill();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise((resolve) => {
      child.on("exit", () => resolve({ why: null, slow: false }));
      child.on("error", (error) => resolve(cant(error)));
      timer = setTimeout(() => {
        kill();
        resolve({ why: null, slow: true });
      }, VERSION_PATIENCE);
    });
  } finally {
    clearTimeout(timer);
    over();
    stop?.removeEventListener("abort", kill);
  }
}

const notBegun = () => new NotBegun("the session was stopped before it began");
const notNoted = (error: unknown) => new SessionError(`the session was stopped before it began, since hive couldn't note its process: ${(error as Error).message}`);

/** What readyToOpen has found out for openSession. */
interface Ready {
  payer: Payer;
  folders: GitFolders;
}

/** The environment of a session in `folder` that the human opens, by what git's settings hold now. It is the one that runSession gives a session, but without Claude Code's retry watchdog, since the human sees a usage limit themselves. */
function envByHand(folder: string, { payer, folders }: Ready): NodeJS.ProcessEnv {
  const { CLAUDE_CODE_RETRY_WATCHDOG: _, ...env } = sessionEnv(payer, gitEnv(folder, folders));
  return env;
}

/** Finds out what openSession needs, and starts nothing, so that what would keep the session from starting is known before anything is changed for it: a claude to run, who pays for it, git's folders, whether git says where it takes its hooks from, and whether a session takes the name and the url of each of its MCP servers. Throws a SessionError in the words of runSession. */
export async function readyToOpen({ folder, servers = [] }: SessionSpec): Promise<Ready> {
  const payer = await whoPays().catch((error: Error) => {
    throw new SessionError(error.message);
  });
  const ready = { payer, folders: gitFolders(folder) };
  // Only to refuse here what openSession would, since it works the environment and the arguments out itself, once the card is held.
  const env = envByHand(folder, ready);
  if (!claudesOn(folder, env).some(isProgram)) throw notStarted("ENOENT", folder, env);
  servers.forEach(serverRule);
  serverConfig(servers);
  return ready;
}

/** Where a claude may be that is started in `folder` with `env`, in the order that the system looks. A part of the PATH that isn't an absolute path is taken from `folder`. */
function claudesOn(folder: string, { PATH = "" }: NodeJS.ProcessEnv): string[] {
  return PATH.split(path.delimiter).map((part) => path.resolve(folder, part, "claude"));
}

/** Whether there is a file at `file` that this user may run. */
function isProgram(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Opens a session in this terminal, for the human to go on with, and waits until
 * it has ended. It has the limits and all else that runSession gives a session
 * of this `spec`, whose `message` and `answer` aren't used. What Claude Code prints
 * goes to the terminal as it is, so hive takes no secret out of it and doesn't see
 * whether each of the `servers` is connected. `ready` is what readyToOpen gave. Of
 * the functions in `spec`, only `started` is called. Gives
 * back the exit code of Claude Code, or the signal that ended it. Ctrl-C is
 * Claude Code's to hear while it is there, and hive goes on. One that comes
 * before that keeps the session from starting, and this then throws a NotBegun.
 * Once the session has ended, this waits a moment before it gives back how, since a
 * signal that ended it, as when the terminal is closed, may reach hive only then.
 * When the session can't begin for anything else, it throws a SessionError in the
 * words of runSession, or what `started` threw.
 */
export async function openSession(spec: SessionSpec, ready: Ready): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  let interrupted = false;
  const hear = () => void (interrupted = true);
  process.on("SIGINT", hear);
  const stopWhenInterrupted = async (heard = hearInterrupt()) => {
    await heard;
    if (interrupted) throw notBegun();
  };
  const run = async () => {
    const note = agentNote(spec.folder);
    await stopWhenInterrupted();
    // Not before that wait, as in runSession.
    const env = envByHand(spec.folder, ready);
    const args = sessionArgs(spec, ready.folders, { byHand: true });
    await stopWhenInterrupted(hearNow());
    const why = (error: unknown) => notStarted((error as NodeJS.ErrnoException).code, spec.folder, env);
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn("claude", args, { cwd: spec.folder, env, stdio: "inherit" });
    } catch (error) {
      throw why(error); // Such as when its arguments are too long.
    }
    const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      child.on("exit", (code, signal) => resolve({ code, signal }));
      child.on("error", (error) => reject(why(error)));
    });
    // Otherwise it would go on alone once hive is killed.
    const over = whenKilled((signal) => child.kill(signal));
    void ended.then(over, over);
    if (child.pid === undefined) await ended; // It throws why.
    try {
      try {
        note(child.pid!);
      } catch (error) {
        throw notNoted(error);
      }
      spec.started?.();
    } catch (error) {
      child.kill("SIGKILL"); // If hive were killed, no one would know of this agent.
      await ended;
      throw error;
    }
    const how = await ended;
    await hearInterrupt(); // Here, where a Ctrl-C is still listened for, and not in what called this.
    return how;
  };
  try {
    return await run();
  } catch (error) {
    await stopWhenInterrupted(); // It may be why this failed.
    throw error;
  } finally {
    process.off("SIGINT", hear);
  }
}

/** Whether the event says what the session has as it begins, such as its MCP servers. Others of type `system` can come before it. */
const isInit = (event: Event | null): event is Event => event?.type === "system" && event.subtype === "init";

/** Each of `servers` that `init`, the event that isInit tells of, doesn't have as connected, with its status there in brackets, as `clean` gives that, if it is given. */
function notConnected(servers: SessionServer[], { mcp_servers: listed }: Event, clean: Clean = (text) => text): string[] {
  const all: ({ name?: unknown; status?: unknown } | null)[] = Array.isArray(listed) ? listed : [];
  return servers.flatMap(({ name }) => {
    const found = all.find((server) => server?.name === name);
    if (found?.status === "connected") return [];
    const status = typeof found?.status === "string" ? inOneLine(clean(found.status)) : "no status";
    return [`${name} (${found ? status : "not in Claude Code's list"})`];
  });
}

/** Whether a claude that was to go on with a session ended with `code` since it has that session no more, as `stderr` says then. */
export const isGone = (code: string | number | null, stderr: string): boolean => code !== 0 && stderr.includes("No conversation found");

/** Says that a session ended with no answer and `why`, and on a chosen `account`, by its folder, also which one, on the first line, since the panel shows only that. A limit that it stopped at comes first. */
export function noAnswer(why: string, account: string | null, limit: Limit | undefined): string {
  const said = account === null ? `the session ended with no answer: ${why}` : `the session on ${shownAccount(account)} ended with no answer: ${why}\nIf that account is signed out, sign in to it with:\n  ${signIn(account)}`;
  return limit === undefined ? said : `the session ${limitLine(limit, why)}\n${said}`;
}

/** The limit that a session was stopped at, if any: a usage limit, when the API refused it for that or answered 429, or no credit left. When it was a usage limit, also when it resets and which it is, from the last event that says. */
export function limitIn(events: (Event | null)[]): Limit | undefined {
  const refused = events.findLast((event) => event?.type === "assistant" && (event.error === "rate_limit" || event.error === "billing_error"));
  if (refused?.error === "billing_error") return { kind: "credits" };
  const result = events.findLast((event) => event?.type === "result") as Result | undefined;
  if (refused === undefined && result?.api_error_status !== 429) return undefined;
  let [at, type]: [number | undefined, string | undefined] = [undefined, undefined];
  for (const event of events) {
    const info = event?.rate_limit_info;
    if (event?.type === "rate_limit_event" && info?.status === "rejected" && typeof info.resetsAt === "number") {
      // Its unit isn't documented: seconds, as with `resets_at`, unless it is too large for that.
      [at, type] = [info.resetsAt < 1e12 ? info.resetsAt * 1000 : info.resetsAt, info.rateLimitType];
    }
    const usage = event?.usage_limit;
    if (event?.type === "system" && event.subtype === "api_retry" && typeof usage?.resets_at === "number") [at, type] = [usage.resets_at * 1000, usage.rate_limit_type];
  }
  const name = type?.startsWith("five_hour") ? "5-hour" : type?.startsWith("seven_day") ? "weekly" : undefined;
  return { kind: "usage", ...(at !== undefined && { resets: new Date(at) }), ...(name !== undefined && { name }) };
}

/** What hive takes out of what Claude Code prints, since it shows, saves and logs much of that: each text, with what goes in its place. */
type TakenOut = Map<string, string>;

/** How many characters a secret's value has at least for hive to take it out. A shorter one would cut up ordinary text. */
const SHORTEST = 8;

/** The values of the secrets that the approved entries of `servers` use, each with the secret's name to go in its place. A secret that is missing has none, nor has a server whose entry isn't approved. It throws a HiveError when an approval or the keychain can't be read, since a server could still get a value then that hive doesn't know. `stop` ends the wait for the keychain, and it throws then too. */
async function valuesOf(servers: SessionServer[] = [], stop?: AbortSignal): Promise<TakenOut> {
  const found: TakenOut = new Map();
  for (const name of new Set(servers.flatMap(({ hash }) => allowed(hash)?.secrets ?? []))) {
    stop?.throwIfAborted();
    // One after the other, since macOS can ask the user about each.
    for (const value of await everyValue(name, stop)) if (value.length >= SHORTEST && !found.has(value)) found.set(value, `<the secret ${name}>`);
  }
  return found;
}

/** Gives a text without what hive takes out. */
type Clean = (text: string) => string;

/** Gives a text with all that `takenOut` has taken out of it, also as JSON has that in a text, since a tool can give back JSON. Undefined when there is nothing to take out. It goes over the text once, and takes the longest that fits, so that a value inside another isn't taken out of that, nor one out of what went in the place of another. It makes no pattern of a value, since a long one can be too large for that, and the error would quote it. */
function cleaner(takenOut: TakenOut): Clean | undefined {
  if (takenOut.size === 0) return undefined;
  const longestFirst = [...takenOut].sort(([one], [other]) => other.length - one.length);
  const starts = new Set(["\\", ...longestFirst.map(([value]) => value[0])]);
  return (text) => {
    let [cleaned, from] = ["", 0];
    for (let at = 0; at < text.length; at++) {
      if (!starts.has(text[at])) continue; // Only for speed.
      for (const [value, by] of longestFirst) {
        const end = endOf(value, text, at);
        if (end === null) continue;
        cleaned += text.slice(from, at) + by;
        from = end;
        at = end - 1;
        break;
      }
    }
    return cleaned + text.slice(from);
  };
}

/** A character as JSON writes it with a `\`. What writes JSON differs in which it writes so: that of Go does so with a `&`, and that of PHP with a `/`. */
const ESCAPED = /\\(?:u[0-9A-Fa-f]{4}|["\\/bfnrt])/y;

/** Where `value` ends in `text` when it starts there at `at`, as it is or as JSON can have it in a text, or null when it doesn't. */
function endOf(value: string, text: string, at: number): number | null {
  if (text.startsWith(value, at)) return at + value.length;
  for (let next = 0; next < value.length; next++) {
    ESCAPED.lastIndex = at;
    const escaped = ESCAPED.exec(text)?.[0];
    if ((escaped === undefined ? text[at] : JSON.parse(`"${escaped}"`)) !== value[next]) return null;
    at += escaped?.length ?? 1;
  }
  return at;
}

/** The fields at the top of an event with Claude Code's own words that hive goes by. A secret's value can be such a word too, such as the name of its server, so they stay as they are. Of these, hive shows only the status of a server, without what it takes out, and the session's id. */
const OWN_WORDS = ["type", "subtype", "error", "session_id", "parent_tool_use_id", "tool_use_id", "task_type", "usage_limit", "rate_limit_info", "mcp_servers"];

/** What stays as it is in a value that hive takes secrets out of: all of it when it is `whole`, or each word that an `enum` has, which `properties` and `items` lead to as in a JSON Schema. */
interface Kept {
  whole?: true;
  enum?: unknown[];
  properties?: Record<string, Kept>;
  items?: Kept;
}

/** What stays as it is in an event: OWN_WORDS, the `type` of each part of its message, and in the session's answer, whose shape is `answer`, each word that hive gave the agent to choose from, such as the names of the next steps. hive goes by all of these. */
const keptIn = (answer: object): Kept => ({
  properties: {
    ...Object.fromEntries(OWN_WORDS.map((field) => [field, { whole: true as const }])),
    message: { properties: { content: { items: { properties: { type: { whole: true } } } } } },
    structured_output: answer,
  },
});

/** `value` with each text in it as `clean` gives it, but for what is `kept`. */
function cleanedIn(value: unknown, clean: Clean, kept: Kept = {}): unknown {
  if (kept.whole === true || kept.enum?.includes(value)) return value;
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value)) return value.map((one) => cleanedIn(one, clean, kept.items));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([field, one]) => [field, cleanedIn(one, clean, kept.properties?.[field])]));
}

/** The event in a line, or null when it holds none, as in one that was cut off. With `clean`, each text in it is as that gives it, but for what keptIn has for `answer`, the shape of the session's answer. That isn't given the line, since JSON writes some characters another way there, such as a `"`. */
export function eventIn(line: string, clean?: Clean, answer: object = {}): Event | null {
  try {
    const event: unknown = JSON.parse(line);
    return (clean === undefined ? event : cleanedIn(event, clean, keptIn(answer))) as Event;
  } catch {
    return null;
  }
}

/** Is told each event of a session as it comes, and once that the session has ended. */
interface Follower {
  seen: (event: Event | null) => void;
  ended: () => void;
}

/** Changes a note that is only for the panel and the watch, so a session goes on without it. */
function tryTo(change: () => void): void {
  try {
    change();
  } catch {
    // What the panel and the watch show only lags behind.
  }
}

/** Whether the event says that a subagent has started, and not another kind of task. */
const startsSubagent = (event: Event | null): event is Event & { tool_use_id: string } =>
  event?.type === "system" && event.subtype === "task_started" && event.task_type === "local_agent" && event.tool_use_id !== undefined;

/**
 * Follows which subagents the session has open, and notes them for the watch and
 * the panel, when the spec asks for that. One is open from its `task_started` to
 * the `task_notification` of the same call, whatever its status. The note is
 * taken away when none is open, and when the session ends. A line that is read
 * only after that opens none.
 */
function openSubagents({ folder, noteSubagents: notes }: SessionSpec): Follower {
  /** By the call that started each, in the order they started. */
  const open = new Map<string, Subagent>();
  let count = 0;
  let over = notes !== true;
  const clear = () => {
    open.clear();
    count = 0;
    tryTo(() => clearSubagents(folder));
  };
  return {
    seen: (event) => {
      if (over) return;
      if (startsSubagent(event)) {
        if (open.has(event.tool_use_id)) return;
        open.set(event.tool_use_id, { description: subagentName(event.description), started: Date.now() });
        count++;
      } else if (event?.type !== "system" || event.subtype !== "task_notification" || !open.delete(event.tool_use_id ?? "")) return;
      if (open.size === 0) return clear();
      tryTo(() => noteSubagents(folder, { count, open: [...open.values()] }));
    },
    ended: () => {
      over = true;
      if (open.size > 0) clear();
    },
  };
}

/**
 * Follows the session's waits for a usage limit. The first `api_retry` that
 * carries a `usage_limit` starts one: it is noted for the watch and the panel,
 * and `doing` and `waiting` are told. Retries within it start none. The first
 * later event that isn't an `api_retry` ends it, since the session went on, as
 * does the end of the session. An `api_retry` with no `usage_limit`, as for an
 * overload or from an older Claude Code, is no wait.
 */
function limitWaits({ folder, doing, waiting }: SessionSpec): Follower {
  let open = false;
  const end = () => {
    if (!open) return;
    open = false;
    tryTo(() => clearLimitWait(folder));
  };
  return {
    seen: (event) => {
      if (event === null) return;
      if (event.type !== "system" || event.subtype !== "api_retry") return end();
      const wait = limitWaitOf(event.usage_limit);
      if (wait === null || open) return;
      open = true;
      tryTo(() => noteLimitWait(folder, wait));
      doing?.(`waits for ${limitWaitText(wait)}`);
      waiting?.(wait);
    },
    ended: end,
  };
}

/** What an event shows the agent to do, a short line for each thing: what it says, the tools it uses, and those that fail. Each line on a subagent starts with its name, `by`, in brackets. */
function seenIn(event: Event | null, folder: string, by?: string): string[] {
  const content = event?.message?.content;
  if (!Array.isArray(content)) return [];
  const seen = content.map(({ type, text = "", name, input = {}, content: output, is_error }) => {
    if (type === "text" && event?.type === "assistant") return text;
    if (type === "tool_result" && is_error) return `failed: ${typeof output === "string" ? output : (output?.[0]?.text ?? "")}`;
    if (type !== "tool_use" || name === "StructuredOutput") return ""; // Its answer is the step's hand-off, which is shown in full.
    const on = [input.file_path, input.command, input.pattern, input.description].find((value) => typeof value === "string");
    return `${name} ${on ?? ""}`;
  });
  const lines = seen.map((text) => text.replaceAll(`${folder}/`, "").trim()).filter((text) => text !== "");
  return lines.map((text) => short(by === undefined ? text : `[${by}] ${text}`));
}

/** Its first line, cut to fit on one line of a terminal. */
function short(text: string): string {
  const line = text.trim().split("\n")[0]!.trim();
  return line.length <= 100 ? line : `${line.slice(0, 99)}…`;
}

/** This process's PATH with the folder of this hive's own `hive` first, so that a session runs this one. */
export const withOwnHive = (): string => `${path.join(import.meta.dirname, "../../bin")}${path.delimiter}${process.env.PATH}`;

/** `own`, which gitEnv gives, with this hive as its `hive`. Of Anthropic's it has only `key`, or none when that is null, so that a key which the shell happens to set doesn't pay. With a `folder`, Claude Code goes by the sign-in there, and the user's own CLAUDE_CONFIG_DIR, if any, is handed on beside it, so that a `hive test` of the agent hides what is there. With none, it goes by the user's own, and never by an account's folder that a chat handed down to this hive, since the choice may have changed since the chat started. Claude Code's retry watchdog is always on. Claude Code hands this on to each command, also outside the sandbox, but with a `key` it keeps that, other credentials and CLAUDE_CONFIG_DIR from them. */
function sessionEnv({ key, folder }: Payer, own: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...own,
    PATH: withOwnHive(),
    BASH_MAX_TIMEOUT_MS: String(2 ** 31 - 1), // The longest it can wait, which is over three weeks. The hook of unlimited gives it to the tests.
    HIVE_FOR_AGENT: "yes", // So that hive test keeps a run that failed short enough for Claude Code to show it whole.
    // No one is at the keyboard, so at a usage limit, a rate limit or an overload the session waits until it resets and goes on, whatever the shell says. A limit then costs time, not the step.
    CLAUDE_CODE_RETRY_WATCHDOG: "1",
  };
  // Claude Code would put it before `--effort`, and the shell that hive runs in doesn't say how hard an agent thinks.
  delete env.CLAUDE_CODE_EFFORT_LEVEL;
  if (key !== null) {
    env[ANTHROPIC_KEY] = key;
    // Claude Code then keeps the key from what it runs, so that a misled agent can't put it in a commit or a pull request.
    env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = "1";
  }
  return onAccount(env, folder);
}

/** `env` with Claude Code on the account in `folder`, as inAccount has it, and without the tokens that Claude Code would put before the sign-in there, and so run on another account. When `folder` is null, those stay. */
export function onAccount(env: NodeJS.ProcessEnv, folder: string | null): NodeJS.ProcessEnv {
  const moved = inAccount(env, folder);
  if (folder !== null) for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN"]) delete moved[name];
  return moved;
}

/**
 * Claude Code gives a command 2 minutes, and stops it some time after that. This
 * hook takes the limit off the tests, and leaves it on the rest, such as a git
 * that waits for a lost connection. It also keeps them in the foreground, but
 * not for a routine's agent, which can start several runs at once only in the
 * background. Only a card's agent can name areas, so only its rule takes them.
 */
function unlimited(may: SessionSpec["may"]): object {
  const command = `"${process.execPath}" "${path.join(import.meta.dirname, "no-limit.ts")}"${may === "test" ? " background" : ""}`;
  return { matcher: "Bash", hooks: [{ type: "command", if: `Bash(${TESTS}${may === "test" ? "" : ":*"})`, command }] };
}

/** The git folders of a session's folder: its own, and the one that all the repo's worktrees share. */
interface GitFolders {
  own: string;
  shared: string;
}

/** The git folders of `folder`, as absolute paths. */
function gitFolders(folder: string): GitFolders {
  try {
    const [own = "", shared = ""] = git(folder, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir").split("\n");
    return { own, shared };
  } catch (error) {
    throw new SessionError(`the session can't start, since git can't say where the git folder of ${folder} is: ${saidBy(error)}`);
  }
}

/** This environment, less the keys that hive reads cards with, which no agent needs, and with git taking its hooks from where hooksFor says. Without an answer the session can't start, since an agent's push might run a script of its own. */
function gitEnv(folder: string, { shared }: GitFolders): NodeJS.ProcessEnv {
  const env = withoutHooksEntry(keylessEnv()); // This hive may run in an agent's session itself.
  try {
    const hooks = hooksFor(folder, shared, env);
    return hooks === null ? env : withHooksEntry(env, hooks);
  } catch (error) {
    throw new SessionError(`the session can't start, since hive can't tell where git takes the hooks of ${folder} from: ${saidBy(error)}`);
  }
}

/**
 * Runs before each of the agent's commands, and refuses those that would run
 * outside the sandbox in a form that isn't safe. It is told where the session
 * works, with its git folders, the branch that it may push, and whether it may
 * open and edit no pull request, as in a trial, which it then refuses in words
 * of its own. When it crashes, can't start or takes too long, `onFailure` has
 * Claude Code refuse the command, from v2.1.295. An older one runs it.
 */
function guard({ folder, push, trial }: SessionSpec, { own, shared }: GitFolders): object {
  const args = [path.join(import.meta.dirname, "guard.ts"), `--folder=${folder}`, `--git-dir=${own}`, `--common-dir=${shared}`, ...(push === undefined ? [] : [`--push=${push}`]), ...(trial === undefined ? [] : ["--no-pull-requests"])];
  const command = [process.execPath, ...args].map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`).join(" ");
  return { matcher: "Bash|Monitor", hooks: [{ type: "command", command, onFailure: "block" }] };
}

/** What runs the tests. It is the one command that a routine's agent can run, exactly as it is here, beside those that only read. */
export const TESTS = "hive test";

/**
 * The rules that keep the Read tool, the only tool of these sessions that reads
 * files, since hive refuses SEARCH_TOOLS, from the keys and sign-ins: those
 * of ssh and gh, the dispatcher's and the notifier's, and Claude Code's sign-in
 * of every account. Claude Code itself refuses a Read outside the session's
 * working folders. These rules count where one of those folders holds the
 * keys. Not all of `~/.hive`, since an account's folder there is where Claude
 * Code reads back its own output and memory. `node test/real-claude.ts` shows
 * that they hold. Where hive's environment has moved gh's folder or Claude
 * Code's, by `GH_CONFIG_DIR`, `XDG_CONFIG_HOME` or `CLAUDE_CONFIG_DIR`, also
 * the user's own that a chat on an account hands on, they keep it from those
 * there too. An absolute path starts with `//` in a rule.
 */
export function secrets(): string[] {
  const { gh, claude } = movedIn(process.env);
  return [...SECRETS, ...(gh === undefined ? [] : [`Read(/${gh}/**)`]), ...claude.map((folder) => `Read(/${path.join(folder, ".credentials.json*")})`)];
}

/** Those of secrets at their default places. */
const SECRETS = [
  "Read(~/.ssh/**)",
  "Read(~/.config/gh/**)",
  "Read(~/.hive/dispatcher/**)",
  "Read(~/.hive/notifier/**)",
  "Read(~/.hive/remote/**)",
  "Read(~/.hive/accounts/*/.credentials.json*)",
  "Read(~/.claude/.credentials.json*)",
];

/** The files in a repo, at any depth, where its keys and sign-ins may be. */
export const KEY_FILES = [".env", ".env.*", "*.pem", "*.key", "*.p12", ".npmrc", ".claude/settings.local.json"];

/** What no agent may read in another repo of the card's space, and no chat in Telegram may change in one of its space, at any depth: its KEY_FILES, and a git folder, whose settings can hold a token in a remote's URL. */
export const SHIELDED = [...KEY_FILES, ".git/**"];

/** The folder that a session works in, and its git folders. */
type Place = GitFolders & { folder: string };

/** What an agent that works in `place` may not read of another repo of the card's space, as paths for the sandbox: what SHIELDED has in the repo's folder, and the git folders that gitFoldersKept gives. */
const shieldedIn = (folder: string, place: Place) => [...SHIELDED.map((pattern) => `${folder}/**/${pattern}`), ...gitFoldersKept(folder, place).map((gitDir) => `${gitDir}/**`)];

/**
 * The git folders of the other repo in `folder` that SHIELDED doesn't have, since
 * they aren't called .git or aren't in `folder`. A .git may lead to one of any
 * name, and `folder` may be one itself. One that holds `folder` is left out, since
 * all of the repo's files would be kept from the agent with it, which reads
 * nothing beside `folder` there. So is one that the session's own git goes by, as
 * where `folder` is another worktree of the card's repo.
 */
function gitFoldersKept(folder: string, place: Place): string[] {
  const [works, own, shared] = [place.folder, place.own, place.shared].map(realOf) as [string, string, string];
  return gitFoldersOf(folder).filter((gitDir) => {
    const isShielded = gitDir !== folder && path.basename(gitDir) === ".git" && isIn(gitDir, folder);
    const holdsFiles = gitDir !== folder && isIn(folder, gitDir);
    const isNeeded = [works, own, shared].some((needed) => isIn(needed, gitDir)) || isIn(gitDir, shared);
    return !isShielded && !holdsFiles && !isNeeded;
  });
}

/** Whether `inner` is the folder `outer`, or in it. */
export const isIn = (inner: string, outer: string) => `${inner}${path.sep}`.startsWith(`${outer}${path.sep}`);

/** The rule that keeps the file tools from changing anything in the folder. An absolute path starts with `//` in a rule. */
export const unchanged = (folder: string) => `Edit(/${folder}/**)`;

/** The rules that keep the file tools from changing another repo of the card's space, or reading what shieldedIn has there. */
const otherRepoRules = (folder: string, place: Place) => [unchanged(folder), ...shieldedIn(folder, place).map((glob) => `Read(/${glob})`)];

/** What has every command of a session run in Claude Code's sandbox, but for those that `excludedCommands` names. */
export const SANDBOXED = {
  enabled: true,
  failIfUnavailable: true, // Claude Code would otherwise run each command with the user's full rights.
  autoAllowBashIfSandboxed: false, // It would allow any command in the sandbox, as well as those that hive does.
  allowUnsandboxedCommands: false, // Or the agent could ask to run a command outside it.
};

/** The paths in a list of the repo's sandbox settings. */
const pathsIn = (list: unknown) => (Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === "string") : []);

/**
 * Claude Code's sandbox, which each of the agent's commands runs in: it can
 * write only to the folder and git's, but for what `denyWrite` has of those,
 * can't read where keys are, and can reach no host, unless the human who has the
 * session lets it. Nor can it reach a socket, which could let it start what it
 * likes outside the sandbox. Only the commands that need a sign-in run outside
 * it, and only in the forms that the guard takes. The repo's own settings can
 * only add paths that may not be read or written. The other repos of the card's
 * space can't be written, and what shieldedIn has in them can't be read. The
 * session's folder of skills can't be written either. In a trial, the folders
 * that are hidden from it can't be read.
 */
function sandboxOf(repo: unknown, { folder, may, push, trial, others = [], skills }: SessionSpec, { own, shared }: GitFolders): Settings {
  const { denyRead, denyWrite } = Object((Object(repo) as Settings).filesystem) as Settings;
  // A step that may not push (`edit`) has the tests and the gh commands that only read, and no git that needs a sign-in. Its other commands are refused by Claude Code's rules.
  const tests = may === "change" || may === "edit" ? [TESTS, `${TESTS} *`] : may === "test" ? [TESTS] : [];
  // The guard has the full form of a push run in place of the short one. Both are here, so that it is let out whichever of the two Claude Code looks at.
  const pushes = push === undefined ? [] : [push, `refs/heads/${push}:refs/heads/${push}`].flatMap((what) => ["", " -u", " --set-upstream"].map((flag) => `git push${flag} origin ${what}`));
  const git = may === "change" ? ["git fetch origin", ...pushes] : [];
  const gh = may === "change" || may === "edit" ? GH_COMMANDS.filter((command) => allowedAt(may, trial !== undefined).withAny.includes(`gh ${command}`)).map((command) => `gh ${command} *`) : [];
  const worktrees = worktreesIn(path.join(shared, "worktrees"));
  return {
    ...SANDBOXED,
    excludedCommands: [...tests, ...git, ...gh],
    filesystem: {
      denyRead: [...hidden(), ...pathsIn(denyRead), ...others.flatMap((other) => shieldedIn(other, { folder, own, shared })), ...(trial?.hidden ?? [])],
      allowWrite: [shared], // For commits. Claude Code allows the folder itself.
      // What would have git run a program, outside the sandbox when it fetches or pushes, or when hive runs it: its settings and hooks, and what says where git finds them.
      // What the agent's own fetch writes outside the sandbox, where it would follow a link to any file of the user's: FETCH_HEAD and the reflogs of origin's branches.
      // What is of submodules, of other worktrees and of hive too, such as a card's run.
      // The other repos and the folder of skills too, which Claude Code would let commands write as folders that the session may work in.
      denyWrite: [path.join(shared, "config"), path.join(shared, "hooks"), ...remoteReflogs(shared), ...pointersTo(folder, own, shared, worktrees), ...notOfTheCard(own, shared, worktrees), ...pathsIn(denyWrite), ...others, ...(skills === undefined ? [] : [skills])],
    },
  };
}

/**
 * The folder where git keeps the reflogs of origin's branches, for all worktrees,
 * which no commit needs. Unless this is a Mac, it is left out when it isn't there:
 * the sandbox may make an empty file in its place, in which git can keep none. The
 * folders above aren't named, since a commit makes them in a repo with no reflogs
 * yet. So it goes by the sandbox whether a command can move a `logs` of its own there.
 */
function remoteReflogs(shared: string): string[] {
  const folder = path.join(shared, "logs", "refs", "remotes");
  return process.platform === "darwin" || ifThere(`whether ${folder} is there`, () => lstatSync(folder)) !== undefined ? [folder] : [];
}

/** The files that a worktree's git folder points at the shared one with, or at its own settings. The main folder's git folder is the shared one, where git goes by a `commondir` too, though it makes none there. And `FETCH_HEAD`, which a fetch in the worktree writes, also through a link. An empty one does no harm. */
const POINTERS = ["commondir", "gitdir", "config.worktree", "FETCH_HEAD"];

/**
 * The files that say where git finds a worktree's settings and hooks, and the one
 * that a fetch there writes: those of every worktree of the repo, the other cards'
 * and the main folder's too. And the worktree's `.git`, which names its git
 * folder. Each worktree that is there as the session starts is named in full,
 * since on Linux the sandbox takes only a trailing `/**` as a wildcard in
 * `denyWrite`, though in `denyRead` it takes one anywhere after the first folder
 * name of a path. The `*` covers the worktrees that are made later, on a Mac only.
 * `worktrees` are the git folders of the worktrees that are there. Unless this is
 * a Mac, a session outside the main folder goes without the main folder's
 * `commondir`: the sandbox may make an empty file in the place of one that isn't
 * there, and git in the main folder fails on an empty `commondir`.
 */
function pointersTo(folder: string, own: string, shared: string, worktrees: string[]): string[] {
  const outsideMain = own !== shared;
  const folders = [path.join(shared, "worktrees", "*"), ...worktrees.filter((other) => other !== own), own, ...(outsideMain ? [shared] : [])];
  // By its real path, since a link in `worktrees` can lead to the shared folder too.
  const noCommondir = (of: string) => outsideMain && process.platform !== "darwin" && realOf(of) === realOf(shared);
  const pointers = folders.flatMap((of) => POINTERS.filter((file) => file !== "commondir" || !noCommondir(of)).map((file) => path.join(of, file)));
  return [...pointers, ...(outsideMain ? [path.join(folder, ".git")] : [])];
}

/** Where a git folder really is, or its path as given when nothing is there. */
const realOf = (folder: string) => ifThere(`where ${folder} leads`, () => realpathSync(folder)) ?? folder;

/**
 * The git folders of the worktrees in `all`, by name. One that is a link to a
 * folder is given with where it leads too, in case the sandbox doesn't follow
 * it. What is no folder is passed over, as is one that is gone, such as when its
 * card ends meanwhile. None when `all` isn't there, as in a repo with no worktrees.
 */
function worktreesIn(all: string): string[] {
  const which = `which worktrees are in ${all}`;
  const names = ifThere(which, () => readdirSync(all)) ?? [];
  return names.sort().flatMap((name) => {
    const folder = path.join(all, name);
    const real = ifThere(which, () => realpathSync(folder));
    if (real === undefined || ifThere(which, () => statSync(real).isDirectory()) !== true) return [];
    return real === folder ? [folder] : [folder, real];
  });
}

/** What `read` finds in git's folders, or undefined when it isn't there. The session can't start when hive can't read it, since hive couldn't say what to keep from the agent's commands. `what` says what that is. */
function ifThere<T>(what: string, read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new SessionError(`the session can't start, since hive can't read ${what}: ${saidBy(error)}`);
  }
}

/**
 * What git's folders hold that no commit of the card needs to write: the git
 * folders of submodules, whose settings can run a program as the repo's can,
 * those of the other worktrees, and hive's own files, which all start with
 * `hive-`, such as a card's run or its hold. git keeps those of the submodules
 * in `modules` of the git folder of the worktree that they were set up in, which
 * is the shared one for the main checkout. The wildcards count only on macOS, so
 * what is there as the session starts is given by name too. No wildcard is given
 * for the whole git folder of another worktree, since it would be of this one's
 * too, which commits need: in one that is made later, only its pointers, its
 * `modules` and hive's files are kept, and only on macOS. For the same reason,
 * the folder of all worktrees is never given. Nor is a file of hive's that isn't
 * there: a sandbox on Linux may make an empty one in its place, and an empty
 * `hive-stopped` is a hold.
 */
function notOfTheCard(own: string, shared: string, worktrees: string[]): string[] {
  const wildcards = ["worktrees/*/modules", "worktrees/*/modules/**", "hive-*", "hive-*/**", "worktrees/*/hive-*", "worktrees/*/hive-*/**"];
  const always = [...["modules", ...wildcards].map((name) => path.join(shared, name)), ...(own === shared ? [] : [path.join(own, "modules")])];
  // By their real paths, since a link would make this one's look like another. Nor one that this one's is in, as by a link to the shared folder.
  const others = worktrees.filter((other) => !isIn(realOf(own), realOf(other)));
  const hives = [...new Set([own, shared])].flatMap((folder) => {
    const names = ifThere(`which files are in ${folder}`, () => readdirSync(folder)) ?? [];
    return names.filter((name) => name.startsWith("hive-")).map((name) => path.join(folder, name));
  });
  return [...always, ...others, ...hives];
}

/**
 * What an agent that may change files can run, beside commands that only read.
 * All of git would be any command, through an alias, and all of gh would be a
 * merge and the GitHub sign-in. None of those is blocked by name, since that
 * would go before a repo's own list, which may allow one.
 */
const ALLOWED = {
  /** Each exactly as it is here. Any other git branch could delete another card's. */
  exact: ["git branch --show-current"],
  /** Each with any arguments. Tests run only through hive, which marks and logs them, and knows where to run them. It takes only the names of areas, refusing one with a part between its slashes that isn't a plain name, or --changed alone. */
  withAny: [
    TESTS,
    ...["status", "log", "diff", "show", "add", "commit", "fetch", "merge", "push", "checkout", "restore", "rm", "mv"].map((command) => `git ${command}`),
    ...GH_COMMANDS.map((command) => `gh ${command}`),
  ],
};

/** Those of ALLOWED that commit, push, open a pull request, or change the repo or its index on the way there. */
const PUSHING = ["git add", "git commit", "git fetch", "git merge", "git push", "git checkout", "git mv", "gh pr create", "gh pr edit"];

/** Those of ALLOWED that push, or open or edit a pull request. */
const PUBLISHING = ["git push", "gh pr create", "gh pr edit"];

/** ALLOWED without these. */
const allowedBut = (left: string[]): typeof ALLOWED => ({ ...ALLOWED, withAny: ALLOWED.withAny.filter((command) => !left.includes(command)) });

/** What an agent that may change files, but not commit or push them, can run beside commands that only read. */
const ALLOWED_NO_PUSH = allowedBut(PUSHING);

/** What an agent in a benchmark's trial that may change files and commit them can run beside commands that only read. */
const ALLOWED_IN_TRIAL = allowedBut(PUBLISHING);

/** What an agent that may change files can run beside commands that only read, by what its step may do and whether it is in a benchmark's trial. */
export function allowedAt(may: "change" | "edit", inTrial: boolean): typeof ALLOWED {
  if (may === "edit") return ALLOWED_NO_PUSH;
  return inTrial ? ALLOWED_IN_TRIAL : ALLOWED;
}

/** Those of `named`, the commands that the repo's hive.yaml names, that an agent may run. In a benchmark's trial, these are none that push, or open or edit a pull request, which the guard refuses there. */
export function namedAt(named: string[], inTrial: boolean): string[] {
  return named.filter((command) => !inTrial || !PUBLISHING.some((one) => `${command} `.startsWith(`${one} `)));
}

/** The rules for Bash that let an agent run these. */
function rulesFor({ exact, withAny }: typeof ALLOWED): string[] {
  return [...exact, ...withAny.map((command) => `${command}:*`)];
}

/**
 * The settings that a session gets: the repo's own, the sandbox, the guard,
 * and the hook of unlimited for an agent that may run the tests. Of what the
 * repo says on permissions and the sandbox, only what it refuses or asks for is
 * kept. The rest could allow more than hive does. Three more keys are left out:
 * `allowManagedHooksOnly` and `allowManagedPermissionRulesOnly`, which could
 * leave out hooks or rules of hive's, and `disableAllHooks`, which as true would
 * turn off hive's own hooks too, the guard among them. The repo's `hooks` are
 * always left out, for every event: Claude Code runs a hook outside the sandbox,
 * and hive can't tell from its command, which is text for a shell, whether it
 * runs something of the worktree, which the agent may have changed. `statusLine`,
 * `subagentStatusLine` and `fileSuggestion` are left out too: each names a
 * program that Claude Code runs for whoever is at the keyboard, outside the
 * sandbox and with no guard, and the agent may have changed that program. The
 * Read tool may never read what SECRETS names. The other repos of the card's
 * space are folders that the agent may read, but for what shieldedIn has, and
 * change nothing in. So is the session's folder of skills, all of which it may
 * read. No command in the text of a skill there runs as the skill loads, whatever
 * the repo says, since Claude Code would run it before the agent has read the
 * skill.
 */
function sessionSettings(repo: Settings, spec: SessionSpec, folders: GitFolders): Settings {
  const { permissions, sandbox, hooks, disableAllHooks, allowManagedHooksOnly, allowManagedPermissionRulesOnly, statusLine, subagentStatusLine, fileSuggestion, ...settings } = repo;
  const { deny, ask } = Object(permissions) as Settings;
  const { others = [], skills } = spec;
  const mayRead = [...others, ...(skills === undefined ? [] : [skills])];
  settings.permissions = {
    deny: [...(Array.isArray(deny) ? deny : []), ...secrets(), ...others.flatMap((other) => otherRepoRules(other, { ...folders, folder: spec.folder })), ...(skills === undefined ? [] : [unchanged(skills)])],
    ask,
    ...(mayRead.length > 0 ? { additionalDirectories: mayRead } : {}),
  };
  settings.disableSkillShellExecution = true;
  const own = spec.may === "read" ? [guard(spec, folders)] : [unlimited(spec.may), guard(spec, folders)];
  return { ...settings, sandbox: sandboxOf(sandbox, spec, folders), hooks: { PreToolUse: own } };
}

/** Claude Code's tools for the web. */
export const WEB_TOOLS = ["WebSearch", "WebFetch"];

/** Claude Code's tools that change files. */
export const EDIT_TOOLS = ["Edit", "Write", "NotebookEdit"];

/**
 * Claude Code's tools that start subagents. Skill is one of them since, by its
 * docs, Claude Code runs a skill with `context: fork` in a subagent. It has the
 * one tool for all skills, so an agent that is refused it can load none.
 */
export const SUBAGENT_TOOLS = ["Agent", "Workflow", "Skill"];

/**
 * Claude Code's tools that search files, which no agent may use, nor a chat in
 * Telegram. By its docs, a Grep from a folder above a file isn't stopped by the
 * `Read(…)` rules that shield the file. Claude Code leaves both out by default,
 * but brings them back when the repo's own rules deny Bash.
 */
export const SEARCH_TOOLS = ["Grep", "Glob"];

/** The names of MCP servers that a session takes. A comma or a space in one would end the rule for its tools and start another, such as `Bash`, and `__` parts a server's name from its tool's there. */
const SERVER_NAME = /^[A-Za-z0-9-]+(_[A-Za-z0-9-]+)*$/;

/** The rule that allows every tool of the MCP server called `name`. A `deny` or `ask` rule of the repo's own goes before it. */
function serverRule({ name }: SessionServer): string {
  if (!SERVER_NAME.test(name)) throw new SessionError(`the session can't start, since its MCP server ${inOneLine(quoted(name))} has a name that can't be in a rule for Claude Code's tools. Give it one with only the letters from A to Z, digits and -, and single _ between them`);
  return `mcp__${name}`;
}

/**
 * The MCP servers of a session, as `claude --mcp-config` takes them. In the place
 * of each one's own entry is this hive, by the full path of its node and its own
 * file, so that no other `hive` or `node` on the PATH is taken. It is told only
 * the hash of the approved entry, and fills in the secrets once Claude Code runs
 * it. Claude Code gives a `headersHelper` to a shell. By its docs, it also puts
 * variables of its environment in the place of a `${NAME}` in the `url` of a
 * server in a `.mcp.json`, and its environment can have the key that the session
 * is billed to. So a `url` with one is refused here. No URL needs one, since a `{`
 * is written `%7B` there.
 */
function serverConfig(servers: SessionServer[]): object {
  const hive = [process.execPath, path.join(import.meta.dirname, "../cli.ts"), "mcp"] as const;
  const entryFor = ({ name, hash, url }: SessionServer) => {
    // Nothing of the url is said, since any part of it could be a password.
    if (url?.includes("${")) throw new SessionError(`the session can't start, since the url of its MCP server ${name} has a \${ in it, and Claude Code could put a variable of its own environment there, such as a key`);
    if (url !== undefined) return { type: "http", url, headersHelper: [...hive, "headers", hash].map(quoted).join(" ") };
    const [command, ...args] = hive;
    return { type: "stdio", command, args: [...args, "serve", hash] };
  };
  return { mcpServers: Object.fromEntries(servers.map((server) => [server.name, entryFor(server)])) };
}

/** What claude is started with for a session. One `byHand`, which the human opens in a terminal, has all but what only a session that prints its events and its answer takes, and is told nothing to do. `newId` is the id that a new one is to have, or undefined for one that is carried on or that Claude Code gives its id. */
function sessionArgs(spec: SessionSpec, folders: GitFolders, { byHand = false, newId }: { byHand?: boolean; newId?: string | undefined } = {}): string[] {
  const { resume, model, effort, prompt, answer, may, trial, web, subagents, commands, settings: repo, skills, servers = [] } = spec;
  const settings = sessionSettings(repo, spec, folders);
  const always = may === "change" || may === "edit" ? rulesFor(allowedAt(may, trial !== undefined)) : may === "test" ? [TESTS] : [];
  const allowed = [...[...always, ...commands].map((command) => `Bash(${command})`), ...(web ? WEB_TOOLS : []), ...servers.map(serverRule)];
  const mayEdit = may === "change" || may === "edit";
  // No agent may schedule a wakeup: its session would stay open after it hands off, and a later turn would come after its answer.
  // The web tools are refused by name too, since Claude Code lets WebFetch read some documentation sites that nobody allowed.
  const disallowed = [...(mayEdit ? [] : EDIT_TOOLS), "ScheduleWakeup", ...SEARCH_TOOLS, ...(subagents ? [] : SUBAGENT_TOOLS), ...(web ? [] : WEB_TOOLS)];
  const whenPrinting = (...flags: string[]) => (byHand ? [] : flags);
  return [
    ...whenPrinting("--print"),
    ...(resume === undefined ? [] : [`--resume=${resume}`]),
    ...(newId === undefined ? [] : [`--session-id=${newId}`]),
    ...whenPrinting("--output-format=stream-json", "--verbose", `--json-schema=${JSON.stringify(answer)}`), // Claude Code gives its events only with --verbose.
    `--append-system-prompt=${prompt}`,
    ...(model === "" ? [] : [`--model=${model}`]),
    ...(effort === "" ? [] : [`--effort=${effort}`]),
    // Only the factory and the repo steer an agent, never the settings, skills or connectors of whoever runs it.
    // Nor does Claude Code read the repo's settings itself, since it would take them from the worktree, where a card's agent can add a hook.
    "--setting-sources=",
    ...(skills === undefined ? [] : [`--plugin-dir=${skills}`]), // Also for a session that is carried on, since it holds only for the claude that it is given to.
    `--settings=${JSON.stringify(settings)}`,
    ...(servers.length === 0 ? [] : [`--mcp-config=${JSON.stringify(serverConfig(servers))}`]), // Also for a session that is carried on, since Claude Code keeps none of them.
    "--strict-mcp-config", // So that it has no other, such as one of whoever runs hive.
    // Commands that only read always run. Whatever else isn't allowed here is refused, since there is no one to ask. A human at the keyboard is asked.
    ...whenPrinting("--permission-prompts=none"),
    ...(allowed.length === 0 ? [] : [`--allowedTools=${allowed.join(",")}`]),
    `--permission-mode=${mayEdit ? "acceptEdits" : "manual"}`,
    `--disallowedTools=${disallowed.join(",")}`,
  ];
}
