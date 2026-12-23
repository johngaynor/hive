// Starts hive: test
// For which runs that wait the dispatcher rents a machine by itself, and for which
// it rents none. rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { lock } from "../../src/lock.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import type { Line } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { startTest, test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, SECOND, busyMini, isFree, names, sceneOf } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

/** What the tests of a run do in a scene that keeps the dispatcher's own worker busy: they say in the home folder that they began, and go on until a file there lets them end. */
const HOLDS = 'touch "$HOME/began"; until [ -e "$HOME/go" ]; do sleep 0.05; done';

/** Each row is how things stand, the level, or null when none was set, what happens then, and what the tests of a run do on the dispatcher's own worker, if a scene uses it. */
const SCENES: [what: string, level: string | null, play: (scene: Scene, t: TestContext) => Promise<void>, just?: string][] = [
  [
    "no machine is rented for a run that a free machine of the human's own takes",
    "low",
    async ({ cloud, look, works, handsIn }) => {
      const mini = await works("mini");
      await handsIn("a");
      await until("mini has it", () => mini.has() !== null);
      await look();
      await look(10 * MINUTE); // A run that waited would have a machine by now.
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
      await look(10 * MINUTE);
      assert.deepEqual(cloud.launched(), ["rent-1"]);
      const rented = await works("ubuntu@rent-1");
      await until("it has a shard", () => rented.has() !== null);
      await look();
      await look();
      await look(10 * MINUTE);
      assert.deepEqual(cloud.launched(), ["rent-1"]);
    },
  ],
  [
    "a machine that is rented under a name that was left switched off takes the waiting run, and no second one is rented for it",
    "low",
    async (scene) => {
      const { cloud, here, look, works, handsIn } = scene;
      await busyMini(scene);
      writeFileSync(dispatcherFile("off"), "this Mac\nubuntu@rent-1\n");
      await handsIn("a");
      for (const ms of [10 * MINUTE, LOOK, LOOK]) await look(ms);
      assert.deepEqual(cloud.launched(), ["rent-1"]);
      assert.match(here.said(), /^rent-1 was switched off for test runs, and is switched on for the new machine\.\n[^]*^Rented rent-1, /m);
      assert.equal(readFileSync(dispatcherFile("off"), "utf8"), "this Mac\n");
      const machine = await works("ubuntu@rent-1");
      await until("rent-1 has the run", () => machine.has() !== null);
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
    },
  ],
  [
    "a machine that isn't connected yet takes one waiting run, and another one is rented only for a second run",
    "low",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(5 * MINUTE);
      await handsIn("b"); // Its time is over before rent-1 has been without a worker for too long.
      for (const ms of [5 * MINUTE, LOOK, LOOK]) await look(ms);
      assert.deepEqual(cloud.launched(), ["rent-1"]);
      for (const ms of [5 * MINUTE - 2 * LOOK, LOOK, LOOK]) await look(ms);
      assert.deepEqual(cloud.launched(), ["rent-1", "rent-2"]);
    },
  ],
  [
    "a machine that AWS doesn't list yet after its launch takes one waiting run and keeps its name",
    "low",
    async (scene) => {
      const { cloud, look, pass, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(5 * MINUTE);
      await handsIn("b"); // Its time is over 5 minutes after that of the first.
      cloud.hides();
      for (const [i, ms] of [5 * MINUTE, 4 * MINUTE - 3 * LOOK].entries()) {
        pass(ms);
        await until("a machine is launched, and the dispatcher asks whether AWS lists it", () => cloud.answeredLaunches() > i);
        pass(MINUTE); // For so long, the dispatcher waits until AWS lists it, from when it first asks.
        for (let looks = 0; looks < 3; looks++) await look();
        assert.deepEqual(cloud.launched(), names(i + 1));
      }
    },
  ],
  ...([["fails there before any test starts", { code: 7 }], ["can't be started there", { unstarted: "just isn't installed" }]] as [string, Line][]).map(([what, how]): (typeof SCENES)[number] => [
    `another machine is rented for a run that ${what}, though the first is free, and gets it`,
    "moderate", // At low, the first is given back before the run's time is over.
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look();
      const first = await works("ubuntu@rent-1");
      await until("rent-1 has the run", () => first.has() !== null);
      first.ends(how);
      await until("rent-1 is free", async () => first.has() === null && (await isFree("ubuntu@rent-1")()));
      for (let i = 0; i < 3; i++) await look();
      assert.deepEqual(cloud.launched(), ["rent-1", "rent-2"]);
      const second = await works("ubuntu@rent-2");
      await until("rent-2 has the run", () => second.has() === "/a");
    },
  ]),
  [
    "a machine for a run that couldn't be started on rent-1 gets another name, also once rent-1 is given back",
    "low",
    async (scene) => {
      const { cloud, here, look, works, handsIn } = scene;
      await busyMini(scene);
      cloud.add("rent-1");
      const first = await works("ubuntu@rent-1");
      await handsIn("a");
      await until("rent-1 has the run", () => first.has() !== null);
      first.ends({ unstarted: "just isn't installed" });
      await until("rent-1 is free", async () => first.has() === null && (await isFree("ubuntu@rent-1")()));
      assert.deepEqual(await look(3 * MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      await first.leave();
      await until("it is given back", () => here.said().includes("Gave rent-1 back.\n"));
      await look(7 * MINUTE);
      assert.deepEqual(cloud.launched(), ["rent-2"]);
    },
  ],
  [
    "a machine is rented for a run that the free machine of the human's own couldn't start, 10 minutes after it went back from there",
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(); // It has seen the run wait by now, also if it only noted that as it looks.
      await look(6 * MINUTE);
      const studio = await works("studio");
      await until("studio has the run", () => studio.has() !== null);
      studio.ends({ unstarted: "just isn't installed" }); // Within the same moment of the test's clock.
      await until("studio is free", async () => studio.has() === null && (await isFree("studio")()));
      await look(10 * MINUTE - LOOK);
      assert.deepEqual(cloud.launched(), []);
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
    },
  ],
  ...([
    ["couldn't start", async ({ works, handsIn }) => {
      const mini = await works("mini");
      await handsIn("a");
      await until("mini has the run", () => mini.has() === "/a");
      mini.ends({ unstarted: "just isn't installed" });
      await until("mini is free", async () => mini.has() === null && (await isFree("mini")()));
      await handsIn("b");
      await until("mini has another run", () => mini.has() === "/b");
    }],
    ...([["switched off", "off", "this Mac\nmini\n"], ["held", "held", "mini\n"]] as const).map(([what, file, text]) => [`can't take, since it is ${what}`, async (scene: Scene) => {
      await busyMini(scene);
      writeFileSync(dispatcherFile(file), text);
      await scene.handsIn("a");
    }]),
    ["can't take, since it says after its run that it can't run the tests", async (scene) => {
      const mini = await busyMini(scene);
      await scene.handsIn("a");
      await mini.rests("just isn't installed");
    }],
  ] as [string, (scene: Scene) => Promise<void>][]).map(([what, arrange]): (typeof SCENES)[number] => [
    `a machine is rented at once for a run that the one busy machine ${what}`,
    "low",
    async (scene) => {
      await scene.connects("studio"); // It hasn't asked for a run yet, so the run isn't ended as one that no machine can take.
      await arrange(scene);
      await scene.look();
      assert.deepEqual(scene.cloud.launched(), ["rent-1"]);
    },
  ]),
  ...([
    ["the human's own", "mini", ["a"], "rent-1"],
    ["a rented one", "ubuntu@rent-1", ["a", "b"], "rent-2"], // As one that is about to ask for a run, it takes one of the two in any case.
  ] as [string, string, string[], string][]).flatMap(([what, name, waiting, next]): (typeof SCENES)[number][] => {
    /** Has that machine take a run, and the others wait for it. */
    const busy = async ({ cloud, works, handsIn }: Scene) => {
      if (name !== "mini") {
        cloud.add("rent-1");
        writeFileSync(dispatcherFile("prices"), `0.16 ${name}\n`);
      }
      const machine = await works(name);
      await handsIn("first");
      await until("it has a run", () => machine.has() !== null);
      for (const run of waiting) await handsIn(run);
      return machine;
    };
    return [
      [
        `runs wait 10 minutes while the one busy machine is ${what}`,
        "low",
        async (scene) => {
          await busy(scene);
          await scene.look(10 * MINUTE - LOOK);
          assert.deepEqual(scene.cloud.launched(), []);
          await scene.look();
          assert.equal(scene.cloud.launched()[0], next);
        },
      ],
      [
        `no machine is rented while the one machine, ${what}, has just ended a run and is about to ask for the next, for a minute at most`,
        "low",
        async (scene) => {
          const machine = await busy(scene);
          await machine.rests();
          for (const ms of [LOOK, MINUTE - LOOK - SECOND]) await scene.look(ms);
          assert.deepEqual(scene.cloud.launched(), []);
          await scene.look();
          assert.deepEqual(scene.cloud.launched(), [next]);
        },
      ],
    ];
  }),
  [
    "a run waits 10 minutes for the dispatcher's own worker while that is the one busy machine",
    "low",
    async (scene, t) => {
      const { cloud, look, handsIn } = scene;
      const home = process.env.HOME!;
      writeFileSync(dispatcherFile("off"), "");
      await until("the dispatcher's own worker is there and switched on", async () => (await standsHere())!.machines.some(({ isOwn, isConnected, isOff }) => isOwn && isConnected && !isOff));
      const own = startTest(t);
      await until("the dispatcher's own worker has a run", () => existsSync(path.join(home, "began")) || own.process.exitCode !== null);
      assert.equal(own.process.exitCode, null, own.said() + scene.here.said());
      await handsIn("a");
      await look(10 * MINUTE - LOOK);
      assert.deepEqual(cloud.launched(), []);
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
      writeFileSync(path.join(home, "go"), "");
      assert.equal(await own.ended, 0, own.said());
    },
    HOLDS,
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
      await look(10 * MINUTE);
      await look();
      assert.deepEqual([cloud.launched(), said(), (await standsHere())!.renting], [[], before, { rented: 0, why: null }]);
      free();
      await look();
      assert.deepEqual(cloud.launched(), ["rent-1"]);
    },
  ],
  [
    "31 machines are rented for 32 runs that wait while a connected worker that AWS doesn't list has the name rent-1",
    "aggressive",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      await busyMini(scene);
      cloud.add("rent-1", false);
      await connects("ubuntu@rent-1", "just isn't installed"); // So it takes none of the runs.
      for (let i = 0; i < 32; i++) await handsIn(`run-${i}`);
      for (let i = 0; i < 3; i++) {
        await look();
        assert.deepEqual(cloud.launched(), names(32).slice(1));
        assert.deepEqual((await standsHere())!.renting, { rented: 31, why: null });
      }
    },
  ],
];

for (const [what, level, play, just] of SCENES) test(what, async (t) => play(await sceneOf(t, level, just), t));
