// Tells when the checkout that a hive runs from has come to a commit with other
// code than that hive has loaded, and starts it again with the new code. The
// watch, the dispatcher and the notifier, which run for long, all do so.

import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { git, gitAside } from "./git.ts";

/** The folder of a hive, and the commit that its code is from. */
export interface Code {
  folder: string;
  commit: string;
}

/** The folder that this hive is in. */
export const HIVE = path.join(import.meta.dirname, "..", "..");

/** What a hive loads once, as it starts. It reads the rest, such as a factory, each time that it needs it. */
const LOADED = ["src", "schemas"];

/** How long the dispatcher and the notifier wait between two looks at their code, in milliseconds. */
const LOOK = 2000;

/** How long this process gets to hear a stop that has come, in milliseconds. */
const HEARS = 100;

/** The code of the hive in `folder`, as its checkout has it now. It throws when git can't say. */
export function codeIn(folder: string): Code {
  return { folder, commit: git(folder, "rev-parse", "HEAD") };
}

/** What git is to do to name each file that the checkout's commit has otherwise than `commit`, of those that a hive loads. */
const comparing = (commit: string) => ["diff", "--name-only", commit, "HEAD", "--", ...LOADED];

/** Whether its checkout has moved to a commit with other code, whoever moved it. When git can't say, it hasn't. */
export function hasChanged({ folder, commit }: Code): boolean {
  try {
    return git(folder, ...comparing(commit)) !== "";
  } catch {
    return false;
  }
}

/** Waits until hasChanged would say so of this hive, without holding up what else this process does, and calls `changed` then. It ends without that on `stop`, and at once when git can't say which commit this hive is from, as when it is in no checkout. */
export async function whenChanged(changed: () => void, stop: AbortSignal): Promise<void> {
  let code: Code;
  try {
    code = codeIn(HIVE);
  } catch {
    return;
  }
  while (!stop.aborted) {
    try {
      await setTimeout(LOOK, undefined, { signal: stop });
      const changes = await gitAside(code.folder, { signal: stop }, ...comparing(code.commit));
      if (changes !== "" && !stop.aborted) return changed();
    } catch {} // It was stopped, or git can't say, and then the next look asks again.
  }
}

/** Has the new code take this hive's place in the same process, so that the terminal and Herdr still have it. It keeps this hive's environment, which node v24.1.0 would otherwise drop, with `HOME` among it. Let go of each lock first, since the new code would take that for another hive's. It gives back only when a stop has come, which the new code wouldn't know of: one that `stop` tells of, or one that came just before the listeners here went, and that none of them heard. */
export async function startAgain(stop: AbortSignal): Promise<void> {
  const witness = spawn("cat", { stdio: ["pipe", "ignore", "ignore"] }); // It is in this hive's process group, so a Ctrl-C or the panel's Stop ends it too, whether or not a listener here hears that.
  const wasStopped = once(witness, "exit").then(([, signal]) => signal !== null, () => false); // Without a cat, hive goes on all the same.
  witness.stdin?.on("error", () => {}); // It may have ended already.
  await setTimeout(HEARS); // A stop that came before the cat did is heard by now.
  if (!stop.aborted) for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.removeAllListeners(signal); // From here on a stop ends this process, since one that a listener here caught would be lost with this code.
  witness.stdin?.end(); // Which ends the cat, unless a stop has.
  if ((await wasStopped) || stop.aborted) return;
  process.execve!(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], process.env);
}
