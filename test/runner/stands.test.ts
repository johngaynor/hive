// Starts hive: none
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import type { Line, Row } from "../../herdr/mods/hive/tests.ts";
import { noteInUse } from "../../src/runner/in-use.ts";
import { OWN, dispatcherFile } from "../../src/runner/reach.ts";
import type { State, WorkerState } from "../../src/runner/reach.ts";
import { standsHere, standsIn } from "../../src/runner/stands.ts";
import { lockTests, noteTests, reportTests } from "../../src/runner/tests-report.ts";
import { noteRoutine } from "../../src/routine/routine-note.ts";
import { readLook } from "../../src/watch/file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { clonedRepo, didOf, fakeGh } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

const idle = (name: string): WorkerState => ({ name, state: "idle", why: null, since: 5, checkout: null });
const busy = (name: string): WorkerState => ({ ...idle(name), state: "busy", checkout: `/code/${name}` });
const gone = (name: string): WorkerState => ({ ...idle(name), state: "unreachable", why: "it has gone" });
const off = (name: string): WorkerState => ({ ...idle(name), state: "off", isOff: true });

/** Each row is the workers as the dispatcher has them, on a computer whose hostname is Studio.local, and how the machines stand then, each with the checkout that it runs the tests of. */
const MACHINES: [what: string, workers: WorkerState[], machines: [name: string, state: string, checkout: string | null][], name?: string][] = [
  ["none has asked yet", [], [[OWN, "idle", null]]],
  ["two others are there", [busy("mini-2"), idle(OWN), gone("mini-1")], [[OWN, "idle", null], ["mini-1", "unreachable", null], ["mini-2", "busy", "/code/mini-2"]]],
  ["another worker on this computer has its hostname and a run", [idle(OWN), busy("studio.local")], [[OWN, "busy", "/code/studio.local"]]],
  ["that one has another user in front, and both have a run", [busy(OWN), busy("you@studio")], [[OWN, "busy", `/code/${OWN}`]]],
  ["that one has gone", [idle(OWN), gone("Studio")], [[OWN, "idle", null]]],
  ["it has a name, and none has asked yet", [], [["john", "idle", null]], "john"],
  ["it has a name, and its own worker can't run the tests", [busy("a-mini"), gone(OWN)], [["john", "unreachable", null], ["a-mini", "busy", "/code/a-mini"]], "john"],
  ["it has a name, and another worker on it has a run", [idle(OWN), busy("studio.local")], [["john", "busy", "/code/studio.local"]], "john"],
  ["it and another are switched off", [off("mini"), off(OWN)], [[OWN, "off", null], ["mini", "off", null]]],
];

for (const [what, workers, machines, name = OWN] of MACHINES) {
  test(`this computer is the first machine, and only once, when ${what}`, () => {
    const stands = standsIn({ workers, waiting: ["/code/a", "/code/b"] }, "Studio.local", name);
    assert.deepEqual([stands.waiting, stands.machines.map(({ name, state, checkout }) => [name, state, checkout])], [2, machines]);
    assert.deepEqual(stands.running, workers.filter(({ state }) => state === "busy").map(({ name }) => `/code/${name}`), "each run that goes on counts, also the second one on this computer");
    assert.deepEqual(stands.queued, ["/code/a", "/code/b"]);
  });
}

/** Each row is the workers as the dispatcher has them and the checkout of each run that waits, and the checkouts that the panel gets as those whose tests run or wait. */
const TESTING: [what: string, workers: WorkerState[], waiting: string[], testing: string[]][] = [
  ["a run on another machine", [idle(OWN), busy("mini")], [], ["/code/mini"]],
  ["a run that waits", [idle(OWN)], ["/code/a"], ["/code/a"]],
  ["two runs on this computer", [busy(OWN), { ...busy(hostname()), checkout: "/code/second" }], [], ["/code/second", `/code/${OWN}`]],
  ["shards of one checkout that run and wait, before another's run that waits,", [idle(OWN), { ...busy("mini"), checkout: "/code/b" }, { ...busy("mini-2"), checkout: "/code/b" }], ["/code/b", "/code/b", "/code/a"], ["/code/a", "/code/b"]],
  ["no run", [idle(OWN), gone("mini"), off("mini-2")], [], []],
];
for (const [what, workers, waiting, testing] of TESTING) {
  test(`the panel gets the checkout of each run that goes on or waits, once and sorted, with ${what}`, async (t) => {
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers, waiting })));
    assert.deepEqual((await lineNow()).testing, testing);
  });
}

/** Names this computer, in the home folder that fakeDispatcher made. */
const nameIt = (name: string) => writeFileSync(path.join(process.env.HOME!, ".hive/name"), `${name}\n`);

test("the watch has the name of this computer when it can't run the tests, also for the panel", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [gone(OWN)], waiting: [] })));
  nameIt("john-ms-m5m");
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  assert.deepEqual((await pass(newWatch(checkout))).map(({ card, text }) => [card, text]), [["john-ms-m5m", "can't run the tests: it has gone"]]);
  assert.deepEqual(readLook(checkout)!.needs, [{ kind: "machine", name: "john-ms-m5m", text: "it has gone" }]);
});

test("the watch puts no machine that is switched off under what needs you, and the panel shows it as off", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [off(OWN), off("mini")], waiting: [] })));
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  assert.deepEqual(await pass(newWatch(checkout)), []);
  assert.deepEqual(readLook(checkout)!.needs, []);
  assert.deepEqual((await lineNow()).rows.map(({ name, state, text, more }) => [name, state, text, more]), [[OWN, "off", "off", "switched off for test runs"], ["mini", "off", "off", "switched off for test runs"]]);
});

test("the panel gets the name of this computer also when the dispatcher can't say how its machines stand", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(401).end());
  nameIt("john-ms-m5m");
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/tests.ts")]);
  assert.deepEqual(JSON.parse(stdout), { name: "john-ms-m5m", problem: "The dispatcher didn't say how its machines stand. It answered with 401." });
});

/** What has a terminal clear itself and ring, and how it shows. */
const [CONTROLS, SIGNS] = ["\x1b[2J\x07", "␛[2J␇"];
/** Prints what tests.ts does, as the panel runs it. */
const panelSays = () => promisify(execFile)(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/tests.ts")]);

test("the panel gets signs in place of the control characters in why a machine can't run the tests and in what one runs", async (t) => {
  const workers = [idle(OWN), { ...gone("mini"), why: `it has gone${CONTROLS}` }, { ...busy("mini-2"), checkout: `/code/a${CONTROLS}` }];
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers, waiting: [] })));
  const { rows } = JSON.parse((await panelSays()).stdout) as { rows: Row[] };
  assert.deepEqual(rows.slice(1).map(({ text, more }) => [text, more]), [["unreachable", `can't run the tests: it has gone${SIGNS}`], [`a${SIGNS}`, `a${SIGNS}, in /code/a${SIGNS}`]]);
});

test("the panel gets signs in place of the control characters in why the machines can't be read at all", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(CONTROLS)); // Which is no JSON.
  await assert.rejects(panelSays(), ({ code, stderr }: { code: number; stderr: string }) => {
    assert.equal(code, 1);
    const line = stderr.split("\n").find((line) => line.includes("Error: ")); // The one that tests.js shows.
    assert.ok(line?.includes("␛") && !/[\x07\x1b]/.test(stderr), JSON.stringify(stderr));
    return true;
  });
});

test("the panel gets each machine's tier from the dispatcher, and tier 1 for one that a dispatcher of an older hive gives none", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [{ ...idle(OWN), tier: 1 }, { ...busy("mini-1"), tier: 2 }, { ...off("mini-2"), tier: 3 }, idle("mini-3")], waiting: [] })));
  assert.deepEqual((await lineNow()).rows.map(({ name, tier }) => [name, tier]), [[OWN, 1], ["mini-1", 2], ["mini-2", 3], ["mini-3", 1]]);
});

/** Each row is the machines that the runs that wait are pinned to, as the dispatcher says them, the name that the user gave this computer, or null for none, and how many runs then wait for each machine. The other machine is you@mini.local. */
const PINNED_TO: [what: string, says: Partial<State>, name: string | null, waitingFor: { name: string; runs: number }[] | undefined][] = [
  ["this Mac, which has no name", { pinned: 1, pinnedTo: [OWN] }, null, [{ name: OWN, runs: 1 }]],
  ["this Mac, by that and by its own name", { pinned: 2, pinnedTo: [OWN, "Studio.local"] }, "studio", [{ name: "studio", runs: 2 }]],
  ["this Mac, by its hostname", { pinned: 1, pinnedTo: [hostname()] }, null, [{ name: OWN, runs: 1 }]],
  ["a machine whose row has a longer name", { pinned: 1, pinnedTo: ["mini"] }, null, [{ name: "you@mini.local", runs: 1 }]],
  ["a machine that has no row", { pinned: 1, pinnedTo: ["Mini-9"] }, null, [{ name: "Mini-9", runs: 1 }]],
  ["two machines, the last one first", { pinned: 3, pinnedTo: ["mini", "a-mini", "mini"] }, null, [{ name: "a-mini", runs: 1 }, { name: "you@mini.local", runs: 2 }]],
  ["a machine that a dispatcher of an older hive doesn't name", { pinned: 1 }, null, undefined],
];

for (const [what, pins, name, waitingFor] of PINNED_TO) {
  test(`the panel gets how many runs wait for each machine, by the name on its row, when they are pinned to ${what}`, async (t) => {
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [idle(OWN), busy("you@mini.local")], waiting: ["/a", "/b", "/c", "/d"], ...pins })));
    if (name !== null) nameIt(name);
    const said = JSON.parse((await panelSays()).stdout) as Line;
    assert.deepEqual([said.waiting, said.waitingFor, "waitingFor" in said], [4, waitingFor, waitingFor !== undefined]);
  });
}

/** Each row is what the dispatcher says of how it rents, and what the panel gets of the machines that are starting and leaving. */
const RENTING: [what: string, says: Partial<State>, has: Pick<Line, "starting" | "leaving">][] = [
  ["both", { renting: { rented: 5, why: null, starting: 3, leaving: 1 } }, { starting: 3, leaving: 1 }],
  ["only that some are starting", { renting: { rented: 5, why: null, starting: 2 } }, { starting: 2 }],
  ["only that some are leaving", { renting: { rented: 5, why: null, leaving: 4 } }, { leaving: 4 }],
  ["neither", { renting: { rented: 5, why: null } }, {}],
  ["nothing of how it rents, as one of an older hive,", {}, {}],
];

for (const [what, says, has] of RENTING) {
  test(`the panel gets how many rented machines are starting and leaving, each only when the dispatcher says it, from one that says ${what}`, async (t) => {
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [idle(OWN)], waiting: [], ...says })));
    const said = JSON.parse((await panelSays()).stdout) as Line;
    assert.deepEqual(Object.fromEntries(Object.entries(said).filter(([key]) => ["starting", "leaving"].includes(key))), has);
  });
}

const CONNECTED = { ...idle("mini"), isConnected: true, rented: { price: 0.17, since: 7, cost: 0.12345 } };
const LEFT = { ...gone("you@mini"), isConnected: false };
/** Each row is a machine as the dispatcher has it, the prices in hive's file, or null when that can't be read, what its row then says of what it costs, or undefined for a machine of your own, and whether it is rented and connected, or undefined when the dispatcher is of an older hive, which doesn't say what the rented ones cost. */
const RENTED: [what: string, worker: WorkerState, prices: string | null, rented: Row["rented"], isRented: boolean | undefined][] = [
  ["a connected machine with a price", CONNECTED, "0.17 mini\n", { price: 0.17, since: 7, cost: 0.12 }, true],
  ["a lost machine with a price", LEFT, "0.357 mini\n", { price: 0.357, since: null, cost: null }, false],
  ["a machine with no price", idle("mini"), "0.17 mini-2\n", undefined, false],
  ["a connected machine with a price, while the prices can't be read", CONNECTED, null, { price: 0.17, since: 7, cost: 0.12 }, true],
  ["a lost machine, while the prices can't be read", LEFT, null, undefined, false],
  ["a machine with a price, by a dispatcher of an older hive,", idle("mini"), "0.17 mini\n", { price: 0.17, since: null, cost: null }, undefined],
];

for (const [what, worker, prices, rented, isRented] of RENTED) {
  test(`the row of ${what} ${rented === undefined ? "doesn't have it as rented" : `has it as rented for $${rented.price} an hour`}${prices === null ? "" : ", and this computer's doesn't, though the file has a price for its name"}`, async (t) => {
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [idle(OWN), worker], waiting: [], ...(isRented === undefined ? {} : { rentedCost: { today: 1, week: 2 } }) })));
    nameIt("john-ms-m5m");
    if (prices === null) mkdirSync(dispatcherFile("prices")); // Which no one can read as a file.
    else writeFileSync(dispatcherFile("prices"), `1 john-ms-m5m\n${prices}`);
    const [own, its] = (await lineNow()).rows;
    assert.deepEqual([its!.name, its!.rented, "rented" in its!], [worker.name, rented, rented !== undefined]);
    assert.deepEqual([own!.name, "rented" in own!], ["john-ms-m5m", false]);
    assert.deepEqual([own!, its!].map((row) => ("isRented" in row ? row.isRented : "not said")), isRented === undefined ? ["not said", "not said"] : [false, isRented]);
  });
}

/** Each row is what the dispatcher says of the areas, the shard and the number of a busy machine's run, which one of an older hive doesn't, and what hovering its row says then. The row has what the dispatcher says of the three, and nothing of what it doesn't. */
const OF_RUN: [what: string, says: Pick<WorkerState, "areas" | "shard" | "run">, more: string][] = [
  ["a shard", { areas: [], shard: "2/4", run: 12 }, "mini, shard 2 of 4 of all the tests, in /code/mini"],
  ["a shard of some areas", { areas: ["runner", "card"], shard: "2/4", run: 13 }, "mini, shard 2 of 4 of the areas runner card, in /code/mini"],
  ["a run of some areas", { areas: ["tests", "herdr", "card", "watch"], shard: "", run: 14 }, "mini, the areas tests herdr card watch, in /code/mini"],
  ["a run of all the tests as one", { areas: [], shard: "", run: 15 }, "mini, all the tests, in /code/mini"],
  ["a run that a dispatcher of an older hive has, which doesn't say its number,", { areas: [], shard: "2/4" }, "mini, shard 2 of 4 of all the tests, in /code/mini"],
  ["a run that a dispatcher of a still older hive has, which says nothing of it,", {}, "mini, in /code/mini"],
];

for (const [what, says, more] of OF_RUN) {
  test(`hovering the row of ${what} says ${JSON.stringify(more)}, and the row has ${"run" in says ? `the number ${says.run}` : "no number"}`, async (t) => {
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [idle(OWN), { ...busy("mini"), ...says }], waiting: [] })));
    const row = (await lineNow()).rows.find(({ name }) => name === "mini")!;
    const has = Object.fromEntries(Object.entries(row).filter(([key]) => ["areas", "shard", "run"].includes(key)));
    assert.deepEqual([row.more, has], [more, says]);
  });
}

/** Each row is how what listens on the dispatcher's port answers, or null when it doesn't, and what is said then. */
const ANSWERS: [what: string, answer: { status: number } | null, says: RegExp][] = [
  ["is of an older hive", { status: 404 }, /^The dispatcher is of an older hive, so it can't say which machines run the tests\. Stop it, then start it again\.$/],
  ["refuses the token", { status: 401 }, /^The dispatcher didn't say how its machines stand\. It answered with 401\.$/],
  ["gives no answer", null, /^The dispatcher gave no answer in 0\.5 seconds\.$/],
];

for (const [what, answer, says] of ANSWERS) {
  test(`a dispatcher that ${what} is told of, and the watch goes on`, async (t) => {
    await fakeDispatcher(t, (to) => answer !== null && to.writeHead(answer.status).end());
    // Only the case that waits for the limit has a short one. The fake runs in this process, so a stall of it could use up a short limit before the answer comes.
    await assert.rejects(standsHere(answer === null ? 500 : undefined), (error: Error) => says.test(error.message));
    if (answer === null) return; // The watch would wait for 5 seconds.
    fakeGh(t);
    const stands = await pass(newWatch(clonedRepo(t).checkout));
    assert.deepEqual(stands.map(({ card, needsYou }) => [card, needsYou]), [["hive dispatcher", true]]);
    assert.match(stands[0]!.text, says);
  });
}

test("the Services tile isn't told that a machine can run the tests again when the dispatcher that had lost it has stopped, since no one knows", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [idle(OWN), gone("mini")], waiting: [] })));
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  const watch = newWatch(checkout);
  const says = async () => (await pass(watch)).map(({ card, text }) => [card, text]);
  assert.deepEqual(await says(), [["mini", "can't run the tests: it has gone"]]);
  rmSync(dispatcherFile("port"));
  assert.deepEqual(await says(), []);
  assert.deepEqual(didOf(checkout), ["mini: Can't run the tests"]);
});

/** Each is whose run the only busy worker has, with what is noted in the checkout for that. */
const ROUTINE = (checkout: string) => noteRoutine(checkout, { name: "flaky-tests", kept: checkout });
const BY_HAND = () => {};
/** The last run of a card that passed had 8 tests. */
const AFTER_ONE = (checkout: string) => writeFileSync(path.join(checkout, ".git/hive-log.jsonl"), `${JSON.stringify({ time: new Date().toISOString(), card: "a-card", step: "build/tests", event: "passed", tests: 8 })}\n`);
const OF_AREAS = (checkout: string, t: TestContext) => {
  AFTER_ONE(checkout);
  t.after(lockTests(checkout)!);
  noteTests(checkout, "running the tests on mini", ["one"]);
};

/** The count that is kept in the checkout, as the panel has it. */
const KEPT = { ended: 3, failed: 1, all: 9 };

/** Each row is whose run the only busy worker has, its name, what the dispatcher says of its tests, which one of an older hive doesn't, the count that its row has, and whether the total of that is an estimate. */
const COUNTED: [whose: string, set: (checkout: string, t: TestContext) => void, worker: string, says: WorkerState["tests"], has: Row["tests"], about: boolean][] = [
  ["a routine's run on the dispatcher's own worker", ROUTINE, OWN, undefined, KEPT, false],
  ["a routine's run on another worker of this computer", ROUTINE, hostname(), undefined, null, false], // The one in the checkout may be another run's.
  ["a run by hand on another worker of this computer", BY_HAND, hostname(), undefined, KEPT, false],
  ["a run by hand on another computer", BY_HAND, "mini", undefined, KEPT, false],
  ["a routine's run on the dispatcher's own worker", ROUTINE, OWN, { ended: 5, failed: 2, total: 7 }, { ended: 5, failed: 2, all: 7 }, false],
  ["a routine's run on another computer", ROUTINE, "mini", { ended: 5, failed: 2, total: 7 }, { ended: 5, failed: 2, all: 7 }, false],
  ["a run by hand on another computer", BY_HAND, "mini", { ended: 5, failed: 2, total: 7 }, { ended: 5, failed: 2, all: 7 }, false],
  ["a run that reports no total, after one of a card that passed", AFTER_ONE, "mini", { ended: 5, failed: 2, total: null }, { ended: 5, failed: 2, all: 8 }, true],
  ["a run of some areas that reports no total, after one of a card that passed", OF_AREAS, "mini", { ended: 5, failed: 2, total: null }, { ended: 5, failed: 2, all: null }, false],
];

for (const [whose, set, worker, says, has, about] of COUNTED) {
  test(`the row of ${whose} has its checkout and ${has === null ? "no count" : has === KEPT ? "the count in the checkout" : "the dispatcher's count"}${about ? ", with a total that it says is an estimate," : ""} when the dispatcher gives ${says === undefined ? "none" : "one"}`, async (t) => {
    const { checkout } = clonedRepo(t);
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [{ ...busy(worker), checkout, tests: says }], waiting: [] })));
    set(checkout, t);
    reportTests(checkout, { passed: 2, failed: 1, total: 9 });
    const { rows } = await lineNow();
    const row = rows.find(({ state }) => state === "busy")!;
    assert.deepEqual(row.tests, has);
    assert.deepEqual([row.checkout, "about" in row ? row.about : "not said"], [checkout, about ? true : "not said"]);
  });
}

test("while the dispatcher's own worker is idle, this computer's row is busy with the tests of a routine that began before the dispatcher did and run here, with no number", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [idle(OWN)], waiting: [] })));
  const { checkout } = clonedRepo(t);
  const shows = async () => (await lineNow()).rows.map(({ name, state, more, since }) => [name, state, more, since === 5]);
  const free = noteInUse(checkout)!;
  assert.deepEqual(await shows(), [[OWN, "busy", `${path.basename(checkout)}, in ${checkout}`, false]]);
  assert.ok(!("run" in (await lineNow()).rows[0]!), "the dispatcher can't cancel it");
  assert.deepEqual((await lineNow()).testing, [checkout], "though the dispatcher doesn't say it");
  nameIt("john-ms-m5m");
  assert.deepEqual(await shows(), [["john-ms-m5m", "busy", `${path.basename(checkout)}, in ${checkout}`, false]]);
  rmSync(path.join(process.env.HOME!, ".hive/name"));
  free();
  assert.deepEqual(await shows(), [[OWN, "idle", null, true]]);
  assert.deepEqual((await lineNow()).testing, []);
});
