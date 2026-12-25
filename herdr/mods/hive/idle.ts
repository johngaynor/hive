// Prints, as JSON, which of the given processes are shells with nothing running
// under them, which of those are bare, and which of the given folders don't
// exist. The panel runs this before it closes a tab, and before it ends a chat
// that came back as a bare shell. It is given `{ "pids": [...], "folders": [...] }`
// as its one argument, and changes nothing.
//
// Anything that can't be told counts as running, so the tab stays. That includes
// a shell that was given a script, `-c`, or any option that isn't `-l` or `-i`:
// one that waits at a `read`, or loops, has no child process, but it isn't idle.
//
// A shell is bare when nothing runs above it in its terminal either. One that was
// started from the editor of your message in a chat isn't, since the chat goes on.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "csh"]);

/** The only arguments that a shell at its prompt has. Any other is a script, a command or an option that isn't known, and that shell is busy. */
const AT_PROMPT = new Set(["-l", "-i", "-li", "-il", "--login", "--interactive"]);

/** Whether the command line is that of a shell with no script or command to run, as a terminal starts one. */
function atPrompt(command: string): boolean {
  const [file = "", ...args] = command.trim().split(/\s+/);
  // A login shell is listed with a dash before its name.
  return SHELLS.has(path.basename(file).replace(/^-/, "")) && args.every((arg) => AT_PROMPT.has(arg));
}

/** Whether the command line is that of `login`, which a terminal can start its shell by way of, and which waits for that to end. */
const isLogin = (command: string): boolean => path.basename(command.trim().split(/\s+/)[0]!) === "login";

/** Every process on this computer, each on a line of its own: its pid, its parent's, its terminal and its command line. */
export function processes(): string {
  // One process alone can have a command line of nearly the 1 MB that Node allows by default. With -ww, ps cuts none short.
  return execFileSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,tty=,command="], { encoding: "utf8", maxBuffer: Infinity });
}

/** Which of `pids` are shells at their prompt that no process has as its parent, which of those have nothing above them in their terminal but other such shells, and which of `folders` are gone. */
export function idleOf(pids: number[], folders: string[], table = processes()): { idle: number[]; bare: number[]; gone: string[] } {
  const all = new Map<number, { parent: number; terminal: string; command: string }>();
  for (const line of table.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line);
    if (match !== null) all.set(Number(match[1]), { parent: Number(match[2]), terminal: match[3]!, command: match[4]! });
  }
  const under = new Map<number, number>();
  for (const { parent } of all.values()) under.set(parent, (under.get(parent) ?? 0) + 1);

  const idle = pids.filter((pid) => Number.isInteger(pid) && atPrompt(all.get(pid)?.command ?? "") && !under.has(pid));
  /** Whether nothing runs above the process in its terminal: each one there is a shell at its prompt with only this under it, or `login`. One with no terminal is in the same none as what started it. */
  const isBare = (pid: number): boolean => {
    const { parent, terminal } = all.get(pid)!;
    const above = all.get(parent);
    if (above === undefined) return false;
    if (above.terminal !== terminal) return true;
    return ((atPrompt(above.command) && under.get(parent) === 1) || isLogin(above.command)) && isBare(parent);
  };
  return {
    idle,
    bare: idle.filter(isBare),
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
