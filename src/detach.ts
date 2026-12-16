// Has a card outlive the hive that starts it, by giving it a hive in a session
// and a process group of its own.
//
// All that a chat in Herdr started is killed when it is closed, so hive starts
// itself again there. That second hive does all of the work, from reading the
// card on, so that the card has one hive throughout. The first one only waits
// until the card is under way, and says what the second one said. A card that
// hive do starts outlives that too, wherever it was run. There, the second hive
// takes up a run that the first one has made.
//
// A watch gives each card whose steps it runs such a hive too, so that the watch
// can start itself again while they go on. That hive only runs the steps. The
// watch has the card's run locked by then, and hands it over.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { HiveError } from "./error.ts";
import { outputOf, runHanded, sharedFile } from "./store.ts";

/** Set in the environment of a chat by claudeWith, in herdr/mods/hive/chats.js. */
const CHAT = "HIVE_CHAT";
/** Tells the second hive which file its output goes to. */
const OUTPUT = "HIVE_OUTPUT";

/** The command that a watch starts a card's own hive with. It is for no human, so the usage doesn't list it. */
export const CARRY_ON = "carry-on";

/** The file that this hive's output goes to, when it is a second one whose card isn't under way yet. */
let output = process.env[OUTPUT];
delete process.env[OUTPUT]; // Or the agents would have it, and the tests that they run.

/** Whether a chat started this hive. */
export function isInChat(): boolean {
  return Boolean(process.env[CHAT]);
}

/** Starts a hive with these arguments to node, in `cwd`, that prints to the open file `to`. With `OUTPUT` in `more`, it has a channel to say that it is under way. */
function hiveApart(args: string[], to: number, cwd: string, more: NodeJS.ProcessEnv = {}): ChildProcess {
  const { [CHAT]: _, ...env } = process.env;
  return spawn(process.execPath, [...process.execArgv, ...args], { cwd, env: { ...env, ...more }, stdio: ["ignore", to, to, ...(OUTPUT in more ? ["ipc" as const] : [])], detached: true });
}

/**
 * Starts this hive again, apart from the chat or the terminal that started it,
 * with the same arguments and in the same folder unless it is given others.
 * Waits until its card is under way, or it has ended before that. Prints what it
 * has said by then, and gives back the exit code for this one.
 */
export async function startApart(checkout: string, args = process.argv.slice(2), cwd = process.cwd()): Promise<number> {
  // A file, since a pipe would break once this hive has ended. The card may have no worktree yet to keep it with.
  const file = sharedFile(checkout, `hive-output-${process.pid}.txt`);
  const to = openSync(file, "w");
  const said = openSync(file, "r"); // It is moved meanwhile, and goes with the worktree.
  const hive = hiveApart([process.argv[1]!, ...args], to, cwd, { [OUTPUT]: file });
  closeSync(to);
  let moved: string | undefined;
  hive.on("message", (file) => (moved = file as string));
  const ended = once(hive, "exit") as Promise<[number | null]>;
  ended.catch(() => {}); // When it can't be started, the wait below fails with the same error.
  try {
    await once(hive, "disconnect"); // It may exit before its message is read, and this comes after both.
    if (moved !== undefined) {
      hive.unref();
      process.stdout.write(`${readFileSync(said, "utf8")}\nThe card runs on by itself from here, also once this chat or terminal is closed. What it prints is kept in ${moved}\n`);
      return 0;
    }
    const code = (await ended)[0] ?? 1; // It has none when a signal ended it.
    (code === 0 ? process.stdout : process.stderr).write(readFileSync(said, "utf8"));
    return code;
  } finally {
    closeSync(said);
    rmSync(file, { force: true });
  }
}

/** Tells the hive that waits in startApart, if one does, that the card in `folder` is under way. What this one prints is kept with that worktree from then on. Call it only with the run locked, since it takes the place of what an earlier hive printed. */
export function underWay(folder: string): void {
  if (output === undefined) return;
  const file = outputOf(folder);
  renameSync(output, file);
  output = undefined;
  // The chat or the terminal may have been closed already. That is no fault here, so whether it got this isn't looked at.
  if (process.connected) process.send!(file, () => process.connected && process.disconnect!());
}

/** A hive that a watch has started for a card. */
export interface Apart {
  pid: number;
  /** Aborts once it has ended. */
  ended: AbortSignal;
  /** Ends it before it has been handed the run, so that it has done nothing. */
  drop: () => void;
}

/** Starts a hive for the card in `folder`, whose run this process has locked. It begins once it is handed that. What it prints is kept with the worktree, in place of what an earlier hive printed. */
export async function startCarrying(folder: string): Promise<Apart> {
  const to = openSync(outputOf(folder), "w");
  const hive = hiveApart([path.join(import.meta.dirname, "cli.ts"), CARRY_ON], to, folder);
  closeSync(to);
  const over = new AbortController();
  hive.once("exit", () => over.abort());
  if (hive.pid === undefined) throw (await once(hive, "error"))[0];
  hive.unref();
  return { pid: hive.pid, ended: over.signal, drop: () => hive.kill("SIGKILL") };
}

/** How long a card's own hive waits to be handed the run. The watch does so at once, unless it was killed. */
const HANDED_MS = 10_000;

/** Waits until the watch that started this hive has handed it the run in `folder`, and gives back the function that lets go of that. */
export async function takeHanded(folder: string): Promise<() => void> {
  for (const end = Date.now() + HANDED_MS; Date.now() < end; await setTimeout(50)) {
    const free = runHanded(folder);
    if (free !== null) return free;
  }
  throw new HiveError("No hive watch has handed this card over, so nothing was run. Go on with it with hive resume.");
}
