// Starts hive: none
// The level max, at which the dispatcher rents 32 machines at once and holds them.
// rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { levelNow, setLevel } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, SECOND, allEnded, busyMini, names, sceneOf, sorted } from "./rent-level-shared.ts";
import type { Scene, Working } from "./rent-level-shared.ts";

const [ARM, X86] = ["hive-rent-arm64", "hive-rent-x86_64"];
const ALL = sorted(names(32));
const refusal = (code: string, why: string) => `An error occurred (${code}) when calling the RunInstances operation: ${why}`;
const NO_ROOM = refusal("InsufficientInstanceCapacity", "There is no Spot capacity available that matches your request");
const NOT_THERE_AT_AWS = refusal("InvalidLaunchTemplateName.NotFoundException", "The specified launch template does not exist");
const NOT_ALLOWED = refusal("UnauthorizedOperation", "You are not authorized");

/** Each row is what AWS says at max to a launch from the arm64 template and from the x86_64 one, which works for null, how many machines are launched then, and how often the dispatcher says that the arm64 template isn't there. */
const TEMPLATES_AT_MAX: [what: string, arm: string, x86: string | null, rents: number, skips: number][] = [
  ["has no room in the arm64 template, all 32 come from the x86_64 one", NO_ROOM, null, 32, 0],
  ["has no arm64 template, all 32 come from the x86_64 one, and that is said once", NOT_THERE_AT_AWS, null, 32, 1],
  ["has no room in either spot template, none is rented, on demand neither, and why is said once", NO_ROOM, NO_ROOM, 0, 0],
];

/** Each row is how things stand, the level, or null when none was set, and what happens then. */
const SCENES: [what: string, level: string | null, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  [
    "at max, 32 machines are rented with no run waiting and held while they are idle, one that AWS takes back is rented again a minute later, and all are given back once the time is over",
    "off",
    async ({ cloud, look, works }) => {
      await setLevel("max", "2h");
      await look();
      assert.deepEqual(sorted(cloud.launched()), ALL);
      assert.deepEqual(sorted(cloud.tries()), sorted(names(32).map((name) => `${ARM} ${name}`)));
      const machines = new Map<string, Working>();
      for (const name of names(32)) machines.set(name, await works(`ubuntu@${name}`));
      for (const ms of [LOOK, 60 * MINUTE]) assert.deepEqual(await look(ms), []);
      assert.deepEqual([cloud.launched().length, cloud.terminated()], [32, []]);
      assert.deepEqual((await standsHere())!.renting, { rented: 32, why: null });

      cloud.takesBack("rent-5");
      await machines.get("rent-5")!.leave();
      for (const ms of [LOOK, LOOK, MINUTE - LOOK - SECOND]) await look(ms); // The first one notices it.
      assert.equal(cloud.launched().length, 32, "it isn't a minute yet");
      await look();
      assert.deepEqual(cloud.launched().slice(32), ["rent-5"]);
      await works("ubuntu@rent-5");

      assert.deepEqual([await look(30 * MINUTE), levelNow()], [[], "max"]);
      const leaving = await look(30 * MINUTE);
      assert.deepEqual([sorted(leaving), levelNow()], [ALL, "off"]);
      await until("each machine is terminated", () => cloud.terminated().length >= 32);
      assert.deepEqual(sorted(cloud.terminated()), ALL);
    },
  ],
  ...TEMPLATES_AT_MAX.map(([what, arm, x86, rents, skips]): (typeof SCENES)[number] => [
    `at max, when AWS ${what}`,
    "off",
    async ({ cloud, here, look }) => {
      cloud.refuses(ARM, arm);
      if (x86 !== null) cloud.refuses(X86, x86);
      await setLevel("max", "2h");
      await look();
      assert.equal(cloud.launched().length, rents);
      const tries = cloud.tries();
      assert.deepEqual(sorted(tries.filter((one) => one.startsWith(`${X86} `))), sorted(names(32).map((name) => `${X86} ${name}`)));
      assert.ok(tries.every((one) => [ARM, X86].includes(one.split(" ")[0]!)), "none on demand");
      assert.equal(here.said().split(`There is no launch template called ${ARM} at AWS, so it is skipped.\n`).length - 1, skips);
      assert.equal(here.said().split("No machine was rented as ").length - 1, rents === 0 ? 1 : 0);
    },
  ]),
  [
    "at max, a machine that AWS refuses keeps no other from being rented, is tried again once a minute, and why is said once",
    "off",
    async ({ cloud, here, look }) => {
      const triesOf = (name: string) => cloud.tries().filter((one) => one.endsWith(` ${name}`)).length;
      const said = () => here.said().split(NOT_ALLOWED).length - 1;
      for (const name of ["rent-5", "rent-7"]) cloud.refuses(name, `${NOT_ALLOWED} Encoded authorization failure message: ${name}abc`);
      await setLevel("max", "2h");
      for (let i = 0; i < 4; i++) await look();
      assert.deepEqual([cloud.launched().length, triesOf("rent-5"), triesOf("rent-7"), said()], [30, 1, 1, 1]);
      const { rented, why } = (await standsHere())!.renting!;
      assert.equal(rented, 30);
      assert.match(why!, /^No machine was rented as rent-[57]\. AWS said:\n {2}hive-rent-arm64: An error occurred \(UnauthorizedOperation\)/);
      assert.ok(!/ubuntu@rent-[57]$/m.test(readFileSync(dispatcherFile("prices"), "utf8")), "neither has a price");
      await look();
      assert.deepEqual([cloud.launched().length, triesOf("rent-5"), triesOf("rent-7"), said()], [30, 2, 2, 1]);
      for (const name of ["rent-5", "rent-7"]) cloud.refuses(name, null);
      await look(MINUTE);
      assert.deepEqual(sorted(cloud.launched()), ALL);
      assert.deepEqual((await standsHere())!.renting, { rented: 32, why: null });
    },
  ],
  [
    "at max, 32 machines are rented at the next look, also after a launch that failed at another level and while a run waits that may not go to rent-1",
    "low",
    async (scene) => {
      const { cloud, here, look, works, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(10 * MINUTE);
      const first = await works("ubuntu@rent-1");
      await until("rent-1 has the run", () => first.has() !== null);
      await look(); // It sees that AWS lists rent-1.
      cloud.fails(NOT_ALLOWED, "run-instances");
      first.ends({ unstarted: "just isn't installed" });
      await until("the run waits again", async () => first.has() === null && (await standsHere())!.waiting === 1);
      cloud.takesBack("rent-1");
      await first.leave();
      await look(10 * MINUTE);
      assert.ok(here.said().includes("No machine was rented as rent-2."), here.said());
      cloud.fails(null, "run-instances");
      await setLevel("max", "2h");
      await look();
      assert.deepEqual(sorted(cloud.launched().slice(1)), ALL);
    },
  ],
  [
    "at max, 8 machines are launched at a time, and runs go on meanwhile",
    "off",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      const mini = await busyMini(scene);
      const goesOn = cloud.holdsLaunches();
      await setLevel("max", "2h");
      const looked = look();
      await until("8 are being launched", () => cloud.launched().length >= 8);
      const run = await handsIn("a");
      mini.passAll();
      await allEnded([run]);
      assert.equal(cloud.launched().length, 8);
      goesOn();
      await looked;
      assert.deepEqual(sorted(cloud.launched()), ALL);
    },
  ],
  ...([
    ["the time of max ends", async ({ pass }) => pass(30 * MINUTE)],
    ["the human sets off", async () => void (await setLevel("off"))],
  ] as [string, (scene: Scene) => Promise<void>][]).map(([what, ends]): (typeof SCENES)[number] => [
    `when ${what} while machines are being launched, no more are`,
    "off",
    async (scene) => {
      const { cloud, look } = scene;
      const goesOn = cloud.holdsLaunches();
      await setLevel("max", "30m");
      const looked = look();
      await until("8 are being launched", () => cloud.launched().length >= 8);
      await ends(scene);
      goesOn();
      await looked;
      await look();
      assert.equal(cloud.launched().length, 8);
    },
  ]),
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level), t));
