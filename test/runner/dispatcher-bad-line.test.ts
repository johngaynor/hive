// Starts hive: dispatcher, test
// A worker that sends the dispatcher a line that isn't valid. The worker is a
// stand-in that speaks HTTP itself, since hive's own sends no such line.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { connect } from "node:net";
import path from "node:path";
import type { TestContext } from "node:test";
import { HOST, LONGEST_LINE, MOST_WAITING, PROTOCOL, ask } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { HERE, NAMED, dispatcherIn, didFor, finish, hasBegun, keepBusy, ownHome, portOf, runsOn, startDispatcher, startNamed, startTest, test, tokenOf, until } from "../dispatching.ts";
import { switchOff } from "./dispatcher-shared.ts";

const BAD = "mini: sent a line that isn't valid";
const BACK = "The tests couldn't be run on mini, so the run goes back in the queue.";
const PASSED = '{"code":0}';

/** How a request goes on after the line that is sent in it, when it doesn't end. */
type GoesOn = "open" | "with no line break";

/** Connects a worker called mini that takes a run when the test says so, and sends what the test gives it. */
function standIn(t: TestContext, home: string) {
  const dispatcher = { host: HOST, port: portOf(home), token: tokenOf(home) };
  const self = { worker: "mini", id: randomUUID(), version: String(PROTOCOL) };
  const stop = new AbortController();
  t.after(() => stop.abort());
  const answerTo = async (request: ReturnType<typeof ask>) => {
    const [answer] = (await once(request, "response")) as [IncomingMessage];
    return answer.on("error", () => {}).resume();
  };
  /** Begins to send the output of the run. Its status is the one that it gets, or the code of the error. */
  const opens = (take: string) => {
    const request = ask(dispatcher, "POST", `/takes/${take}/output`, { from: "0" }, stop.signal);
    const isSent = new Promise((resolve) => request.on("finish", resolve));
    const status = answerTo(request).then(({ statusCode }) => statusCode, (error: NodeJS.ErrnoException) => error.code);
    return { request, isSent, status };
  };
  /** Sends that text with no line break, in a request that stays open, and waits until the dispatcher has ended the connection. It gives the status that it got before that. It has a socket of its own, since node's client ends the connection itself once it has the answer. */
  const neverEnds = async (take: string, text: string): Promise<number> => {
    const socket = connect({ host: dispatcher.host, port: dispatcher.port, allowHalfOpen: true, signal: stop.signal });
    let said = "";
    socket.on("data", (chunk: Buffer) => (said += chunk));
    socket.write(`POST /takes/${take}/output?from=0 HTTP/1.1\r\nhost: ${HOST}\r\nauthorization: Bearer ${dispatcher.token}\r\ntransfer-encoding: chunked\r\n\r\n${text.length.toString(16)}\r\n${text}\r\n`);
    await once(socket, "end");
    socket.destroy();
    return Number(said.split(" ")[1]);
  };
  return {
    opens,
    /** Sends that line of the run, as a whole request with a length, in one that stays open, or in one that stays open with no line break. */
    sends: (take: string, line: string, goesOn?: GoesOn) => {
      if (goesOn === "with no line break") return neverEnds(take, line);
      const { request, status } = opens(take);
      if (goesOn === "open") request.write(`${line}\n`);
      else request.end(`${line}\n`);
      return status;
    },
    /** Asks for a run, and waits until the dispatcher has mini as free for one. `take` then waits for the run, and is the number of its take. */
    asks: async (): Promise<{ take: Promise<string> }> => {
      const take = answerTo(ask(dispatcher, "GET", "/work", { ...self, ready: "yes" }, stop.signal).end()).then(({ headers, statusCode }) => {
        assert.equal(typeof headers["x-take"], "string", `it got ${statusCode} and no run`);
        return headers["x-take"] as string;
      });
      take.catch(() => {}); // The test may have failed before it waits for this.
      await until("mini is free", async () => (await standsHere())!.machines.some(({ name, state }) => name === "mini" && state === "idle"));
      return { take };
    },
    /** Tells the dispatcher that it stops, as hive worker does. */
    leaves: async () => assert.equal((await answerTo(ask(dispatcher, "POST", "/leave", self, stop.signal).end())).statusCode, 204),
  };
}

/** A line with some output that is so many bytes long. The spaces after it leave it JSON. */
const outOf = (size: number) => JSON.stringify({ out: Buffer.from("some output\n").toString("base64") }).padEnd(size);

/** Each row is what the line is, the line, and whether its request stays open, as that of hive's own worker does, and then also whether the line's end never comes. */
const LINES: [what: string, line: string, goesOn?: GoesOn][] = [
  ["text that isn't JSON", "not json"],
  ["text that isn't JSON, in a request that stays open", "not json", "open"],
  ["a line with no end", outOf(LONGEST_LINE + 1), "with no line break"],
  ["output in a line that is too long", outOf(LONGEST_LINE + 1)],
  ["null", "null"],
  ["a number", "5"],
  ["an object with nothing in it", "{}"],
  ["output that isn't text", '{"out":5}'],
  ["a line that only the dispatcher may write", '{"running":true}'],
  ["how the run ended, with a part that only the dispatcher may write", '{"code":0,"running":true}'],
];

for (const [what, line, goesOn] of LINES) {
  test(`a worker that sends ${what} is refused, its run goes to another worker, and the dispatcher goes on`, async (t) => {
    const { home, said } = await startDispatcher(t, NAMED);
    const a = await keepBusy(t, home);
    const mini = standIn(t, home);
    const first = await mini.asks();
    const b = startNamed(t, "b");
    assert.equal(await mini.sends(await first.take, line, goesOn), 400);
    await until("the dispatcher says which worker it was", () => said().includes(`${BAD}.\n`));

    // b waits, and is before c in the queue.
    const second = await mini.asks();
    const c = startNamed(t, "c");
    assert.equal(await mini.sends(await second.take, PASSED), 204);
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
  const { said } = await dispatcherIn(home);
  await until("its own worker is there, and switched off", async () => (await standsHere())!.machines.some(({ isOwn, isConnected, isOff }) => isOwn && isConnected === true && isOff === true));
  return { home, said, mini: standIn(t, home) };
}

// Only then has the whole request arrived by the time that the dispatcher reads the bad line, and an error that it throws on ends it.
test("a line that isn't valid doesn't stop the dispatcher when it was still holding back the output before it", async (t) => {
  const { home, said, mini } = await withMiniAlone(t);
  const asked = await mini.asks();
  const b = startNamed(t, "b");
  const take = await asked.take;
  process.kill(b.process.pid!, "SIGSTOP"); // So that it reads nothing more, and its output waits.
  t.after(() => void b.process.kill("SIGCONT"));
  const err = (size: number) => `${JSON.stringify({ err: Buffer.alloc((size / 4) * 3, "x").toString("base64") })}\n`;
  const { request, isSent, status } = mini.opens(take);
  const size = () => statSync(path.join(home, ".hive/dispatcher/runs/1/log")).size;
  /** Sends that much more output, and waits until the dispatcher has read it. */
  const reads = async (text: string) => {
    const all = size() + text.length;
    request.write(text);
    await until("the dispatcher has read more output", () => size() >= all);
  };
  /** Sends a small line, and says whether the dispatcher holds back, and so leaves it unread though it answers what is asked after it. How long that takes says nothing, since the machine may stall. */
  const holdsBack = async () => {
    const before = size();
    request.write(err(1024));
    for (let answers = 0; answers < 5; answers++) {
      assert.ok(await standsHere(), "the dispatcher has ended");
      if (size() > before) return false;
    }
    return true;
  };
  const large = err(LONGEST_LINE / 2);
  await reads(large.repeat(Math.floor(MOST_WAITING / large.length)));
  // Some of it was sent to b, so it takes more until the dispatcher holds back. Only a small line is unread then, which leaves room for the end of the request to arrive.
  do await reads(large);
  while (!(await holdsBack()));
  const held = size();
  request.end("not json\n");
  await isSent;
  await standsHere(); // It has read the end of the request before it answers this, which was sent later.
  assert.equal(size(), held, "the dispatcher read on before b did, so it wasn't holding back"); // The log would have the small line, and why the run went back.
  b.process.kill("SIGCONT");
  assert.equal(await status, 400, `it got ${await status}, and the dispatcher said: ${said()}`);
  assert.equal(await b.ended, 1);
  assert.ok(b.said().endsWith("switches it on.\n"), b.said().slice(-500));

  const again = await mini.asks();
  const c = startNamed(t, "c");
  assert.equal(await mini.sends(await again.take, PASSED), 204);
  assert.equal(await c.ended, 0, c.said());
});

test("a line from a worker that is as long as one can be is taken", async (t) => {
  const { mini } = await withMiniAlone(t);
  const asked = await mini.asks();
  const b = startNamed(t, "b");
  assert.equal(await mini.sends(await asked.take, `${outOf(LONGEST_LINE)}\n${PASSED}`), 204);
  assert.equal(await b.ended, 0, b.said());
  assert.ok(b.said().endsWith(`${runsOn("mini")}some output\n`), b.said());
});

test("tests that print a lot at once, with no line break, have all of it come through from hive's own worker", async (t) => {
  const size = 8 * LONGEST_LINE;
  await startDispatcher(t, `head -c ${size} /dev/zero | tr '\\0' x; echo; echo "all is said"`);
  const run = startTest(t);
  assert.equal(await run.ended, 0, run.said().slice(-500));
  const said = run.said();
  assert.ok(said.endsWith(`${HERE}${"x".repeat(size)}\nall is said\n`), `it has ${said.length} characters, and ends with ${said.slice(-100)}`);
});

test("a run whose worker sent a line that isn't valid fails and says why when no other can take it, and the dispatcher names that worker once", async (t) => {
  const { home, said, mini } = await withMiniAlone(t);
  for (const name of ["b", "c"]) {
    const asked = await mini.asks();
    const run = startNamed(t, name);
    assert.equal(await mini.sends(await asked.take, "not json"), 400);
    assert.equal(await run.ended, 1, run.said());
    assert.ok(run.said().includes(`${runsOn("mini")}${BAD}\nThe tests couldn't be run.\n`), run.said());
  }
  assert.equal(didFor(home, "a-card").filter((line) => line === "a-card: Back in the queue: The tests couldn't be run on mini: sent a line that isn't valid").length, 2);

  const asked = await mini.asks();
  const d = startNamed(t, "d");
  assert.equal(await mini.sends(await asked.take, PASSED), 204);
  assert.equal(await d.ended, 0, d.said());

  await mini.leaves();
  await until("all that the dispatcher said before has arrived too", () => said().includes("mini: was stopped.\n"));
  assert.equal(said().split(BAD).length, 2, said());
});
