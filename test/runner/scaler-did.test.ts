// Starts hive: none
// The lines that Herdr's Services tile gets of the machines that the dispatcher
// rents and gives back by itself, with how many are rented and why, and of the
// rents that failed, with why and once for each reason.
// rent-level-shared.ts has the dispatcher that these run, and scaler-log.test.ts
// what it keeps of the same in scaler.jsonl.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { setFigure, setLevel } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { readScaled } from "../../src/runner/scaler-log.ts";
import { askForSpike } from "../../src/runner/spike.ts";
import { didFor, test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { SECOND, busyMini, cantReach, drawn, names, sceneOf } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

/** The lines that the tile gets of the scaler, each without its name. */
const did = () => didFor(process.env.HOME!, "Scaler").map((line) => line.slice("Scaler: ".length));

/** How many tries to rent that failed scaler.jsonl has. */
const refusals = () => readScaled().filter((line) => line.did === "refused").length;

const IDLE = "idle for 1 min, with no run waiting";
const TEMPLATE = "hive-rent-arm64";
const NOT_ALLOWED = "An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized";
/** The line on a launch of that machine to which AWS said that. */
const notAllowed = (name: string, says = NOT_ALLOWED) => `Couldn't rent a machine: No machine was rented as ${name}. AWS said: ${TEMPLATE}: ${says}`;
/** The same for a machine of any name, once its name is put as rent-N. */
const REFUSED = notAllowed("rent-N");
const rentedAtMax = (count: number) => `Rented ${count} machines, with 0 already rented: the level max holds 32`;
const NO_SIGN_IN = "Unable to locate credentials";
const UNREACHED = `Couldn't rent a machine: ${cantReach(NO_SIGN_IN).trimEnd()}`;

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
  [
    "while AWS can't be reached, the tries have one line, and another once the dispatcher starts again",
    "low",
    async (scene) => {
      const { cloud, look, handsIn, again } = scene;
      cloud.fails(NO_SIGN_IN);
      await busyMini(scene);
      await handsIn("a");
      await look(10 * MINUTE);
      await look(); // It tries nothing, as most looks between two tries.
      await look(5 * MINUTE);
      assert.deepEqual([did(), refusals()], [[UNREACHED], 2]);
      await again();
      await handsIn("b");
      await look(10 * MINUTE);
      assert.deepEqual([did(), refusals()], [[UNREACHED, UNREACHED], 3]);
    },
  ],
  [
    "a rent that fails for one reason, then for another and then for the first again has three lines, each on one line",
    "aggressive",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      cloud.refuses(TEMPLATE, NOT_ALLOWED);
      await busyMini(scene);
      await handsIn("a");
      await look();
      cloud.fails(NO_SIGN_IN);
      await look(5 * MINUTE);
      cloud.fails(null);
      await look(5 * MINUTE);
      assert.deepEqual(did(), [notAllowed("rent-10001"), UNREACHED, notAllowed("rent-10003")]); // Each look draws a name for the spare too.
    },
  ],
  [
    "machines that AWS refuses in one look and in the next have one line, whatever their names and AWS's encoded messages",
    "off",
    async ({ cloud, look }) => {
      const encoded = (name: string) => `${NOT_ALLOWED}. Encoded authorization failure message: ${name}abc`;
      for (const name of ["rent-10005", "rent-10007", "rent-10033", "rent-10034"]) cloud.refuses(name, encoded(name));
      await setLevel("max", "2h");
      await look();
      await look(); // It tries nothing.
      assert.equal(refusals(), 2);
      await look(MINUTE);
      assert.equal(refusals(), 4);
      const [rented, failure, ...more] = did();
      assert.deepEqual([rented, more], ["Rented 30 machines, with 0 already rented: the level max holds 32", []]);
      assert.ok(["rent-10005", "rent-10007"].some((name) => failure === notAllowed(name, encoded(name))), failure); // They are launched at the same time.
    },
  ],
  [
    "machines that AWS refuses for two reasons in one look have a line for each, and none in the next look",
    "off",
    async ({ cloud, look }) => {
      const reasons = [NOT_ALLOWED, "An error occurred (RequestLimitExceeded) when calling the RunInstances operation: Request limit exceeded"];
      for (const [i, name] of [...drawn(8), ...drawn(8, 32)].entries()) cloud.refuses(name, reasons[i % 2]!); // The second 8 are tried in place of the first.
      await setLevel("max", "2h");
      await look();
      await look(); // It tries nothing.
      assert.equal(refusals(), 8);
      await look(MINUTE);
      assert.equal(refusals(), 16);
      const [rented, ...failures] = did();
      assert.equal(rented, "Rented 24 machines, with 0 already rented: the level max holds 32");
      assert.deepEqual(failures.map((line) => reasons.findIndex((reason) => line.endsWith(reason))).sort(), [0, 1], failures.join("\n"));
    },
  ],
  ...([
    ["before the last one of a look is rented and after it too have one line, and none in the next look", false, [5, 20], [REFUSED, rentedAtMax(30)]],
    ["before the last one of a look is rented alone have one line, and another in the next look", false, [5], [REFUSED, rentedAtMax(31), REFUSED]],
    ["as in the look before, both before the last one is rented and after it, have a line after it, and none in the next look", true, [5, 20], [REFUSED, rentedAtMax(30), REFUSED]],
    ["as in the look before, only after the last one is rented, have a line after it, and none in the next look", true, [20], [REFUSED, rentedAtMax(31), REFUSED]],
  ] as [what: string, hasFailed: boolean, refused: number[], lines: string[]][]).map(([what, hasFailed, refused, lines]): (typeof SCENES)[number] => [
    `machines that AWS refuses ${what}`,
    "off",
    async ({ cloud, look, pass }) => {
      const before = hasFailed ? 32 : 0; // How many a look before was refused, which is all of them.
      await setLevel("max", "2h");
      if (hasFailed) {
        cloud.refuses(TEMPLATE, NOT_ALLOWED);
        await look();
        await look(); // It tries nothing.
        cloud.refuses(TEMPLATE, null);
      }
      for (const nth of refused) cloud.refuses(drawn(1, before + nth - 1)[0]!, NOT_ALLOWED);
      for (const name of drawn(refused.length, before + 32)) cloud.refuses(name, NOT_ALLOWED);
      const goesOn = cloud.holdsLaunches();
      const looked = look(MINUTE);
      await until("8 are being launched, so each of the first 8 that is refused was", () => cloud.launched().length >= 8);
      pass(SECOND);
      goesOn();
      await looked;
      await look(); // It tries nothing.
      await look(MINUTE);
      assert.deepEqual([did().map((line) => line.replace(/\brent-\d+/, "rent-N")), refusals()], [lines, before + 2 * refused.length]);
    },
  ]),
  [
    "a rent that fails as before has a line again after one that worked",
    "aggressive",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      cloud.refuses(TEMPLATE, NOT_ALLOWED);
      await busyMini(scene);
      await handsIn("a");
      await look();
      cloud.refuses(TEMPLATE, null);
      await look(5 * MINUTE);
      cloud.refuses(TEMPLATE, NOT_ALLOWED);
      await handsIn("b");
      await look();
      assert.deepEqual(did(), [
        notAllowed("rent-10001"),
        "Rented 1 machine, with 0 already rented: 1 run waited",
        "Rented 1 machine, with 1 already rented: a spare",
        notAllowed("rent-10005"),
      ]);
    },
  ],
  [
    "a rent that fails as before has no line again after a machine was given back",
    "aggressive",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      cloud.add("rent-1");
      cloud.refuses(TEMPLATE, NOT_ALLOWED);
      await busyMini(scene);
      for (const name of ["a", "b"]) await handsIn(name);
      await look();
      await look(10 * MINUTE);
      const lines = [notAllowed("rent-10001"), "Gave back rent-1, 0 still rented: no worker was connected for 10 min"];
      await until("rent-1 has its line", () => did().length >= lines.length);
      await look(); // It tries nothing.
      await look(5 * MINUTE);
      assert.deepEqual([did(), refusals()], [lines, 3]);
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level)));
