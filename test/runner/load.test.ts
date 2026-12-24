// Starts hive: none
// The line that the dispatcher keeps each minute on how many machines and runs
// there are, and how it drops those older than 30 days, by a clock that the test
// sets: the module alone, and then through a dispatcher in this process, which the
// test asks as workers and hive test do.

import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { openLoads, readLoads } from "../../src/runner/load.ts";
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

type Kept = [minute: number, own: number, rented: number, running: number, shards: number | undefined, waiting: number];
/** The lines of the file, each with its minute since BEGAN. */
const kept = (): Kept[] => readLoads().map(({ time, own, rented, running, shards, waiting }) => [(Date.parse(time) - BEGAN) / MINUTE, own, rented, running, shards, waiting]);
const minutes = () => kept().map(([minute]) => minute);

const COUNTS = { own: 4, rented: 6, running: 6, shards: 2, waiting: 3 };

/** A day, in minutes. */
const DAY = 24 * 60;
/** The minute since BEGAN that is a quarter past midnight of the next day, in UTC. */
const NEXT_DAY = 10 * 60;
/** The line of the file for that minute since BEGAN, with COUNTS. */
const lineOf = (minute: number) => `${JSON.stringify({ time: new Date(BEGAN + minute * MINUTE).toISOString(), ...COUNTS })}\n`;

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

test("a line of the load has the time and the five counts, only the user can read the file, a line from before the shards were counted is kept, and damaged lines are left out", (t) => {
  const { at } = begin(t);
  const file = dispatcherFile("load.jsonl");
  assert.deepEqual(readLoads(), [], "there is no file");
  writeFileSync(file, "", { mode: 0o644 });
  const look = openLoads(assert.fail);
  at(1);
  look(Date.now(), () => COUNTS);
  assert.equal(readFileSync(file, "utf8"), '{"time":"2026-12-22T14:16:20.000Z","own":4,"rented":6,"running":6,"shards":2,"waiting":3}\n');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const lineWith = (other: object) => JSON.stringify({ time: "2026-12-22T14:17:00.000Z", ...COUNTS, ...other });
  const older = lineWith({ time: "2026-12-22T14:18:20.000Z", shards: undefined });
  const damaged = [{ time: "then" }, { own: "4" }, { rented: -1 }, { waiting: undefined }, { shards: -1 }, { shards: 1.5 }, { shards: "2" }, { shards: null }];
  appendFileSync(file, ["null", "[]", "3", older, ...damaged.map(lineWith), '{"time":"2026'].join("\n"));
  assert.deepEqual(kept(), [[1, 4, 6, 6, 2, 3], [3, 4, 6, 6, undefined, 3]]);
});

test("a line of the load that can't be written is left out, and why is said once, until one could be written or the reason is another, also when the file can't be read as the dispatcher starts or once the clock was set back", (t) => {
  const { home, at } = begin(t);
  const file = dispatcherFile("load.jsonl");
  mkdirSync(file); // Which no one can read or write as a file.
  const said: string[] = [];
  const look = openLoads((text) => said.push(text));
  assert.match(said.splice(0).join("\n"), /^The lines of .* can't be dropped: EISDIR.*$/);
  /** What is said as the clock comes to that minute. */
  const saysAt = (minute: number) => {
    at(minute);
    look(Date.now(), () => COUNTS);
    return said.splice(0);
  };
  const folder = path.join(home, ".hive/dispatcher");
  const [first = "", ...more] = saysAt(1);
  assert.deepEqual(more, []);
  const [before, after] = [`How many machines and runs there are can't be kept in ${file}: EISDIR`, ". Until it can, the file has gaps."];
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

/** Lines that are damaged: one that isn't the dispatcher's, one of 31 days ago with no figures, and one that was cut off. */
const [FOREIGN, BARE, CUT] = ["null\n", `${JSON.stringify({ time: new Date(BEGAN - 31 * DAY * MINUTE).toISOString() })}\n`, '{"time":"2026'];
/** Lines of just over 30 days, of 30 days and of just under. */
const [OVER, EVEN, UNDER] = [lineOf(-30 * DAY - 5), lineOf(-30 * DAY), lineOf(-30 * DAY + 5)];
/** Each row is what the file has as the dispatcher starts, and what it has then. */
const STARTS: [what: string, had: string, has: string][] = [
  ["drops the lines older than 30 days, and keeps the others as they were", lineOf(-31 * DAY) + OVER + EVEN + UNDER + lineOf(-1), EVEN + UNDER + lineOf(-1)],
  ["drops every line when all are older than 30 days", lineOf(-31 * DAY) + OVER, ""],
  ["drops the damaged lines along with an old one", FOREIGN + OVER + BARE + UNDER + CUT, UNDER],
  ["leaves the file as it was with no old line, also with damaged ones", FOREIGN + BARE + UNDER + CUT, FOREIGN + BARE + UNDER + CUT],
];
for (const [what, had, has] of STARTS) {
  test(`a start of the dispatcher ${what}, in the file of the load`, (t) => {
    begin(t);
    const file = dispatcherFile("load.jsonl");
    writeFileSync(file, had);
    openLoads(assert.fail);
    assert.equal(readFileSync(file, "utf8"), has);
  });
}

test("the lines of the load that are older than 30 days are also dropped once a day, and only the user can read the file then", (t) => {
  const { at } = begin(t);
  const file = dispatcherFile("load.jsonl");
  const [under, newer] = [UNDER, lineOf(-1)];
  writeFileSync(file, OVER + under + newer, { mode: 0o644 });
  const look = openLoads(assert.fail);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  at(6);
  look(Date.now(), () => COUNTS);
  assert.equal(readFileSync(file, "utf8"), under + newer + lineOf(6), "one is older than 30 days since a minute ago, on the same day");
  at(NEXT_DAY);
  look(Date.now(), () => COUNTS);
  assert.equal(readFileSync(file, "utf8"), newer + lineOf(6) + lineOf(NEXT_DAY));
});

test("when the old lines of the load can't be dropped, the file stays as it was and still gets its lines, it is tried again the next day, and why is said once, until they can be or the reason is another", (t) => {
  const { at } = begin(t);
  const file = dispatcherFile("load.jsonl");
  const [old, newer] = [lineOf(-31 * DAY), lineOf(-1)];
  const has = () => readFileSync(file, "utf8");
  writeFileSync(file, old + newer);
  const blocks = `${file}.new`; // Which save writes first, so that with a folder there the file can be read and not replaced.
  mkdirSync(blocks);
  const said: string[] = [];
  const look = openLoads((text) => said.push(text));
  /** What is said as the clock comes to that minute. */
  const saysAt = (minute: number) => {
    at(minute);
    look(Date.now(), () => COUNTS);
    return said.splice(0);
  };
  const [first = "", ...more] = said.splice(0);
  assert.deepEqual(more, []);
  const [before, after] = [`The lines of ${file} that are older than 30 days can't be dropped: EISDIR`, ". The dispatcher tries again once a day, and the file grows until it can."];
  assert.ok(first.startsWith(before) && first.endsWith(after), first);
  assert.equal(has(), old + newer);
  assert.deepEqual(saysAt(1), []);
  rmSync(blocks, { recursive: true });
  assert.deepEqual(saysAt(2), []);
  assert.equal(has(), old + newer + lineOf(1) + lineOf(2), "it could be dropped now, and isn't tried again on the same day");
  mkdirSync(blocks);
  assert.deepEqual(saysAt(NEXT_DAY), [], "the reason is the same");
  assert.equal(has(), old + newer + lineOf(1) + lineOf(2) + lineOf(NEXT_DAY));
  rmSync(blocks, { recursive: true });
  assert.deepEqual(saysAt(NEXT_DAY + DAY), []);
  assert.equal(has(), newer + lineOf(1) + lineOf(2) + lineOf(NEXT_DAY) + lineOf(NEXT_DAY + DAY));
  writeFileSync(file, old + newer);
  mkdirSync(blocks);
  assert.deepEqual(saysAt(NEXT_DAY + 2 * DAY), [first], "again, since they could be dropped in between");
  rmSync(file);
  mkdirSync(file); // Now it can't be read either, nor get its line.
  const [other = "", unkept = "", ...rest] = saysAt(NEXT_DAY + 3 * DAY);
  assert.ok(other !== first && other.startsWith(before) && other.endsWith(after), other);
  assert.match(unkept, /^How many machines and runs there are can't be kept/);
  assert.deepEqual(rest, []);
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

test("the dispatcher keeps how many own and rented machines are connected, how many runs they have, how many of those are shards and how many runs wait, each minute", { timeout: LIMIT }, async (t) => {
  const { file, work, handIn, lineAt } = await dispatching(t);
  assert.equal(existsSync(dispatcherFile("load.jsonl")), false, "it started in this minute");
  assert.deepEqual(await lineAt(1), [2, 2, 0, 0, 0], "this Mac is an own one");
  file("off", "this Mac\nmini\n");
  assert.deepEqual(await lineAt(2), [1, 2, 0, 0, 0], "a rented one that is switched off costs all the same");
  for (const shard of ["1/3", "2/3", "3/3"]) await handIn("a", { shard });
  assert.deepEqual(await lineAt(3), [1, 2, 0, 0, 1], "the shards of one run count once while they wait, and not yet as shards");
  await handIn("b");
  assert.deepEqual(await lineAt(4), [1, 2, 0, 0, 2]);
  await work("studio", true);
  assert.deepEqual(await lineAt(5), [1, 2, 1, 1, 1], "a machine has a shard of a, so only b waits");
  await work("mini-2", true);
  assert.deepEqual(await lineAt(6), [1, 2, 2, 1, 0], "b is no shard");
  file("off", "this Mac\n");
  await until("mini is on", async () => (await standsHere())!.machines.find(({ name }) => name === "mini")!.state === "idle");
  await work("mini", true);
  assert.deepEqual(await lineAt(7), [1, 2, 3, 2, 0], "two shards of a count as two");
  file("prices", "60 mini\n");
  assert.deepEqual(await lineAt(8), [2, 1, 3, 2, 0], "mini-2 has no price any more");
});

test("the dispatcher keeps no line for the time when none ran, drops the old ones as it starts, and says when it can't write one", { timeout: 2 * LIMIT }, async (t) => {
  const { port, stop, at, lineAt } = await dispatching(t);
  await lineAt(1);
  await stop();
  const file = dispatcherFile("load.jsonl");
  writeFileSync(file, lineOf(-31 * DAY) + readFileSync(file, "utf8"));
  at(5);
  const { said } = await dispatchHere(t, {}, port);
  await lineAt(6);
  assert.deepEqual(minutes(), [1, 6]);
  rmSync(file);
  mkdirSync(file);
  at(7);
  await until("it says so", () => said().includes(`How many machines and runs there are can't be kept in ${file}: EISDIR`));
  rmSync(file, { recursive: true });
  await lineAt(8);
  assert.equal(said().match(/can't be kept in/g)!.length, 1);
});
