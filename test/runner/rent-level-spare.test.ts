// Starts hive: test
// The spare machines that the dispatcher rents, which are 1 at the level aggressive
// by default and as many as are set at any level that takes them, and in how many
// shards a run of all the tests goes at each level. rent-level-shared.ts has the
// dispatcher that these run.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { setFigure, setLevel } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { countedBefore, repoWithFile, startTest, test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, allEnded, busyMini, cantReach, drawn, isFree, names, sceneOf, sorted } from "./rent-level-shared.ts";
import type { Scene, Working } from "./rent-level-shared.ts";

/** Each row is how things stand, the level, or null when none was set, and what happens then. */
const SCENES: [what: string, level: string | null, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  ...([
    ["a minute", null, MINUTE],
    ["5 minutes, when that is set at aggressive alone,", "5m", 5 * MINUTE],
  ] as [string, string | null, number][]).map(([what, set, idle]): (typeof SCENES)[number] => [
    `a spare is rented beside the machine for the one run that waits, stays while that one has the run, and is given back ${what} after the run ended, with the other one`,
    "aggressive",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      if (set !== null) await setFigure("aggressive", "idle", set);
      await busyMini(scene);
      const run = await handsIn("a");
      for (let i = 0; i < 3; i++) await look(); // Neither is connected yet, and no more are rented for that.
      assert.deepEqual(cloud.launched(), drawn(2));
      const first = await works("ubuntu@rent-10001");
      await until("rent-10001 has the run", () => first.has() !== null);
      await works("ubuntu@rent-10002");
      for (const ms of [LOOK, 10 * MINUTE, 30 * MINUTE, LOOK]) assert.deepEqual(await look(ms), []);
      assert.deepEqual(cloud.launched(), drawn(2));
      first.passAll();
      await allEnded([run]);
      await until("rent-10001 has no run", isFree("ubuntu@rent-10001"));
      assert.deepEqual(await look(idle - LOOK), []);
      assert.deepEqual(sorted(await look()), drawn(2));
      await until("both are terminated", () => cloud.terminated().length >= 2);
      assert.deepEqual(sorted(cloud.terminated()), drawn(2));
      assert.deepEqual(cloud.launched(), drawn(2));
    },
  ]),
  [
    "at low, the 2 spares that are set are rented at the next look, another one once one of them has the run, and all are given back a minute after that run ended",
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      const run = await handsIn("a");
      await look();
      assert.deepEqual(cloud.launched(), [], "the run hasn't waited 10 minutes, and low has no spare by default");
      await setFigure("low", "spares", "2");
      await look();
      assert.deepEqual(cloud.launched(), drawn(2), "both at the first look");
      await look();
      assert.deepEqual(cloud.launched(), drawn(2), "and no more at the second");
      const first = await works("ubuntu@rent-10001");
      await until("rent-10001 has the run", () => first.has() !== null);
      await look();
      assert.deepEqual(cloud.launched(), drawn(3));
      for (const name of drawn(2, 1)) await works(`ubuntu@${name}`);
      for (const ms of [LOOK, 10 * MINUTE, LOOK]) assert.deepEqual(await look(ms), []);
      assert.deepEqual((await standsHere())!.renting, { rented: 3, why: null, spare: 2 });
      first.passAll();
      await allEnded([run]);
      await until("rent-10001 has no run", isFree("ubuntu@rent-10001"));
      assert.deepEqual(await look(MINUTE - LOOK), []);
      assert.deepEqual(sorted(await look()), drawn(3));
      assert.deepEqual(cloud.launched(), drawn(3));
    },
  ],
  ...([
    ["one of 2 idle machines is the spare goes as one", [], "The tests run as one, since fewer than 2 machines are free."],
    ["one of 3 idle machines is the spare goes as 2 shards", ["studio"], "The tests run as 2 shards, one for each machine that is free, and what they print shows once all have ended."],
    ["one of 4 idle machines is the spare goes as the 3 shards that hive.yaml says", ["studio", "imac"], "The tests run as 3 shards, as the repo's hive.yaml says, and what they print shows once all have ended."],
    ["one of 3 idle machines is the spare and kept for pinned runs too goes as 2 shards", ["studio"], "The tests run as 2 shards, one for each machine that is free, and what they print shows once all have ended.", true],
  ] as [string, string[], string, boolean?][]).map(([what, others, says, isKept = false]): (typeof SCENES)[number] => [
    `a run of all the tests with test-shards: 3 while ${what}`,
    "aggressive",
    async (scene, t) => {
      const { cloud, look, works, handsIn } = scene;
      const mini = await busyMini(scene);
      await handsIn("a");
      await look();
      assert.deepEqual(cloud.launched(), drawn(2));
      const first = await works("ubuntu@rent-10001");
      await until("rent-10001 has the run", () => first.has() !== null);
      mini.passAll();
      await until("mini has no run", isFree("mini"));
      for (const name of ["ubuntu@rent-10002", ...others]) (await works(name)).passAll();
      if (isKept) {
        await allEnded([await handsIn("p", undefined, "rent-10002")]);
        await until("rent-10002 has no run", isFree("ubuntu@rent-10002"));
      }
      const { machines, renting } = (await standsHere())!;
      assert.deepEqual([machines.filter(({ state }) => state === "idle").length, renting], [2 + others.length, { rented: 2, why: null, ...(isKept ? {} : { spare: 1 }) }]);
      countedBefore(600);
      const split = startTest(t, repoWithFile(t, 3).checkout);
      assert.equal(await split.ended, 0, split.said());
      assert.deepEqual(split.said().match(/^The tests run as .*$/gm), [says]);
      first.passAll();
      await until("rent-10001 has no run", isFree("ubuntu@rent-10001"));
      assert.deepEqual((await standsHere())!.renting, { rented: 2, why: null }, "no machine is spare once none is in use");
    },
  ]),
  ...([
    ["with test-shards: 4 at max while 8 machines are idle goes as the 4 shards that hive.yaml says", 4, "max", 8, 4, "The tests run as 4 shards, as the repo's hive.yaml says, and what they print shows once all have ended."],
    ["with test-shards: 4 at max while 3 machines are idle goes as 3 shards", 4, "max", 3, 3, "The tests run as 3 shards, one for each machine that is free, and what they print shows once all have ended."],
    ["with test-shards: 10 at max while 10 machines are idle goes as the 6 shards that 600 seconds give", 10, "max", 10, 6, "The tests run as 6 shards, by how long they took before, and what they print shows once all have ended."],
    ["with test-shards: 4 at max while 1 machine is idle goes as one", 4, "max", 1, 0, "The tests run as one, since fewer than 2 machines are free."],
    ["with test-shards: 4 at max while a run waits goes as one", 4, "max", 0, 0, "The tests run as one, since 1 run waits for a machine."],
    ["with no test-shards at max while 8 machines are idle goes as one", undefined, "max", 8, 0, null],
    ["with test-shards: 4 at low while 8 machines are idle goes as the 4 shards that hive.yaml says", 4, "low", 8, 4, "The tests run as 4 shards, as the repo's hive.yaml says, and what they print shows once all have ended."],
  ] as [what: string, testShards: number | undefined, level: string, idle: number, shards: number, says: string | null][]).map(([what, testShards, level, idle, shards, says]): (typeof SCENES)[number] => [
    `a run of all the tests ${what}`,
    "off",
    async (scene, t) => {
      await setLevel(level, "2h"); // The clock stands still, so the dispatcher rents none.
      const mini = idle === 0 ? await busyMini(scene) : null; // With none idle, a run waits.
      if (mini !== null) await scene.handsIn("a");
      for (const name of names(idle)) (await scene.works(`ubuntu@${name}`)).passAll();
      countedBefore(600);
      const run = startTest(t, repoWithFile(t, testShards).checkout);
      if (mini !== null) await until("hive test says how the tests run", () => run.said().includes("The tests run as "));
      mini?.passAll();
      assert.equal(await run.ended, 0, run.said());
      assert.deepEqual(run.said().match(/^The tests run as .*$/gm), says === null ? null : [says]);
      const passed = run.said().match(/^Shard \d+ of \d+ passed on /gm) ?? [];
      assert.deepEqual(sorted(passed), sorted(Array.from({ length: shards }, (_, i) => `Shard ${i + 1} of ${shards} passed on `)));
    },
  ]),
  ...([
    ["since the dispatcher started", () => writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n0.16 ubuntu@rent-2\n"), false],
    ["since the dispatcher started, and the file of the prices can't be read", () => mkdirSync(dispatcherFile("prices")), false],
    ["after it had listed the machines", () => {}, true], // They have no price, so only that list tells of them.
  ] as [string, () => void, boolean][]).map(([what, setPrices, isListed]): (typeof SCENES)[number] => [
    `while AWS can't be reached ${what}, the dispatcher says which machine is spare, and gives it back a minute after the last run ended`,
    "aggressive",
    async ({ cloud, look, works, handsIn }) => {
      setPrices();
      for (const name of names(2)) cloud.add(name);
      const first = await works("ubuntu@rent-1");
      const run = await handsIn("a");
      await until("rent-1 has the run", () => first.has() !== null);
      await works("ubuntu@rent-2");
      if (isListed) assert.deepEqual(await look(), []);
      else assert.deepEqual((await standsHere())!.renting, { rented: null, why: null, spare: 1 }, "also before the first look");
      cloud.fails("Unable to locate credentials");
      for (const ms of [LOOK, 11 * MINUTE]) assert.deepEqual(await look(ms), []);
      assert.deepEqual((await standsHere())!.renting, { rented: null, why: cantReach("Unable to locate credentials").trimEnd(), spare: 1 });
      assert.deepEqual(await look(5 * MINUTE - 2 * LOOK), []); // AWS is asked again 5 minutes after it failed, so less than the idle time after the run ends.
      first.passAll();
      await allEnded([run]);
      await until("rent-1 has no run", isFree("ubuntu@rent-1"));
      cloud.fails(null);
      assert.deepEqual(await look(2 * LOOK), []);
      assert.deepEqual((await standsHere())!.renting, { rented: 2, why: null }, "AWS lists the machines again");
      assert.deepEqual(await look(), []);
      assert.deepEqual(sorted(await look()), names(2));
    },
  ]),
  [
    "a machine that is being given back is no spare",
    "aggressive",
    async ({ cloud, look, works, handsIn }) => {
      const machines: Working[] = [];
      for (const name of names(2)) {
        cloud.add(name);
        machines.push(await works(`ubuntu@${name}`));
      }
      const goesOn = cloud.holdsLists();
      assert.deepEqual(sorted(await look(MINUTE)), names(2));
      await handsIn("a"); // Neither is switched off yet, since that waits for AWS.
      await until("one has the run", () => machines.some(({ has }) => has() !== null));
      const stands = (await standsHere())!;
      assert.deepEqual([stands.machines.filter(({ state }) => state === "idle").length, stands.renting], [1, { rented: 2, why: null, leaving: 2 }]);
      goesOn();
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level), t));
