// Starts hive: rent level
// The level at which the dispatcher rents machines at AWS by itself: what hive
// rent level says of it, how many machines the dispatcher rents at each level, and
// what it decides from how the runs and machines stand. The other
// rent-level-*.test.ts files have the rest, and rent-level-shared.ts has the
// dispatcher that they run.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { USAGE } from "../../src/cli/usage.ts";
import { LEVELS } from "../../src/runner/figures.ts";
import { levelNow, setLevel } from "../../src/runner/level.ts";
import { momentOf } from "../../src/runner/prices.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { count } from "../../src/runner/runs.ts";
import { decide } from "../../src/runner/scaler.ts";
import type { Decision, Machine, RunFact, WorkerFact } from "../../src/runner/scaler.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { CLI, LIMIT, ownHome, test, until } from "../dispatching.ts";
import { fakeAws } from "../fake-aws.ts";
import type { AwsAnswer } from "../fake-aws.ts";
import { setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, allEnded, busyMini, cantReach, drawn, isFree, names, sceneOf, sorted } from "./rent-level-shared.ts";
import type { HandedIn, Working } from "./rent-level-shared.ts";

/** Each row is a level, or null when none was set, how many runs wait, how many machines are rented for them, how long each has no run before it is given back, and how long the runs wait before the machines are rented. */
const AT_LEVELS: [level: string | null, waiting: number, rents: number, idle: number, wait: number][] = [
  ["low", 7, 5, MINUTE, 10 * MINUTE],
  ["moderate", 10, 8, MINUTE, LOOK],
  ["aggressive", 32, 32, MINUTE, LOOK], // The cap counts the spare too.
  ["off", 7, 0, 0, LOOK],
  [null, 7, 0, 0, LOOK],
];

for (const [level, waiting, rents, idle, wait] of AT_LEVELS) {
  test(`${level === null ? "with no level set" : `at ${level}`}, the dispatcher rents ${rents} machines for ${waiting} runs that wait${rents === 0 ? ", and calls no aws" : `, and gives each back once it has had no run for ${count(idle / MINUTE, "minute")}`}`, async (t) => {
    const scene = await sceneOf(t, level);
    const { cloud, here, look, works, handsIn } = scene;
    const mini = await busyMini(scene);
    const runs: HandedIn[] = [];
    for (let i = 0; i < waiting; i++) runs.push(await handsIn(`run-${i}`));
    if (rents === 0) {
      await look();
      assert.equal(cloud.calls(), 0);
      return;
    }
    await look(wait);
    assert.deepEqual(cloud.launched(), drawn(rents));
    await look();
    await look();
    assert.deepEqual(cloud.launched(), drawn(rents));
    assert.deepEqual((await standsHere())!.renting, { rented: rents, why: null, starting: rents });

    const machines: Working[] = [];
    for (const name of drawn(rents)) machines.push(await works(`ubuntu@${name}`));
    await until("each machine has a run", () => machines.every(({ has }) => has() !== null));
    for (const one of [mini, ...machines]) one.passAll();
    await allEnded(runs);
    for (const name of drawn(rents)) await until(`${name} has no run`, isFree(`ubuntu@${name}`));
    assert.deepEqual(await look(idle - LOOK), []);
    assert.deepEqual(sorted(await look()), sorted(drawn(rents)));
    await until("each machine is terminated", () => cloud.terminated().length >= rents);
    assert.deepEqual(sorted(cloud.terminated()), sorted(drawn(rents)));
    for (const one of machines) await one.leave();
    await until("each machine is given back", () => drawn(rents).every((name) => here.said().includes(`Gave ${name} back.\n`)));
    assert.deepEqual((await standsHere())!.renting, { rented: 0, why: null });
    assert.equal(cloud.launched().length, rents);
  });
}

/** Each row is the levels that are set, each with the minute at which it is and the time that it is set for, if any, and then which level holds at some minutes. */
const IN_TURN: [what: string, sets: [minute: number, level: string, time?: string][], holds: [minute: number, level: string][]][] = [
  ["a level for a while over none", [[0, "low", "30m"]], [[0, "low"], [29.99, "low"], [30, "off"]]],
  ["a level without a time over one for a while", [[0, "low", "2h"], [10, "moderate"]], [[10, "moderate"], [120, "moderate"], [9_999, "moderate"]]],
  ["a level for a shorter while over one for a longer while", [[0, "moderate", "2h"], [10, "low", "30m"]], [[10, "low"], [39.99, "low"], [40, "moderate"], [119.99, "moderate"], [120, "off"]]],
  ["a level for a longer while over one for a shorter while", [[0, "moderate"], [0, "low", "30m"], [10, "off", "2h"]], [[10, "off"], [30, "off"], [129.99, "off"], [130, "moderate"]]],
];

for (const [what, sets, holds] of IN_TURN) {
  test(`${what} holds for its time, and then the one before does`, async (t) => {
    ownHome(t, "exit 0");
    const start = Date.now();
    t.mock.timers.enable({ apis: ["Date"], now: start });
    for (const [minute, level, time] of sets) {
      t.mock.timers.setTime(start + minute * MINUTE);
      await setLevel(level, time);
    }
    const held = holds.map(([minute]) => {
      t.mock.timers.setTime(start + minute * MINUTE);
      return [minute, levelNow()];
    });
    assert.deepEqual(held, holds);
  });
}

const NOW = 1_000 * MINUTE;
/** A run that waits, which counts as one by itself unless `more` says otherwise. */
const run = (more: Partial<RunFact> = {}): RunFact => ({ of: "a", countsAs: more.of ?? "a", isTaken: false, isWanted: true, hasFree: false, hasBusy: false, isRuledOut: () => false, ...more });
/** That the run may not go to rent-1. */
const NOT_THERE = { isRuledOut: (name: string) => name === "ubuntu@rent-1" };
const worker = (stands: WorkerFact["stands"], minutes: number): WorkerFact => ({ name: "ubuntu@rent-1", stands, since: NOW - minutes * MINUTE });
const machine = (minutes: number, isLeaving = false): Machine => ({ name: "rent-1", since: NOW - minutes * MINUTE, isLeaving });

/** What is decided, without for how many runs, which scaler-log.test.ts checks by the lines that the dispatcher keeps. */
function decided(...facts: Parameters<typeof decide>): Omit<Decision, "left"> {
  const { rent, idle, silent } = decide(...facts);
  return { rent, idle, silent };
}

/** The figures of every level once that level has so many spares, or undefined for the defaults when none are set. */
const withSpares = (level: keyof typeof LEVELS, spares?: number) => (spares === undefined ? undefined : { ...LEVELS, [level]: { ...LEVELS[level], spares } });

/** Each row is a run that waits, the one machine that is rented, how its worker stands, or null when none is connected, whether it gets no runs once it is, and what to do at low, or at the level that the row then has. It ends with how many spares that level has, when that is set. */
const DECIDES: [what: string, run: RunFact, machine: Machine | null, worker: WorkerFact | null, getsNone: boolean, does: Partial<Decision>, level?: "low" | "off" | "aggressive" | "max", set?: number][] = [
  ["rents for a run whose hive test is connected", run(), null, null, false, { rent: 1 }],
  ["rents none for a run whose hive test isn't connected", run({ isWanted: false }), null, null, false, {}],
  ["rents none for a run that a free machine with no price can take", run({ hasFree: true }), null, null, false, {}],
  ["rents beside a machine that is switched off or held", run(), machine(60), worker("unable", 0.5), false, { rent: 1 }],
  ["rents beside a machine that isn't connected yet and is switched off or held", run(), machine(1), null, true, { rent: 1 }],
  ["rents none beside a machine that is free", run(), machine(60), worker("free", 0.5), false, {}],
  ["rents none beside a machine that is still to ask for a run", run(), machine(60), worker("starting", 0), false, {}],
  ["rents beside a free machine that the run may not go to", run(NOT_THERE), machine(60), worker("free", 0.5), false, { rent: 1 }],
  ["rents beside a machine that is on its way and that the run may not go to", run(NOT_THERE), machine(1), null, false, { rent: 1 }],
  ["rents beside a machine that is being given back", run(), machine(60, true), worker("free", 9), false, { rent: 1 }],
  ["gives back a machine that is switched off or held once it is idle, and rents another", run(), machine(60), worker("unable", 1), false, { rent: 1, idle: ["rent-1"] }],
  ["gives back no machine that is still to ask for a run at off, though none waits", run({ isWanted: false }), machine(60), worker("starting", 0), false, {}, "off"],
  ["keeps a machine that hasn't asked for a run after a minute at off while one waits that it could take", run(), machine(60), worker("starting", 1), false, {}, "off"],
  ["gives back a machine that never asked for a run at off after a minute while none waits", run({ isWanted: false }), machine(60), worker("starting", 1), false, { idle: ["rent-1"] }, "off"],
  ["gives back a free machine at off while the one run that waits may not go to it", run(NOT_THERE), machine(60), worker("free", 0), false, { idle: ["rent-1"] }, "off"],
  ["rents another machine beside one that hasn't asked for a run for a minute, and keeps that one", run(), machine(60), worker("starting", 1), false, { rent: 1 }],
  ["rents beside a machine that says it can't run tests", run(), machine(60), worker("failing", 0), false, { rent: 1 }],
  ["keeps a machine that has just said that it can't run tests at off while a run waits", run(), machine(60), worker("failing", 0), false, {}, "off"],
  ["gives back a machine that said a minute ago that it can't run tests at off", run(), machine(60), worker("failing", 1), false, { idle: ["rent-1"] }, "off"],
  ["gives back a machine that has just said that it can't run tests at off while no run waits", run({ isWanted: false }), machine(60), worker("failing", 0), false, { idle: ["rent-1"] }, "off"],
  ["gives back a machine that is switched off or held at off at once, though a run waits", run(), machine(60), worker("unable", 0), false, { idle: ["rent-1"] }, "off"],
  ["gives back no machine that isn't connected yet at off", run(), machine(9), null, false, {}, "off"],
  ["rents for a run that waits, and a spare", run(), null, null, false, { rent: 2 }, "aggressive"],
  ["rents a spare beside a free machine that the run may go to", run(), machine(60), worker("free", 1), false, { rent: 1 }, "aggressive"],
  ["rents one machine beside a free one that the run may not go to, which is the spare then", run(NOT_THERE), machine(60), worker("free", 60), false, { rent: 1 }, "aggressive"],
  ["keeps a machine that is still to ask for a run as the spare too", run(NOT_THERE), machine(60), worker("starting", 60), false, { rent: 1 }, "aggressive"],
  ["rents a spare beside a machine that has the one run", run({ isTaken: true }), machine(60), worker("busy", 1), false, { rent: 1 }, "aggressive"],
  ["rents a run's machine and a spare beside a machine that is switched off or held, and gives that one back once it is idle", run(), machine(60), worker("unable", 1), false, { rent: 2, idle: ["rent-1"] }, "aggressive"],
  ["rents no spare while no run waits and no machine has one", run({ isWanted: false }), null, null, false, {}, "aggressive"],
  ["gives back the machine that was the spare once it is idle and nothing is in use", run({ isWanted: false }), machine(60), worker("free", 1), false, { idle: ["rent-1"] }, "aggressive"],
  ["rents for a run that no busy machine could take, and all of its spares", run(), null, null, false, { rent: 3 }, "low", 2],
  ["rents for a run that the free machine may not take, and the spares that are missing beside that one", run(NOT_THERE), machine(60), worker("free", 60), false, { rent: 3 }, "aggressive", 3],
  ["rents only up to its most of 5 for a run and its spares, beside a machine that is switched off or held", run(), machine(60), worker("unable", 0.5), false, { rent: 4 }, "low", 4],
  ["keeps a machine that is switched off or held, and rents up to 32 with it", run({ isWanted: false }), machine(600), worker("unable", 600), false, { rent: 31 }, "max"],
  ["gives back a machine that never connected", run({ isWanted: false }), machine(10), null, false, { rent: 31, silent: ["rent-1"] }, "max"],
];

for (const [what, one, its, stands, getsNone, does, level = "low", set] of DECIDES) {
  test(`the level ${level} ${what}${set === undefined ? "" : `, with ${count(set, "spare")} set`}`, async () => {
    const facts = { runs: [one], workers: stands === null ? [] : [stands], getsNone: () => getsNone };
    assert.deepEqual(decided(level, facts, its === null ? [] : [its], NOW, 0, new Map(), new Map(), withSpares(level, set)), { rent: 0, idle: [], silent: [], ...does });
  });
}

/** Each row is the level, for how many seconds the one machine that is rented has had no run, how many seconds ago the rented machines were last in use, and whether it is given back, while no run waits. The row ends with the idle time in minutes that is set at the level, or with nothing when none is. */
const IDLES: [what: string, level: "low" | "moderate" | "aggressive" | "max" | "off", idle: number, used: number, isGivenBack: boolean, set?: number][] = [
  ["keeps a machine that has had no run for 59 seconds", "moderate", 59, 59, false],
  ["gives back a machine that has had no run for a minute", "moderate", 60, 60, true],
  ["keeps a machine that has had no run for 59 seconds", "aggressive", 59, 59, false],
  ["gives back a machine that has had no run for a minute", "aggressive", 60, 60, true],
  ["keeps the spare, idle for an hour, 59 seconds after the rented machines were last in use", "aggressive", 3600, 59, false],
  ["gives back the spare, idle for an hour, a minute after the rented machines were last in use", "aggressive", 3600, 60, true],
  ...(["low", "moderate", "aggressive"] as const).flatMap((level): typeof IDLES => [
    ["keeps a machine that has had no run for 4 minutes 59 seconds", level, 299, 299, false, 5],
    ["gives back a machine that has had no run for 5 minutes", level, 300, 300, true, 5],
  ]),
  ["keeps the spare, idle for an hour, 4 minutes 59 seconds after the rented machines were last in use", "aggressive", 3600, 299, false, 5],
  ["gives back the spare, idle for an hour, 5 minutes after the rented machines were last in use", "aggressive", 3600, 300, true, 5],
  ["keeps a machine that has had no run for an hour", "max", 3600, 3600, false],
  ["gives back a machine that has just had its run end", "off", 0, 0, true],
];

for (const [what, level, idle, used, isGivenBack, set] of IDLES) {
  test(`the level ${level} ${what}${set === undefined ? "" : `, with ${set} minutes set`}`, async () => {
    const facts = { runs: [], workers: [{ ...worker("free", 0), since: NOW - idle * 1000 }], getsNone: () => false };
    const figures = set === undefined ? undefined : { ...LEVELS, [level]: { ...LEVELS[level], idle: set * MINUTE } };
    const given = decided(level, facts, [machine(120)], NOW, NOW - used * 1000, new Map(), new Map(), figures);
    assert.deepEqual(given, { rent: level === "max" ? 31 : 0, idle: isGivenBack ? ["rent-1"] : [], silent: [] });
  });
}

/** That a busy machine could take the run. */
const BUSY = { hasBusy: true };

/** So many shards of one run, which was handed in that many seconds ago. */
const shards = (count: number, seconds: number, more: Partial<RunFact> = {}) => Array.from({ length: count }, (_, i) => run({ of: `shard ${i + 1}`, countsAs: "split", handedIn: NOW - seconds * 1000, ...more }));

/** Each row is the runs that wait, for how many seconds each has, which doesn't count for a shard, how the worker of the one machine that is rented stands, or null when none is, the level, and how many machines are rented. None is given back. The row ends with for how many minutes a run waits at the level, when that is set. */
const WAITS: [what: string, runs: RunFact[], seconds: number, worker: WorkerFact | null, level: "low" | "moderate" | "aggressive", rent: number, set?: number][] = [
  ["rents none for a run that has waited 9 minutes 59 seconds and that a busy machine could take", [run(BUSY)], 599, null, "low", 0],
  ["rents for a run that has waited 10 minutes and that a busy machine could take", [run(BUSY)], 600, null, "low", 1],
  ["rents none for 5 runs that have just begun to wait and that a busy machine could take", ["a", "b", "c", "d", "e"].map((of) => run({ of, ...BUSY })), 0, null, "low", 0],
  ["rents at once for a run while no machine is connected", [run()], 0, null, "low", 1],
  ["rents at once for a run that may not go to the busy machine", [run(NOT_THERE)], 0, worker("busy", 1), "low", 1],
  ["rents none for a run that has waited 4 minutes 59 seconds and that a busy machine could take", [run(BUSY)], 299, null, "moderate", 0],
  ["rents for a run that has waited 5 minutes and that a busy machine could take", [run(BUSY)], 300, null, "moderate", 1],
  ["rents at once for 5 runs that a busy machine could take", ["a", "b", "c", "d", "e"].map((of) => run({ of, ...BUSY })), 0, null, "moderate", 5],
  ["rents none for 8 shards of a run that was handed in 4 minutes 59 seconds ago and that a busy machine could take", shards(8, 299, BUSY), 0, null, "moderate", 0],
  ["rents for each of 8 shards of a run that was handed in 5 minutes ago and that a busy machine could take", shards(8, 300, BUSY), 0, null, "moderate", 8],
  ["rents at once for 5 runs, one of them in 2 shards, that a busy machine could take", [...shards(2, 0, BUSY), ...["a", "b", "c", "d"].map((of) => run({ of, ...BUSY }))], 0, null, "moderate", 6],
  ["rents at once for the other 4 of 5 runs that a busy machine could take, beside a free one", ["a", "b", "c", "d", "e"].map((of) => run({ of, ...BUSY })), 0, worker("free", 0.5), "moderate", 4],
  ["rents at once for a run while no machine is connected", [run()], 0, null, "moderate", 1],
  ["rents at once for a run that may not go to the busy machine", [run(NOT_THERE)], 0, worker("busy", 1), "moderate", 1],
  ["rents at once for the one of a run's 2 shards that no busy machine could take, and not for the other", [...shards(1, 0, BUSY), ...shards(1, 0, { of: "shard 2" })], 0, null, "low", 1],
  ["keeps a machine that is free for a minute, and rents no other, for a run that has just begun to wait and that it could take", [run(BUSY)], 0, worker("free", 1), "low", 0],
  ["rents at once for a run that a busy machine could take, beside a free one that is the spare", [run({ ...NOT_THERE, ...BUSY })], 0, worker("free", 1), "aggressive", 1],
  ...(["low", "moderate"] as const).flatMap((level): typeof WAITS => [
    ["rents none for a run that has waited 2 minutes 59 seconds and that a busy machine could take", [run(BUSY)], 179, null, level, 0, 3],
    ["rents for a run that has waited 3 minutes and that a busy machine could take", [run(BUSY)], 180, null, level, 1, 3],
  ]),
  ["rents at once for a run that a busy machine could take", [run(BUSY)], 0, null, "low", 1, 0],
  ["rents only the spare for a run that has waited 2 minutes 59 seconds and that a busy machine could take", [run(BUSY)], 179, null, "aggressive", 1, 3],
  ["rents for a run that has waited 3 minutes and that a busy machine could take, and a spare", [run(BUSY)], 180, null, "aggressive", 2, 3],
  ["rents at once for a shard of hive rent shards, and none for a plain run that has just begun to wait beside it, both of which a busy machine could take", [run({ of: "a", skipsWait: true, ...BUSY }), run({ of: "b", ...BUSY })], 0, null, "low", 1],
  ["rents at once for 4 shards of hive rent shards and for the plain run beside them, since that makes 5, all of which a busy machine could take", ["a", "b", "c", "d", "e"].map((of) => run({ of, ...(of === "e" ? {} : { skipsWait: true }), ...BUSY })), 0, null, "moderate", 5],
];

for (const [what, runs, seconds, stands, level, rent, set] of WAITS) {
  test(`the level ${level} ${what}${set === undefined ? "" : `, with ${count(set, "minute")} set`}`, async () => {
    const facts = { runs, workers: stands === null ? [] : [stands], getsNone: () => false };
    const waitsSince = new Map(runs.map(({ of }) => [of, NOW - seconds * 1000]));
    const figures = set === undefined ? undefined : { ...LEVELS, [level]: { ...LEVELS[level], wait: set * MINUTE } };
    assert.deepEqual(decided(level, facts, stands === null ? [] : [machine(60)], NOW, 0, new Map(), waitsSince, figures), { rent, idle: [], silent: [] });
  });
}

test("the level aggressive counts the spare in its cap, so it wants 32 machines for 32 runs that wait, and not 33", async () => {
  const runs = names(32).map((name) => run({ of: `run for ${name}` }));
  assert.equal(decide("aggressive", { runs, workers: [], getsNone: () => false }, [], NOW).rent, 32); // Renting would hold the dispatcher to 32 all the same.
});

/** Each row is the level, whether rent-2, which is idle longer than rent-1, is being given back, and which machines are given back then, while rent-3 has a run. It ends with how many spares the level has, when that is set. */
const SPARES: [what: string, level: "low" | "aggressive", isLeaving: boolean, idle: string[], set?: number][] = [
  ["the machine that is idle longest as the spare, and gives back the other idle one", "aggressive", false, ["rent-1"]],
  ["an idle machine as the spare when the one that is idle longer is being given back", "aggressive", true, []],
  ["both idle machines as spares", "low", false, [], 2],
  ["no idle machine, and gives back both", "aggressive", false, ["rent-1", "rent-2"], 0],
];

for (const [what, level, isLeaving, idle, set] of SPARES) {
  test(`the level ${level} keeps ${what}, while a third has a run${set === undefined ? "" : `, with ${count(set, "spare")} set`}`, async () => {
    const workers = (["free", "free", "busy"] as const).map((stands, i): WorkerFact => ({ name: `ubuntu@rent-${i + 1}`, stands, since: NOW - [10, 30, 1][i]! * MINUTE }));
    const machines = names(3).map((name): Machine => ({ name, since: NOW - 60 * MINUTE, isLeaving: isLeaving && name === "rent-2" }));
    assert.deepEqual(decided(level, { runs: [], workers, getsNone: () => false }, machines, NOW, 0, new Map(), new Map(), withSpares(level, set)), { rent: 0, idle, silent: [] });
  });
}

for (const isFirst of [true, false]) {
  test(`a run that may not go to rent-1 gets rent-2, and one that may go to both gets rent-1, when the first waits ${isFirst ? "longer" : "less long"}`, async () => {
    const runs = [run({ of: "a", ...NOT_THERE }), run({ of: "b" })];
    const workers = names(2).map((name): WorkerFact => ({ name: `ubuntu@${name}`, stands: "free", since: NOW }));
    const machines = names(2).map((name): Machine => ({ name, since: NOW, isLeaving: false }));
    assert.equal(decide("low", { runs: isFirst ? runs : runs.toReversed(), workers, getsNone: () => false }, machines, NOW).rent, 0);
  });
}

const LOW = "The level is low: the dispatcher rents a machine for each run or shard that has waited 10 minutes, 5 at most, and gives each back after 1 minute with no run. A run or shard that no busy machine could take doesn't wait.\n";
const MODERATE = "The level is moderate: the dispatcher rents a machine for each run or shard that has waited 5 minutes, or at once when 5 or more runs wait, 8 at most, and gives each back after 1 minute with no run. A run or shard that no busy machine could take doesn't wait.\n";
const AGGRESSIVE = "The level is aggressive: the dispatcher rents a machine for each run or shard that waits and 1 spare, 32 at most, and gives each back after 1 minute with no run. The spare stays while a run waits or a rented machine has one.\n";
const MAX = "The level is max: the dispatcher rents 32 machines at once, on spot only, and gives none back for being idle.\n";
const OFF = "The level is off: the dispatcher rents no machines, and gives each one that is rented back once it has no run and no run waits for it.\n";
const NO_DISPATCHER = "No dispatcher is running, so this counts once one runs.\n";
const OLDER = "The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again.\n";
const OLDEST = "The dispatcher is of an older hive, so it can't say which machines run the tests. Stop it, then start it again.\n";
const ANSWERED_500 = "The dispatcher didn't say how its machines stand. It answered with 500.\n";
const UNKNOWN ="How many machines are rented can't be told.\n";
const NO_SIGN_IN = "Unable to locate credentials";

/** An answer of aws with two machines. */
const TWO: AwsAnswer = { prints: { Reservations: [{ Instances: names(2).map((name) => ({ InstanceId: `i-${name}`, InstanceType: "c8g.2xlarge", LaunchTime: "2026-12-22T14:02:00+00:00", State: { Name: "running" }, Tags: [{ Key: "hive-rent", Value: "yes" }, { Key: "Name", Value: name }] })) }] } };

/** An answer of aws with none. */
const NONE: AwsAnswer = { prints: { Reservations: [] } };

/** What stands in for the rest: the file with the level, or null for none, or "a folder" in its place, the files with the idle time, with the figures that are set and with what hive rent shards is set to in the same way, what the dispatcher says of how it rents, where one with `renting` also says that nothing keeps it from that unless it has its own `cantRent`, and that it rents for each shard unless it has its own `rentsEachShard`, or 500 for an error, or 404 for one of a hive so old that it can't say how its machines stand, or nothing when none runs, whether a machine has a price, or "a folder" in place of the file with the prices, and what aws answers. */
interface Around {
  file?: string | null;
  idle?: string | null;
  figures?: string | null;
  shards?: string | null;
  dispatcher?: object | 500 | 404;
  hasPrice?: boolean | "a folder";
  aws?: AwsAnswer;
}

interface Ended {
  status: number;
  stdout: string;
  stderr: string;
}

/** Runs hive rent level with those arguments, and gives back how it ends, with ~ for the test's home folder. Its local time is that of Kolkata. */
function rentLevel(t: TestContext, args: string[]): Promise<Ended> {
  setEnv(t, "TZ", "Asia/Kolkata");
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, "rent", "level", ...args], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      const [out, err] = [stdout, stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
      resolve({ status: error === null ? 0 : (error.code as number), stdout: out!, stderr: err! });
    });
  });
}

/** What hive says of a level that holds until then, from what it says of one with no end. */
const until1602 = (said: string, next: string) => said.replace(":", ` until 22 Dec 16:02, and then ${next}:`);
const AT_1602 = "2099-12-22T10:32:00.000Z"; // By the clock of Kolkata.
const NO_LEVEL = "~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.\n";

/** What hive says of a level while the idle time can't be told, from what it says of it with 1 minute, and why. */
const untold = (said: string, why: string) => said.replace("after 1 minute with", "after the idle time with") + why;
const NO_IDLE = "~/.hive/dispatcher/rent-idle has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.\n";
const IDLE_UNREAD = "The idle time can't be read from ~/.hive/dispatcher/rent-idle: EISDIR: illegal operation on a directory, read\n";
/** A file of the figures that can't be used, and what hive says of a level then, up to which one it is and until when. */
const BAD_FIGURES = '{"low":{"wait":61}}\n';
const NO_FIGURES = ". What it does can't be told.\n~/.hive/dispatcher/rent-figures.json can't be used, since it has 61 as wait at low, which takes a whole number of minutes from 0 to 60. Put it right, or remove it for hive's own figures.\n";
const FIGURES_UNREAD = ". What it does can't be told.\nThe figures of the rent levels can't be read from ~/.hive/dispatcher/rent-figures.json: EISDIR: illegal operation on a directory, read\n";
/** A dispatcher that has no machine rented. */
const NONE_RENTED = { renting: { rented: 0, why: null } };
/** The same of an older hive, which rents for no shard by itself, and so doesn't say whether it can rent. */
const RENTS_NO_SHARDS = { ...NONE_RENTED, cantRent: undefined, rentsEachShard: undefined };
/** The same of an older hive that rents by itself only for the shards of hive rent shards. */
const RENTS_SET_SHARDS = { ...NONE_RENTED, rentsEachShard: undefined };
/** What hive says of a level with a dispatcher that doesn't rent for each shard, from what it says of it with any other. */
const runsAlone = (said: string) => said.replaceAll("run or shard", "run");
/** What hive says of a level at which a run has to wait while hive rent shards has a number, from what it says of it with none. */
const withShards = (said: string) => said.replace("could take doesn't wait.", "could take doesn't wait, and neither does a shard that comes of hive rent shards.");
const AGGRESSIVE_AFTER_3 = AGGRESSIVE.replace("shard that waits", "shard that has waited 3 minutes").replace("\n", " A run or shard that no busy machine could take doesn't wait.\n");

/** Each row is what is there, what the command is given, or null for nothing, how it ends, the file with the level then, and how often it calls aws. The test's home folder is ~ in what it says. */
const SAYS: [what: string, around: Around, given: string | string[] | null, ends: Ended, file: string | null, calls: number][] = [
  ["says until when a level for a while holds, and which one is next", { file: `low ${AT_1602}\noff\n`, aws: NONE }, null, { status: 0, stdout: `${until1602(LOW, "off")}No machine is rented.\n${NO_DISPATCHER}`, stderr: "" }, `low ${AT_1602}\noff\n`, 1],
  ["says until when off holds", { file: `off ${AT_1602}\nlow\n` }, null, { status: 0, stdout: `${until1602(OFF, "low")}No machine is rented.\n${NO_DISPATCHER}`, stderr: "" }, `off ${AT_1602}\nlow\n`, 0],
  ["says which level for a while is next", { file: `low ${AT_1602}\nmoderate 2099-12-23T10:32:00.000Z\noff\n`, aws: NONE }, null, { status: 0, stdout: `${until1602(LOW, "moderate")}No machine is rented.\n${NO_DISPATCHER}`, stderr: "" }, `low ${AT_1602}\nmoderate 2099-12-23T10:32:00.000Z\noff\n`, 1],
  ["says no time once that of a level for a while is over", { file: "low 2020-12-22T10:32:00.000Z\noff\n" }, null, { status: 0, stdout: `${OFF}No machine is rented.\n${NO_DISPATCHER}`, stderr: "" }, "low 2020-12-22T10:32:00.000Z\noff\n", 0],
  ...[`low ${AT_1602}\n`, "low soon\noff\n", "low\noff\n", `fast ${AT_1602}\noff\n`, `low ${AT_1602} more\noff\n`, "low 2099-12-22\noff\n", "max\n", ""].map((file): (typeof SAYS)[number] => [`says so when the file has ${JSON.stringify(file)}`, { file }, null, { status: 1, stdout: "", stderr: NO_LEVEL }, file, 0]),
  ["sets a level with no end over one for a while", { file: `low ${AT_1602}\noff\n` }, "moderate", { status: 0, stdout: MODERATE + NO_DISPATCHER, stderr: "" }, "moderate\n", 0],
  ...["0m", "-1h", "1.5h", "2", "2d", "h", "02h", `${"9".repeat(20)}h`].map((time): (typeof SAYS)[number] => [`refuses the time ${time}`, { file: "moderate\n" }, ["low", "--for", time], { status: 1, stdout: "", stderr: `hive rent level can't be set for ${time}. Give a whole number from 1 up with m or h, as in 30m or 2h.\n` }, "moderate\n", 0]),
  ["refuses a level that is none before its time", { file: "low\n" }, ["fast", "--for", "0m"], { status: 1, stdout: "", stderr: "There is no level called fast. The levels are low, moderate, aggressive, max and off.\n" }, "low\n", 0],
  ["sets no level for a while when the file can't be read, since what holds after it isn't known", { file: "a folder" }, ["low", "--for", "2h"], { status: 1, stdout: "", stderr: "The level at which the dispatcher rents can't be read from ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, read\n" }, "a folder", 0],
  ["sets no level for a while over a word that is none, since what holds after it isn't known", { file: "fast\n" }, ["low", "--for", "2h"], { status: 1, stdout: "", stderr: NO_LEVEL }, "fast\n", 0],
  ...[["--for"], ["low", "--for"], ["low", "--for", ""], ["--for", "2h"], ["--for", "2h", "low"], ["low", "2h"], ["low", "for", "2h"], ["low", "--for", "2h", "more"]].map((args): (typeof SAYS)[number] => [`${args.map((arg) => arg || '""').join(" ")} prints the usage`, { file: "moderate\n" }, args, { status: 2, stdout: "", stderr: `${USAGE}\n` }, "moderate\n", 0]),
  ["sets low", { dispatcher: { renting: { rented: 0, why: null } } }, "low", { status: 0, stdout: LOW, stderr: "" }, "low\n", 0],
  ["sets moderate", { file: "low\n", dispatcher: { renting: { rented: 0, why: null } } }, "moderate", { status: 0, stdout: MODERATE, stderr: "" }, "moderate\n", 0],
  ["sets aggressive", { file: "low\n", dispatcher: { renting: { rented: 0, why: null } } }, "aggressive", { status: 0, stdout: AGGRESSIVE, stderr: "" }, "aggressive\n", 0],
  ["sets off, also with no dispatcher", { file: "low\n" }, "off", { status: 0, stdout: OFF + NO_DISPATCHER, stderr: "" }, "off\n", 0],
  ["sets a level in place of a word that is none", { file: "fast\n" }, "low", { status: 0, stdout: LOW + NO_DISPATCHER, stderr: "" }, "low\n", 0],
  ["refuses max without a time", { file: "low\n" }, "max", { status: 1, stdout: "", stderr: "Max holds 32 machines, at about $4.20 an hour, so it needs a time, as in hive rent level max --for 2h.\n" }, "low\n", 0],
  ["says what max does, until when it holds, and which one is next", { file: `max ${AT_1602}\nlow\n`, aws: TWO }, null, { status: 0, stdout: `${until1602(MAX, "low")}2 machines are rented.\n${NO_DISPATCHER}`, stderr: "" }, `max ${AT_1602}\nlow\n`, 1],
  ...["fast", "constructor"].map((word): (typeof SAYS)[number] => [`refuses ${word}`, { file: "low\n" }, word, { status: 1, stdout: "", stderr: `There is no level called ${word}. The levels are low, moderate, aggressive, max and off.\n` }, "low\n", 0]),
  ["sets a level with a dispatcher of an older hive, and says so", { dispatcher: {} }, "low", { status: 0, stdout: runsAlone(LOW) + OLDER, stderr: "" }, "low\n", 0],
  ["asks aws itself with a dispatcher of an older hive, and says so", { file: "low\n", dispatcher: {}, aws: TWO }, null, { status: 0, stdout: `${runsAlone(LOW)}2 machines are rented.\n${OLDER}`, stderr: "" }, "low\n", 1],
  ["sets a level with a dispatcher that can't answer, and says so", { dispatcher: 500 }, "low", { status: 0, stdout: LOW + ANSWERED_500, stderr: "" }, "low\n", 0],
  ["asks aws itself with a dispatcher that can't answer, and says so", { file: "low\n", dispatcher: 500, aws: TWO }, null, { status: 0, stdout: `${LOW}2 machines are rented.\n${ANSWERED_500}`, stderr: "" }, "low\n", 1],
  ["says off when none was set, and calls no aws when hive never rented", {}, null, { status: 0, stdout: `${OFF}No machine is rented.\n${NO_DISPATCHER}`, stderr: "" }, null, 0],
  ["asks aws at off when hive has rented", { hasPrice: true, aws: TWO }, null, { status: 0, stdout: `${OFF}2 machines are rented.\n${NO_DISPATCHER}`, stderr: "" }, null, 1],
  ["asks aws at off when the file of the prices can't be read, since hive may have rented", { hasPrice: "a folder", aws: TWO }, null, { status: 0, stdout: `${OFF}2 machines are rented.\n${NO_DISPATCHER}`, stderr: "" }, null, 1],
  ["says how many machines the dispatcher has, and why it can't rent more", { file: "low\n", dispatcher: { renting: { rented: 1, why: "No machine was rented as rent-2. AWS said:\n  hive-rent-arm64: no" } } }, null, { status: 0, stdout: `${LOW}1 machine is rented.\nNo machine was rented as rent-2. AWS said:\n  hive-rent-arm64: no\n`, stderr: "" }, "low\n", 0],
  ["says how many machines the dispatcher has, and calls no aws", { file: "low\n", dispatcher: { renting: { rented: 1, why: null } } }, null, { status: 0, stdout: `${LOW}1 machine is rented.\n`, stderr: "" }, "low\n", 0],
  ["says why the dispatcher can't reach AWS", { file: "low\n", dispatcher: { renting: { rented: null, why: cantReach(NO_SIGN_IN).trimEnd() } } }, null, { status: 0, stdout: LOW + UNKNOWN + cantReach(NO_SIGN_IN), stderr: "" }, "low\n", 0],
  ["asks aws itself when the dispatcher hasn't looked yet", { file: "low\n", dispatcher: { renting: { rented: null, why: null } }, aws: TWO }, null, { status: 0, stdout: `${LOW}2 machines are rented.\n`, stderr: "" }, "low\n", 1],
  ["says why it can't reach AWS itself", { file: "low\n", aws: { says: NO_SIGN_IN } }, null, { status: 0, stdout: LOW + UNKNOWN + cantReach(NO_SIGN_IN) + NO_DISPATCHER, stderr: "" }, "low\n", 1],
  ["says so when the file can't be read", { file: "a folder" }, null, { status: 1, stdout: "", stderr: "The level at which the dispatcher rents can't be read from ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, read\n" }, "a folder", 0],
  ["says so when the level can't be saved", { file: "a folder" }, "low", { status: 1, stdout: "", stderr: "The level can't be saved to ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, rename '~/.hive/dispatcher/rent-level.new' -> '~/.hive/dispatcher/rent-level'\n" }, "a folder", 0],
  ...([["low", LOW], ["moderate", MODERATE], ["aggressive", AGGRESSIVE]] as const).flatMap(([level, says]): typeof SAYS => {
    const [five, one] = [says.replace("after 1 minute with", "after 5 minutes with"), says].map((said): Ended => ({ status: 0, stdout: `${said}No machine is rented.\n`, stderr: "" })) as [Ended, Ended];
    const others = ["low", "moderate", "aggressive"].filter((other) => other !== level);
    return [
      [`says the time of rent-idle at ${level}`, { file: `${level}\n`, idle: "5\n", dispatcher: NONE_RENTED }, null, five, `${level}\n`, 0],
      [`says the idle time that is set at ${level} alone, whatever rent-idle has`, { file: `${level}\n`, idle: "61\n", figures: JSON.stringify({ [level]: { idle: 5 } }), dispatcher: NONE_RENTED }, null, five, `${level}\n`, 0],
      [`says 1 minute at ${level} when 5 are set at the others`, { file: `${level}\n`, figures: JSON.stringify(Object.fromEntries(others.map((other) => [other, { idle: 5 }]))), dispatcher: NONE_RENTED }, null, one, `${level}\n`, 0],
    ];
  }),
  ["says why the idle time can't be told when its file can't be understood", { file: "low\n", idle: "61\n", dispatcher: NONE_RENTED }, null, { status: 0, stdout: `${untold(LOW, NO_IDLE)}No machine is rented.\n`, stderr: "" }, "low\n", 0],
  ["says why the idle time can't be told when its file can't be read", { file: "aggressive\n", idle: "a folder", dispatcher: NONE_RENTED }, null, { status: 0, stdout: `${untold(AGGRESSIVE, IDLE_UNREAD)}No machine is rented.\n`, stderr: "" }, "aggressive\n", 0],
  ["sets low while the idle time can't be told, and says why", { idle: "soon\n" }, "low", { status: 0, stdout: untold(LOW, NO_IDLE) + NO_DISPATCHER, stderr: "" }, "low\n", 0],
  ["sets off while the idle time can't be told, and says nothing of it", { file: "low\n", idle: "soon\n" }, "off", { status: 0, stdout: OFF + NO_DISPATCHER, stderr: "" }, "off\n", 0],
  ...([
    ["low", 1, LOW.replace("10 minutes", "1 minute")],
    ["low", 0, LOW.replace("has waited 10 minutes", "waits").replace(" A run or shard that no busy machine could take doesn't wait.", "")],
    ["moderate", 3, MODERATE.replace("5 minutes", "3 minutes")],
    ["aggressive", 3, AGGRESSIVE_AFTER_3],
  ] as const).map(([level, wait, says]): (typeof SAYS)[number] => [`says that a run waits ${count(wait, "minute")} at ${level} when that is set, whatever is set at another level`, { file: `${level}\n`, figures: JSON.stringify({ [level === "low" ? "moderate" : "low"]: { wait: 9 }, [level]: { wait } }), dispatcher: NONE_RENTED }, null, { status: 0, stdout: `${says}No machine is rented.\n`, stderr: "" }, `${level}\n`, 0]),
  ["says how many spares low has when that is set", { file: "low\n", figures: '{"low":{"spares":2}}', dispatcher: NONE_RENTED }, null, { status: 0, stdout: `${LOW.replace("10 minutes", "10 minutes and 2 spares").replace("with no run.", "with no run. The spares stay while a run waits or a rented machine has one.")}No machine is rented.\n`, stderr: "" }, "low\n", 0],
  ...([
    ["low", LOW.replace("5 at most", "10 at most")],
    ["moderate", MODERATE.replace("8 at most", "10 at most")],
    ["aggressive", AGGRESSIVE.replace("32 at most", "10 at most")],
  ] as const).map(([level, says]): (typeof SAYS)[number] => [`says that 10 machines are rented at most at ${level} when that is set, whatever is set at another level`, { file: `${level}\n`, figures: JSON.stringify({ [level === "low" ? "moderate" : "low"]: { most: 9 }, max: { most: 20 }, [level]: { most: 10 } }), dispatcher: NONE_RENTED }, null, { status: 0, stdout: `${says}No machine is rented.\n`, stderr: "" }, `${level}\n`, 0]),
  ...([
    [10, "10 machines"],
    [1, "1 machine"],
  ] as const).map(([most, machines]): (typeof SAYS)[number] => [`says that ${machines} ${most === 1 ? "is" : "are"} rented at max when that is set`, { file: `max ${AT_1602}\nlow\n`, figures: `{"low":{"most":9},"max":{"most":${most}}}`, dispatcher: NONE_RENTED }, null, { status: 0, stdout: `${until1602(MAX.replace("32 machines", machines), "low")}No machine is rented.\n`, stderr: "" }, `max ${AT_1602}\nlow\n`, 0]),
  ...([
    ['{"low":{"most":9},"max":{"most":10}}', "Max holds 10 machines, at about $1.31 an hour, so it needs a time"],
    ['{"max":{"most":1}}', "Max holds 1 machine, at about $0.13 an hour, so it needs a time"],
    [BAD_FIGURES, "Max needs a time"],
    ["a folder", "Max needs a time"],
  ] as const).map(([figures, says]): (typeof SAYS)[number] => [`refuses max without a time while the file of the figures ${figures === "a folder" ? "can't be read" : `has ${figures.trim()}`}`, { file: "low\n", figures }, "max", { status: 1, stdout: "", stderr: `${says}, as in hive rent level max --for 2h.\n` }, "low\n", 0]),
  ...([
    ["low", { burst: 4 }, LOW.replace("10 minutes", "10 minutes, or at once when 4 or more runs wait")],
    ["moderate", { burst: "never" }, MODERATE.replace(", or at once when 5 or more runs wait", "")],
    ["aggressive", { burst: 4 }, AGGRESSIVE],
    ["aggressive", { burst: 4, wait: 3 }, AGGRESSIVE.replace("shard that waits and", "shard that has waited 3 minutes, or at once when 4 or more runs wait, and").replace("\n", " A run or shard that no busy machine could take doesn't wait.\n")],
  ] as const).map(([level, figures, says]): (typeof SAYS)[number] => [`says from how many waiting runs on none has to wait at ${level}, where that counts, when ${JSON.stringify(figures)} is set`, { file: `${level}\n`, figures: JSON.stringify({ [level]: figures }), dispatcher: NONE_RENTED }, null, { status: 0, stdout: `${says}No machine is rented.\n`, stderr: "" }, `${level}\n`, 0]),
  ["says why what a level for a while does can't be told when the file of the figures has one that isn't allowed", { file: `low ${AT_1602}\noff\n`, figures: BAD_FIGURES, dispatcher: NONE_RENTED }, null, { status: 0, stdout: `The level is low until 22 Dec 16:02, and then off${NO_FIGURES}No machine is rented.\n`, stderr: "" }, `low ${AT_1602}\noff\n`, 0],
  ["says why what max does can't be told when the file of the figures can't be read", { file: `max ${AT_1602}\nlow\n`, figures: "a folder", dispatcher: NONE_RENTED }, null, { status: 0, stdout: `The level is max until 22 Dec 16:02, and then low${FIGURES_UNREAD}No machine is rented.\n`, stderr: "" }, `max ${AT_1602}\nlow\n`, 0],
  ["sets low while what it does can't be told, and says why", { figures: BAD_FIGURES }, "low", { status: 0, stdout: `The level is low${NO_FIGURES}${NO_DISPATCHER}`, stderr: "" }, "low\n", 0],
  ["sets off while the figures can't be told, and says nothing of them", { file: "low\n", figures: BAD_FIGURES }, "off", { status: 0, stdout: OFF + NO_DISPATCHER, stderr: "" }, "off\n", 0],
  ...([
    ["names the shards that don't wait at low while hive rent shards has a number", { file: "low\n", shards: "8\n" }, withShards(LOW)],
    ["names the shards that don't wait at moderate while hive rent shards has a number", { file: "moderate\n", shards: "8\n" }, withShards(MODERATE)],
    ["names the shards that don't wait at aggressive while hive rent shards has a number and a time is set there", { file: "aggressive\n", shards: "8\n", figures: '{"aggressive":{"wait":3}}' }, withShards(AGGRESSIVE_AFTER_3)],
    ["names no shards at aggressive, where no run has to wait, while hive rent shards has a number", { file: "aggressive\n", shards: "8\n" }, AGGRESSIVE],
    ["names no shards at low while hive rent shards is off", { file: "low\n", shards: "off\n" }, LOW],
    ["names no shards at low while the file of hive rent shards can't be understood, since no run goes by it then", { file: "low\n", shards: "soon\n" }, LOW],
    ["names no shards at low while the file of hive rent shards can't be read, since no run goes by it then", { file: "low\n", shards: "a folder" }, LOW],
    ["names no shards at low while hive rent shards has a number and the dispatcher is of an older hive, which rents for none by itself", { file: "low\n", shards: "8\n", dispatcher: RENTS_NO_SHARDS }, runsAlone(LOW)],
    ["names only the shards of hive rent shards at low while that has a number and the dispatcher is of an older hive, which rents for no other shard by itself", { file: "low\n", shards: "8\n", dispatcher: RENTS_SET_SHARDS }, runsAlone(withShards(LOW))],
    ["names no shard at aggressive while hive rent shards is off and the dispatcher is of an older hive, which rents by itself only for its shards", { file: "aggressive\n", shards: "off\n", dispatcher: RENTS_SET_SHARDS }, runsAlone(AGGRESSIVE)],
  ] as [string, Around, string][]).map(([what, around, says]): (typeof SAYS)[number] => [what, { dispatcher: NONE_RENTED, ...around }, null, { status: 0, stdout: `${says}No machine is rented.\n`, stderr: "" }, around.file!, 0]),
  ...([
    ["names the shards that don't wait", "", { dispatcher: NONE_RENTED }, withShards(LOW)],
    ["names the shards that don't wait", ", also with no dispatcher", {}, withShards(LOW) + NO_DISPATCHER],
    ["names the shards that don't wait", ", also with a dispatcher that can't answer", { dispatcher: 500 }, withShards(LOW) + ANSWERED_500],
    ["names the shards that don't wait", ", also with a dispatcher that can't rent now", { dispatcher: { renting: { rented: null, why: NO_SIGN_IN }, cantRent: NO_SIGN_IN } }, withShards(LOW)],
    ["names no shards", " and the dispatcher is of an older hive, which rents for none by itself", { dispatcher: RENTS_NO_SHARDS }, runsAlone(LOW)],
    ["names no shards", " and the dispatcher is of an older hive still, which doesn't go by the level", { dispatcher: {} }, runsAlone(LOW) + OLDER],
    ["names no shards", " and the dispatcher is of a hive so old that it can't say how its machines stand", { dispatcher: 404 }, runsAlone(LOW) + OLDEST],
  ] as [string, string, Around, string][]).map(([what, when, around, stdout]): (typeof SAYS)[number] => [`sets low, and ${what}, while hive rent shards has a number${when}`, { shards: "8\n", ...around }, "low", { status: 0, stdout, stderr: "" }, "low\n", 0]),
  ["names no shards at low while hive rent shards has a number and the dispatcher is of a hive so old that it can't say how its machines stand, and asks aws itself", { file: "low\n", shards: "8\n", dispatcher: 404, aws: TWO }, null, { status: 0, stdout: `${runsAlone(LOW)}2 machines are rented.\n${OLDEST}`, stderr: "" }, "low\n", 1],
];

for (const [what, { file = null, idle = null, figures = null, shards = null, dispatcher, hasPrice = false, aws = "never" }, given, ends, after, calls] of SAYS) {
  test(`hive rent level ${what}`, async (t) => {
    if (dispatcher === undefined) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(typeof dispatcher === "number" ? dispatcher : 200).end(JSON.stringify({ workers: [], waiting: [], ...(typeof dispatcher === "number" ? {} : { ...("renting" in dispatcher ? { cantRent: null, rentsEachShard: true } : {}), ...dispatcher }) })));
    const at = dispatcherFile("rent-level");
    mkdirSync(path.dirname(at), { recursive: true });
    if (file === "a folder") mkdirSync(at);
    else if (file !== null) writeFileSync(at, file);
    if (idle === "a folder") mkdirSync(dispatcherFile("rent-idle"));
    else if (idle !== null) writeFileSync(dispatcherFile("rent-idle"), idle);
    if (figures === "a folder") mkdirSync(dispatcherFile("rent-figures.json"));
    else if (figures !== null) writeFileSync(dispatcherFile("rent-figures.json"), figures);
    if (shards === "a folder") mkdirSync(dispatcherFile("rent-shards"));
    else if (shards !== null) writeFileSync(dispatcherFile("rent-shards"), shards);
    if (hasPrice === "a folder") mkdirSync(dispatcherFile("prices"));
    else if (hasPrice) writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-2\n");
    const called = fakeAws(t, aws);
    assert.deepEqual(await rentLevel(t, given === null ? [] : [given].flat()), ends);
    if (after !== "a folder") assert.equal(existsSync(at) ? readFileSync(at, "utf8") : null, after);
    assert.equal(called().length, calls);
  });
}

for (const [time, lasts] of [["2h", 120 * MINUTE], ["1m", MINUTE]] as const) {
  test(`hive rent level low --for ${time} sets low until then, and says until when`, async (t) => {
    ownHome(t, "exit 0");
    const before = Date.now();
    const ended = await rentLevel(t, ["low", "--for", time]);
    const after = Date.now();
    const file = readFileSync(dispatcherFile("rent-level"), "utf8");
    const [, moment] = /^low (\S+)\noff\n$/.exec(file) ?? assert.fail(file);
    const ends = Date.parse(moment!);
    assert.ok(ends >= before + lasts && ends <= after + lasts, file);
    assert.deepEqual(ended, { status: 0, stdout: LOW.replace(":", ` until ${momentOf(ends)}, and then off:`) + NO_DISPATCHER, stderr: "" });
  });
}
