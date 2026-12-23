// Starts hive: none
// For which runs that wait the dispatcher rents a machine by itself, and for which
// it rents none. rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { lock } from "../../src/lock.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import type { Line } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { test, until } from "../dispatching.ts";
import { fakeRandom } from "../fake-random.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, busyMini, drawn, isFree, sceneOf } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

/** Each row is how things stand, the level, or null when none was set, and what happens then. */
const SCENES: [what: string, level: string | null, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  [
    "no machine is rented for a run that a free machine of the human's own takes",
    "low",
    async ({ cloud, look, works, handsIn }) => {
      const mini = await works("mini");
      await handsIn("a");
      await until("mini has it", () => mini.has() !== null);
      await look();
      await look();
      await look();
      assert.deepEqual(cloud.launched(), []);
    },
  ],
  [
    "one machine is rented for a run in 3 shards, and none once a machine has one of them",
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      for (const shard of ["1/3", "2/3", "3/3"]) await handsIn("split", shard);
      await look();
      assert.deepEqual(cloud.launched(), ["rent-10001"]);
      const rented = await works("ubuntu@rent-10001");
      await until("it has a shard", () => rented.has() !== null);
      await look();
      await look();
      await look();
      assert.deepEqual(cloud.launched(), ["rent-10001"]);
    },
  ],
  [
    "a machine that isn't connected yet takes one waiting run, and another one is rented only for a second run",
    "low",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      for (let i = 0; i < 3; i++) await look();
      assert.deepEqual(cloud.launched(), ["rent-10001"]);
      await handsIn("b");
      for (let i = 0; i < 3; i++) await look();
      assert.deepEqual(cloud.launched(), ["rent-10001", "rent-10002"]);
    },
  ],
  [
    "a machine that AWS doesn't list yet after its launch takes one waiting run and keeps its name, though the same one is drawn again",
    "low",
    async (scene, t) => {
      const { cloud, look, pass, handsIn } = scene;
      fakeRandom(t, 10001, 10001);
      await busyMini(scene);
      await handsIn("a");
      cloud.hides();
      for (const [i, run] of [null, "b"].entries()) {
        if (run !== null) await handsIn(run);
        pass(LOOK);
        await until("a machine is launched, and the dispatcher asks whether AWS lists it", () => cloud.answeredLaunches() > i);
        pass(MINUTE); // For so long, the dispatcher waits until AWS lists it, from when it first asks.
        for (let looks = 0; looks < 3; looks++) await look();
        assert.deepEqual(cloud.launched(), drawn(i + 1));
      }
    },
  ],
  ...([["fails there before any test starts", { code: 7 }], ["can't be started there", { unstarted: "just isn't installed" }]] as [string, Line][]).map(([what, how]): (typeof SCENES)[number] => [
    `another machine is rented for a run that ${what}, though the first is free, and gets it`,
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look();
      const first = await works("ubuntu@rent-10001");
      await until("rent-10001 has the run", () => first.has() !== null);
      first.ends(how);
      await until("rent-10001 is free", async () => first.has() === null && (await isFree("ubuntu@rent-10001")()));
      for (let i = 0; i < 3; i++) await look();
      assert.deepEqual(cloud.launched(), ["rent-10001", "rent-10002"]);
      const second = await works("ubuntu@rent-10002");
      await until("rent-10002 has the run", () => second.has() === "/a");
    },
  ]),
  [
    "a machine is rented for a run that the free machine of the human's own couldn't start",
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      const studio = await works("studio");
      await handsIn("a");
      await until("studio has the run", () => studio.has() !== null);
      studio.ends({ unstarted: "just isn't installed" });
      await until("studio is free", async () => studio.has() === null && (await isFree("studio")()));
      await look();
      assert.deepEqual(cloud.launched(), ["rent-10001"]);
    },
  ],
  [
    "while another hive rents, the dispatcher rents nothing and says nothing, and it rents once that one is done",
    "low",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      const free = lock(dispatcherFile("renting"), "another hive is renting machines")!;
      const said = () => here.said().replace("this Mac: takes runs.\n", ""); // Which can come at any moment.
      const before = said();
      await look();
      await look();
      assert.deepEqual([cloud.launched(), said(), (await standsHere())!.renting], [[], before, { rented: 0, why: null }]);
      free();
      await look();
      assert.deepEqual(cloud.launched(), ["rent-10001"]);
    },
  ],
  [
    "32 machines are rented for 32 runs that wait while a connected worker that AWS doesn't list has the name rent-1",
    "aggressive",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      await busyMini(scene);
      cloud.add("rent-1", false);
      await connects("ubuntu@rent-1", "just isn't installed"); // So it takes none of the runs.
      for (let i = 0; i < 32; i++) await handsIn(`run-${i}`);
      for (let i = 0; i < 3; i++) {
        await look();
        assert.deepEqual(cloud.launched(), drawn(32));
        assert.deepEqual((await standsHere())!.renting, { rented: 32, why: null });
      }
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level), t));
