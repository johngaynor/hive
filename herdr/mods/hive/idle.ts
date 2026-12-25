// Prints, as JSON, which of the given processes are shells with nothing running
// under them, and which of the given folders don't exist. The panel runs this
// before it closes a tab. It is given `{ "pids": [...], "folders": [...] }` as
// its one argument, and changes nothing.
//
// Anything that can't be told counts as running, so the tab stays. That includes
// a shell that was given a script, `-c`, or any option that isn't `-l` or `-i`:
// one that waits at a `read`, or loops, has no child process, but it isn't idle.
// It also includes a shell that Claude Code runs in one of hive's chats, as from
// the editor of your message, since the chat above it goes on.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { isChat } from "./chats.js";

const SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "csh"]);

/** The only arguments that a shell at its prompt has. Any other is a script, a command or an option that isn't known, and that shell is busy. */
const AT_PROMPT = new Set(["-l", "-i", "-li", "-il", "--login", "--interactive"]);

/** Whether the command line is that of a shell with no script or command to run, as a terminal starts one. */
function atPrompt(command: string): boolean {
  const [file = "", ...args] = command.trim().split(/\s+/);
  // A login shell is listed with a dash before its name.
  return SHELLS.has(path.basename(file).replace(/^-/, "")) && args.every((arg) => AT_PROMPT.has(arg));
}

/** Which of `pids` are shells at their prompt that no process has as its parent and that no chat runs, and which of `folders` are gone. */
export function idleOf(pids: number[], folders: string[]): { idle: number[]; gone: string[] } {
  // One process alone can have a command line of nearly the 1 MB that Node allows by default. With -ww, ps cuts none short.
  const table = execFileSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,command="], { encoding: "utf8", maxBuffer: Infinity });
  const commands = new Map<number, string>();
  const parentOf = new Map<number, number>();
  for (const line of table.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (match === null) continue;
    commands.set(Number(match[1]), match[3]!);
    parentOf.set(Number(match[1]), Number(match[2]));
  }
  const parents = new Set(parentOf.values());
  /** Whether a chat is above the process, however far up. */
  const inChat = (pid: number): boolean => {
    const above = parentOf.get(pid) ?? 0;
    return above > 0 && (isChat(commands.get(above) ?? "") || inChat(above));
  };
  return {
    idle: pids.filter((pid) => Number.isInteger(pid) && atPrompt(commands.get(pid) ?? "") && !parents.has(pid) && !inChat(pid)),
    gone: folders.filter((folder) => path.isAbsolute(folder) && !existsSync(folder)),
  };
}

if (import.meta.main) {
  try {
    const { pids, folders } = JSON.parse(process.argv[2]!) as { pids: number[]; folders: string[] };
    console.log(JSON.stringify(idleOf(pids, folders)));
  } catch (error) {
    console.error(`Couldn't tell: ${(error as Error).message.split("\n")[0]}`);
    process.exit(1);
  }
}
