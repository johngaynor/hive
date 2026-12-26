// Starts hive: none
// How the dispatcher goes by the idle time that is set for a level, in
// rent-figures.json or in the rent-idle of before, also when a file changes while it
// runs or can't be used. rent-level-gives-back.test.ts has when it gives a machine
// back by the 1 minute that holds when none is set, rent-level-spare.test.ts has the
// spare, and rent-level-shared.ts has the dispatcher that these run.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { setFigure, setLevel } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, allEnded, busyMini, drawn, isFree, sceneOf } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

/** Writes that to rent-idle, or puts a folder in its place for null, and gives back its path. */
function setIdleFile(text: string | null): string {
  const file = dispatcherFile("rent-idle");
  if (text === null) mkdirSync(file);
  else writeFileSync(file, text);
  return file;
}

/** Each row is how things stand, the level, and what happens then. */
const SCENES: [what: string, level: string, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  [
    "an idle time that is set while the dispatcher runs counts at its next look, whether it is longer or shorter",
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      assert.deepEqual(await look(MINUTE - LOOK), []);
      await setFigure("low", "idle", "5m");
      for (const ms of [LOOK, MINUTE]) assert.deepEqual(await look(ms), []);
      await setFigure("low", "idle", "2m");
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  [
    "with 5 minutes set at low alone, a machine that has had no run for 2 minutes stays, and is given back at the next look once the level is moderate",
    "low",
    async ({ cloud, look, works }) => {
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      await setFigure("low", "idle", "5m");
      assert.deepEqual(await look(2 * MINUTE), []);
      await setLevel("moderate");
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  [
    "the 5 minutes of rent-idle go on counting once another figure is set, which removes that file",
    "moderate",
    async ({ cloud, look, works }) => {
      const file = setIdleFile("5\n");
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      assert.deepEqual(await look(2 * MINUTE), []);
      await setFigure("low", "wait", "3m");
      assert.equal(existsSync(file), false);
      assert.deepEqual(await look(3 * MINUTE - LOOK), []);
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  ...["0\n", "61\n", "1.5\n", "5m\n", "", null].map((text): (typeof SCENES)[number] => [
    `a dispatcher that starts with ${text === null ? "a folder in place of rent-idle" : `${JSON.stringify(text)} in rent-idle`} gives a machine back after 1 minute, and says why once`,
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
  ...([
    ["low alone", {}, 1],
    ["all three levels", { moderate: { idle: 5 }, aggressive: { idle: 5 } }, 0],
  ] as const).map(([where, others, times]): (typeof SCENES)[number] => [
    `a dispatcher that starts with a rent-idle that can't be understood, beside an idle time of 5 minutes at ${where}, goes by what is set at low, and ${times === 0 ? "says nothing of that file" : "says why once"}`,
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      const file = setIdleFile("soon\n");
      writeFileSync(dispatcherFile("rent-figures.json"), JSON.stringify({ low: { wait: 3, idle: 5 }, ...others }));
      await scene.again();
      await busyMini(scene);
      const run = await handsIn("a");
      await look(3 * MINUTE - LOOK);
      assert.deepEqual(cloud.launched(), []);
      await look();
      assert.deepEqual(cloud.launched(), drawn(1));
      (await works("ubuntu@rent-10001")).passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-10001"));
      assert.deepEqual(await look(5 * MINUTE - LOOK), []);
      assert.deepEqual(await look(), ["rent-10001"]);
      assert.equal(scene.here.said().split(file).length - 1, times);
    },
  ]),
  [
    "with 5 minutes in rent-idle, a machine is given back after 5 minutes and not after 1, also when the file can't be understood any more, and why is said each time that it no longer can",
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
    "a dispatcher that starts with a file of the figures that can't be used gives a machine back after 1 minute, whatever rent-idle has, and by that once the file is right",
    "low",
    async (scene) => {
      const { cloud, look, works } = scene;
      setIdleFile("5\n");
      writeFileSync(dispatcherFile("rent-figures.json"), "{");
      await scene.again();
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      assert.deepEqual(await look(MINUTE - LOOK), []);
      assert.deepEqual(await look(), ["rent-1"]);
      writeFileSync(dispatcherFile("rent-figures.json"), "{}");
      cloud.add("rent-2");
      await works("ubuntu@rent-2");
      assert.ok(!(await look(5 * MINUTE - LOOK)).includes("rent-2"));
      assert.ok((await look()).includes("rent-2"));
    },
  ],
  [
    "a dispatcher that runs goes on by the 5 minutes that are set at low when the file of the figures can't be used any more",
    "low",
    async ({ cloud, look, works }) => {
      await setFigure("low", "idle", "5m");
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      assert.deepEqual(await look(), []);
      writeFileSync(dispatcherFile("rent-figures.json"), "{");
      assert.deepEqual(await look(5 * MINUTE - 2 * LOOK), []);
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
      await setFigure("low", "idle", "5m");
      assert.deepEqual(await look(2 * MINUTE), []);
      await setFigure("low", "idle", "1m");
      assert.deepEqual(await look(), ["rent-1"]);
    },
  ],
  [
    "a new level counts while rent-idle can't be understood",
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
