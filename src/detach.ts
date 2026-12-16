// Has a card that a chat in Herdr starts outlive that chat. All that a chat
// started is killed when it is closed, so hive starts itself again there, in a
// session and a process group of its own. That second hive does all of the work,
// from reading the card on, so that the card has one hive throughout. The first
// one only waits until the card is under way, and says what the second one said.
// A card that hive do starts outlives that too, wherever it was run. There, the
// second hive takes up a run that the first one has made.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import { outputOf, sharedFile } from "./store.ts";

/** Set in the environment of a chat by claudeWith, in herdr/mods/hive/chats.js. */
const CHAT = "HIVE_CHAT";
/** Tells the second hive which file its output goes to. */
const OUTPUT = "HIVE_OUTPUT";

/** The file that this hive's output goes to, when it is a second one whose card isn't under way yet. */
let output = process.env[OUTPUT];
delete process.env[OUTPUT]; // Or the agents would have it, and the tests that they run.

/** Whether a chat started this hive. */
export function isInChat(): boolean {
  return Boolean(process.env[CHAT]);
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
  const { [CHAT]: _, ...env } = process.env;
  const to = openSync(file, "w");
  const said = openSync(file, "r"); // It is moved meanwhile, and goes with the worktree.
  const hive = spawn(process.execPath, [...process.execArgv, process.argv[1]!, ...args], { cwd, env: { ...env, [OUTPUT]: file }, stdio: ["ignore", to, to, "ipc"], detached: true });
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
