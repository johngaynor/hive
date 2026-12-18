// Runs one Claude Code session from start to finish, with no one at the
// keyboard, says what its agent does on the way, and gives back its answer.

import { execFile } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { shownAccount, signIn, whoPays } from "./billing.ts";
import type { Payer } from "./billing.ts";
import type { Settings } from "./commands.ts";
import { HiveError } from "./error.ts";
import { hearInterrupt, whenKilled } from "./stop.ts";
import { agentNote } from "./store.ts";
import { TRACKERS } from "./trackers/index.ts";

export interface SessionSpec {
  /** The folder it works in. */
  folder: string;
  /** The session to carry on, with all it has seen. A new one starts when there is none, or Claude Code no longer has it. */
  resume?: string | undefined;
  /** Empty leaves the choice to Claude Code. */
  model: string;
  /** Who the agent is, added to Claude Code's own system prompt. */
  prompt: string;
  /** What to do. */
  message: string;
  /** The shape its answer must have, as a JSON Schema. Claude Code holds it to this. */
  answer: object;
  /** What it may do beside reading: change files and run what ALLOWED has, change files and run what ALLOWED_NO_PUSH has, run the tests, or nothing. */
  may: "change" | "edit" | "test" | "read";
  /** Whether it may search the web and read pages. */
  web: boolean;
  /** More commands that it may run, each exactly as it is here. */
  commands: string[];
  /** The repo's own settings for Claude Code, from its default branch. */
  settings: Settings;
  /** Told once the agent's process is there, which it never is when claude can't be started. */
  started?: (() => void) | undefined;
  /** Told what the agent does while it does it, a short line at a time. */
  doing?: ((text: string) => void) | undefined;
  /** Ends the session, for a hive that goes on after a signal to clean up. Its reason is the signal. */
  stop?: AbortSignal | undefined;
}

export interface Session {
  id: string;
  /** What it has cost so far, in US dollars, with every time it was carried on. */
  cost: number;
}

/** A session that gave no answer, with why. */
export class SessionError extends HiveError {
  /** The session, unless it ended before it said which it was. */
  session: Session | undefined;

  constructor(message: string, session?: Session) {
    super(message);
    this.session = session;
  }
}

/** What hive reads of the lines that Claude Code prints, each an event in JSON. */
interface Event {
  type: string;
  message?: { content?: string | Block[] };
}

/** A part of what the agent says, does or is told. */
interface Block {
  type: string;
  text?: string;
  /** A tool it uses, and with what. */
  name?: string;
  input?: Record<string, unknown>;
  /** What a tool gave back. */
  content?: string | Block[];
  is_error?: boolean;
}

/** The event that a session ends with. */
interface Result extends Event {
  session_id: string;
  total_cost_usd: number;
  result?: string;
  structured_output?: unknown;
}

/** Runs a session until it ends. `billing` is the key or the account that it is billed to, and is read as it starts. */
export async function runSession(spec: SessionSpec, billing = whoPays(spec.stop)): Promise<Session & { answer: unknown }> {
  await Promise.allSettled([billing]); // What is wrong with it is said only below, since an interrupt ends the keychain's command too.
  const note = agentNote(spec.folder);
  await hearInterrupt(); // An agent that starts after it would go on alone, and maybe without the repo's settings, when the git that looked for them was interrupted.
  const { doing, stop } = spec;
  if (stop?.aborted) throw new SessionError("the session was stopped before it began");
  const payer = await billing.catch((error: Error) => {
    throw new SessionError(error.message);
  });
  const { key, folder: account } = payer;
  /** What Claude Code prints, without the key, since hive shows, saves and logs much of it. */
  const keyless = (text: string) => (key === null ? text : text.replaceAll(key, "<the key>"));
  const running = promisify(execFile)("claude", sessionArgs(spec), { cwd: spec.folder, env: sessionEnv(payer), maxBuffer: Infinity });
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
    throw new SessionError(`the session was stopped before it began, since hive couldn't note its process: ${(error as Error).message}`);
  }
  // Ctrl-C reaches the agent by itself, and a second SIGINT could cut short how it ends.
  const pass = () => stop?.reason !== "SIGINT" && running.child.kill("SIGTERM");
  stop?.addEventListener("abort", pass);
  running.child.stdin?.end(spec.message);
  if (doing !== undefined) {
    createInterface({ input: running.child.stdout! }).on("line", (line) => {
      for (const text of seenIn(eventIn(keyless(line)), spec.folder)) doing(text);
    });
  }
  const { code, ...printed } = await ended;
  const [stdout, stderr] = [keyless(printed.stdout), keyless(printed.stderr)];
  stop?.removeEventListener("abort", pass);
  if (code === "ENOENT") throw new SessionError("claude isn't installed, or isn't on your PATH");
  // Claude Code clears old sessions away. The message holds all that the steps before handed off, so a new one can go on from there, billed as the step began.
  if (code !== 0 && spec.resume !== undefined && stderr.includes("No conversation found")) return runSession({ ...spec, resume: undefined }, billing);

  /** Says why there is no answer, and on a chosen account also which one, on the first line, since the panel shows only that. */
  const noAnswer = (why: string) =>
    account === null ? `the session ended with no answer: ${why}` : `the session on ${shownAccount(account)} ended with no answer: ${why}\nIf that account is signed out, sign in to it with:\n  ${signIn(account)}`;
  // It isn't always the last event.
  const result = stdout.split("\n").map(eventIn).findLast((event) => event?.type === "result") as Result | undefined;
  if (result === undefined) throw new SessionError(noAnswer(stderr.trim() || `claude exited with ${code}`));
  const session = { id: result.session_id, cost: result.total_cost_usd };
  if (code !== 0 || result.structured_output === undefined) throw new SessionError(noAnswer(result.result || "claude gave no reason"), session);
  return { ...session, answer: result.structured_output };
}

/** The event in a line, or null when it holds none, as in one that was cut off. */
function eventIn(line: string): Event | null {
  try {
    return JSON.parse(line) as Event;
  } catch {
    return null;
  }
}

/** What an event shows the agent to do, a short line for each thing: what it says, the tools it uses, and those that fail. */
function seenIn(event: Event | null, folder: string): string[] {
  const content = event?.message?.content;
  if (!Array.isArray(content)) return [];
  const seen = content.map(({ type, text = "", name, input = {}, content: output, is_error }) => {
    if (type === "text" && event?.type === "assistant") return text;
    if (type === "tool_result" && is_error) return `failed: ${typeof output === "string" ? output : (output?.[0]?.text ?? "")}`;
    if (type !== "tool_use" || name === "StructuredOutput") return ""; // Its answer is the step's hand-off, which is shown in full.
    const on = [input.file_path, input.command, input.pattern, input.description].find((value) => typeof value === "string");
    return `${name} ${on ?? ""}`;
  });
  return seen.map((text) => short(text.replaceAll(`${folder}/`, ""))).filter((text) => text !== "");
}

/** Its first line, cut to fit on one line of a terminal. */
function short(text: string): string {
  const line = text.trim().split("\n")[0]!.trim();
  return line.length <= 100 ? line : `${line.slice(0, 99)}…`;
}

/** This environment, with this hive as its `hive`, and less the keys that hive reads cards with, which no agent needs. Of Anthropic's it has only `key`, or none when that is null, so that a key which the shell happens to set doesn't pay. With a `folder`, Claude Code goes by the sign-in there. */
function sessionEnv({ key, folder }: Payer): NodeJS.ProcessEnv {
  const bin = path.join(import.meta.dirname, "../bin");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    BASH_MAX_TIMEOUT_MS: String(2 ** 31 - 1), // The longest it can wait, which is over three weeks. The hook of unlimited gives it to the tests.
    HIVE_FOR_AGENT: "yes", // So that hive test keeps a run that failed short enough for Claude Code to show it whole.
  };
  for (const name of [...TRACKERS.flatMap(({ keys }) => keys), "ANTHROPIC_API_KEY"]) delete env[name];
  if (key !== null) env.ANTHROPIC_API_KEY = key;
  if (folder !== null) {
    env.CLAUDE_CONFIG_DIR = folder;
    // Claude Code would put either before the folder's sign-in, and so run on another account.
    for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN"]) delete env[name];
  }
  return env;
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

/** What runs the tests. It is the one command that a routine's agent can run, exactly as it is here, beside those that only read. */
export const TESTS = "hive test";

/**
 * What an agent that may change files can run, beside commands that only read.
 * All of git would be any command, through an alias, and all of gh would be a
 * merge and the GitHub sign-in. None of those is blocked by name, since that
 * would go before a repo's own list, which may allow one.
 */
export const ALLOWED = {
  /** Each exactly as it is here. Any other git branch could delete another card's. */
  exact: ["git branch --show-current"],
  /** Each with any arguments. Tests run only through hive, which marks and logs them, and knows where to run them. It takes only the names of areas, and refuses one that isn't plain. */
  withAny: [
    TESTS,
    ...["status", "log", "diff", "show", "add", "commit", "fetch", "merge", "push", "checkout", "restore", "rm", "mv"].map((command) => `git ${command}`),
    ...["pr create", "pr edit", "pr view", "pr list", "pr checks", "pr diff", "run view", "run list", "issue view", "issue list"].map((command) => `gh ${command}`),
  ],
};

/** Those of ALLOWED that commit, push, open a pull request, or change the repo or its index on the way there. */
const PUSHING = ["git add", "git commit", "git fetch", "git merge", "git push", "git checkout", "git mv", "gh pr create", "gh pr edit"];

/** What an agent that may change files, but not commit or push them, can run beside commands that only read. */
export const ALLOWED_NO_PUSH: typeof ALLOWED = { ...ALLOWED, withAny: ALLOWED.withAny.filter((command) => !PUSHING.includes(command)) };

/** The rules for Bash that let an agent run these. */
function rulesFor({ exact, withAny }: typeof ALLOWED): string[] {
  return [...exact, ...withAny.map((command) => `${command}:*`)];
}

/**
 * The settings that a session gets: the repo's own, and the hook of unlimited for an agent
 * that may run the tests. Of what the repo says on permissions, only what it
 * refuses or asks for is kept. The rest could allow more than hive does.
 */
function sessionSettings(repo: Settings, may: SessionSpec["may"]): Settings {
  const { permissions, ...settings } = repo;
  const { deny, ask } = Object(permissions) as Settings;
  if (deny !== undefined || ask !== undefined) settings.permissions = { deny, ask };
  if (may === "read") return settings;
  const hooks = Object(settings.hooks) as Settings;
  const before = Array.isArray(hooks.PreToolUse) ? (hooks.PreToolUse as unknown[]) : [];
  return { ...settings, hooks: { ...hooks, PreToolUse: [...before, unlimited(may)] } };
}

/** Claude Code's tools for the web. */
const WEB_TOOLS = ["WebSearch", "WebFetch"];

function sessionArgs({ resume, model, prompt, answer, may, web, commands, settings: repo }: SessionSpec): string[] {
  const settings = sessionSettings(repo, may);
  const always = { change: rulesFor(ALLOWED), edit: rulesFor(ALLOWED_NO_PUSH), test: [TESTS], read: [] };
  const allowed = [...[...always[may], ...commands].map((command) => `Bash(${command})`), ...(web ? WEB_TOOLS : [])];
  return [
    "--print",
    ...(resume === undefined ? [] : [`--resume=${resume}`]),
    "--output-format=stream-json",
    "--verbose", // Claude Code gives its events only with this.
    `--json-schema=${JSON.stringify(answer)}`,
    `--append-system-prompt=${prompt}`,
    ...(model === "" ? [] : [`--model=${model}`]),
    // Only the factory and the repo steer an agent, never the settings, skills or connectors of whoever runs it.
    // Nor does Claude Code read the repo's settings itself, since it would take them from the worktree, where a card's agent can add a hook.
    "--setting-sources=",
    ...(Object.keys(settings).length === 0 ? [] : [`--settings=${JSON.stringify(settings)}`]),
    "--strict-mcp-config",
    // Commands that only read always run. Whatever else isn't allowed here is refused, since there is no one to ask.
    "--permission-prompts=none",
    ...(allowed.length === 0 ? [] : [`--allowedTools=${allowed.join(",")}`]),
    ...(may === "change" || may === "edit" ? ["--permission-mode=acceptEdits"] : ["--permission-mode=manual", "--disallowedTools=Edit,Write,NotebookEdit"]),
  ];
}
