// Starts hive: none
// The line that the dispatcher keeps each minute on how many machines and runs
// there are, by a clock that the test sets: the module alone, and then through a
// dispatcher in this process, which the test asks as workers and hive test do.

import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { openLoads, readLoads } from "../../src/runner/load.ts";
import type { Load } from "../../src/runner/load.ts";
import { HOST, PROTOCOL, ask, dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { LIMIT, dispatchHere, ownHome, ownTokenOf, tokenOf, until } from "../dispatching.ts";

const MINUTE = 60_000;
/** The clock at first, 20 seconds into a minute. */
const BEGAN = Date.parse("2026-12-22T14:15:20.000Z");

/** A home folder of its own with a dispatcher's folder, at BEGAN. `at` sets the clock to that many minutes later. */
function begin(t: TestContext): { home: string; at: (minute: number) => void } {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  t.mock.timers.enable({ apis: ["Date"], now: BEGAN }); // All but the clock goes by the real time.
  return { home, at: (minute) => t.mock.timers.setTime(BEGAN + minute * MINUTE) };
}

type Kept = [minute: number, own: number, rented: number, running: number, waiting: number];
/** The lines of the file, each with its minute since BEGAN. */
const kept = (): Kept[] => readLoads().map(({ time, own, rented, running, waiting }) => [(Date.parse(time) - BEGAN) / MINUTE, own, rented, running, waiting]);
const minutes = () => kept().map(([minute]) => minute);

const COUNTS = { own: 4, rented: 6, running: 6, waiting: 3 };

/** Each row is the minutes at which the dispatcher looks, with "starts" where another one starts at the minute before it, and those that have a line then. */
const LOOKS: [what: string, looks: (number | "starts")[], lines: number[]][] = [
  ["one line for each minute, and none for the one in which it started", [0, 0.5, 1, 1.2, 1.5, 2, 3], [1, 2, 3]],
  ["none for the minutes in which the computer slept", [1, 2, 60, 61], [1, 2, 60, 61]],
  ["no second one for a minute in which another dispatcher starts", [1, "starts", 1.3, 2], [1, 2]],
  ["no second one for a minute that comes again since the clock was set back", [3, 4, 5, 1, 2, 3, 4, 5, 6], [3, 4, 5, 1, 2, 6]],
  ["no second one when the clock was set back and another dispatcher starts", [3, 4, 5, 2, "starts", 3, 4, 5, 6], [3, 4, 5, 2, 6]],
];
for (const [what, looks, lines] of LOOKS) {
  test(`the file of the load gets ${what}`, (t) => {
    const { at } = begin(t);
    const says = (text: string) => assert.fail(text);
    let look = openLoads(says);
    for (const minute of looks) {
      if (minute === "starts") look = openLoads(says);
      else {
        at(minute);
        look(Date.now(), () => COUNTS);
      }
    }
    assert.deepEqual(minutes(), lines);
  });
}

test("a line of the load has the time and the four counts, only the user can read the file, and damaged lines are left out", (t) => {
  const { at } = begin(t);
  const file = dispatcherFile("load.jsonl");
  assert.deepEqual(readLoads(), [], "there is no file");
  writeFileSync(file, "", { mode: 0o644 });
  const look = openLoads(assert.fail);
  at(1);
  look(Date.now(), () => COUNTS);
  assert.equal(readFileSync(file, "utf8"), '{"time":"2026-12-22T14:16:20.000Z","own":4,"rented":6,"running":6,"waiting":3}\n');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const lineWith = (other: object) => JSON.stringify({ time: "2026-12-22T14:17:00.000Z", ...COUNTS, ...other });
  appendFileSync(file, ["null", "[]", "3", lineWith({ time: "then" }), lineWith({ own: "4" }), lineWith({ rented: -1 }), lineWith({ waiting: undefined }), '{"time":"2026'].join("\n"));
  assert.deepEqual(minutes(), [1]);
});

test("a line of the load that can't be written is left out, and why is said once, until one could be written or the reason is another, also when the file can't be read as the dispatcher starts or once the clock was set back", (t) => {
  const { home, at } = begin(t);
  const file = dispatcherFile("load.jsonl");
  mkdirSync(file); // Which no one can read or write as a file.
  const said: string[] = [];
  const look = openLoads((text) => said.push(text));
  /** What is said as the clock comes to that minute. */
  const saysAt = (minute: number) => {
    at(minute);
    look(Date.now(), () => COUNTS);
    return said.splice(0);
  };
  const folder = path.join(home, ".hive/dispatcher");
  const [first = "", ...more] = saysAt(1);
  assert.deepEqual(more, []);
  const [before, after] = [`How many machines and runs there are can't be kept in ${file}: EISDIR`, ". Until it can, the chart in the Rented tab has gaps."];
  assert.ok(first.startsWith(before) && first.endsWith(after), first);
  assert.deepEqual(saysAt(2), []);
  renameSync(folder, `${folder}-gone`);
  assert.match(saysAt(3).join("\n"), /^How many .*: ENOENT.* has gaps\.$/);
  assert.deepEqual(saysAt(4), []);
  renameSync(`${folder}-gone`, folder);
  rmSync(file, { recursive: true });
  assert.deepEqual(saysAt(5), []);
  assert.deepEqual(minutes(), [5]);
  rmSync(file);
  mkdirSync(file);
  assert.deepEqual(saysAt(6), [first], "again, since a line could be written in between");
  assert.deepEqual(saysAt(4), [], "the clock was set back, and which minutes have a line can't be read");
  rmSync(file, { recursive: true });
  assert.deepEqual(saysAt(7), []);
  assert.deepEqual(minutes(), [7]);
});

/** A dispatcher in this process with this computer, studio, and mini and mini-2, which are rented, connected. */
async function dispatching(t: TestContext) {
  const { home, at } = begin(t);
  const file = (name: string, text: string) => writeFileSync(path.join(home, ".hive/dispatcher", name), text);
  file("prices", "60 mini\n120 mini-2\n");
  const here = await dispatchHere(t, {});
  /** Asks for work as the worker of that name does. One that isn't ready is only connected, and gets no run. */
  const work = async (name: string, isReady = false) => {
    const request = ask({ host: HOST, port: here.port, token: tokenOf(home) }, "GET", "/work", { worker: name, id: `the process on ${name}`, version: String(PROTOCOL), ...(isReady ? { ready: "yes" } : {}) }).end();
    const [answer] = (await once(request, "response")) as [IncomingMessage];
    answer.resume();
    assert.equal(answer.statusCode, isReady ? 200 : 204);
  };
  /** Hands in a run as hive test does, and stays connected. */
  const handIn = async (queue: string, shard: Record<string, string> = {}) => {
    const request = ask({ host: HOST, port: here.port, token: ownTokenOf(home) }, "POST", "/runs", { queue, checkout: `/code/${queue}`, ...shard }).end("files");
    const [answer] = (await once(request, "response")) as [IncomingMessage];
    answer.resume();
    assert.equal(answer.statusCode, 200);
  };
  await until("this Mac is connected", async () => (await standsHere())?.machines[0]?.isConnected === true);
  for (const name of ["studio", "mini", "mini-2"]) await work(name);
  /** The line of that minute, once the clock is there. */
  const lineAt = async (minute: number) => {
    at(minute);
    await until(`there is a line for minute ${minute}`, () => existsSync(dispatcherFile("load.jsonl")) && minutes().includes(minute));
    return kept().at(-1)!.slice(1);
  };
  return { ...here, at, file, work, handIn, lineAt };
}

test("the dispatcher keeps how many own and rented machines are connected, how many runs they have and how many wait, each minute", { timeout: LIMIT }, async (t) => {
  const { file, work, handIn, lineAt } = await dispatching(t);
  assert.equal(existsSync(dispatcherFile("load.jsonl")), false, "it started in this minute");
  assert.deepEqual(await lineAt(1), [2, 2, 0, 0], "this Mac is an own one");
  file("off", "this Mac\nmini\n");
  assert.deepEqual(await lineAt(2), [1, 2, 0, 0], "a rented one that is switched off costs all the same");
  for (const shard of ["1/3", "2/3", "3/3"]) await handIn("a", { shard });
  assert.deepEqual(await lineAt(3), [1, 2, 0, 1], "the shards of one run count once while they wait");
  await handIn("b");
  assert.deepEqual(await lineAt(4), [1, 2, 0, 2]);
  await work("studio", true);
  assert.deepEqual(await lineAt(5), [1, 2, 1, 1], "a machine has a shard of a, so only b waits");
  await work("mini-2", true);
  assert.deepEqual(await lineAt(6), [1, 2, 2, 0]);
  file("off", "this Mac\n");
  await until("mini is on", async () => (await standsHere())!.machines.find(({ name }) => name === "mini")!.state === "idle");
  await work("mini", true);
  assert.deepEqual(await lineAt(7), [1, 2, 3, 0], "two shards of a count as two");
  file("prices", "60 mini\n");
  assert.deepEqual(await lineAt(8), [2, 1, 3, 0], "mini-2 has no price any more");
});

test("the dispatcher keeps no line for the time when none ran, and says when it can't write one", { timeout: 2 * LIMIT }, async (t) => {
  const { port, stop, at, lineAt } = await dispatching(t);
  await lineAt(1);
  await stop();
  at(5);
  const { said } = await dispatchHere(t, {}, port);
  await lineAt(6);
  assert.deepEqual(minutes(), [1, 6]);
  const file = dispatcherFile("load.jsonl");
  rmSync(file);
  mkdirSync(file);
  at(7);
  await until("it says so", () => said().includes(`How many machines and runs there are can't be kept in ${file}: EISDIR`));
  rmSync(file, { recursive: true });
  await lineAt(8);
  assert.equal(said().match(/can't be kept in/g)!.length, 1);
});
