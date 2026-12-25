// Starts hive: none
// The lines that Herdr's Services tile gets of the machines that the dispatcher
// rents and gives back by itself, with how many are rented and why.
// rent-level-shared.ts has the dispatcher that these run, and scaler-log.test.ts
// what it keeps of the same in scaler.jsonl.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { setFigure, setLevel } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { askForSpike } from "../../src/runner/spike.ts";
import { didFor, test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { names, sceneOf } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

/** The lines that the tile gets of the scaler, each without its name. */
const did = () => didFor(process.env.HOME!, "Scaler").map((line) => line.slice("Scaler: ".length));

const IDLE = "idle for 1 min, with no run waiting";

/** Each row is how things stand, the level, and what happens then. */
const SCENES: [what: string, level: string, play: (scene: Scene) => Promise<void>][] = [
  [
    "a look that rents for 2 runs and for the spare has two lines, and the second counts the machines of the first",
    "aggressive",
    async ({ cloud, look, works, handsIn }) => {
      for (const name of names(3)) {
        cloud.add(name);
        const machine = await works(`ubuntu@${name}`);
        await handsIn(`for-${name}`);
        await until(`${name} has a run`, () => machine.has() !== null);
      }
      for (const name of ["a", "b"]) await handsIn(name);
      await look();
      assert.deepEqual(did(), ["Rented 2 machines, with 3 already rented: 2 runs waited", "Rented 1 machine, with 5 already rented: a spare"]);
    },
  ],
  [
    "a look that rents the 3 spares that are set has one line, which says how many",
    "aggressive",
    async ({ cloud, look, works, handsIn }) => {
      await setFigure("aggressive", "spares", "3");
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      await handsIn("a");
      await until("rent-1 has a run", () => machine.has() !== null);
      await look();
      assert.deepEqual(did(), ["Rented 3 machines, with 1 already rented: 3 spares"]);
    },
  ],
  [
    "a look at max has a line with how many machines were rented before",
    "off",
    async ({ cloud, look }) => {
      for (const name of names(6)) cloud.add(name);
      await setLevel("max", "2h");
      await look();
      assert.deepEqual(did(), ["Rented 26 machines, with 6 already rented: the level max holds 32"]);
    },
  ],
  ...[true, false].map((isKept): (typeof SCENES)[number] => [
    `a spike has a line${isKept ? "" : ", also when scaler.jsonl can't be written"}`,
    "low",
    async ({ cloud, look }) => {
      for (const name of names(30)) cloud.add(name);
      if (!isKept) mkdirSync(dispatcherFile("scaler.jsonl")); // Which no one can write as a file.
      await askForSpike();
      await look();
      assert.deepEqual(did(), ["Rented 2 machines, with 30 already rented: you spiked"]);
    },
  ]),
  ...([
    ["with no look in between", async () => {}, async () => {}],
    ["with a look before each goes", async () => {}, async ({ look }) => void (await look())],
    ["when what hive kept for their names can't be taken away", async () => void mkdirSync(dispatcherFile("held")), async () => {}],
  ] as [string, () => Promise<void>, (scene: Scene) => Promise<void>][]).map(([what, breaks, before]): (typeof SCENES)[number] => [
    `of two machines that are given back one after the other, the line of the second counts one fewer, ${what}`,
    "low",
    async (scene) => {
      const { cloud, look, works, handsIn } = scene;
      for (const name of names(3)) cloud.add(name);
      const busy = await works("ubuntu@rent-3");
      await handsIn("a");
      await until("rent-3 has a run", () => busy.has() !== null);
      const [first, second] = [await works("ubuntu@rent-1"), await works("ubuntu@rent-2")];
      assert.deepEqual(await look(MINUTE), ["rent-1", "rent-2"]);
      await until("both are terminated", () => cloud.terminated().length === 2);
      await breaks();
      const lines: string[] = [];
      for (const [machine, line] of [[first, `Gave back rent-1, 2 still rented: ${IDLE}`], [second, `Gave back rent-2, 1 still rented: ${IDLE}`]] as const) {
        await before(scene);
        await machine.leave();
        lines.push(line);
        await until("there is a line", () => did().length >= lines.length);
        assert.deepEqual(did(), lines);
      }
    },
  ]),
  [
    "a machine that goes as the dispatcher stops has its line",
    "low",
    async ({ cloud, here, look, works }) => {
      cloud.add("rent-1");
      await works("ubuntu@rent-1");
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
      await until("hive has the answer that it is terminated", () => cloud.answeredTerminations() > 0); // A stop would end an aws that hasn't answered, and the machine would count as kept.
      assert.deepEqual(did(), [], "its worker is still there");
      await here.stop();
      assert.deepEqual(did(), [`Gave back rent-1, 0 still rented: ${IDLE}`]);
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level)));
