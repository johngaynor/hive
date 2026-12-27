// Starts hive: none
// What the dispatcher does with a spike that hive rent spike asked for: what it
// rents, what it drops, and the lines that it keeps. rent-level-shared.ts has the
// dispatcher that these run, and rent-spike.test.ts what the command says.

import assert from "node:assert/strict";
import fs, { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import type { TestContext } from "node:test";
import { lock } from "../../src/lock.ts";
import { setFigure, setLevel } from "../../src/runner/level.ts";
import { momentOf } from "../../src/runner/prices.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { readScaled } from "../../src/runner/scaler-log.ts";
import type { Refused, Rented } from "../../src/runner/scaler-log.ts";
import { askForSpike } from "../../src/runner/spike.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, SECOND, allEnded, busyMini, cantReach, drawn, names, sceneOf, sorted, spiked } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

const [ARM, X86] = ["hive-rent-arm64", "hive-rent-x86_64"];
const NO_ROOM = "An error occurred (InsufficientInstanceCapacity) when calling the RunInstances operation: There is no Spot capacity available that matches your request";
const NOT_THERE_AT_AWS = "An error occurred (InvalidLaunchTemplateName.NotFoundException) when calling the RunInstances operation: The specified launch template does not exist";
const NOT_ALLOWED = "An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized";
const NO_SIGN_IN = "Unable to locate credentials";

/** The lines of that kind, each as its machines and why. */
const lines = (did: "rented" | "refused") => (readScaled().filter((line) => line.did === did) as (Rented | Refused)[]).map(({ machines, why }) => [sorted(machines), why]);
const isAsked = () => existsSync(dispatcherFile("rent-spike"));

/** Each row is how things stand at low, and what happens then. */
const SCENES: [what: string, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  ...([
    [0, 32],
    [3, 29],
    [32, 0],
    [3, 7, 10],
    [12, 0, 10],
  ] as [before: number, rents: number, set?: number][]).map(([before, rents, set]): (typeof SCENES)[number] => [
    `a spike with ${before} machines rented rents ${rents} at the next look${set === undefined ? "" : `, while ${set} are set for max and 20 for low`}, and once`,
    async ({ cloud, look }) => {
      for (const name of names(before)) cloud.add(name);
      if (set !== undefined) for (const [level, most] of [["max", set], ["low", 20]] as const) await setFigure(level, "most", String(most));
      await askForSpike();
      for (let looks = 0; looks < 2; looks++) {
        await look();
        assert.deepEqual(sorted(cloud.launched()), drawn(rents));
      }
      assert.deepEqual(lines("rented"), rents === 0 ? [] : [[drawn(rents), `you spiked, with ${before} of ${set ?? 32} rented`]]);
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
  ...([
    ["has no room in the arm64 template rents from the x86_64 one", NO_ROOM, null, 3, 0],
    ["has no arm64 template rents from the x86_64 one, and that is said once", NOT_THERE_AT_AWS, null, 3, 1],
    ["has no room in either spot template rents none, on demand neither", NO_ROOM, NO_ROOM, 0, 0],
  ] as [string, string, string | null, number, number][]).map(([what, arm, x86, rents, skips]): (typeof SCENES)[number] => [
    `a spike for which AWS ${what}`,
    async ({ cloud, here, look }) => {
      for (const name of names(29)) cloud.add(name);
      cloud.refuses(ARM, arm);
      if (x86 !== null) cloud.refuses(X86, x86);
      await askForSpike();
      await look();
      const tries = cloud.tries();
      assert.deepEqual(sorted(tries.filter((one) => one.startsWith(`${X86} `))), drawn(3).map((name) => `${X86} ${name}`));
      assert.ok(tries.every((one) => [ARM, X86].includes(one.split(" ")[0]!)), "none on demand");
      assert.deepEqual([sorted(cloud.launched()), lines("refused").length], [drawn(rents), 3 - rents]);
      assert.equal(here.said().split(`There is no launch template called ${ARM} at AWS, so it is skipped.\n`).length - 1, skips);
    },
  ]),
  [
    "a launch of a spike for which hive can't tell whether it worked has a refused line, and isn't tried again",
    async ({ cloud, here, look }) => {
      for (const name of names(30)) cloud.add(name);
      cloud.garbles("rent-10001");
      await askForSpike();
      for (let looks = 0; looks < 2; looks++) await look();
      assert.equal(cloud.launched().length, 2);
      assert.deepEqual(lines("rented"), [[["rent-10002"], "you spiked, with 30 of 32 rented"]]);
      assert.deepEqual(lines("refused").map(([machines]) => machines), [["rent-10001"]]);
      assert.ok(here.said().includes("hive can't tell whether rent-10001 was launched from hive-rent-arm64."), here.said());
    },
  ],
  ...([
    ["the prices can't be read, once it has been taken", "prices", "The prices of the rented machines can't be read from "],
    ["the lock for renting can't be, before it is taken", "renting", "hive can't take the lock "],
  ] as const).map(([what, file, why]): (typeof SCENES)[number] => [
    `a spike that fails on this computer since ${what}, has one refused line with no machine, and isn't tried again`,
    async ({ cloud, here, look }) => {
      mkdirSync(dispatcherFile(file));
      await askForSpike();
      for (let looks = 0; looks < 2; looks++) await look();
      const refused = lines("refused");
      assert.deepEqual([cloud.tries(), refused.map(([machines]) => machines), isAsked()], [[], [[]], false]);
      assert.ok(String(refused[0]![1]).startsWith(why), String(refused[0]![1]));
      assert.equal(here.said().split(why).length - 1, 1);
      rmSync(dispatcherFile(file), { recursive: true });
    },
  ]),
  [
    "a spike whose file can't be taken away rents none, why is said once, and it is taken once the file can be",
    async ({ cloud, here, look }, t) => {
      for (const name of names(31)) cloud.add(name);
      await askForSpike();
      const remove = fs.rmSync;
      const mocked = t.mock.method(fs, "rmSync", (...args: Parameters<typeof remove>) => {
        if (args[0] === dispatcherFile("rent-spike")) throw new Error("EPERM: operation not permitted");
        remove(...args);
      });
      syncBuiltinESMExports(); // Or what imports it by its name keeps the real one.
      try {
        for (let looks = 0; looks < 2; looks++) await look();
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
      assert.deepEqual([cloud.tries(), lines("refused"), isAsked()], [[], [], true]);
      assert.equal(here.said().split(`The spike in ${dispatcherFile("rent-spike")} can't be taken away, so nothing was rented for it: EPERM: operation not permitted\n`).length - 1, 1);
      await look();
      assert.deepEqual([cloud.launched(), isAsked()], [drawn(1), false]);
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
    "each launch of a spike that AWS refuses has a line and isn't tried again, why is said once, the dispatcher doesn't pass for one that can't rent, and the level rents at the next look",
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
      assert.equal((await standsHere())!.renting!.why, null);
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
  [
    "a spike for which a dispatcher starts while the file of the figures can't be used stays asked for, and is rented once the file is right",
    async (scene) => {
      const { cloud, look } = scene;
      for (const name of names(31)) cloud.add(name);
      await askForSpike();
      writeFileSync(dispatcherFile("rent-figures.json"), "{");
      await scene.again();
      for (let looks = 0; looks < 2; looks++) await look();
      assert.deepEqual([cloud.tries(), lines("refused"), isAsked()], [[], [], true]);
      writeFileSync(dispatcherFile("rent-figures.json"), "{}");
      await look();
      assert.deepEqual([cloud.launched(), isAsked()], [drawn(1), false]);
    },
  ],
  [
    "a spike for which a dispatcher starts while the file of the figures can't be used is dropped after 2 minutes too, and that is said once",
    async (scene) => {
      const { cloud, look } = scene;
      const asked = Date.now();
      await askForSpike();
      writeFileSync(dispatcherFile("rent-figures.json"), "{");
      await scene.again();
      await look(2 * MINUTE + SECOND);
      await look();
      assert.deepEqual([cloud.tries(), isAsked()], [[], false]);
      assert.equal(scene.here.said().split(`A spike that was asked for at ${momentOf(asked)} was too old, so nothing was rented.\n`).length - 1, 1);
    },
  ],
  ...([
    ["off", undefined, LOOK, []],
    ["off", undefined, 3 * MINUTE, []],
    ["max", "2h", LOOK, [[drawn(32), "the level max holds 32"]]],
    ["max", "2h", 3 * MINUTE, [[drawn(32), "the level max holds 32"]]],
  ] as [string, string | undefined, number, unknown[]][]).map(([level, time, ms, rented]): (typeof SCENES)[number] => [
    `a spike that is read at ${level} ${ms / SECOND} seconds after it was asked for is dropped, with nothing said, and low rents nothing for it right after`,
    async ({ cloud, here, look }) => {
      await askForSpike();
      await setLevel(level, time);
      await look(ms);
      assert.equal(isAsked(), false);
      if (level === "max") {
        await look(); // It sees that AWS lists them.
        for (const name of drawn(2)) cloud.takesBack(name); // So that a spike would have some to rent.
      }
      await setLevel("low");
      await look();
      assert.deepEqual([lines("rented"), lines("refused")], [rented, []]);
      assert.equal(cloud.launched().length, level === "max" ? 32 : 0);
      assert.ok(!here.said().includes("spike"), here.said());
    },
  ]),
  ...([
    ["off", undefined],
    ["max", "2h"],
  ] as [string, string | undefined][]).map(([level, time]): (typeof SCENES)[number] => [
    `a spike is dropped, with nothing said, when the level goes to ${level} after the look has read it and before a launch`,
    async ({ cloud, here, look }) => {
      const before = cloud.calls("describe-instances");
      const goesOn = cloud.holdsLists();
      await askForSpike();
      const looked = look();
      await until("the look asks AWS again, just before it rents", () => cloud.calls("describe-instances") >= before + 2);
      await setLevel(level, time);
      goesOn();
      await looked;
      assert.deepEqual([cloud.tries(), lines("rented"), lines("refused"), isAsked()], [[], [], [], false]);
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
    "when the level goes to off while a spike is being launched, no more are, and a launch that fails after that has no line",
    async ({ cloud, here, look }) => {
      cloud.garbles("rent-10001");
      const goesOn = cloud.holdsLaunches();
      await askForSpike();
      const looked = look();
      await until("8 are being launched", () => cloud.launched().length >= 8);
      await setLevel("off");
      goesOn();
      await looked;
      await look();
      assert.equal(cloud.launched().length, 8);
      assert.deepEqual([lines("rented"), lines("refused")], [[[drawn(7, 1), "you spiked, with 0 of 32 rented"]], []]);
      assert.ok(!here.said().includes("can't tell whether"), here.said());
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
  ...([
    ["can't be read", null, (file) => `Whether a spike was asked for can't be read from ${file}: EISDIR`],
    ["is empty", "", (file) => `${file} has no time that hive knows, so nothing was rented. Spike again with hive rent spike.\n`],
    ["has a word in place of a time", "soon\n", (file) => `${file} has no time that hive knows, so nothing was rented. Spike again with hive rent spike.\n`],
  ] as [string, string | null, (file: string) => string][]).map(([what, text, why]): (typeof SCENES)[number] => [
    `a spike whose file ${what} rents none, why is said once, and the level goes on renting`,
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      const file = dispatcherFile("rent-spike");
      if (text === null) mkdirSync(file);
      else writeFileSync(file, text);
      await busyMini(scene);
      await handsIn("a");
      await look();
      assert.deepEqual(cloud.launched(), []);
      await look(10 * MINUTE);
      assert.deepEqual(cloud.launched(), drawn(1));
      assert.equal(here.said().split(why(file)).length - 1, 1);
      rmSync(file, { recursive: true });
    },
  ]),
];

for (const [what, play] of SCENES) test(`at low, ${what}`, async (t) => play(await sceneOf(t, "low"), t));
