// Starts hive: none
// When the dispatcher gives back a machine that is rented, and when it keeps it.
// rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { setLevel } from "../../src/runner/level.ts";
import { switchMachine } from "../../src/runner/off.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { readScaled } from "../../src/runner/scaler-log.ts";
import type { GaveBack } from "../../src/runner/scaler-log.ts";
import { test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { DAY, LOOK, SECOND, allEnded, busyMini, drawn, givenBackAtOnce, isFree, sceneOf, sorted, spiked } from "./rent-level-shared.ts";
import type { Scene, Working } from "./rent-level-shared.ts";

/** Writes that to the file of the idle time, or puts a folder in its place for null, and gives back its path. */
function setIdleFile(text: string | null): string {
  const file = dispatcherFile("rent-idle");
  if (text === null) mkdirSync(file);
  else writeFileSync(file, text);
  return file;
}

/** Each row is how things stand, the level, or null when none was set, and what happens then. */
const SCENES: [what: string, level: string | null, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  [
    "a machine that never connects is terminated 10 minutes after its launch, and the dispatcher says so",
    "low",
    async ({ cloud, here, look }) => {
      cloud.add("rent-1");
      assert.deepEqual(await look(10 * MINUTE - LOOK), []);
      assert.deepEqual(await look(), ["rent-1"]);
      await until("the dispatcher says so", () => here.said().includes("No worker on rent-1 was connected for 10 minutes, so its machine was terminated.\n"));
      assert.deepEqual(cloud.terminated(), ["rent-1"]);
    },
  ],
  [
    "a machine whose worker left while AWS couldn't be reached is terminated 10 minutes after that, and not at the first look that works",
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      cloud.fails("Unable to locate credentials");
      await look();
      await look(60 * MINUTE);
      await machine.leave();
      cloud.fails(null);
      assert.deepEqual(await look(5 * MINUTE), []);
      assert.deepEqual(await look(5 * MINUTE), ["rent-1"]);
    },
  ],
  [
    "a machine with no worker gets 10 minutes from when the dispatcher's computer wakes up",
    "low",
    async ({ cloud, look }) => {
      cloud.add("rent-1");
      assert.deepEqual(await look(DAY / 2), []); // More than a third of the lease, which counts as sleep.
      assert.deepEqual(await look(10 * MINUTE), ["rent-1"]);
    },
  ],
  [
    "a machine with a second worker whose name starts with # is given back",
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      for (const name of ["#x@rent-1", "ubuntu@rent-1"]) await works(name);
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
    },
  ],
  [
    "a machine that the human switches on while the dispatcher waits for its run stays, and is given back once it is idle again",
    "low",
    async ({ cloud, here, look, works, handsIn }) => {
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      const goesOn = cloud.holdsLists();
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
      const run = await handsIn("a"); // It isn't switched off yet, since that waits for AWS.
      await until("it has a run", () => machine.has() !== null);
      goesOn();
      await until("the dispatcher waits", () => here.said().includes("Waiting for the run on rent-1 to end.\n"));
      await switchMachine("rent-1", false);
      await until("it says that the machine stays", () => here.said().includes("rent-1 was switched on for test runs while it was being given back, so it stays.\n"));
      assert.deepEqual(await look(), []);
      machine.passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-1"));
      assert.deepEqual([await look(MINUTE), cloud.terminated()], [["rent-1"], []]);
      await until("it is terminated", () => cloud.terminated().length > 0);
    },
  ],
  [
    "at off, a machine is given back also when the file of the prices can't be read",
    null,
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      mkdirSync(dispatcherFile("prices"));
      await works("ubuntu@rent-1");
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
    },
  ],
  [
    "with no level set, a machine that was rented by hand is given back as soon as it has no run, and one without the tag stays",
    null,
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      for (const [name, isTagged] of [["rent-1", true], ["rent-2", false]] as const) cloud.add(name, isTagged);
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n0.16 ubuntu@rent-2\n");
      const machine = await works("ubuntu@rent-1");
      const run = await handsIn("a");
      await until("it has a run", () => machine.has() !== null);
      await works("ubuntu@rent-2");
      await look();
      await look();
      await look();
      assert.deepEqual(cloud.terminated(), []);
      machine.passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-1"));
      await givenBackAtOnce(scene, "rent-1");
      await machine.leave();
      await look();
      await look();
      assert.deepEqual(cloud.terminated(), ["rent-1"]);
      assert.deepEqual(cloud.launched(), []);
    },
  ],
  ...([
    ["hasn't asked for a run 2 minutes after it connected", undefined, 2 * MINUTE],
    ["says at first that it can't run the tests", "just isn't installed", LOOK],
  ] as [string, string | undefined, number][]).map(([what, unable, ms]): (typeof SCENES)[number] => [
    `at off, a machine that ${what} isn't given back while a run waits, takes it, and is given back once it has no run`,
    "off",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      cloud.add("rent-1");
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n");
      await busyMini(scene);
      const run = await handsIn("a");
      const connected = await connects("ubuntu@rent-1", unable);
      assert.deepEqual(await look(ms), []);
      const machine = await connected.asks();
      await until("rent-1 has the run", () => machine.has() === "/a");
      machine.passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-1"));
      await givenBackAtOnce(scene, "rent-1");
      assert.deepEqual([cloud.launched(), cloud.terminated()], [[], ["rent-1"]]);
    },
  ]),
  [
    "at off, a machine that goes on saying that it can't run the tests is given back a minute after it first said so, though a run waits",
    "off",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      cloud.add("rent-1");
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n");
      await busyMini(scene);
      await handsIn("a");
      const connected = await connects("ubuntu@rent-1", "just isn't installed");
      for (let i = 0; i < 3; i++) {
        assert.deepEqual(await look(), []);
        await connected.repeats();
      }
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  ...([["switched off", "off"], ["held", "held"]] as const).map(([what, file]): (typeof SCENES)[number] => [
    `at off, a machine that is ${what} and says that it can't run the tests is given back at the first look, though a run waits`,
    "off",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      cloud.add("rent-1");
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n");
      appendFileSync(dispatcherFile(file), "ubuntu@rent-1\n");
      await busyMini(scene);
      await handsIn("a");
      await connects("ubuntu@rent-1", "just isn't installed");
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ]),
  [
    "a machine whose waiting run another one took while AWS couldn't be reached is given back a minute after that, and not at the first look that works",
    "low",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      cloud.add("rent-1");
      const mini = await busyMini(scene);
      await connects("ubuntu@rent-1");
      await handsIn("a");
      cloud.fails("Unable to locate credentials");
      for (const ms of [LOOK, 5 * MINUTE - 2 * LOOK]) assert.deepEqual(await look(ms), []);
      mini.ends({ code: 0 });
      await until("mini has the run", () => mini.has() === "/a");
      cloud.fails(null);
      const calls = cloud.calls();
      assert.deepEqual(await look(2 * LOOK), [], "the first look that AWS answers");
      assert.ok(cloud.calls() > calls, "AWS is asked again 5 minutes after it failed");
      assert.deepEqual(await look(), []);
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  [
    "a machine that a run waited for is given back a minute after another one took that run",
    "low",
    async (scene) => {
      const { cloud, look, connects, handsIn } = scene;
      cloud.add("rent-1");
      const mini = await busyMini(scene);
      await connects("ubuntu@rent-1");
      await handsIn("a");
      assert.deepEqual(await look(5 * MINUTE), []);
      mini.ends({ code: 0 });
      await until("mini has the run", () => mini.has() === "/a");
      assert.deepEqual(await look(MINUTE - LOOK), []);
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  [
    "a spiked machine is given back once it has been connected with no run for a minute, and not at 59 seconds, and its line says why",
    "low",
    async (scene) => {
      const { cloud, look, pass, works } = scene;
      await spiked(scene, 2);
      const first = await works("ubuntu@rent-10001");
      pass(SECOND);
      await works("ubuntu@rent-10002");
      assert.deepEqual(await look(MINUTE - SECOND), ["rent-10001"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      await first.leave();
      const lines = () => readScaled().filter(({ did }) => did === "gave-back") as GaveBack[];
      await until("there is a line", () => lines().length > 0);
      assert.deepEqual(lines().map(({ machines, why }) => [machines, why]), [[["rent-10001"], "idle for 1 min, with no run waiting"]]);
    },
  ],
  [
    "a spiked machine isn't given back while a run waits that it could take, and is a minute after another one took that run",
    "low",
    async (scene) => {
      const { look, connects, handsIn } = scene;
      const mini = await busyMini(scene);
      await spiked(scene, 1);
      await connects("ubuntu@rent-10001");
      await handsIn("a");
      assert.deepEqual(await look(5 * MINUTE), []);
      mini.ends({ code: 0 });
      await until("mini has the run", () => mini.has() === "/a");
      assert.deepEqual(await look(MINUTE - LOOK), []);
      assert.deepEqual(await look(), ["rent-10001"]);
    },
  ],
  [
    "spiked machines that are still starting are waited for, for 10 minutes",
    "low",
    async (scene) => {
      const { look } = scene;
      await spiked(scene, 32);
      assert.deepEqual(await look(10 * MINUTE - LOOK), []);
      assert.deepEqual(sorted(await look()), drawn(32));
    },
  ],
  [
    "none of 32 spiked machines is given back for being over the cap of 5, and low rents no more until fewer than 5 are rented",
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await spiked(scene, 32);
      const machines: Working[] = [];
      for (const name of drawn(5)) {
        const machine = await works(`ubuntu@${name}`);
        await handsIn(`run for ${name}`);
        await until(`${name} has a run`, () => machine.has() !== null);
        machines.push(machine);
      }
      await handsIn("waits");
      assert.deepEqual([await look(), cloud.launched().length], [[], 32]);
      for (const name of drawn(27, 5)) cloud.takesBack(name);
      assert.deepEqual([await look(10 * MINUTE), cloud.launched().length], [[], 32], "5 are rented, and a run has waited for 10 minutes");
      await machines[0]!.rests();
      await machines[0]!.leave();
      cloud.takesBack("rent-10001");
      await look();
      assert.deepEqual(cloud.launched().slice(32), ["rent-10033"]);
    },
  ],
  [
    "at off, a spiked machine with no run is given back at the next look, and one with a run once that has ended",
    "low",
    async (scene) => {
      const { here, cloud, look, works, handsIn } = scene;
      await spiked(scene, 2);
      const busy = await works("ubuntu@rent-10001");
      const run = await handsIn("a");
      await until("it has a run", () => busy.has() !== null);
      const idle = await works("ubuntu@rent-10002");
      await setLevel("off");
      assert.deepEqual(await look(), ["rent-10002"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      await idle.leave();
      await until("it is given back", () => here.said().includes("Gave rent-10002 back.\n"));
      assert.deepEqual(await look(), []);
      busy.passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-10001"));
      await givenBackAtOnce(scene, "rent-10001");
    },
  ],
  [
    "an idle time that is set while the dispatcher runs counts at its next look, whether it is longer or shorter",
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      assert.deepEqual(await look(MINUTE - LOOK), []);
      setIdleFile("5\n");
      for (const ms of [LOOK, MINUTE]) assert.deepEqual(await look(ms), []);
      setIdleFile("2\n");
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  ...["0\n", "61\n", "1.5\n", "5m\n", "", null].map((text): (typeof SCENES)[number] => [
    `a dispatcher that starts with ${text === null ? "a folder in place of the file of the idle time" : `${JSON.stringify(text)} as the idle time`} gives a machine back after 1 minute, and says why once`,
    "low",
    async (scene) => {
      const { cloud, look, works } = scene;
      const file = setIdleFile(text);
      await scene.again();
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      for (let i = 0; i < 3; i++) assert.deepEqual(await look(), []);
      assert.deepEqual(await look(), ["rent-1"]);
      const why = text === null ? `The idle time can't be read from ${file}: EISDIR` : `${file} has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.\n`;
      assert.equal(scene.here.said().split(why).length - 1, 1);
    },
  ]),
  [
    "with an idle time of 5 minutes, a machine is given back after 5 minutes and not after 1, also when the file can't be understood any more, and why is said each time that it no longer can",
    "low",
    async ({ cloud, here, look, works }) => {
      const file = setIdleFile("5\n");
      const said = () => here.said().split(`${file} has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.\n`).length - 1;
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      assert.deepEqual([await look(MINUTE), said()], [[], 0]);
      setIdleFile("soon\n");
      assert.deepEqual([await look(), said()], [[], 1]);
      setIdleFile("5\n");
      assert.deepEqual([await look(), said()], [[], 1]);
      setIdleFile("soon\n");
      assert.deepEqual([await look(4 * MINUTE - 3 * LOOK), said()], [[], 2]);
      assert.deepEqual([await look(), said()], [["rent-1"], 2]);
    },
  ],
  [
    "a dispatcher that starts with a file of the figures that can't be used gives a machine back after the 5 minutes of the idle time, and not before",
    "low",
    async (scene) => {
      const { cloud, look, works } = scene;
      setIdleFile("5\n");
      writeFileSync(dispatcherFile("rent-figures.json"), "{");
      await scene.again();
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      assert.deepEqual(await look(5 * MINUTE - LOOK), []);
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  [
    "a new idle time counts while the file of the level can't be understood",
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      writeFileSync(dispatcherFile("rent-level"), "fast\n");
      setIdleFile("5\n");
      assert.deepEqual(await look(2 * MINUTE), []);
      setIdleFile("1\n");
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  [
    "a new level counts while the file of the idle time can't be understood",
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n"); // Or AWS isn't asked at off.
      await works("ubuntu@rent-1");
      setIdleFile("soon\n");
      assert.deepEqual(await look(), []);
      writeFileSync(dispatcherFile("rent-level"), "off\n");
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level), t));
