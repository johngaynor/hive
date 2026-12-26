import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { heard } from "./heard.ts";
import "./leftovers.ts";

/** Runs `script` with sh, and gives back its process, what heard gives for it, and `closed`, which waits until its output has closed and gives when that was. */
function tries(script: string) {
  const running = spawn("sh", ["-c", script]);
  const closed = once(running, "close").then(() => Date.now());
  return { running, closed, ...heard("a try", running) };
}

/** Each row is how a process ends that hasn't printed the text, what ends it, and what the message says of that. */
const ENDS: [how: string, end: string, told: string][] = [
  ["has exited", "exit 3", "3"],
  ["was ended by a signal", "kill -KILL $$", "SIGKILL"],
];
for (const [how, end, told] of ENDS) {
  test(`a wait for a text fails soon after the process ${how} without printing it, and says how that ended and all that it printed`, async () => {
    // The quickest counts, since a machine can stall for a few seconds.
    const took: number[] = [];
    for (let go = 1; go <= 3; go++) {
      const { closed, has } = tries(`echo one; echo two >&2; ${end}`);
      await assert.rejects(has("three"), { message: `a try ended with ${told} without printing "three". It printed "one\\n", and as errors "two\\n".` });
      const failed = Date.now();
      took.push(failed - (await closed));
    }
    assert.ok(Math.min(...took) < 1000, `the waits failed ${took.join(", ")} ms after the output had closed`);
  });
}

/** Each row is how a process prints a text late, and the script that does. */
const LATE: [how: string, script: string][] = [
  ["to stdout just before it exits", "echo text; exit 3"],
  ["to stderr just before it exits", "echo text >&2; exit 3"],
  ["through a child that still has its output once it has exited", "(sleep 0.5; echo text) & exit 0"],
];
for (const [how, script] of LATE) {
  test(`a wait for a text that a process prints ${how} is met, also one that begins once the output has closed`, async () => {
    const { closed, has } = tries(script);
    await has("text");
    await closed;
    await has("text");
  });
}

test("what a process prints to stdout and to stderr is also given as one text, in the order that it came", async () => {
  const { running, said, has } = tries('read -r line; echo "$line"; read -r line; echo "$line" >&2; read -r line; echo "$line"');
  for (const line of ["one", "two", "three"]) {
    running.stdin.write(`${line}\n`);
    await has(line); // So that it prints the next one only once this one has come.
  }
  assert.equal(said(), "one\ntwo\nthree\n");
});

test("a wait for a text goes on to the limit that it is given while the process runs, and then says all that this has printed by then", async () => {
  const { running, printed, has } = tries('echo one; while read -r line; do echo "$line"; echo "$line" >&2; done');
  await has("one");
  const took: number[] = [];
  const whole: string[] = []; // The messages with what was printed while their wait went on.
  for (const line of ["go 1", "go 2", "go 3"]) {
    const began = Date.now();
    const waited = has("two", 0.2);
    running.stdin.write(`${line}\n`);
    const message = await waited.then(
      () => "the wait was met",
      (error: Error) => error.message,
    );
    took.push(Date.now() - began);
    assert.equal(message, `waited too long until a try prints "two". ${printed()}`);
    assert.ok(message.includes('It printed "one\\n'), message);
    if (message.includes(`${line}\\n", and as errors "`) && message.endsWith(`${line}\\n".`)) whole.push(message);
  }
  assert.ok(whole.length > 0, `no message has what was printed while its wait went on: ${printed()}`); // One will do, since a machine can stall for longer than the limit.
  assert.ok(Math.min(...took) >= 150 && Math.min(...took) < 2000, `the waits of 0.2 seconds took ${took.join(", ")} ms`);
});
