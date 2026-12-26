// Waits for what a process prints, in a test, and stops waiting once that process
// has ended. It imports nothing of hive's, nor fake-claude.ts, so that few changes
// run its own tests.

import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";
import { setTimeout } from "node:timers/promises";

/**
 * Hears what `running` prints, and how it ends. `what` is what the messages call
 * it, such as `hive follow`. Call it right after the spawn, or it misses what came
 * before.
 *
 * `out` and `err` are what it has printed so far to stdout and to stderr, and
 * `printed` is a sentence for a message that has both. `how` is its exit code and
 * the signal that ended it, one of them null, or null alone until all that it
 * printed has been read. That goes by its `close`: its exitCode is set before
 * then, and stays null when a signal ends it.
 *
 * `has` waits until it has printed `text` to either. It fails as soon as the
 * process has ended without that, or once it has looked for `seconds`, 20 times a
 * second. It counts its looks, as until() of fake-claude.ts does, so that a test
 * can have a clock of its own.
 */
export function heard(what: string, running: ChildProcess & { stdout: Readable; stderr: Readable }) {
  let [out, err] = ["", ""];
  running.stdout.setEncoding("utf8").on("data", (text: string) => (out += text));
  running.stderr.setEncoding("utf8").on("data", (text: string) => (err += text));
  let how: [code: number | null, signal: NodeJS.Signals | null] | null = null;
  running.on("close", (...ended) => (how = ended));
  const printed = () => `It printed ${JSON.stringify(out)}, and as errors ${JSON.stringify(err)}.`;
  const has = async (text: string, seconds = 10): Promise<void> => {
    for (let looks = 0; ; looks++) {
      if (out.includes(text) || err.includes(text)) return; // Before how it ended, so that a text that came just before that counts.
      if (how !== null) assert.fail(`${what} ended with ${how[0] ?? how[1]} without printing ${JSON.stringify(text)}. ${printed()}`);
      if (looks >= seconds * 20) assert.fail(`waited too long until ${what} prints ${JSON.stringify(text)}. ${printed()}`);
      await setTimeout(50);
    }
  };
  return { out: () => out, err: () => err, how: () => how, printed, has };
}
