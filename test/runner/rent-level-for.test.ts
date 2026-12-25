// Starts hive: none
// Which level the dispatcher goes by, such as one that is set for a while or after
// it starts again, and what it does when AWS can't be reached or refuses.
// rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { levelNow, setLevel } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, SECOND, allEnded, busyMini, cantReach, drawn, givenBackAtOnce, isFree, sceneOf } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

/** Each row is how things stand, the level, or null when none was set, and what happens then. */
const SCENES: [what: string, level: string | null, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  [
    "a file with no level that hive knows leaves the dispatcher at the level that it had, which is off at first, and it says why once",
    "fast",
    async (scene) => {
      const { cloud, here, look, works, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      const file = dispatcherFile("rent-level");
      const said = () => here.said().split(`${file} has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.\n`).length - 1;
      await look();
      await look();
      assert.deepEqual([said(), cloud.calls()], [1, 0]);
      writeFileSync(file, "low\n");
      await look(10 * MINUTE);
      assert.deepEqual(cloud.launched(), drawn(1));
      const machine = await works("ubuntu@rent-10001");
      await until("rent-10001 has the run", () => machine.has() !== null);
      writeFileSync(file, "fast\n");
      await handsIn("b");
      await look(10 * MINUTE);
      assert.deepEqual([cloud.launched(), said()], [drawn(2), 2], "the level is still low");
    },
  ],
  [
    "a dispatcher that starts again goes on at the level with the machines that AWS lists",
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      cloud.add("rent-1");
      await look();
      await scene.again();
      const machine = await works("ubuntu@rent-1");
      await handsIn("a");
      await until("rent-1 has a run", () => machine.has() !== null);
      await handsIn("b");
      await look(10 * MINUTE);
      assert.deepEqual(cloud.launched(), drawn(1));
    },
  ],
  [
    "a level set for 30 minutes has a machine rented for a run that waits, and after that the level is off again and the machine is given back once it has no run",
    "off",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      await busyMini(scene);
      const run = await handsIn("a");
      await look(10 * MINUTE); // What it has waited at off counts at low too.
      assert.deepEqual(cloud.launched(), []);
      await setLevel("low", "30m");
      await look();
      assert.deepEqual(cloud.launched(), ["rent-10001"]);
      const machine = await works("ubuntu@rent-10001");
      await until("rent-10001 has the run", () => machine.has() !== null);
      assert.deepEqual([await look(30 * MINUTE - LOOK - SECOND), levelNow()], [[], "low"]);
      assert.deepEqual([await look(), levelNow()], [[], "off"]);
      machine.passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-10001"));
      await givenBackAtOnce(scene, "rent-10001");
      assert.deepEqual([cloud.launched(), cloud.terminated()], [["rent-10001"], ["rent-10001"]]);
    },
  ],
  [
    "a dispatcher that starts again within the time of a level goes on with it until the same moment",
    "off",
    async (scene) => {
      const { cloud, look, pass, works, handsIn } = scene;
      await setLevel("low", "1h");
      pass(10 * MINUTE);
      await scene.again();
      await busyMini(scene);
      await handsIn("a");
      await look(10 * MINUTE);
      assert.deepEqual(cloud.launched(), drawn(1));
      const machine = await works("ubuntu@rent-10001");
      await until("rent-10001 has the run", () => machine.has() !== null);
      await look(30 * MINUTE - LOOK);
      await handsIn("b");
      await look();
      await handsIn("c"); // Its 10 minutes are over at the moment that the level is.
      await look(10 * MINUTE - SECOND);
      assert.deepEqual(cloud.launched(), drawn(2), "the level holds for one more second");
      await look();
      assert.deepEqual(cloud.launched(), drawn(2));
    },
  ],
  [
    "a dispatcher that starts again after the time of a level goes by the level before",
    "off",
    async (scene) => {
      const { cloud, look, pass, handsIn } = scene;
      await setLevel("low", "30m");
      pass(30 * MINUTE);
      await scene.again();
      await busyMini(scene);
      await handsIn("a");
      await look(10 * MINUTE); // At low, it would have a machine by now.
      await look();
      assert.deepEqual(cloud.launched(), []);
    },
  ],
  [
    "a level for a while also ends on time when its file can't be understood any more by then",
    "off",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await setLevel("low", "30m");
      await look();
      writeFileSync(dispatcherFile("rent-level"), "fast\n");
      await handsIn("a");
      await look(10 * MINUTE);
      assert.deepEqual(cloud.launched(), drawn(1), "the level is still low");
      await handsIn("b");
      await look(30 * MINUTE);
      assert.deepEqual(cloud.launched(), drawn(1));
    },
  ],
  [
    "when AWS can't be reached, the dispatcher says why once, asks again after 5 minutes, and gives out runs meanwhile",
    "low",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      const mini = await busyMini(scene);
      const run = await handsIn("a");
      cloud.fails("Unable to locate credentials");
      const why = cantReach("Unable to locate credentials");
      const said = () => here.said().split(why).length - 1;
      await look();
      assert.deepEqual([said(), (await standsHere())!.renting], [1, { rented: null, why: why.trimEnd() }]);
      await look(5 * MINUTE - SECOND);
      assert.equal(cloud.calls(), 1);
      mini.passAll();
      await allEnded([run]);
      await look();
      assert.deepEqual([cloud.calls(), said(), cloud.launched()], [2, 1, []]);
      cloud.fails(null);
      await look(5 * MINUTE);
      assert.deepEqual((await standsHere())!.renting, { rented: 0, why: null });
    },
  ],
  [
    "a launch that AWS refuses is said once for the same reason and tried again after 5 minutes under another name, with nothing kept for the first, while a machine that never connected is still given back",
    "low",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await handsIn("b");
      await look(4 * MINUTE);
      cloud.add("rent-1");
      const NOT_ALLOWED = "An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized. Encoded authorization failure message: ";
      const why = (name: string, code: string) => `No machine was rented as ${name}. AWS said:\n  hive-rent-arm64: ${NOT_ALLOWED}${code}`;
      const said = () => here.said().split(NOT_ALLOWED).length - 1;
      const kept = () => (["tiers", "prices"] as const).map((file) => readFileSync(dispatcherFile(file), "utf8"));
      cloud.fails(`${NOT_ALLOWED}abc`, "run-instances");
      await look(6 * MINUTE);
      assert.ok(here.said().includes(`${why("rent-10001", "abc")}\n`), here.said());
      assert.deepEqual((await standsHere())!.renting, { rented: 1, why: why("rent-10001", "abc"), starting: 1 });
      assert.deepEqual(kept(), ["", ""]);
      assert.deepEqual(await look(4 * MINUTE), ["rent-1"]);
      await until("rent-1 is given back", () => here.said().includes("Gave rent-1 back.\n"));
      assert.deepEqual([cloud.calls("run-instances"), said()], [1, 1]);
      cloud.fails(`${NOT_ALLOWED}def`, "run-instances"); // AWS encodes it anew for each launch.
      await look(MINUTE);
      assert.deepEqual([cloud.calls("run-instances"), said()], [2, 1]);
      assert.deepEqual((await standsHere())!.renting, { rented: 0, why: why("rent-10002", "def") });
      assert.deepEqual(kept(), ["", ""]);
      const OTHER = "An error occurred (InvalidParameterValue) when calling the RunInstances operation: The key pair does not exist";
      cloud.fails(OTHER, "run-instances");
      await look(5 * MINUTE);
      assert.deepEqual([cloud.calls("run-instances"), said(), here.said().split(OTHER).length - 1], [3, 1, 1], "another reason is said");
      cloud.fails(null, "run-instances");
      await look(5 * MINUTE);
      assert.deepEqual(cloud.launched(), drawn(2, 5), "both runs have a machine on its way"); // Two names were drawn at each of the two tries before, and only the first of them tried.
    },
  ],
  [
    "a machine that AWS doesn't terminate gets runs again, which is said once, and is given back 5 minutes later",
    "low",
    async ({ cloud, here, look, works }) => {
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      cloud.fails("You are not authorized", "terminate-instances");
      const why = `${cantReach("You are not authorized")}rent-1 wasn't given back. It gets test runs again.\n`;
      const said = () => here.said().split(why).length - 1;
      await look(MINUTE);
      await until("it says why", () => said() > 0);
      assert.deepEqual([await look(4 * MINUTE), await look()], [[], []]);
      assert.deepEqual([cloud.calls("terminate-instances"), said()], [1, 1]);
      cloud.fails(null, "terminate-instances");
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      await machine.leave();
      await until("it is given back", () => here.said().includes("Gave rent-1 back.\n"));
    },
  ],
  [
    "a dispatcher that is stopped while AWS gives no answer to a launch ends at once, frees the lock and keeps the machine's price",
    "low",
    async (scene) => {
      const { cloud, here, pass, works, handsIn } = scene;
      await busyMini(scene);
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      cloud.hangsLaunches();
      await handsIn("a");
      await until("rent-1 has it", () => machine.has() !== null);
      await handsIn("b");
      pass(10 * MINUTE);
      await until("a machine is launched", () => cloud.launched().length > 0);
      const began = performance.now();
      await here.stop();
      assert.ok(performance.now() - began < 20_000, "it doesn't wait for aws");
      assert.ok(!existsSync(dispatcherFile("renting")), "the lock is free for the next one");
      assert.match(readFileSync(dispatcherFile("prices"), "utf8"), /^0\.16 ubuntu@rent-10001$/m, "the machine may be there");
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level), t));
