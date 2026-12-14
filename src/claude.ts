// Runs one Claude Code session from start to finish, with no one at the
// keyboard, and gives back its answer.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HiveError } from "./error.ts";
import { TRACKERS } from "./trackers/index.ts";

export interface SessionSpec {
  /** The folder it works in. */
  folder: string;
  /** The session to carry on, with all it has seen. A new one starts when there is none. */
  resume?: string | undefined;
  /** Empty leaves the choice to Claude Code. */
  model: string;
  /** Who the agent is, added to Claude Code's own system prompt. */
  prompt: string;
  /** What to do. */
  message: string;
  /** The shape its answer must have, as a JSON Schema. Claude Code holds it to this. */
  answer: object;
  /** Whether it may change files, run the tests and use git and GitHub, or only read. */
  mayChange: boolean;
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

export async function runSession(spec: SessionSpec): Promise<Session & { answer: unknown }> {
  const running = promisify(execFile)("claude", sessionArgs(spec), { cwd: spec.folder, env: withoutKeys(), maxBuffer: Infinity });
  running.child.stdin?.on("error", () => {}); // It may end without reading the message. How it ended says why.
  running.child.stdin?.end(spec.message);
  // Claude Code prints its result when it fails too, so a failure is read the same way.
  const { stdout, stderr, code } = await running.then(
    (output) => ({ ...output, code: 0 }),
    (error: { stdout?: string; stderr?: string; code?: string | number }) => ({ stdout: "", stderr: "", code: 1, ...error }),
  );
  if (code === "ENOENT") throw new SessionError("claude isn't installed, or isn't on your PATH");

  let result: { session_id: string; total_cost_usd: number; result?: string; structured_output?: unknown };
  try {
    result = JSON.parse(stdout);
  } catch {
    throw new SessionError(`the session ended with no answer: ${stderr.trim() || `claude exited with ${code}`}`);
  }
  const session = { id: result.session_id, cost: result.total_cost_usd };
  if (code !== 0 || result.structured_output === undefined) {
    throw new SessionError(`the session ended with no answer: ${result.result || "claude gave no reason"}`, session);
  }
  return { ...session, answer: result.structured_output };
}

/** This environment, less the keys that hive reads cards with, which no agent needs. */
function withoutKeys(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of TRACKERS.flatMap(({ keys }) => keys)) delete env[key];
  return env;
}

function sessionArgs({ resume, model, prompt, answer, mayChange }: SessionSpec): string[] {
  return [
    "--print",
    ...(resume === undefined ? [] : [`--resume=${resume}`]),
    "--output-format=json",
    `--json-schema=${JSON.stringify(answer)}`,
    `--append-system-prompt=${prompt}`,
    ...(model === "" ? [] : [`--model=${model}`]),
    // Only the factory and the repo steer an agent, never the settings, skills or connectors of whoever runs it.
    "--setting-sources=project",
    "--strict-mcp-config",
    // Commands that only read always run. Whatever else isn't allowed here is refused, since there is no one to ask.
    "--permission-prompts=none",
    // Every repo runs its tests with just test, so hive needn't know how. Nothing may follow it, as that would run another recipe.
    ...(mayChange
      ? ["--permission-mode=acceptEdits", "--allowedTools=Bash(just test),Bash(git:*),Bash(gh:*)"]
      : ["--permission-mode=manual", "--disallowedTools=Edit,Write,NotebookEdit"]),
  ];
}
