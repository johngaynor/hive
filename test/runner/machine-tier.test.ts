// Starts hive: machine, dispatcher, worker, test
// A machine is put in a tier with hive machine tier, and the dispatcher gives a
// waiting run to a free machine of the lowest tier that has one.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { HOST, ask } from "../../src/runner/reach.ts";
import type { State } from "../../src/runner/reach.ts";
import { CLI, LIMIT, NAMED, dispatcherIn, hasBegun, keepBusy, letEnd, otherComputer, ownHome, ownTokenOf, portOf, runsOn, startDispatcher, startNamed, startWorker, tokenOf, until } from "../dispatching.ts";

/** A test that fails when it isn't done in time. Each one here starts many processes. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

/** Runs hive machine tier on this computer. */
function tier(name: string, n: string): { status: number | null; stdout: string; stderr: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "machine", "tier", name, n], { encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  return { status, stdout, stderr };
}

/** The lines of the file of the tiers, in that home folder. */
function tiersIn(home: string): string[] {
  const file = path.join(home, ".hive/dispatcher/tiers");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

/** What the dispatcher of that home folder answers to GET /state. */
async function stateIn(home: string): Promise<State> {
  const request = ask({ host: HOST, port: portOf(home), token: ownTokenOf(home) }, "GET", "/state", {}, AbortSignal.timeout(5000));
  request.end();
  const [answer] = (await once(request, "response")) as [IncomingMessage];
  return JSON.parse(Buffer.concat((await answer.toArray()) as Buffer[]).toString()) as State;
}

/** The tier of each worker, as the dispatcher of that home folder has it. */
async function tiersOf(home: string): Promise<Record<string, number | undefined>> {
  return Object.fromEntries((await stateIn(home)).workers.map(({ name, tier }) => [name, tier]));
}

/** Waits until the dispatcher has read that the worker is in that tier, which it does every second. */
const untilRead = (home: string, name: string, n: number) => until(`the dispatcher has ${name} in tier ${n}`, async () => (await tiersOf(home))[name] === n);

const isIn = (name: string, n: number) => `${name} is in tier ${n} for test runs.\n`;

test("a run goes to a free machine of the lowest tier, even when one of a higher tier asked first", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));

  assert.equal(tier("this Mac", "2").stdout, isIn("this Mac", 2));
  await untilRead(home, "this Mac", 2);
  const a = startNamed(t, "a");
  await until("a runs on mini", () => hasBegun(mini.home, "a"));
  assert.ok(!hasBegun(home, "a"));
  assert.ok(a.said().includes(runsOn("mini")), a.said());
  letEnd(mini.home, "a");
  assert.equal(await a.ended, 0, a.said());
});

test("while every machine of tier 1 is busy, a run goes at once to one of tier 2, and stays there when the one of tier 1 is free", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("both take runs", () => ["mini", "this Mac"].every((name) => said().includes(`${name}: takes runs.\n`)));
  assert.equal(tier("mini", "2").stdout, isIn("mini", 2));
  await untilRead(home, "mini", 2);

  const a = await keepBusy(t, home, mini.home);
  assert.ok(hasBegun(home, "a") && !hasBegun(mini.home, "a"), "a goes to this Mac, which is in tier 1");
  const handed = Date.now();
  const b = startNamed(t, "b");
  await until("b runs on mini", () => hasBegun(mini.home, "b"));
  assert.ok(Date.now() - handed < 3000, `b went to mini ${Date.now() - handed} ms after it was handed in`);

  letEnd(home, "a");
  assert.equal(await a.ended, 0, a.said());
  letEnd(mini.home, "b");
  assert.equal(await b.ended, 0, b.said());
  assert.ok(b.said().includes(runsOn("mini")), b.said());
  assert.ok(!b.said().includes("back in the queue"), b.said());
  assert.ok(!hasBegun(home, "b"), "b never starts on this Mac");
});

test("a tier counts within 2 seconds while the dispatcher runs, GET /state gives it, and it holds when the dispatcher and the worker start again", async (t) => {
  const { home, process: dispatcher, said } = await startDispatcher(t, NAMED);
  const port = portOf(home);
  const mini = otherComputer(t, tokenOf(home));
  let worker = startWorker(mini, port, "mini");
  await until("both take runs", () => ["mini", "this Mac"].every((name) => said().includes(`${name}: takes runs.\n`)));
  assert.deepEqual(await tiersOf(home), { mini: 1, "this Mac": 1 });

  const set = Date.now();
  tier("mini", "3");
  await untilRead(home, "mini", 3);
  assert.ok(Date.now() - set < 3000, `the dispatcher had the tier ${Date.now() - set} ms after it was set`);
  assert.deepEqual(await tiersOf(home), { mini: 3, "this Mac": 1 });

  process.kill(-worker.process.pid!, "SIGKILL");
  await worker.ended;
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  await ended;
  const again = await dispatcherIn(home, port);
  worker = startWorker(mini, port, "mini");
  await until("both take runs again", () => ["mini", "this Mac"].every((name) => again.said().includes(`${name}: takes runs.\n`)));
  assert.deepEqual(await tiersOf(home), { mini: 3, "this Mac": 1 });

  const a = startNamed(t, "a");
  await until("a runs on this Mac", () => hasBegun(home, "a"));
  assert.ok(!hasBegun(mini.home, "a"));
  letEnd(home, "a");
  assert.equal(await a.ended, 0, a.said());
});

test("hive machine tier takes a machine by the name that Tests shows, or one that isn't connected, says what it did or that it was so already, and refuses a tier or a name that can't be one", async (t) => {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive"), { recursive: true });
  writeFileSync(path.join(home, ".hive/name"), "john\n");
  const { process: dispatcher, said } = await dispatcherIn(home);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "you@mini");
  await until("both take runs", () => ["you@mini", "john"].every((name) => said().includes(`${name}: takes runs.\n`)));

  const away = (name: string) => `No machine called ${name} is connected, so its tier counts once one by that name connects.\n`;
  /** Each row is whether the dispatcher runs, the name and the tier given, what it says on stdout and stderr with its exit code, and the lines of the file after it. Each comes after the one before it. */
  const ROWS: [runs: boolean, name: string, n: string, stdout: string, stderr: string, status: number, tiers: string[]][] = [
    [true, "you@mini", "2", isIn("you@mini", 2), "", 0, ["2 you@mini"]],
    [true, "MINI.local", "2", "you@mini was in tier 2 for test runs already.\n", "", 0, ["2 you@mini"]],
    [true, "john", "3", isIn("john", 3), "", 0, ["2 you@mini", "3 this Mac"]],
    [true, "this Mac", "1", isIn("john", 1), "", 0, ["2 you@mini"]],
    [true, "mini-2", "2", `${isIn("mini-2", 2)}${away("mini-2")}`, "", 0, ["2 you@mini", "2 mini-2"]],
    [true, "mini", "0", "", "A tier is a whole number from 1 up, such as 2, and 0 is none.\n", 1, ["2 you@mini", "2 mini-2"]],
    [true, "mini", "1.5", "", "A tier is a whole number from 1 up, such as 2, and 1.5 is none.\n", 1, ["2 you@mini", "2 mini-2"]],
    [true, "my mini", "2", "", "No worker can be called my mini, so it can't have a tier.\n", 1, ["2 you@mini", "2 mini-2"]],
    [false, "john", "2", `${isIn("john", 2)}No dispatcher is running, so this counts once one runs.\n`, "", 0, ["2 you@mini", "2 mini-2", "2 this Mac"]],
    [false, "mini-3", "4", `${isIn("mini-3", 4)}${away("mini-3")}`, "", 0, ["2 you@mini", "2 mini-2", "2 this Mac", "4 mini-3"]],
  ];
  for (const [runs, name, n, stdout, stderr, status, tiers] of ROWS) {
    if (!runs && dispatcher.exitCode === null) {
      const ended = once(dispatcher, "exit");
      process.kill(-dispatcher.pid!, "SIGINT");
      await ended;
    }
    assert.deepEqual([tier(name, n), tiersIn(home)], [{ status, stdout, stderr }, tiers], `hive machine tier ${name} ${n}`);
  }
});
