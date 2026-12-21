// Starts hive: machine, dispatcher, worker, test
// A machine is switched off for test runs with hive machine off, and on again
// with hive machine on, while its worker stays up.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { HOST, ask } from "../../src/runner/reach.ts";
import type { State } from "../../src/runner/reach.ts";
import { CLI, LIMIT, NAMED, WAITS, dispatcherIn, hasBegun, hiveTest, letEnd, otherComputer, ownHome, ownTokenOf, portOf, repoWithFile, runsOn, startDispatcher, startNamed, startWorker, tokenOf, until } from "../dispatching.ts";

/** A test that fails when it isn't done in time. Each one here starts many processes, and waits for some seconds to see that nothing happens. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

/** The script that the switch on each card of Herdr's Machines tab runs. */
const TURN = path.join(import.meta.dirname, "../../herdr/mods/hive/turn.ts");

/** Runs hive machine on this computer, or the Machines tab's turn.ts as `script`. */
function machine(how: "off" | "on", name: string, script = CLI): { status: number | null; stdout: string; stderr: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, script === CLI ? [CLI, "machine", how, name] : [script, how, name], { encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  return { status, stdout, stderr };
}

/** The names in the file of the machines that are switched off, in that home folder. */
function offIn(home: string): string[] {
  const file = path.join(home, ".hive/dispatcher/off");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

/** What the dispatcher of that home folder answers to GET /state. */
async function stateIn(home: string): Promise<State> {
  const request = ask({ host: HOST, port: portOf(home), token: ownTokenOf(home) }, "GET", "/state", {}, AbortSignal.timeout(5000));
  request.end();
  const [answer] = (await once(request, "response")) as [IncomingMessage];
  return JSON.parse(Buffer.concat((await answer.toArray()) as Buffer[]).toString()) as State;
}

/** How the worker of that name stands, as the dispatcher has it: its state, why, and whether it is switched off. */
async function standing(home: string, name: string): Promise<[string, string | null, boolean | undefined] | undefined> {
  const worker = (await stateIn(home)).workers.find((one) => one.name === name);
  return worker && [worker.state, worker.why, worker.isOff];
}

/** Waits until the dispatcher has read that the worker is switched off or on, which it does every second. */
const untilRead = (home: string, name: string, off: boolean) => until(`the dispatcher has ${name} ${off ? "off" : "on"}`, async () => (await standing(home, name))?.[2] === off);

const switched = (name: string) => `${name} is switched off for test runs. The dispatcher gives it no new runs, and a run that it has goes on to its end.\n`;

test("a machine that is switched off gets no new runs while the other takes them, its run goes on to its end, and once on it gets one within 2 seconds, also this Mac", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("both take runs", () => ["mini", "this Mac"].every((name) => said().includes(`${name}: takes runs.\n`)));

  assert.deepEqual(machine("off", "this Mac"), { status: 0, stdout: switched("this Mac"), stderr: "" });
  await untilRead(home, "this Mac", true);
  assert.deepEqual(await standing(home, "this Mac"), ["off", null, true]);
  const a = startNamed(t, "a");
  await until("a runs on mini", () => hasBegun(mini.home, "a"));
  assert.ok(!hasBegun(home, "a"));

  assert.equal(machine("on", "this Mac").stdout, "this Mac is switched on for test runs.\n");
  assert.equal(machine("off", "mini").stdout, switched("mini"));
  await untilRead(home, "mini", true);
  assert.deepEqual(await standing(home, "mini"), ["busy", null, true], "a busy machine that is off stays busy");
  assert.deepEqual(await standing(home, "this Mac"), ["idle", null, false]);
  const b = startNamed(t, "b");
  await until("b runs on this Mac", () => hasBegun(home, "b"));
  const c = startNamed(t, "c");
  await until("c waits", () => c.said().endsWith(WAITS));

  letEnd(mini.home, "a");
  assert.equal(await a.ended, 0, a.said());
  assert.ok(!a.said().includes("back in the queue"), a.said());
  await until("mini is off and free", async () => (await standing(home, "mini"))?.[0] === "off");
  assert.deepEqual(await standing(home, "mini"), ["off", null, true]);
  await setTimeout(2500);
  assert.ok(!hasBegun(mini.home, "c"), "mini gets no new run while it is off");

  assert.equal(machine("on", "mini").stdout, "mini is switched on for test runs.\n");
  const on = Date.now();
  await until("c runs on mini", () => hasBegun(mini.home, "c"));
  assert.ok(Date.now() - on < 3000, `c went to mini ${Date.now() - on} ms after it was switched on`);
  assert.ok(c.said().includes(runsOn("mini")), c.said());
  for (const worker of (await stateIn(home)).workers) assert.equal(worker.isOff, false, worker.name);
  letEnd(home, "b");
  letEnd(mini.home, "c");
  for (const run of [b, c]) assert.equal(await run.ended, 0, run.said());
});

test("hive machine, and the Machines tab's switch through turn.ts, take a machine by the name that Tests shows, say what they did or that it was so already, and refuse one that the dispatcher doesn't list", async (t) => {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive"));
  writeFileSync(path.join(home, ".hive/name"), "john\n");
  const { process: dispatcher, said } = await dispatcherIn(home);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "you@mini");
  await until("both take runs", () => ["you@mini", "john"].every((name) => said().includes(`${name}: takes runs.\n`)));

  const NO_DISPATCHER = "No dispatcher is running, so this counts once one runs.\n";
  /** Each row is whether the dispatcher runs, the command, what it says on stdout and stderr with its exit code, and the names in the file after it, and whether the Machines tab's turn.ts runs it in place of hive machine. Each comes after the one before it. */
  const NAMES: [runs: boolean, how: "off" | "on", name: string, stdout: string, stderr: string, status: number, off: string[], turn?: true][] = [
    [true, "off", "john", switched("john"), "", 0, ["this Mac"], true],
    [true, "on", "john", "john is switched on for test runs.\n", "", 0, [], true],
    [true, "off", "you@mini", switched("you@mini"), "", 0, ["you@mini"], true],
    [true, "on", "you@mini", "you@mini is switched on for test runs.\n", "", 0, [], true],
    [true, "off", "nowhere", "", "The dispatcher has no machine called nowhere. It has: john, you@mini.\n", 1, [], true],
    [true, "off", "this Mac", switched("john"), "", 0, ["this Mac"]],
    [true, "off", "john", "john was switched off for test runs already.\n", "", 0, ["this Mac"]],
    [true, "on", "john", "john is switched on for test runs.\n", "", 0, []],
    [true, "on", "this Mac", "john was switched on for test runs already.\n", "", 0, []],
    [true, "off", "mini", switched("you@mini"), "", 0, ["you@mini"]],
    [true, "off", "you@mini", "you@mini was switched off for test runs already.\n", "", 0, ["you@mini"]],
    [true, "on", "MINI.local", "you@mini is switched on for test runs.\n", "", 0, []],
    [true, "off", "nowhere", "", "The dispatcher has no machine called nowhere. It has: john, you@mini.\n", 1, []],
    [false, "off", "john", `${switched("john")}${NO_DISPATCHER}`, "", 0, ["this Mac"]],
    [false, "off", "mini", "", "No dispatcher is running, so only this computer can be named: john.\n", 1, ["this Mac"]],
    [false, "on", "this Mac", `john is switched on for test runs.\n${NO_DISPATCHER}`, "", 0, []],
  ];
  for (const [runs, how, name, stdout, stderr, status, off, turn] of NAMES) {
    if (!runs && dispatcher.exitCode === null) {
      const ended = once(dispatcher, "exit");
      process.kill(-dispatcher.pid!, "SIGINT");
      await ended;
    }
    assert.deepEqual([machine(how, name, turn ? TURN : CLI), offIn(home)], [{ status, stdout, stderr }, off], `${turn ? "turn.ts" : "hive machine"} ${how} ${name}`);
  }
});

test("a machine stays switched off when the dispatcher and its worker start again, until hive machine on, and is off while its worker has gone", async (t) => {
  const { home, process: dispatcher, said } = await startDispatcher(t, NAMED);
  const port = portOf(home);
  const mini = otherComputer(t, tokenOf(home));
  let worker = startWorker(mini, port, "mini");
  await until("both take runs", () => ["mini", "this Mac"].every((name) => said().includes(`${name}: takes runs.\n`)));
  machine("off", "mini");
  await untilRead(home, "mini", true);

  process.kill(-worker.process.pid!, "SIGKILL"); // Its request for a run breaks, so it has gone.
  await worker.ended;
  await until("mini has gone", () => said().includes("The connection to the worker on mini broke.\n"));
  assert.deepEqual(await standing(home, "mini"), ["off", null, true], "it is off, not unreachable");

  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  await ended;
  const again = await dispatcherIn(home, port);
  worker = startWorker(mini, port, "mini");
  await until("both take runs again", () => ["mini", "this Mac"].every((name) => again.said().includes(`${name}: takes runs.\n`)));
  assert.deepEqual(await standing(home, "mini"), ["off", null, true]);

  const a = startNamed(t, "a");
  await until("a runs on this Mac", () => hasBegun(home, "a"));
  const b = startNamed(t, "b");
  await until("b waits", () => b.said().endsWith(WAITS));
  await setTimeout(2500);
  assert.ok(!hasBegun(mini.home, "b"), "mini gets no run while it is off");

  machine("on", "mini");
  await until("b runs on mini", () => hasBegun(mini.home, "b"));
  letEnd(home, "a");
  letEnd(mini.home, "b");
  for (const run of [a, b]) assert.equal(await run.ended, 0, run.said());
});

test("while every machine is switched off, hive test fails at once with why for each, and so does a run that waits when the last one is switched off", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("both take runs", () => ["mini", "this Mac"].every((name) => said().includes(`${name}: takes runs.\n`)));
  const why = ["mini: it is switched off. hive machine on mini switches it on.", 'this Mac: it is switched off. hive machine on "this Mac" switches it on.'];

  machine("off", "mini");
  machine("off", "this Mac");
  await untilRead(home, "mini", true);
  await untilRead(home, "this Mac", true);
  const { status, stdout, stderr } = hiveTest(repoWithFile(t).checkout);
  const [first, ...lines] = stderr.trim().split("\n");
  assert.deepEqual([status, stdout, first, lines.sort()], [1, "", "The tests couldn't be run.", why], stderr);

  machine("on", "this Mac");
  await untilRead(home, "this Mac", false);
  const a = startNamed(t, "a");
  await until("a runs on this Mac", () => hasBegun(home, "a"));
  const c = startNamed(t, "c");
  await until("c waits", () => c.said().endsWith(WAITS));
  machine("off", "this Mac");
  const off = Date.now();
  assert.equal(await c.ended, 1, c.said());
  assert.ok(Date.now() - off < 3000, `c failed ${Date.now() - off} ms after the last machine was switched off`);
  const [, after] = c.said().split(WAITS) as [string, string];
  const [heading, ...each] = after.trim().split("\n");
  assert.deepEqual([heading, each.sort()], ["The tests couldn't be run.", why], c.said());
  letEnd(home, "a");
  assert.equal(await a.ended, 0, a.said());
});
