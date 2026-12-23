// Starts hive: dispatcher, worker, test
// Runs of a test area that the repo's hive.yaml pins to one machine: they go only
// to that one, and fail when it can't take them.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { standsHere } from "../../src/runner/stands.ts";
import { AGAIN, LOST, NAMED, PINNED_AREA, WAITS, cardAt, dispatchHere, dispatcherIn, hasBegun, hiveTest, letEnd, otherComputer, ownHome, pinnedRepo, pinsTo, portOf, runsOn, startTest, startWorker, statuses, test, tokenOf, until } from "../dispatching.ts";
import type { Computer, Dispatching } from "../dispatching.ts";
import { BACK, FAILS, REASON, put, ranOn, stop, untilAsked } from "./dispatcher-shared.ts";

/** Starts a dispatcher whose files `off`, `held` and `tiers` have what `files` says from the start. */
async function dispatcherWith(t: TestContext, just: string, files: Record<string, string> = {}): Promise<Dispatching> {
  const home = ownHome(t, just);
  const folder = path.join(home, ".hive/dispatcher");
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(folder, name), text);
  return dispatcherIn(home);
}

/** Has a worker of that name on another computer join the dispatcher, and waits until it takes runs. */
async function joins(t: TestContext, { home, said }: Pick<Dispatching, "home" | "said">, name: string): Promise<Computer> {
  const computer = otherComputer(t, tokenOf(home));
  startWorker(computer, portOf(home), name);
  await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
  return computer;
}

const startPinned = (t: TestContext, machine: string, name: string) => ({ name, ...startTest(t, pinnedRepo(t, machine, name).checkout, PINNED_AREA) });

test("a run of an area that is pinned to this Mac goes only there, though a machine of a lower tier is free, waits while this Mac has a run, and does so too once the dispatcher has started again", async (t) => {
  const first = await dispatcherWith(t, NAMED, { tiers: "2 this Mac\n" });
  const { home } = first;
  await until("this Mac takes runs", () => first.said().includes("this Mac: takes runs.\n"));
  const mini = await joins(t, first, "mini");
  const a = startPinned(t, "this Mac", "a");
  await until("a runs on this Mac", () => hasBegun(home, "a"));
  assert.ok(a.said().startsWith(pinsTo("this Mac")), a.said());
  const b = startPinned(t, "this Mac", "b");
  await until("b waits", () => b.said() === `${pinsTo("this Mac")}${WAITS}`);
  await untilAsked();
  assert.equal((await standsHere())!.machines.find(({ name }) => name === "mini")?.state, "idle");
  assert.deepEqual([hasBegun(home, "b"), statuses(home)], [false, ["running", "waiting"]]);

  const port = portOf(home);
  await stop(first);
  await until("both wait for the dispatcher", () => [a, b].every(({ said }) => said().endsWith(LOST)));
  rmSync(path.join(home, "a"));
  const again = await dispatcherIn(home, port);
  await until("both are back, and mini is free", async () => [a, b].every(({ said }) => said().includes(AGAIN)) && again.said().includes("mini: takes runs.\n"));
  await until("one of them runs on this Mac", () => ["a", "b"].some((name) => hasBegun(home, name)));
  await untilAsked();
  assert.deepEqual(statuses(home).sort(), ["running", "waiting"]);
  for (const { name } of [a, b]) letEnd(home, name);
  for (const { ended, said } of [a, b]) assert.equal(await ended, 0, said());
  assert.deepEqual(["a", "b"].map((name) => hasBegun(mini.home, name)), [false, false]);
});

test("a run of an area that is pinned to mini goes to the worker you@mini.local, though this Mac is free and in a lower tier", async (t) => {
  const dispatcher = await dispatcherWith(t, "true", { tiers: "2 you@mini.local\n" });
  await until("this Mac takes runs", () => dispatcher.said().includes("this Mac: takes runs.\n"));
  await joins(t, dispatcher, "you@mini.local");
  const { status, stderr } = hiveTest(pinnedRepo(t, "mini").checkout, PINNED_AREA);
  assert.deepEqual([status, stderr.replace(WAITS, "")], [0, `${pinsTo("mini")}${runsOn("you@mini.local")}`]);
});

/** Each row is why mini can't take the run that is pinned to it, the dispatcher's files that make it so, what makes it so on mini, or null when its worker isn't there, what the dispatcher says of mini before the run comes, and what hive test says of it last, or before that when mini couldn't start the run. */
const CANT: [why: string, files: Record<string, string>, set: ((mini: Computer) => void) | null, before: string, says: RegExp][] = [
  ["is switched off", { off: "mini\n" }, () => {}, "mini: takes runs.\n", /^The tests couldn't be run\.\nmini: it is switched off\. hive machine on mini switches it on\.\n$/],
  ["is switched off, and isn't connected", { off: "mini\n" }, null, "", /^The tests couldn't be run\.\nmini: it is switched off\. hive machine on mini switches it on\.\n$/],
  ["is held", { held: "mini\n" }, () => {}, "mini: can't run the tests: ", new RegExp(`^The tests couldn't be run\\.\\nmini: ${REASON}\\. Once it is put right, run hive machine on mini\\.\\n$`)],
  ["can't run tests", {}, ({ env, home, put }) => (put("no-just", "exit 1"), (env.SHELL = path.join(home, "bin/no-just"))), "mini: can't run the tests: just isn't installed", /^The tests couldn't be run\.\nmini: just isn't installed.*\n$/],
  ["couldn't start it", {}, ({ home }) => put(home, "hive-tests"), "mini: takes runs.\n", /^Running the tests on mini\.\nmkdir: .*\nmini: couldn't make a folder in .*\nThe tests couldn't be run\.\n$/], // A file where its folder goes.
];

for (const [why, files, set, before, says] of CANT) {
  test(`a run that is pinned to a machine that ${why} fails at once with why, though this Mac is free`, async (t) => {
    const { home, said } = await dispatcherWith(t, 'touch "$HOME/began"', files);
    await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
    if (set !== null) {
      const mini = otherComputer(t, tokenOf(home));
      set(mini);
      startWorker(mini, portOf(home), "mini");
      await until("mini is there", () => said().includes(before));
    }
    const { checkout } = pinnedRepo(t, "mini");
    const handedIn = Date.now();
    const { status, stdout, stderr } = hiveTest(checkout, PINNED_AREA);
    assert.ok(Date.now() - handedIn < 20_000, "it doesn't wait for the lease of 30 seconds");
    assert.ok(stderr.startsWith(pinsTo("mini")), stderr);
    assert.match(stderr.slice(pinsTo("mini").length).replace(WAITS, ""), says);
    assert.deepEqual([status, stdout, existsSync(path.join(home, "began"))], [1, "", false]);
  });
}

test("a pinned run that fails before any test starts, on a machine that hasn't shown that it can run tests, doesn't go back for another", async (t) => {
  const { home, said } = await dispatcherWith(t, 'touch "$HOME/began"');
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", FAILS);
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  const { status, stderr } = hiveTest(pinnedRepo(t, "mini").checkout, PINNED_AREA);
  assert.deepEqual([status, stderr.includes(BACK), ranOn(mini.home), existsSync(path.join(home, "began"))], [7, false, ["pinned"], false], stderr);
});

/** How long a machine has to come back in these tests, in milliseconds. */
const LEASE = 8000;

/** Runs the dispatcher in this process with that lease, whose own worker never asks for work, since it looks for just in a shell that doesn't end before the test does. */
async function withoutOwn(t: TestContext): Promise<{ home: string; said: () => string }> {
  const home = ownHome(t, NAMED);
  writeFileSync(process.env.SHELL!, `#!/bin/sh\nwhile [ -d "${home}" ]; do sleep 0.05; done\nexit 1\n`);
  const { said } = await dispatchHere(t, { lease: LEASE });
  return { home, said };
}

for (const machine of ["mini-1", "this Mac"]) {
  test(`a run that is pinned to ${machine}, which isn't connected, waits until the lease has gone by since the dispatcher started, and then fails, and the next one fails at once`, async (t) => {
    const began = Date.now();
    await withoutOwn(t);
    const fails = `The tests couldn't be run.\n${machine}: no machine by that name is connected, and the repo's hive.yaml pins ${PINNED_AREA} to it.\n`;
    const [a, b] = ["a", "b"].map((name) => pinnedRepo(t, machine, name).checkout) as [string, string];
    const first = startTest(t, a, PINNED_AREA);
    assert.equal(await first.ended, 1);
    assert.equal(first.said().replace(WAITS, ""), `${pinsTo(machine)}${fails}`);
    assert.ok(Date.now() - began >= LEASE, "not before the lease is over");
    const second = startTest(t, b, PINNED_AREA);
    assert.equal(await second.ended, 1);
    assert.equal(second.said(), `${pinsTo(machine)}${fails}`);
  });
}

test("a run that waits for the machine that it is pinned to fails once that is switched off, also while the dispatcher's own worker isn't there", async (t) => {
  const { home, said } = await withoutOwn(t);
  const mini = otherComputer(t, tokenOf(home));
  mini.put("login", 'exec sh -c "$2"');
  mini.env.SHELL = path.join(mini.home, "bin/login");
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  const a = startPinned(t, "mini", "a");
  await until("a runs on mini", () => hasBegun(mini.home, "a"));
  const b = startPinned(t, "mini", "b");
  await until("b waits", () => b.said().endsWith(WAITS));
  writeFileSync(path.join(home, ".hive/dispatcher/off"), "mini\n");
  assert.equal(await b.ended, 1);
  assert.equal(b.said(), `${pinsTo("mini")}${WAITS}The tests couldn't be run.\nmini: it is switched off. hive machine on mini switches it on.\n`);
  letEnd(mini.home, "a");
  assert.equal(await a.ended, 0, a.said());
});

test("a run of all the tests goes in shards on the free machines while a pinned run waits for its own, which still counts as one that waits", async (t) => {
  const dispatcher = await dispatcherWith(t, NAMED);
  const { home, said } = dispatcher;
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  const [mini, studio] = [await joins(t, dispatcher, "mini"), await joins(t, dispatcher, "studio")];
  const a = startPinned(t, "mini", "a");
  await until("a runs on mini", () => hasBegun(mini.home, "a"));
  const b = startPinned(t, "mini", "b");
  await until("b waits", () => b.said().endsWith(WAITS));
  assert.equal((await standsHere())!.waiting, 1);
  const c = startTest(t, cardAt(t, "c", 3).folder);
  await until("both of the free machines have a shard", () => [home, studio.home].every((one) => hasBegun(one, "c")));
  assert.match(c.said(), /^The tests run as 2 shards, one for each machine that is free, /);
  for (const one of [home, studio.home]) letEnd(one, "c");
  assert.equal(await c.ended, 0, c.said());
  for (const { name } of [a, b]) letEnd(mini.home, name);
  for (const { ended, said } of [a, b]) assert.equal(await ended, 0, said());
});
