// Starts hive: none
// How many rented machines the dispatcher's state has as starting, how many as
// leaving, and how many more machines it says may come. rent-level-shared.ts has the
// dispatcher that these run.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { setLevel } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, busyMini, cantReach, drawn, sceneOf } from "./rent-level-shared.ts";
import type { Scene, Working } from "./rent-level-shared.ts";

const renting = async () => (await standsHere())!.renting;
const mayCome = async () => (await standsHere())!.mayCome;
/** Waits until the dispatcher's state has that of how it rents. */
const untilRenting = (state: object) => until(`renting is ${JSON.stringify(state)}`, async () => isDeepStrictEqual(await renting(), state));

/** Each row is how things stand, the level, and what happens then. */
const SCENES: [what: string, level: string, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  [
    "a machine that was just rented is starting until a worker on it connects, also one that doesn't ask for a run yet",
    "aggressive",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look();
      assert.deepEqual(cloud.launched(), drawn(2));
      assert.deepEqual(await renting(), { rented: 2, why: null, starting: 2 });
      await connects("ubuntu@rent-10001");
      assert.deepEqual(await renting(), { rented: 2, why: null, spare: 1, starting: 1 });
      await connects("ubuntu@rent-10002");
      assert.deepEqual(await renting(), { rented: 2, why: null, spare: 1 });
    },
  ],
  ...([
    ["was stopped", (machine) => machine.leave()],
    ["vanished", (machine) => machine.vanish()],
  ] as [string, (machine: Working) => Promise<void>][]).map(([what, goes]): (typeof SCENES)[number] => [
    `a machine whose worker ${what} isn't starting, however long ago that was, and is neither that nor leaving once AWS has refused to terminate it`,
    "low",
    async ({ cloud, here, look, works }) => {
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      assert.deepEqual(await look(), []);
      await goes(machine);
      cloud.fails("You are not authorized", "terminate-instances");
      assert.deepEqual(await look(10 * MINUTE - LOOK), []);
      assert.deepEqual(await renting(), { rented: 1, why: null });
      assert.deepEqual(await look(), ["rent-1"]);
      await until("the dispatcher says that it wasn't given back", () => here.said().includes("rent-1 wasn't given back."));
      await untilRenting({ rented: 1, why: null });
    },
  ]),
  [
    "after the dispatcher starts again, a machine is starting until its worker connects to that one",
    "low",
    async ({ cloud, look, works, again }) => {
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      await look();
      assert.deepEqual(await renting(), { rented: 1, why: null });
      await again();
      await look();
      assert.deepEqual(await renting(), { rented: 1, why: null, starting: 1 });
      await works("ubuntu@rent-1");
      assert.deepEqual(await renting(), { rented: 1, why: null });
    },
  ],
  [
    "after the dispatcher starts again, a machine that has a run from before is starting until its worker tells of that run",
    "low",
    async ({ cloud, look, works, handsIn, again }) => {
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      await handsIn("a");
      await until("rent-1 has the run", () => machine.has() !== null);
      await again();
      await look();
      assert.deepEqual(await renting(), { rented: 1, why: null, starting: 1 });
      await machine.rests(); // It asks for no other run, by which the dispatcher would hear from it too.
      await untilRenting({ rented: 1, why: null });
    },
  ],
  ...(["low", "off"] as const).map((between): (typeof SCENES)[number] => [
    `a machine is starting though the worker of an earlier one of its name had connected, when that one had gone by a look at ${between}`,
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      await look();
      await machine.leave();
      cloud.takesBack("rent-1");
      await setLevel(between);
      const before = cloud.calls();
      await look();
      assert.equal(cloud.calls() > before, between === "low", "at off, AWS isn't asked while no machine has a price");
      assert.deepEqual(await renting(), { rented: 0, why: null });
      await setLevel("low");
      cloud.add("rent-1");
      await look();
      assert.deepEqual(await renting(), { rented: 1, why: null, starting: 1 });
    },
  ]),
  [
    "a machine whose worker connected at off, where no machine has a price and AWS isn't asked, isn't starting once the level has AWS list it",
    "off",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      await look();
      assert.equal(cloud.calls(), 0);
      await setLevel("low");
      await look();
      assert.deepEqual(await renting(), { rented: 1, why: null });
    },
  ],
  [
    "a machine whose worker connected and left while AWS couldn't be reached isn't starting once AWS lists it again",
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      cloud.fails("Unable to locate credentials");
      await (await works("ubuntu@rent-1")).leave();
      await look();
      assert.deepEqual(await renting(), { rented: null, why: cantReach("Unable to locate credentials").trimEnd() });
      cloud.fails(null);
      await look(5 * MINUTE); // For so long, a look doesn't ask AWS again.
      assert.deepEqual(await renting(), { rented: 1, why: null });
    },
  ],
  [
    "a machine that AWS doesn't list yet after its launch is starting, and isn't once its worker has connected and left",
    "low",
    async (scene) => {
      const { cloud, look, pass, works, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      cloud.hides();
      pass(10 * MINUTE);
      await until("a machine is launched, and the dispatcher asks whether AWS lists it", () => cloud.answeredLaunches() > 0);
      pass(MINUTE); // For so long, the dispatcher waits until AWS lists it.
      for (let looks = 0; looks < 2; looks++) await look();
      assert.deepEqual(await renting(), { rented: 1, why: null, starting: 1 });
      await (await works("ubuntu@rent-10001")).leave();
      for (let looks = 0; looks < 2; looks++) await look();
      assert.deepEqual(await renting(), { rented: 1, why: null });
    },
  ],
  [
    "before the first look, as many machines may come as the level's most leaves beyond those that have a price",
    "low",
    async () => {
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n0.16 ubuntu@rent-2\n");
      assert.deepEqual([(await renting())!.rented, await mayCome()], [null, 3]);
    },
  ],
  [
    "once the level goes to off, no machine may come, though one is still starting",
    "low",
    async ({ cloud, look }) => {
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n"); // So that AWS is asked at off too.
      cloud.add("rent-1");
      await look();
      assert.deepEqual([await renting(), await mayCome()], [{ rented: 1, why: null, starting: 1 }, 5]);
      await setLevel("off");
      assert.deepEqual([await renting(), await mayCome()], [{ rented: 1, why: null, starting: 1 }, undefined], "at once");
      assert.deepEqual(await look(), []);
      assert.deepEqual([await renting(), await mayCome()], [{ rented: 1, why: null, starting: 1 }, undefined], "and after a look at off");
    },
  ],
  ...([["switched off", "off", "this Mac\nubuntu@rent-1\n"], ["held", "held", "ubuntu@rent-1\n"]] as const).map(([what, file, text]): (typeof SCENES)[number] => [
    `a machine that is starting and is ${what} isn't one that may come, and still takes up room`,
    "low",
    async ({ cloud, look }) => {
      cloud.add("rent-1");
      cloud.add("rent-2");
      writeFileSync(dispatcherFile(file), text);
      await look();
      assert.deepEqual(await renting(), { rented: 2, why: null, starting: 2 });
      await until("only rent-2 and 3 more may come", async () => (await mayCome()) === 4); // The dispatcher reads such a file each second.
    },
  ]),
  ...([
    ["and no more once it has gone",async ({ cloud }, goesOn) => {
      goesOn();
      await untilRenting({ rented: 1, why: null, starting: 1 });
      assert.equal(await mayCome(), 5, "the one that is starting, and 4 more up to the 5 of low");
      assert.deepEqual(cloud.terminated(), ["rent-2"]);
    }],
    ["and neither that nor starting is said while AWS can't be reached", async ({ cloud, look }, goesOn) => {
      cloud.fails("Unable to locate credentials");
      assert.deepEqual(await look(), ["rent-2"], "it is still being given back");
      assert.deepEqual(await renting(), { rented: null, why: cantReach("Unable to locate credentials").trimEnd() });
      assert.equal(await mayCome(), undefined);
      goesOn();
    }],
  ] as [string, (scene: Scene, goesOn: () => void) => Promise<void>][]).map(([what, then]): (typeof SCENES)[number] => [
    `a machine that never connected is leaving, and not starting, while it is given back, ${what}`,
    "low",
    async (scene) => {
      const { cloud, look } = scene;
      cloud.add("rent-2");
      assert.deepEqual(await look(10 * MINUTE - LOOK), []);
      cloud.add("rent-1");
      const goesOn = cloud.holdsLists();
      assert.deepEqual(await look(), ["rent-2"]);
      await until("the give-back waits for its list of the machines", () => cloud.heldLists() > 0);
      assert.deepEqual(await renting(), { rented: 2, why: null, starting: 1, leaving: 1 });
      assert.equal(await mayCome(), 4, "the one that is starting, and 3 more up to the 5 of low, since the one that is leaving is still rented");
      await then(scene, goesOn);
    },
  ]),
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level), t));
