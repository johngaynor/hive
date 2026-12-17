// The code that this hive runs, for what runs so long that hive can change
// meanwhile, such as the watch and a worker. Each says when it starts again.

import path from "node:path";
import { checkoutOf, git } from "./store.ts";

/** The folder that this hive is in. */
export const HIVE = path.join(import.meta.dirname, "..");

/** The hive that a process runs, and the commit that its code is from. */
export interface Code {
  folder: string;
  commit: string;
}

/** The code in `hive` as it is now, or null when that folder isn't the checkout `repo`, or with none given, no git checkout of its own. Call it as the process starts. */
export function codeIn(hive = HIVE, repo = hive): Code | null {
  return checkoutOf(hive) === repo ? { folder: hive, commit: git(hive, "rev-parse", "HEAD") } : null;
}

/** What a hive loads once, as it starts. It reads the rest, such as a factory, each time that it needs it. */
const LOADED = ["src", "schemas"];

/** Whether the checkout has moved to a commit with other code than that, whoever moved it. It throws when git can't say. */
export function hasChanged({ folder, commit }: Code): boolean {
  return git(folder, "diff", "--name-only", commit, "HEAD", "--", ...LOADED) !== "";
}

/** Has the code that is on disk now take this one's place in the same process, with the same arguments, so that the terminal and Herdr still have it. */
export function startAgain(): never {
  return process.execve!(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)]);
}
