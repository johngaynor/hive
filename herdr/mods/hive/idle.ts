// Prints, as JSON, which of the given processes are shells with nothing running
// under them, which of those are bare, which are shells or `login` whatever runs
// under them, which of the given folders don't exist, and
// which of the processes have ended. The panel runs this before it closes a tab,
// before it ends a chat that came back as a bare shell, before it says where a
// hive take runs that is in no tab, and to tell whether a dev instance runs. It is given `{ "pids": [...], "folders": [...] }`
// as its one argument, and changes nothing.
//
// Anything that can't be told counts as running, so the tab stays. That includes
// a shell that was given a script, `-c`, or any option that isn't `-l` or `-i`:
// one that waits at a `read`, or loops, has no child process, but it isn't idle.
//
// A shell is bare when nothing else runs in its terminal either. One that was
// started from the editor of your message in a chat isn't, since the chat goes on,
// and nor is one beside a program that was put in the background there.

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

/** Which of `pids` are shells at their prompt that no process has as its parent, which of those have nothing in their terminal but shells at their prompt and `login`, which of `pids` are either of these, also as the parent of another, which of `folders` are gone, and which of `pids` have ended. */
export function idleOf(pids: number[], folders: string[], table = processes()): { idle: number[]; bare: number[]; shells: number[]; gone: string[]; ended: number[] } {
  const terminalOf = new Map<number, string>();
  const commands = new Map<number, string>();
  const parents = new Set<number>();
  /** The terminals in which something runs, with the `?` or `??` that ps gives a process that has none. */
  const busy = new Set(["?", "??"]);
  for (const line of table.split("\n")) {
    const [, pid, parent, terminal, command] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line) ?? [];
    if (terminal === undefined || command === undefined) continue;
    terminalOf.set(Number(pid), terminal);
    commands.set(Number(pid), command);
    parents.add(Number(parent));
    if (!atPrompt(command) && !isLogin(command)) busy.add(terminal);
  }
  const idle = pids.filter((pid) => Number.isInteger(pid) && atPrompt(commands.get(pid) ?? "") && !parents.has(pid));
  return {
    idle,
    bare: idle.filter((pid) => !busy.has(terminalOf.get(pid)!)),
    shells: pids.filter((pid) => atPrompt(commands.get(pid) ?? "") || isLogin(commands.get(pid) ?? "")),
    gone: folders.filter((folder) => path.isAbsolute(folder) && !existsSync(folder)),
    ended: pids.filter((pid) => !commands.has(pid)),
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
