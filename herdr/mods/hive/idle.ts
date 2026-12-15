// Prints, as JSON, which of the given processes are shells with nothing running
// under them, and which of the given folders don't exist. The panel runs this
// before it closes a tab. It is given `{ "pids": [...], "folders": [...] }` as
// its one argument, and changes nothing.
//
// Anything that can't be told counts as running, so the tab stays.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "csh"]);

/** Which of `pids` are shells that no process has as its parent, and which of `folders` are gone. */
export function idleOf(pids: number[], folders: string[]): { idle: number[]; gone: string[] } {
  const table = execFileSync("ps", ["-A", "-o", "pid=,ppid=,comm="], { encoding: "utf8" });
  const names = new Map<number, string>();
  const parents = new Set<number>();
  for (const line of table.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (match === null) continue;
    names.set(Number(match[1]), match[3]!);
    parents.add(Number(match[2]));
  }
  // A login shell is listed with a dash before its name.
  const shell = (pid: number) => SHELLS.has(path.basename(names.get(pid) ?? "").replace(/^-/, ""));
  return {
    idle: pids.filter((pid) => Number.isInteger(pid) && shell(pid) && !parents.has(pid)),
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
