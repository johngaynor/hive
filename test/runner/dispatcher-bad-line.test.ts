// Starts hive: dispatcher, test
// A worker that sends the dispatcher a line that isn't valid. The worker is a
// stand-in that speaks HTTP itself, since hive's own sends no such line.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { HOST, MOST_WAITING, PROTOCOL, ask } from "../../src/runner/reach.ts";
import { NAMED, dispatcherIn, didFor, finish, hasBegun, keepBusy, ownHome, portOf, runsOn, startDispatcher, startNamed, test, tokenOf, until } from "../dispatching.ts";
import { switchOff } from "./dispatcher-shared.ts";

const BAD = "mini: sent a line that isn't valid";
const BACK = "The tests couldn't be run on mini, so the run goes back in the queue.";
const PASSED = '{"code":0}';

/** Connects a worker called mini that takes a run when the test says so, and sends what the test gives it. */
function standIn(t: TestContext, home: string) {
  const dispatcher = { host: HOST, port: portOf(home), token: tokenOf(home) };
  const self = { worker: "mini", id: randomUUID(), version: String(PROTOCOL), ready: "yes" };
  const stop = new AbortController();
  t.after(() => stop.abort());
  return {
    /** Asks for a run. What it gives back waits for that, and has the number of its take. */
    asks: async (): Promise<{ take: string }> => {
      const request = ask(dispatcher, "GET", "/work", self, stop.signal).end();
      const [answer] = (await once(request, "response")) as [IncomingMessage];
      answer.on("error", () => {}).resume();
      const take = answer.headers["x-take"];
      assert.equal(typeof take, "string", `it got ${answer.statusCode} and no run`);
      return { take: take as string };
    },
    /** Sends that line of the run, as a whole request with a length or in one that stays open. Gives back the status that it gets, or the code of the error. */
    sends: async (take: string, line: string, isOpen = false): Promise<number | string | undefined> => {
      const request = ask(dispatcher, "POST", `/takes/${take}/output`, { from: "0" }, stop.signal);
      if (isOpen) request.write(`${line}\n`);
      else request.end(`${line}\n`);
      try {
        const [answer] = (await once(request, "response")) as [IncomingMessage];
        answer.on("error", () => {}).resume();
        return answer.statusCode;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code;
      }
    },
  };
}

/** Each row is what the line is, the line, and whether its request stays open, as that of hive's own worker does. */
const LINES: [what: string, line: string, isOpen?: boolean][] = [
  ["text that isn't JSON", "not json"],
  ["text that isn't JSON, in a request that stays open", "not json", true],
  ["null", "null"],
  ["a number", "5"],
  ["an object with nothing in it", "{}"],
  ["output that isn't text", '{"out":5}'],
  ["a line that only the dispatcher may write", '{"running":true}'],
  ["how the run ended, with a part that only the dispatcher may write", '{"code":0,"running":true}'],
];

for (const [what, line, isOpen] of LINES) {
  test(`a worker that sends ${what} is refused, its run goes to another worker, and the dispatcher goes on`, async (t) => {
    const { home, said } = await startDispatcher(t, NAMED);
    const a = await keepBusy(t, home);
    const mini = standIn(t, home);
    const first = mini.asks();
    const b = startNamed(t, "b");
    assert.equal(await mini.sends((await first).take, line, isOpen), 400);
    assert.ok(said().includes(`${BAD}.\n`), said());

    // b waits, and is before c in the queue.
    const second = mini.asks();
    const c = startNamed(t, "c");
    assert.equal(await mini.sends((await second).take, PASSED), 204);
    assert.equal(await c.ended, 0, c.said());
    const log = readFileSync(path.join(home, ".hive/dispatcher/runs/2/log"), "utf8").trimEnd().split("\n").map((text) => JSON.parse(text) as unknown);
    assert.deepEqual(log, [{ running: true, on: "mini" }, { err: Buffer.from(`${BAD}\n`).toString("base64") }, { back: BACK }, { place: 0 }]);

    await finish(a, home);
    await until("b runs on the dispatcher's own computer", () => hasBegun(home, "b"));
    await finish(b, home);
    assert.ok(b.said().includes(`${runsOn("mini")}${BAD}\n${BACK}\n`), b.said());
  });
}

/** Starts a dispatcher whose own worker is switched off, so that mini alone can take a run. */
async function withMiniAlone(t: TestContext) {
  const home = ownHome(t, NAMED);
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  switchOff(home);
  const { said, process: dispatcher } = await dispatcherIn(home);
  await until("its own worker is there", () => said().includes("this Mac: takes runs.\n"));
  return { home, said, dispatcher, mini: standIn(t, home) };
}

// Only then has the whole request arrived by the time that the dispatcher reads the bad line, and an error that it throws on ends it.
test("a line that isn't valid doesn't stop the dispatcher when it was still holding back the output before it", async (t) => {
  const { home, said, mini, dispatcher } = await withMiniAlone(t);
  const asked = mini.asks();
  const b = startNamed(t, "b");
  const { take } = await asked;
  process.kill(b.process.pid!, "SIGSTOP"); // So that it reads nothing more, and its output waits.
  t.after(() => void b.process.kill("SIGCONT"));
  const err = (size: number) => JSON.stringify({ err: Buffer.alloc((size / 4) * 3, "x").toString("base64") });
  const MB = 1024 * 1024;
  const last = MOST_WAITING / 8;
  const before = MOST_WAITING - last / 2; // Less than what is held back, and more with the last line, also when some of it was sent.
  const status = mini.sends(take, [...Array.from({ length: before / MB }, () => err(MB)), err(last), "not json"].join("\n"));
  await until("the dispatcher has all but the bad line", () => statSync(path.join(home, ".hive/dispatcher/runs/1/log")).size > before + last);
  await setTimeout(500); // For the end of the request to arrive.
  b.process.kill("SIGCONT");
  const answered = await status;
  await setTimeout(500); // It would need a moment to end.
  assert.deepEqual([answered, dispatcher.exitCode], [400, null], said());
  assert.equal(await b.ended, 1);
  assert.ok(b.said().endsWith("switches it on.\n"), b.said().slice(-500));

  const again = mini.asks();
  const c = startNamed(t, "c");
  assert.equal(await mini.sends((await again).take, PASSED), 204);
  assert.equal(await c.ended, 0, c.said());
});

test("a run whose worker sent a line that isn't valid fails and says why when no other can take it, and the dispatcher names that worker once", async (t) => {
  const { home, said, mini } = await withMiniAlone(t);
  for (const name of ["b", "c"]) {
    const asked = mini.asks();
    const run = startNamed(t, name);
    assert.equal(await mini.sends((await asked).take, "not json"), 400);
    assert.equal(await run.ended, 1, run.said());
    assert.ok(run.said().includes(`${runsOn("mini")}${BAD}\nThe tests couldn't be run.\n`), run.said());
  }
  assert.equal(said().split(BAD).length, 2, said());
  assert.equal(didFor(home, "a-card").filter((line) => line === "a-card: Back in the queue: The tests couldn't be run on mini: sent a line that isn't valid").length, 2);

  const asked = mini.asks();
  const d = startNamed(t, "d");
  assert.equal(await mini.sends((await asked).take, PASSED), 204);
  assert.equal(await d.ended, 0, d.said());
});
