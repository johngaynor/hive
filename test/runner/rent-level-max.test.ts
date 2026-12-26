// Starts hive: none
// The level max, at which the dispatcher rents 32 machines at once, or as many as are
// set, and holds them. rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { levelNow, setFigure, setLevel } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, SECOND, allEnded, busyMini, drawn, sceneOf, sorted } from "./rent-level-shared.ts";
import type { Scene, Working } from "./rent-level-shared.ts";

const [ARM, X86] = ["hive-rent-arm64", "hive-rent-x86_64"];
const ALL = sorted(drawn(32));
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
    "at max, 32 machines are rented with no run waiting and held while they are idle, another is rented a minute after AWS takes one back, and all are given back once the time is over",
    "off",
    async ({ cloud, look, works }) => {
      await setLevel("max", "2h");
      await look();
      assert.deepEqual(sorted(cloud.launched()), ALL);
      assert.deepEqual(sorted(cloud.tries()), sorted(drawn(32).map((name) => `${ARM} ${name}`)));
      const machines = new Map<string, Working>();
      for (const name of drawn(32)) machines.set(name, await works(`ubuntu@${name}`));
      for (const ms of [LOOK, 60 * MINUTE]) assert.deepEqual(await look(ms), []);
      assert.deepEqual([cloud.launched().length, cloud.terminated()], [32, []]);
      assert.deepEqual((await standsHere())!.renting, { rented: 32, why: null });

      cloud.takesBack("rent-10005");
      await machines.get("rent-10005")!.leave();
      for (const ms of [LOOK, LOOK, MINUTE - LOOK - SECOND]) await look(ms); // The first one notices it.
      assert.equal(cloud.launched().length, 32, "it isn't a minute yet");
      await look();
      assert.deepEqual(cloud.launched().slice(32), ["rent-10033"]);
      await works("ubuntu@rent-10033");

      assert.deepEqual([await look(30 * MINUTE), levelNow()], [[], "max"]);
      const leaving = await look(30 * MINUTE);
      const there = drawn(33).filter((name) => name !== "rent-10005");
      assert.deepEqual([sorted(leaving), levelNow()], [there, "off"]);
      await until("each machine is terminated", () => cloud.terminated().length >= 32);
      assert.deepEqual(sorted(cloud.terminated()), there);
    },
  ],
  [
    "at max, as many machines are held as are set by the next look, and once fewer are set than are rented, none is given back for it, and none is rented until fewer are",
    "off",
    async ({ cloud, look, works }) => {
      await setFigure("max", "most", "3");
      await setLevel("max", "2h");
      await look();
      assert.deepEqual(sorted(cloud.launched()), drawn(3));
      await setFigure("max", "most", "4");
      await look();
      assert.deepEqual(sorted(cloud.launched()), drawn(4));
      const machines = new Map<string, Working>();
      for (const name of drawn(4)) machines.set(name, await works(`ubuntu@${name}`));
      await setFigure("max", "most", "2");
      for (const ms of [LOOK, 60 * MINUTE]) assert.deepEqual(await look(ms), []);
      assert.deepEqual([cloud.launched().length, cloud.terminated()], [4, []]);
      for (const [gone, launched, renting] of [
        [drawn(2), [], { rented: 2, why: null }],
        [drawn(1, 2), ["rent-10005"], { rented: 2, why: null, starting: 1 }], // No worker connects on the new one.
      ] as const) {
        for (const name of gone) {
          cloud.takesBack(name);
          await machines.get(name)!.leave();
        }
        for (const ms of [LOOK, MINUTE]) await look(ms); // The first one notices it, and another is rented a minute later.
        assert.deepEqual([cloud.launched().slice(4), (await standsHere())!.renting], [launched, renting]);
      }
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
      assert.deepEqual(sorted(tries.filter((one) => one.startsWith(`${X86} `))), sorted(drawn(32).map((name) => `${X86} ${name}`)));
      assert.ok(tries.every((one) => [ARM, X86].includes(one.split(" ")[0]!)), "none on demand");
      assert.equal(here.said().split(`There is no launch template called ${ARM} at AWS, so it is skipped.\n`).length - 1, skips);
      assert.equal(here.said().split("No machine was rented as ").length - 1, rents === 0 ? 1 : 0);
    },
  ]),
  [
    "at max, a machine that AWS refuses keeps no other from being rented, is tried again once a minute under another name, and why is said once",
    "off",
    async ({ cloud, here, look }) => {
      const [first, second] = [["rent-10005", "rent-10007"], ["rent-10033", "rent-10034"]];
      const said = () => here.said().split(NOT_ALLOWED).length - 1;
      const triesOf = (names: string[]) => cloud.tries().filter((one) => names.some((name) => one.endsWith(` ${name}`))).length;
      for (const name of [...first, ...second]) cloud.refuses(name, `${NOT_ALLOWED} Encoded authorization failure message: ${name}abc`);
      await setLevel("max", "2h");
      for (let i = 0; i < 4; i++) await look();
      assert.deepEqual([cloud.launched().length, triesOf(first), triesOf(second), said()], [30, 2, 0, 1]);
      const { rented, why } = (await standsHere())!.renting!;
      assert.equal(rented, 30);
      assert.match(why!, /^No machine was rented as rent-1000[57]\. AWS said:\n {2}hive-rent-arm64: An error occurred \(UnauthorizedOperation\)/);
      await look();
      assert.deepEqual([cloud.launched().length, triesOf(first), triesOf(second), said()], [30, 2, 2, 1]);
      assert.match((await standsHere())!.renting!.why!, /^No machine was rented as rent-1003[34]\. /);
      for (const file of ["tiers", "prices"] as const) {
        const kept = readFileSync(dispatcherFile(file), "utf8").match(/rent-\d+$/gm)!;
        assert.deepEqual(sorted(kept), sorted(cloud.launched()), `the ${file} have only those that were launched`);
      }
      await look(MINUTE);
      assert.deepEqual(sorted(cloud.launched()), drawn(36).filter((name) => ![...first, ...second].includes(name)));
      assert.deepEqual((await standsHere())!.renting, { rented: 32, why: null, starting: 32 });
    },
  ],
  [
    "at max, why AWS refused machines is gone once 32 are rented, also when the last ones were rented by hand",
    "off",
    async ({ cloud, look }) => {
      const refused = ["rent-10005", "rent-10007"];
      for (const name of refused) cloud.refuses(name, NOT_ALLOWED);
      await setLevel("max", "2h");
      await look();
      for (const name of ["rent-1", "rent-2"]) cloud.add(name);
      for (const ms of [LOOK, MINUTE]) { // Before the minute of the refused ones is over, and after it.
        await look(ms);
        assert.deepEqual(sorted(cloud.launched()), ALL.filter((name) => !refused.includes(name)));
        assert.deepEqual((await standsHere())!.renting, { rented: 32, why: null, starting: 32 });
      }
    },
  ],
  [
    "at max, when AWS refuses machines for two reasons in turn, each is said once",
    "off",
    async ({ cloud, here, look }) => {
      const OTHER = refusal("InvalidParameterValue", "The key pair does not exist");
      const said = () => [NOT_ALLOWED, OTHER].map((why) => here.said().split(why).length - 1);
      for (const [name, why] of [["rent-10005", NOT_ALLOWED], ["rent-10033", OTHER], ["rent-10034", NOT_ALLOWED]] as const) cloud.refuses(name, why);
      await setLevel("max", "2h");
      await look();
      assert.deepEqual([cloud.launched().length, said()], [31, [1, 0]]);
      await look(); // It sees that AWS lists the others.
      cloud.takesBack("rent-10001");
      await look(); // It notices that one, whose minute ends 30 seconds after that of rent-10005.
      await look(30 * SECOND);
      assert.deepEqual([cloud.tries().slice(32), said()], [[`${ARM} rent-10033`], [1, 1]]);
      await look(30 * SECOND);
      assert.deepEqual([cloud.tries().slice(33), said()], [[`${ARM} rent-10034`], [1, 1]]);
    },
  ],
  [
    "at max, a launch that hive can't tell about takes the place of one refused machine, and why the other was refused is still given",
    "off",
    async ({ cloud, here, look }) => {
      for (const name of ["rent-10005", "rent-10007"]) cloud.refuses(name, NOT_ALLOWED);
      cloud.garbles("rent-10033");
      await setLevel("max", "2h");
      await look();
      cloud.add("rent-1"); // So that only one is tried again.
      await look(MINUTE);
      assert.deepEqual(cloud.tries().slice(32), [`${ARM} rent-10033`]);
      assert.ok(here.said().includes("hive can't tell whether rent-10033 was launched from hive-rent-arm64."), here.said());
      assert.match((await standsHere())!.renting!.why!, /^No machine was rented as rent-1000[57]\. /);
    },
  ],
  [
    "at max, 32 machines are rented at the next look, also after a launch that failed at another level",
    "low",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      cloud.fails(NOT_ALLOWED, "run-instances");
      await look(10 * MINUTE);
      assert.ok(here.said().includes("No machine was rented as rent-10001."), here.said());
      cloud.fails(null, "run-instances");
      await setLevel("max", "2h");
      await look();
      assert.deepEqual(sorted(cloud.launched()), drawn(32, 1));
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
