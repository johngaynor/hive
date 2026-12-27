// Starts hive: test
// For which runs that wait the dispatcher rents a machine by itself, and for which
// it rents none, and how the machines that it may still rent count when hive test
// splits a run. rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { lock } from "../../src/lock.ts";
import { setFigure, setLevel } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import type { Line } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { countedBefore, didFor, repoWithFile, startTest, tableIn, test, until } from "../dispatching.ts";
import type { Started } from "../dispatching.ts";
import { fakeRandom } from "../fake-random.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, SECOND, busyMini, drawn, isFree, sceneOf, sorted } from "./rent-level-shared.ts";
import type { HandedIn, Scene, Working } from "./rent-level-shared.ts";

/** What the tests of a run do in a scene that keeps the dispatcher's own worker busy: they say in the home folder that they began, and go on until a file there lets them end. */
const HOLDS = 'touch "$HOME/began"; until [ -e "$HOME/go" ]; do sleep 0.05; done';

/** The shards of a run that goes as so many, such as 1/2 and 2/2. */
const shardsOf = (count: number) => Array.from({ length: count }, (_, i) => `${i + 1}/${count}`);

/** Starts hive test in a repo with test-shards: true, for tests that took 800 seconds before, so that the run wants 8 shards. */
function wantsEight(t: TestContext): Started {
  countedBefore(800);
  const run = startTest(t, repoWithFile(t, true).checkout);
  t.after(() => run.process.kill("SIGKILL")); // Or it would wait for a dispatcher for good once the test has failed.
  return run;
}

/** Waits until the hive test has passed, and checks what it said of how the tests run, and how the dispatcher noted that the run was queued. */
async function wentAs(run: Started, says: string, queued: string): Promise<void> {
  assert.equal(await run.ended, 0, run.said());
  assert.deepEqual(run.said().match(/^The tests run as .*$/gm), [says]);
  assert.deepEqual(didFor(process.env.HOME!, "repo").filter((line) => line.startsWith("repo: Queued as ")), [`repo: ${queued}`]);
}
const goesAs = (shards: number, why: string) => `The tests run as ${shards} shards, ${why}, and what they print shows once all have ended.`;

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
    "no machine is rented for a run that waits for the machine that it is pinned to, and one is for a run beside it that isn't pinned",
    "low",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a", undefined, "mini");
      for (const ms of [10 * MINUTE, LOOK, 10 * MINUTE]) await look(ms);
      assert.deepEqual(cloud.launched(), []);
      await handsIn("b");
      for (const ms of [10 * MINUTE, LOOK, LOOK]) await look(ms);
      assert.deepEqual(cloud.launched(), ["rent-10001"]);
    },
  ],
  [
    "a machine is rented for a run that isn't to go to the free machine that is kept for pinned runs, once it has waited 10 minutes for the busy one, and gets it",
    "low",
    async ({ cloud, look, works, handsIn }) => {
      const mini = await works("mini");
      await handsIn("pinned", undefined, "mini");
      await until("mini has the pinned run", () => mini.has() === "/pinned");
      mini.ends({ code: 0 });
      await until("mini is free", async () => mini.has() === null && (await isFree("mini")()));
      const studio = await works("studio");
      await handsIn("first");
      await until("studio has a run", () => studio.has() === "/first");
      await handsIn("a");
      await look(10 * MINUTE - LOOK);
      assert.deepEqual(cloud.launched(), []);
      await look();
      assert.deepEqual(cloud.launched(), drawn(1));
      const rented = await works("ubuntu@rent-10001");
      await until("rent-10001 has the run", () => rented.has() === "/a");
      assert.equal(mini.has(), null);
    },
  ],
  [
    "a machine is rented for each shard of a run that has waited 10 minutes while a machine has another one, up to the 5 of low, and none more while each of those has a shard and 2 wait",
    "low",
    async ({ cloud, look, works, handsIn }) => {
      const mini = await works("mini");
      for (const shard of shardsOf(8)) await handsIn("split", shard);
      await until("mini has a shard", () => mini.has() === "/split");
      await look(10 * MINUTE - LOOK);
      assert.deepEqual(cloud.launched(), []);
      await look();
      assert.deepEqual(cloud.launched(), drawn(5));
      const rented: Working[] = [];
      for (const name of drawn(5)) rented.push(await works(`ubuntu@${name}`));
      await until("each has a shard", () => rented.every(({ has }) => has() === "/split"));
      const { waiting, rentsEachShard } = (await standsHere())!;
      assert.deepEqual([waiting, rentsEachShard], [2, true], "the dispatcher says that it rents for each shard");
      for (const ms of [LOOK, 10 * MINUTE]) await look(ms);
      assert.deepEqual(cloud.launched(), drawn(5));
    },
  ],
  ...([
    ["a machine had one of them for 6 minutes and it went back", async (scene) => {
      await busyMini(scene);
      const studio = await scene.works("studio");
      for (const shard of shardsOf(2)) await scene.handsIn("split", shard);
      await until("studio has a shard", () => studio.has() === "/split");
      await scene.look(6 * MINUTE);
      await studio.leave();
    }],
    ["the dispatcher started again after 6 minutes", async (scene) => {
      const mini = await scene.works("mini");
      const runs = [await scene.handsIn("first")];
      await until("mini has a run", () => mini.has() === "/first");
      for (const shard of shardsOf(2)) runs.push(await scene.handsIn("split", shard));
      await scene.look(6 * MINUTE);
      await scene.again();
      for (const { goesOn } of runs) await goesOn();
    }],
  ] as [string, (scene: Scene) => Promise<void>][]).map(([what, happens]): (typeof SCENES)[number] => [
    `a machine is rented for each of 2 shards 10 minutes after they were handed in, also when ${what}`,
    "low",
    async (scene) => {
      await happens(scene);
      await scene.look(4 * MINUTE - LOOK);
      assert.deepEqual(scene.cloud.launched(), []);
      await scene.look();
      assert.deepEqual(scene.cloud.launched(), drawn(2));
    },
  ]),
  [
    "8 shards of one run count as one towards the 5 runs from which on none has to wait, and once 4 other runs wait too, as many machines are rented as moderate does at most",
    "moderate",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      for (const shard of shardsOf(8)) await handsIn("split", shard);
      await look();
      assert.deepEqual(cloud.launched(), []);
      for (const name of ["a", "b", "c", "d"]) await handsIn(name);
      await look();
      assert.deepEqual(cloud.launched(), drawn(8));
    },
  ],
  ...([
    ["a hive test of an older hive marked to rent at once", { rents: "yes" }, async () => {}],
    ["an older hive marked in the table to rent at once, before the dispatcher started again", {}, async (scene, runs) => {
      const table = tableIn(process.env.HOME!, false);
      try {
        table.exec("ALTER TABLE runs ADD COLUMN rents TEXT; UPDATE runs SET rents = 'yes' WHERE shard <> ''"); // A new table has no such column.
      } finally {
        table.close();
      }
      await scene.again();
      for (const { goesOn } of runs) await goesOn();
    }],
  ] as [string, Record<string, string>, (scene: Scene, runs: HandedIn[]) => Promise<void>][]).map(([what, told, happens]): (typeof SCENES)[number] => [
    `4 shards of one run that ${what} wait the 5 minutes, and count as one towards the 5 runs from which on none has to, so a run beside them waits too`,
    "moderate",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      const mini = await works("mini");
      const runs = [await handsIn("first")];
      await until("mini has a run", () => mini.has() === "/first");
      for (const shard of shardsOf(4)) runs.push(await handsIn("split", shard, undefined, told));
      runs.push(await handsIn("a"));
      await happens(scene, runs);
      for (const ms of [LOOK, 5 * MINUTE - 2 * LOOK]) {
        await look(ms);
        assert.deepEqual(cloud.launched(), []);
      }
      await look();
      assert.deepEqual(cloud.launched(), drawn(5));
    },
  ]),
  ...([
    [6, 8, "by how long they took before", "Queued as 8 shards, as wanted"],
    [5, 7, "one for each machine that could take them", "Queued as 7 shards of 8 wanted: only 7 machines could take them"],
  ] as [room: number, shards: number, why: string, queued: string][]).map(([room, shards, why, queued]): (typeof SCENES)[number] => [
    `a run that wants 8 shards, with 2 machines free and room to rent ${room}, goes as ${shards}, and each machine that is rented takes one that waits`,
    "aggressive",
    async ({ cloud, look, works }, t) => {
      await setFigure("aggressive", "most", String(room));
      await look();
      const machines = [await works("mini"), await works("studio")];
      const run = wantsEight(t);
      await until(`2 shards run and ${room} wait`, async () => machines.every(({ has }) => has() === run.checkout) && (await standsHere())!.waiting === room);
      await look();
      assert.deepEqual(cloud.launched(), drawn(room));
      for (const name of drawn(room)) machines.push(await works(`ubuntu@${name}`));
      await until("each machine has a shard", () => machines.every(({ has }) => has() === run.checkout));
      for (const machine of machines) machine.passAll();
      await wentAs(run, goesAs(shards, why), queued);
    },
  ]),
  [
    "a run that wants 8 shards goes as 6 with 1 machine of the human's own, 5 to rent at most, and 2 of those rented, of which one is connected and one is starting",
    "aggressive",
    async (scene, t) => {
      const { cloud, look, works, handsIn } = scene;
      await setFigure("aggressive", "most", "5");
      const mini = await busyMini(scene);
      await handsIn("a");
      await look();
      assert.deepEqual(cloud.launched(), drawn(2));
      const rented = await works("ubuntu@rent-10001");
      await until("rent-10001 has the run", () => rented.has() === "/a");
      const run = wantsEight(t);
      await until("6 shards wait", async () => (await standsHere())!.waiting === 6);
      for (const machine of [mini, rented]) machine.passAll();
      await wentAs(run, goesAs(6, "one for each machine that could take them"), "Queued as 6 shards of 8 wanted: only 6 machines could take them");
    },
  ],
  ...([
    ["at off", "off", async () => {}],
    ["while the dispatcher can't rent", "aggressive", async ({ cloud, look }) => {
      cloud.fails("Unable to locate credentials");
      await look();
      assert.notEqual((await standsHere())!.renting!.why, null);
    }],
  ] as [string, string, (scene: Scene) => Promise<void>][]).map(([what, level, arrange]): (typeof SCENES)[number] => [
    `a run that wants 8 shards goes as one ${what} with 1 machine connected`,
    level,
    async (scene, t) => {
      await arrange(scene);
      (await scene.works("mini")).passAll();
      await wentAs(wantsEight(t), "The tests run as one, since only 1 machine could take them.", "Queued as one run of 8 wanted: only 1 machine could take them");
    },
  ]),
  [
    "a machine that isn't connected yet takes one waiting run, and another one is rented only for a second run",
    "low",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(5 * MINUTE);
      await handsIn("b"); // Its time is over before the first machine has been without a worker for too long.
      for (const ms of [5 * MINUTE, LOOK, LOOK]) await look(ms);
      assert.deepEqual(cloud.launched(), ["rent-10001"]);
      for (const ms of [5 * MINUTE - 2 * LOOK, LOOK, LOOK]) await look(ms);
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
      await look(5 * MINUTE);
      await handsIn("b"); // Its time is over 5 minutes after that of the first.
      cloud.hides();
      for (const [i, ms] of [5 * MINUTE, 4 * MINUTE - 3 * LOOK].entries()) {
        pass(ms);
        await until("a machine is launched, and the dispatcher asks whether AWS lists it", () => cloud.answeredLaunches() > i);
        pass(MINUTE); // For so long, the dispatcher waits until AWS lists it, from when it first asks.
        for (let looks = 0; looks < 3; looks++) await look();
        assert.deepEqual(cloud.launched(), drawn(i + 1));
      }
    },
  ],
  ...([["fails there before any test starts", { code: 7 }], ["can't be started there", { unstarted: "just isn't installed" }]] as [string, Line][]).map(([what, how]): (typeof SCENES)[number] => [
    `another machine is rented for a run that ${what}, though the first is free, and gets it`,
    "moderate",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(5 * MINUTE);
      const first = await works("ubuntu@rent-10001");
      await until("rent-10001 has the run", () => first.has() !== null);
      first.ends(how);
      await until("rent-10001 is free", async () => first.has() === null && (await isFree("ubuntu@rent-10001")()));
      await handsIn("b"); // Or rent-10001 would be given back before the time of a is over, which waits anew from when it went back.
      await until("rent-10001 has the other run", () => first.has() === "/b");
      assert.deepEqual(await look(5 * MINUTE - LOOK), []);
      first.ends({ code: 0 });
      await until("rent-10001 is free again", async () => first.has() === null && (await isFree("ubuntu@rent-10001")()));
      for (let looks = 0; looks < 3; looks++) assert.deepEqual(await look(), [], "rent-10001 stays");
      assert.deepEqual(cloud.launched(), ["rent-10001", "rent-10002"]);
      const second = await works("ubuntu@rent-10002");
      await until("rent-10002 has the run", () => second.has() === "/a");
    },
  ]),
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
      assert.deepEqual(cloud.launched(), ["rent-10001"]);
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
      assert.deepEqual(scene.cloud.launched(), drawn(1));
    },
  ]),
  ...([
    ["the human's own", "mini", ["a"]],
    ["a rented one", "ubuntu@rent-1", ["a", "b"]], // While it is about to ask for a run, for a minute at most, it takes one of the two in any case.
  ] as [string, string, string[]][]).flatMap(([what, name, waiting]): (typeof SCENES)[number][] => {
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
          assert.equal(scene.cloud.launched()[0], "rent-10001");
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
          assert.deepEqual(scene.cloud.launched(), drawn(waiting.length));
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
      assert.deepEqual(cloud.launched(), drawn(1));
      writeFileSync(path.join(home, "go"), "");
      assert.equal(await own.ended, 0, own.said());
    },
    HOLDS,
  ],
  [
    "a run that has waited 4 minutes when 5 are set has its machine once it has waited 5, with no restart",
    "low",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(4 * MINUTE);
      await setFigure("low", "wait", "5m");
      await look(MINUTE - LOOK);
      assert.deepEqual(cloud.launched(), []);
      await look();
      assert.deepEqual(cloud.launched(), drawn(1));
    },
  ],
  [
    "a run that has waited 9 minutes when 20 are set, and none at another level, has its machine once it has waited 20",
    "low",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(9 * MINUTE);
      await setFigure("low", "wait", "20m");
      await setFigure("moderate", "wait", "0m");
      for (const ms of [MINUTE, 10 * MINUTE - LOOK]) await look(ms);
      assert.deepEqual(cloud.launched(), []);
      await look();
      assert.deepEqual(cloud.launched(), drawn(1));
    },
  ],
  [
    "up to as many machines are rented as are set by the next look, with no restart, and once fewer are set than are rented, no run ends, none is given back for it, and none is rented until fewer are",
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      const runs: HandedIn[] = [];
      for (const name of ["a", "b", "c", "d", "e"]) runs.push(await handsIn(name));
      await look(9 * MINUTE);
      await setFigure("low", "most", "2");
      for (const ms of [MINUTE, LOOK]) {
        await look(ms);
        assert.deepEqual(cloud.launched(), drawn(2));
      }
      await setFigure("low", "most", "3");
      await look();
      assert.deepEqual(cloud.launched(), drawn(3));
      const machines: Working[] = [];
      for (const name of drawn(3)) {
        const machine = await works(`ubuntu@${name}`);
        await until(`${name} has a run`, () => machine.has() !== null);
        machines.push(machine);
      }
      await setFigure("low", "most", "2");
      for (const ms of [LOOK, 10 * MINUTE]) assert.deepEqual(await look(ms), []);
      assert.deepEqual([cloud.launched().length, cloud.terminated(), runs.filter(({ hasEnded }) => hasEnded()).length], [3, [], 0]);
      assert.ok(machines.every(({ has }) => has() !== null), "each has its run");
      for (const [i, launched] of [[0, []], [1, ["rent-10004"]]] as const) { // First 2 are left, and then 1.
        await machines[i]!.rests();
        await machines[i]!.leave();
        cloud.takesBack(drawn(3)[i]!);
        await look();
        assert.deepEqual(cloud.launched().slice(3), launched);
      }
    },
  ],
  [
    "4 runs that have just begun to wait have no machine when 5 are set as the burst, and one each at the next look once 4 are, with no restart",
    "low",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      for (const name of ["a", "b", "c", "d"]) await handsIn(name);
      await setFigure("low", "burst", "5");
      await look();
      assert.deepEqual(cloud.launched(), []);
      await setFigure("low", "burst", "4");
      await look();
      assert.deepEqual(cloud.launched(), drawn(4));
    },
  ],
  [
    "5 runs wait 5 minutes for a machine each when never is set as the burst",
    "moderate",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await setFigure("moderate", "burst", "never");
      await busyMini(scene);
      for (const name of ["a", "b", "c", "d", "e"]) await handsIn(name);
      await look(5 * MINUTE - LOOK);
      assert.deepEqual(cloud.launched(), []);
      await look();
      assert.deepEqual(cloud.launched(), drawn(5));
    },
  ],
  [
    "a dispatcher that runs keeps the 5 minutes that are set when the file of the figures can't be used any more, and says why once each time that it no longer can",
    "low",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      const file = dispatcherFile("rent-figures.json");
      const said = () => here.said().split(`${file} can't be used, since it isn't JSON. Put it right, or remove it for hive's own figures.\n`).length - 1;
      await setFigure("low", "wait", "5m");
      await look();
      await busyMini(scene);
      await handsIn("a");
      writeFileSync(file, "{");
      await look(5 * MINUTE - LOOK);
      assert.deepEqual([cloud.launched(), said()], [[], 1]);
      await look();
      assert.deepEqual([cloud.launched(), said()], [drawn(1), 1]);
      writeFileSync(file, "{}");
      await look();
      writeFileSync(file, "{");
      await look();
      assert.equal(said(), 2);
    },
  ],
  ...([["low", 1], ["moderate", 1], ["aggressive", 2], ["max", 32]] as const).map(([level, rents]): (typeof SCENES)[number] => [
    `a dispatcher that starts at ${level} with a file of the figures that can't be used rents nothing, says why once, and rents ${rents} once the file is right`,
    "off",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      const file = dispatcherFile("rent-figures.json");
      await setLevel(level, level === "max" ? "2h" : undefined);
      writeFileSync(file, '{"low":{"wait":61}}');
      await scene.again();
      await busyMini(scene);
      await handsIn("a");
      for (const ms of [10 * MINUTE, LOOK, LOOK]) await look(ms);
      assert.deepEqual(cloud.tries(), []);
      assert.equal(scene.here.said().split(`${file} can't be used, since it has 61 as wait at low, `).length - 1, 1);
      writeFileSync(file, '{"low":{"wait":6}}');
      await look();
      assert.deepEqual(sorted(cloud.launched()), drawn(rents));
    },
  ]),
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
        assert.deepEqual((await standsHere())!.renting, { rented: 32, why: null, starting: 32 });
      }
    },
  ],
];

for (const [what, level, play, just] of SCENES) test(what, async (t) => play(await sceneOf(t, level, just), t));
