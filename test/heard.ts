// Waits for what a process prints, in a test, and stops waiting once that process
// has ended and its output has closed. It imports nothing of hive's, nor
// fake-claude.ts, so that few changes run its own tests.

import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";
import { setTimeout } from "node:timers/promises";

/**
 * Hears what `running` prints, and how it ends. `what` is what the messages call
 * it, such as `hive follow`. Call it right after the spawn, or it can miss what
 * came before.
 *
 * `out` and `err` are what it has printed so far to stdout and to stderr, `said` is
 * both as one text, in the order that it came, and `printed` is a sentence for a
 * message that has both. `how` is its exit code and the signal that ended it, one
 * of them null, or null alone until it has ended and its output has closed, with
 * all that was printed read. That goes by its `close`: its exitCode is set before
 * then, and stays null when a signal ends it. A child of it that still has its
 * output can print more, and holds that `close` back.
 *
 * `has` waits until it has printed `text` to either. It fails as soon as there is
 * a `how` without that, or once it has looked for `seconds`, 20 times a second. So
 * it goes on to that limit when a child has the output for that long. It counts
 * its looks, as until() of fake-claude.ts does, so that a test can have a clock of
 * its own.
 */
export function heard(what: string, running: ChildProcess & { stdout: Readable; stderr: Readable }) {
  let [out, err, said] = ["", "", ""];
  running.stdout.setEncoding("utf8").on("data", (text: string) => ((out += text), (said += text)));
  running.stderr.setEncoding("utf8").on("data", (text: string) => ((err += text), (said += text)));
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
  return { out: () => out, err: () => err, said: () => said, how: () => how, printed, has };
}
