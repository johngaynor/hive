// Starts hive: none
// What the dispatcher does with a spike that hive rent spike asked for: what it
// rents, what it drops, and the lines that it keeps. rent-level-shared.ts has the
// dispatcher that these run, and rent-spike.test.ts what the command says.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { lock } from "../../src/lock.ts";
import { setLevel } from "../../src/runner/level.ts";
import { momentOf } from "../../src/runner/prices.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { readScaled } from "../../src/runner/scaler-log.ts";
import type { Refused, Rented } from "../../src/runner/scaler-log.ts";
import { askForSpike } from "../../src/runner/spike.ts";
import { test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, SECOND, allEnded, busyMini, cantReach, drawn, names, sceneOf, sorted, spiked } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

const [ARM, X86] = ["hive-rent-arm64", "hive-rent-x86_64"];
const NO_ROOM = "An error occurred (InsufficientInstanceCapacity) when calling the RunInstances operation: There is no Spot capacity available that matches your request";
const NOT_ALLOWED = "An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized";
const NO_SIGN_IN = "Unable to locate credentials";

/** The lines of that kind, each as its machines and why. */
const lines = (did: "rented" | "refused") => (readScaled().filter((line) => line.did === did) as (Rented | Refused)[]).map(({ machines, why }) => [sorted(machines), why]);
const isAsked = () => existsSync(dispatcherFile("rent-spike"));

/** Each row is how things stand at low, and what happens then. */
const SCENES: [what: string, play: (scene: Scene) => Promise<void>][] = [
  ...([
    [0, 32],
    [3, 29],
    [32, 0],
  ] as const).map(([before, rents]): (typeof SCENES)[number] => [
    `a spike with ${before} machines rented rents ${rents} at the next look, and once`,
    async ({ cloud, look }) => {
      for (const name of names(before)) cloud.add(name);
      await askForSpike();
      for (let looks = 0; looks < 2; looks++) {
        await look();
        assert.deepEqual(sorted(cloud.launched()), drawn(rents));
      }
      assert.deepEqual(lines("rented"), rents === 0 ? [] : [[drawn(rents), `you spiked, with ${before} of 32 rented`]]);
      assert.deepEqual([lines("refused"), isAsked()], [[], false]);
    },
  ]),
  [
    "a second spike rents only what is missing to 32",
    async (scene) => {
      const { cloud, look } = scene;
      await spiked(scene, 3);
      await look(); // It sees that AWS lists them. Until then, one that AWS doesn't list counts as on its way.
      for (const name of drawn(2)) cloud.takesBack(name);
      await askForSpike();
      await look();
      assert.deepEqual(sorted(cloud.launched()), drawn(5));
      assert.deepEqual(lines("rented").at(-1), [drawn(2, 3), "you spiked, with 30 of 32 rented"]);
    },
  ],
  [
    "a spike for which AWS has no room in the arm64 template rents from the x86_64 one",
    async (scene) => {
      const { cloud } = scene;
      cloud.refuses(ARM, NO_ROOM);
      await spiked(scene, 3);
      assert.deepEqual(sorted(cloud.tries()), sorted(drawn(3).flatMap((name) => [`${ARM} ${name}`, `${X86} ${name}`])));
    },
  ],
  [
    "a spike for which AWS has no room on spot rents none on demand",
    async ({ cloud, look }) => {
      for (const name of names(30)) cloud.add(name);
      for (const template of [ARM, X86]) cloud.refuses(template, NO_ROOM);
      await askForSpike();
      await look();
      assert.deepEqual(sorted(cloud.tries()), sorted(drawn(2).flatMap((name) => [`${ARM} ${name}`, `${X86} ${name}`])));
      assert.equal(lines("refused").length, 2);
    },
  ],
  [
    "a spike launches 8 machines at a time, and runs go on meanwhile",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      const mini = await busyMini(scene);
      const goesOn = cloud.holdsLaunches();
      await askForSpike();
      const looked = look();
      await until("8 are being launched", () => cloud.launched().length >= 8);
      const run = await handsIn("a");
      mini.passAll();
      await allEnded([run]);
      assert.equal(cloud.launched().length, 8);
      goesOn();
      await looked;
      assert.deepEqual(sorted(cloud.launched()), drawn(32));
    },
  ],
  [
    "each launch of a spike that AWS refuses has a line and isn't tried again, why is said once, and the level rents at the next look",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(9 * MINUTE); // The level rents for the run a minute later, which is after the spikes and within 5 minutes of them.
      cloud.refuses(ARM, NOT_ALLOWED);
      await askForSpike();
      for (let looks = 0; looks < 3; looks++) await look();
      assert.deepEqual(sorted(cloud.tries()), drawn(32).map((name) => `${ARM} ${name}`));
      assert.deepEqual(sorted(lines("refused").map(([machines]) => String(machines))), drawn(32));
      assert.ok(lines("refused").every(([, why]) => why!.includes(NOT_ALLOWED)));
      assert.equal(here.said().split(NOT_ALLOWED).length - 1, 1);
      await askForSpike();
      await look();
      cloud.refuses(ARM, null);
      await look();
      assert.deepEqual(cloud.launched(), drawn(1, 64));
      assert.deepEqual(lines("rented"), [[drawn(1, 64), "1 run waited, with 0 of 5 rented"]]);
    },
  ],
  [
    "a spike that is read 2 minutes after it was asked for is taken",
    async ({ cloud, look }) => {
      for (const name of names(31)) cloud.add(name);
      await askForSpike();
      await look(2 * MINUTE);
      assert.deepEqual(cloud.launched(), drawn(1));
    },
  ],
  [
    "a spike that is read 2 minutes and a second after it was asked for is dropped, and that is said once",
    async ({ cloud, here, look }) => {
      const asked = Date.now();
      await askForSpike();
      await look(2 * MINUTE + SECOND);
      await look();
      assert.deepEqual([cloud.launched(), isAsked()], [[], false]);
      assert.equal(here.said().split(`A spike that was asked for at ${momentOf(asked)} was too old, so nothing was rented.\n`).length - 1, 1);
    },
  ],
  ...([
    ["off", undefined, []],
    ["max", "2h", [[drawn(32), "the level max holds 32"]]],
  ] as [string, string | undefined, unknown[]][]).map(([level, time, rented]): (typeof SCENES)[number] => [
    `a spike that is read at ${level} is dropped, with nothing said, also when it is too old`,
    async ({ cloud, here, look }) => {
      await askForSpike();
      await setLevel(level, time);
      await look(3 * MINUTE);
      assert.equal(isAsked(), false);
      await setLevel("low");
      await look();
      assert.deepEqual([lines("rented"), lines("refused")], [rented, []]);
      assert.equal(cloud.launched().length, level === "max" ? 32 : 0);
      assert.ok(!here.said().includes("spike"), here.said());
    },
  ]),
  [
    "a spike when AWS can't be reached is dropped, with one line that says why, also while a run waits",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(10 * MINUTE - LOOK); // At the next one, the level would rent for the run too.
      cloud.fails(NO_SIGN_IN);
      await askForSpike();
      await look();
      assert.deepEqual([lines("refused"), isAsked()], [[[[], cantReach(NO_SIGN_IN).trimEnd()]], false]);
      cloud.fails(null);
      await look(5 * MINUTE);
      assert.deepEqual(cloud.launched(), drawn(1), "only the one for the run");
    },
  ],
  [
    "a spike while the dispatcher waits to ask AWS again has it asked at once, and is dropped with a line when that fails",
    async ({ cloud, look }) => {
      cloud.fails(NO_SIGN_IN);
      await look();
      assert.deepEqual(lines("refused"), []);
      await askForSpike();
      await look();
      assert.deepEqual([lines("refused"), isAsked()], [[[[], cantReach(NO_SIGN_IN).trimEnd()]], false]);
      cloud.fails(null);
      await look(5 * MINUTE);
      assert.deepEqual(cloud.launched(), []);
    },
  ],
  [
    "a dispatcher that starts again while a spike is being launched rents no more for it",
    async (scene) => {
      const { cloud, pass, look, again } = scene;
      const goesOn = cloud.holdsLaunches();
      await askForSpike();
      pass(LOOK);
      await until("8 are being launched", () => cloud.launched().length >= 8);
      await again();
      goesOn();
      for (let looks = 0; looks < 2; looks++) await look();
      assert.equal(cloud.launched().length, 8);
    },
  ],
  [
    "when the level goes to off while a spike is being launched, no more are, and what was held back has no line",
    async ({ cloud, look }) => {
      const goesOn = cloud.holdsLaunches();
      await askForSpike();
      const looked = look();
      await until("8 are being launched", () => cloud.launched().length >= 8);
      await setLevel("off");
      goesOn();
      await looked;
      await look();
      assert.equal(cloud.launched().length, 8);
      assert.deepEqual([lines("rented"), lines("refused")], [[[drawn(8), "you spiked, with 0 of 32 rented"]], []]);
    },
  ],
  [
    "a spike while another hive rents waits for the next look",
    async ({ cloud, look }) => {
      for (const name of names(31)) cloud.add(name);
      const free = lock(dispatcherFile("renting"), "another hive is renting machines")!;
      await askForSpike();
      await look();
      assert.deepEqual([cloud.launched(), isAsked()], [[], true]);
      free();
      await look();
      assert.deepEqual([cloud.launched(), isAsked()], [drawn(1), false]);
    },
  ],
  [
    "a spike whose file can't be read rents none, why is said once, and the level goes on renting",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      mkdirSync(dispatcherFile("rent-spike"));
      await busyMini(scene);
      await handsIn("a");
      for (const ms of [LOOK, 10 * MINUTE]) await look(ms);
      assert.deepEqual(cloud.launched(), drawn(1));
      assert.equal(here.said().split("Whether a spike was asked for can't be read from ").length - 1, 1);
      rmSync(dispatcherFile("rent-spike"), { recursive: true });
    },
  ],
];

for (const [what, play] of SCENES) test(`at low, ${what}`, async (t) => play(await sceneOf(t, "low")));
