// Has a card, or a routine, outlive the hive that starts it, in four cases, and a
// chat with Claude in Telegram in a fifth. All that a chat in Herdr started is
// killed when the chat is closed, so there hive starts itself again, and that
// second hive does all of the work, from reading the card or the routine on, so
// that it has one hive throughout. Once a card is
// broken down, each sub-issue that nothing blocks gets a hive of its own, which
// runs on when the one that broke the card down has ended, and when its terminal
// is closed. So does a card that a routine ends in, wherever hive do was run.
// There, the second hive takes up a run that the first one has made.
//
// Each time, the new hive has a session and a process group of its own. The one
// that started it only waits until the card or the routine is under way, and says
// what the new one said.
//
// The fourth is a watch, which gives each card whose steps it runs such a hive
// too, so that the watch can start itself again while they go on. That hive only
// runs the steps. The watch has the card's run locked by then, and hands it over.
//
// The fifth is the notifier, which gives a chat with Claude in Telegram such a
// hive while there are messages to answer in it, as src/notify/chats.ts has it, so
// that it can go on with what else is sent to the bot, and start itself again. It
// waits for nothing of that hive.
//
// What a card's hive prints is kept with the card's worktree, for hive follow. One
// that was started in one of the first four ways prints to a file, which is kept
// there. Any other prints to its terminal, and from its first step on keeps a copy
// there, as copy.ts has it, but for a benchmark's trial.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { closeSync, fstatSync, readSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { HiveError } from "../error.ts";
import { sharedFile } from "../git/git.ts";
import { openNew, startCopy } from "./copy.ts";
import { outputOf, runHanded } from "./run-file.ts";
import type { Run } from "./run-types.ts";

/** Set in the environment of a chat by claudeWith, in herdr/mods/hive/chats.js. */
const CHAT = "HIVE_CHAT";
/** Tells the new hive which file its output goes to. */
const OUTPUT = "HIVE_OUTPUT";

/** The command that a watch starts a card's own hive with. It is for no human, so the usage doesn't list it. */
export const CARRY_ON = "carry-on";

/** The file that this hive's output goes to, when another one started it and its card or routine isn't under way yet. */
let output = process.env[OUTPUT];
delete process.env[OUTPUT]; // Or the agents would have it, and the tests that they run.

/** Whether this hive's own output goes to the file that is kept with the worktree of its card, and so needs no copy there. */
let isKept = false;

/** Whether a chat started this hive. */
export function isInChat(): boolean {
  return Boolean(process.env[CHAT]);
}

/** Where the output of a hive is kept once its card or routine is under way. */
export interface Kept {
  file: string;
  /** Where that file goes if the card is broken down, when it can be. */
  after?: string;
  /** The process of that hive when it does a routine, which has no worktree to stop it from. */
  routine?: number;
}

/** What a hive that was started apart had said by the time that its card or routine was under way, with where its output is kept, or by the time that it had ended, with its exit code. */
export type Apart = { said: string } & ({ kept: Kept } | { code: number });

/** Starts a hive with these arguments to node, in `cwd`, that prints to the open file `to`. With `OUTPUT` in `more`, it has a channel to say that it is under way. */
export function hiveApart(args: string[], to: number, cwd: string, more: NodeJS.ProcessEnv = {}): ChildProcess {
  const { [CHAT]: _, ...env } = process.env;
  return spawn(process.execPath, [...process.execArgv, ...args], { cwd, env: { ...env, ...more }, stdio: ["ignore", to, to, ...(OUTPUT in more ? ["ipc" as const] : [])], detached: true });
}

/**
 * Starts another hive on the repo that `folder` is in, with `args`, that goes on
 * once this one has ended, also when what started this one is closed. It is run in
 * `folder`, or in `cwd`. Waits until its card or routine is under way, or it has
 * ended before that. Call it for one after the other.
 */
export async function startApart(folder: string, args: string[], cwd = folder): Promise<Apart> {
  // A file, since a pipe would break once this hive has ended. The card may have no worktree yet to keep it with.
  const file = sharedFile(folder, `hive-output-${process.pid}.txt`);
  const to = openNew(file); // It is read by this too, and not by its path: it is moved meanwhile, and goes with the worktree, and an agent's command may put something else there.
  const hive = hiveApart([process.argv[1]!, ...args], to, cwd, { [OUTPUT]: file });
  let kept: Kept | undefined;
  hive.on("message", (told) => (kept = told as Kept));
  const ended = once(hive, "exit") as Promise<[number | null]>;
  ended.catch(() => {}); // When it can't be started, the wait below fails with the same error.
  try {
    await once(hive, "disconnect"); // It may exit before its message is read, and this comes after both.
    if (kept !== undefined) {
      hive.unref();
      return { said: allOf(to), kept };
    }
    const code = (await ended)[0] ?? 1; // It has none when a signal ended it.
    return { said: allOf(to), code };
  } finally {
    closeSync(to);
    rmSync(file, { force: true });
  }
}

/** All that is in the open file `file` by now. It leaves where the file is written next as it is, since a hive that prints to it shares that. */
function allOf(file: number): string {
  const text = Buffer.alloc(fstatSync(file).size);
  return text.toString("utf8", 0, readSync(file, text, 0, text.length, 0));
}

/**
 * Tells the hive that started this one, if one did, that the card of `run` is under
 * way. What this one prints is kept with that worktree from then on. When it runs in
 * a terminal, that is the copy of copy.ts, which begins with `said`, the line that it
 * has just printed. A benchmark's trial gets none, since hive follow is refused there.
 * Call it at each step's start, and only with the run locked, since it takes the
 * place of what an earlier hive printed.
 */
export function underWay({ folder, issue, trial }: Run, said: string): void {
  if (output !== undefined) {
    keepIn({ file: outputOf(folder), ...(issue === undefined ? {} : { after: outputAfter(folder) }) });
    isKept = true;
  } else if (!isKept && trial === undefined) startCopy(outputOf(folder), said);
}

/** The same for the routine called `name`, which this hive does on the repo that `checkout` is of. What it prints is kept with what all of the repo's worktrees share, since the routine's own checkout goes. */
export function routineUnderWay(checkout: string, name: string): void {
  if (output === undefined) return;
  keepIn({ file: sharedFile(checkout, `hive-output-${name}-${process.pid}.txt`), routine: process.pid });
}

/** Moves this hive's output to where it is kept, and tells the hive that started this one. */
function keepIn(kept: Kept): void {
  renameSync(output!, kept.file);
  output = undefined;
  // What started this may have been closed already. That is no fault here, so whether it got this isn't looked at.
  if (process.connected) process.send!(kept, () => process.connected && process.disconnect!());
}

/** Keeps what this hive prints when it is in the worktree in `folder`, which is about to go since its card was broken down. Nowhere else does it say what became of the sub-issues. */
export function keepOutput(folder: string): void {
  if (isKept) renameSync(outputOf(folder), outputAfter(folder));
  isKept = false;
}

/** Where what a hive printed is kept once its card, in `folder`, was broken down. */
function outputAfter(folder: string): string {
  return sharedFile(folder, `hive-output-${path.basename(folder)}.txt`);
}

/** A hive that a watch has started for a card. */
interface Carrying {
  pid: number;
  /** Aborts once it has ended. */
  ended: AbortSignal;
  /** Ends it before it has been handed the run, so that it has done nothing. */
  drop: () => void;
}

/** Starts a hive for the card in `folder`, whose run this process has locked. It begins once it is handed that. What it prints is kept with the worktree, in place of what an earlier hive printed. */
export async function startCarrying(folder: string): Promise<Carrying> {
  const to = openNew(outputOf(folder));
  const hive = hiveApart([path.join(import.meta.dirname, "../cli.ts"), CARRY_ON], to, folder);
  closeSync(to);
  const over = new AbortController();
  hive.once("exit", () => over.abort());
  if (hive.pid === undefined) throw (await once(hive, "error"))[0];
  hive.unref();
  return { pid: hive.pid, ended: over.signal, drop: () => hive.kill("SIGKILL") };
}

/** How long a card's own hive waits to be handed the run. The watch does so at once, unless it was killed. */
const HANDED_MS = 10_000;

/** Waits until the watch that started this hive has handed it the run in `folder`, and gives back the function that lets go of that. Call it only in a hive of startCarrying, whose output goes to the card's own file. */
export async function takeHanded(folder: string): Promise<() => void> {
  isKept = true;
  for (const end = Date.now() + HANDED_MS; Date.now() < end; await setTimeout(50)) {
    const free = runHanded(folder);
    if (free !== null) return free;
  }
  throw new HiveError("No hive watch has handed this card over, so nothing was run. Go on with it with hive resume.");
}
