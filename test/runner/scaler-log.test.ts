// Starts hive: none
// The line that the dispatcher keeps of each rent and of each machine that it gives
// back, with why, and how it drops those older than 30 days: the module alone, by a
// clock that the test sets, and then through the dispatcher that
// rent-level-shared.ts has.

import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as plainTest } from "node:test";
import type { TestContext } from "node:test";
import { setLevel } from "../../src/runner/level.ts";
import { switchMachine } from "../../src/runner/off.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { openScalerLog, readScaled } from "../../src/runner/scaler-log.ts";
import type { GaveBack, Rented } from "../../src/runner/scaler-log.ts";
import { ownHome, test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { DAY, LOOK, SECOND, allEnded, busyMini, drawn, isFree, names, sceneOf, sorted } from "./rent-level-shared.ts";
import type { Scene, Working } from "./rent-level-shared.ts";

const BEGAN = Date.parse("2026-12-22T14:15:20.000Z");
/** From BEGAN until a quarter past midnight of the next day, in UTC. */
const NEXT_DAY = 10 * 60 * MINUTE;

/** A home folder of its own with a dispatcher's folder, at BEGAN. `at` sets the clock to that long after it. */
function begin(t: TestContext): { folder: string; file: string; at: (ms: number) => void } {
  const folder = path.join(ownHome(t, "exit 0"), ".hive/dispatcher");
  mkdirSync(folder, { recursive: true });
  t.mock.timers.enable({ apis: ["Date"], now: BEGAN });
  return { folder, file: dispatcherFile("scaler.jsonl"), at: (ms) => t.mock.timers.setTime(BEGAN + ms) };
}

const rentedAt = (time: number): Rented => ({ time: new Date(time).toISOString(), did: "rented", machines: ["rent-15", "rent-16"], why: "2 runs waited, with 6 of 8 rented" });
const lineOf = (time: number) => `${JSON.stringify(rentedAt(time))}\n`;

plainTest("a line of the scaler has the time, what it did, the machines and why, only the user can read the file, and lines that aren't JSON or have no time and did are left out", (t) => {
  const { file } = begin(t);
  assert.deepEqual(readScaled(), [], "there is no file");
  writeFileSync(file, "", { mode: 0o644 });
  openScalerLog(assert.fail).keep(rentedAt(BEGAN));
  assert.equal(readFileSync(file, "utf8"), '{"time":"2026-12-22T14:15:20.000Z","did":"rented","machines":["rent-15","rent-16"],"why":"2 runs waited, with 6 of 8 rented"}\n');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const other = { time: "2026-12-22T14:17:00.000Z", did: "level", from: "low", to: "moderate" };
  appendFileSync(file, ["null", "[]", "3", '{"did":"rented"}', '{"time":"then","did":"rented"}', '{"time":"2026-12-22T14:17:00.000Z"}', JSON.stringify(other), '{"time":"2026'].join("\n"));
  assert.deepEqual(readScaled(), [rentedAt(BEGAN), other]);
});

plainTest("a line of the scaler that can't be written is left out, and why is said once, until one could be written or the reason is another", (t) => {
  const { folder, file } = begin(t);
  const said: string[] = [];
  const log = openScalerLog((text) => said.push(text));
  const says = () => {
    log.keep(rentedAt(BEGAN));
    return said.splice(0);
  };
  mkdirSync(file); // Which no one can write as a file.
  const [first = "", ...more] = says();
  assert.deepEqual(more, []);
  const [before, after] = [`What the dispatcher rented can't be kept in ${file}: EISDIR`, ". Until it can, the file has gaps."];
  assert.ok(first.startsWith(before) && first.endsWith(after), first);
  assert.deepEqual(says(), []);
  renameSync(folder, `${folder}-gone`);
  assert.match(says().join("\n"), /^What the dispatcher rented .*: ENOENT.* has gaps\.$/);
  renameSync(`${folder}-gone`, folder);
  rmSync(file, { recursive: true });
  assert.deepEqual(says(), []);
  assert.deepEqual(readScaled(), [rentedAt(BEGAN)]);
  rmSync(file);
  mkdirSync(file);
  assert.deepEqual(says(), [first], "again, since a line could be written in between");
});

/** Lines of just over 30 days, of 30 days, of just under and of a minute ago. */
const [OVER, EVEN, UNDER, NEWER] = [30 * DAY + 5 * MINUTE, 30 * DAY, 30 * DAY - 5 * MINUTE, MINUTE].map((ago) => lineOf(BEGAN - ago)) as [string, string, string, string];

plainTest("the lines of the scaler that are older than 30 days are dropped as the dispatcher starts and once a day", (t) => {
  const { file, at } = begin(t);
  writeFileSync(file, OVER + EVEN + UNDER + NEWER);
  const { dropDaily } = openScalerLog(assert.fail);
  assert.equal(readFileSync(file, "utf8"), EVEN + UNDER + NEWER);
  at(6 * MINUTE);
  dropDaily(Date.now());
  assert.equal(readFileSync(file, "utf8"), EVEN + UNDER + NEWER, "it is still the same day");
  at(NEXT_DAY);
  dropDaily(Date.now());
  assert.equal(readFileSync(file, "utf8"), NEWER);
});

plainTest("when the old lines of the scaler can't be dropped, the file stays as it was, it is tried again the next day, and why is said once, until they can be or the reason is another", (t) => {
  const { file, at } = begin(t);
  writeFileSync(file, OVER + NEWER);
  const blocks = `${file}.new`; // Which save writes first, so that with a folder there the file can be read and not replaced.
  mkdirSync(blocks);
  const said: string[] = [];
  const { dropDaily } = openScalerLog((text) => said.push(text));
  /** What is said as the clock comes to so many days after the next one. */
  const saysAt = (days: number) => {
    at(NEXT_DAY + days * DAY);
    dropDaily(Date.now());
    return said.splice(0);
  };
  const [first = "", ...more] = said.splice(0);
  assert.deepEqual(more, []);
  const [before, after] = [`The lines of ${file} that are older than 30 days can't be dropped: EISDIR`, ". The dispatcher tries again once a day, and the file grows until it can."];
  assert.ok(first.startsWith(before) && first.endsWith(after), first);
  assert.deepEqual(saysAt(0), [], "the reason is the same");
  assert.equal(readFileSync(file, "utf8"), OVER + NEWER);
  rmSync(blocks, { recursive: true });
  assert.deepEqual(saysAt(1), []);
  assert.equal(readFileSync(file, "utf8"), NEWER);
  writeFileSync(file, OVER + NEWER);
  mkdirSync(blocks);
  assert.deepEqual(saysAt(2), [first], "again, since they could be dropped in between");
  rmSync(file);
  mkdirSync(file); // Now it can't be read either.
  const [other = "", ...rest] = saysAt(3);
  assert.ok(other !== first && other.startsWith(before) && other.endsWith(after), other);
  assert.deepEqual(rest, []);
});

/** The lines of the file, each with its time as milliseconds, and with its machines sorted, since max launches some at the same time. */
const kept = () => readScaled().map((line) => ({ ...line, time: Date.parse(line.time), machines: sorted((line as Rented | GaveBack).machines) }));
const rented = (time: number, machines: string[], why: string) => ({ time, did: "rented", machines, why });

const gaveBack = (time: number, name: string, why: string) => ({ time, did: "gave-back", machines: [name], why });
const IDLE_AT_LOW = "idle for 3 min, with no run waiting";
const SILENT = "no worker was connected for 10 min";

/** Has the worker of rent-1 go once its instance is terminated, and waits until there is a line. */
async function goes({ cloud, pass }: Scene, machine: Working): Promise<void> {
  await until("it is terminated", () => cloud.terminated().length > 0);
  pass(SECOND); // The line has when the worker had gone, and not when the instance was terminated.
  await machine.leave();
  await until("there is a line", () => kept().length > 0);
}

/** Each row is how things stand, the level, and what happens then. */
const SCENES: [what: string, level: string, play: (scene: Scene) => Promise<void>][] = [
  ...([
    ["is idle for 3 minutes at low", "low", IDLE_AT_LOW, async ({ look }) => {
      assert.deepEqual(await look(3 * MINUTE), ["rent-1"]);
    }],
    ["was idle for 5 minutes at moderate when the level went to low", "moderate", IDLE_AT_LOW, async ({ look }) => {
      assert.deepEqual(await look(5 * MINUTE), []);
      await setLevel("low");
      assert.deepEqual(await look(), ["rent-1"]);
    }],
    ["was idle for a minute at low when the level went to off", "low", "the level went to off, and it had no run", async ({ look }) => {
      assert.deepEqual(await look(MINUTE), []);
      await setLevel("off");
      assert.deepEqual(await look(), ["rent-1"]);
    }],
  ] as [string, string, string, (scene: Scene) => Promise<void>][]).map(([what, level, why, play]): (typeof SCENES)[number] => [
    `a machine that ${what} is given back, and a line says why`,
    level,
    async (scene) => {
      scene.cloud.add("rent-1");
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n"); // Or AWS isn't asked at off.
      const machine = await scene.works("ubuntu@rent-1");
      await play(scene);
      await goes(scene, machine);
      assert.deepEqual(kept(), [gaveBack(Date.now(), "rent-1", why)]);
    },
  ]),
  ...["low", "off"].map((level): (typeof SCENES)[number] => [
    `a machine with no worker for 10 minutes at ${level} is terminated, and a line says why`,
    level,
    async ({ cloud, look }) => {
      cloud.add("rent-1");
      writeFileSync(dispatcherFile("prices"), "0.16 ubuntu@rent-1\n");
      assert.deepEqual(await look(10 * MINUTE), ["rent-1"]);
      await until("there is a line", () => kept().length > 0);
      assert.deepEqual(kept(), [gaveBack(Date.now(), "rent-1", SILENT)]);
    },
  ]),
  [
    "a machine that AWS doesn't terminate has no line until it does",
    "low",
    async ({ cloud, here, look }) => {
      cloud.add("rent-1");
      cloud.fails("You are not authorized", "terminate-instances");
      await look(10 * MINUTE);
      await until("it says that the machine stays", () => here.said().includes("rent-1 wasn't given back."));
      await look();
      assert.deepEqual(kept(), []);
      cloud.fails(null, "terminate-instances");
      assert.deepEqual(await look(5 * MINUTE), ["rent-1"]);
      await until("there is a line", () => kept().length > 0);
      assert.deepEqual(kept(), [gaveBack(Date.now(), "rent-1", SILENT)]);
    },
  ],
  [
    "a machine that is switched on while it is being given back has no line until it is idle again and goes",
    "low",
    async (scene) => {
      const { cloud, here, look, works, handsIn } = scene;
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      const goesOn = cloud.holdsLists();
      assert.deepEqual(await look(3 * MINUTE), ["rent-1"]);
      const run = await handsIn("a"); // It isn't switched off yet, since that waits for AWS.
      await until("it has a run", () => machine.has() !== null);
      goesOn();
      await until("the dispatcher waits", () => here.said().includes("Waiting for the run on rent-1 to end.\n"));
      await switchMachine("rent-1", false);
      await until("it says that the machine stays", () => here.said().includes("rent-1 was switched on for test runs while it was being given back, so it stays.\n"));
      assert.deepEqual(await look(), []);
      assert.deepEqual(kept(), []);
      machine.passAll();
      await allEnded([run]);
      await until("it has no run", isFree("ubuntu@rent-1"));
      assert.deepEqual(await look(3 * MINUTE), ["rent-1"]);
      await goes(scene, machine);
      assert.deepEqual(kept(), [gaveBack(Date.now(), "rent-1", IDLE_AT_LOW)]);
    },
  ],
  [
    "a machine that has gone has one line, also when what hive kept for its name can't be taken away",
    "low",
    async (scene) => {
      const { cloud, here, look, works } = scene;
      cloud.add("rent-1");
      const machine = await works("ubuntu@rent-1");
      assert.deepEqual(await look(3 * MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      mkdirSync(dispatcherFile("held")); // Which can't be read then.
      await goes(scene, machine);
      const lines = [gaveBack(Date.now(), "rent-1", IDLE_AT_LOW)];
      assert.deepEqual(kept(), lines);
      await until("it says what may still be there", () => here.said().includes("rent-1 was given back. What hive kept for its name may still be there."));
      for (const ms of [LOOK, 5 * MINUTE]) assert.deepEqual(await look(ms), []);
      assert.deepEqual(kept(), lines, "it isn't given back again");
    },
  ],
  [
    "a look that rents for a run and for the spare keeps a line for each, and one that rents only a spare keeps one",
    "aggressive",
    async (scene) => {
      const { look, works, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look();
      const lines = [rented(Date.now(), ["rent-10001"], "1 run waited, with 0 of 32 rented"), rented(Date.now(), ["rent-10002"], "a spare, with 0 of 32 rented")];
      assert.deepEqual(kept(), lines);
      await look();
      assert.deepEqual(kept(), lines, "nothing was rented");
      await handsIn("b");
      for (const name of drawn(2)) {
        const machine = await works(`ubuntu@${name}`);
        await until(`${name} has a run`, () => machine.has() !== null);
      }
      await look();
      assert.deepEqual(kept(), [...lines, rented(Date.now(), ["rent-10003"], "a spare, with 2 of 32 rented")]);
    },
  ],
  [
    "a look that rents fewer machines than runs wait, by the level's most, keeps how many waited",
    "low",
    async (scene) => {
      const { look, handsIn } = scene;
      await busyMini(scene);
      for (const name of ["a", "b", "c", "d", "e", "f", "g"]) await handsIn(name);
      await look(10 * MINUTE);
      assert.deepEqual(kept(), [rented(Date.now(), drawn(5), "7 runs waited, with 0 of 5 rented")]);
    },
  ],
  [
    "a look that rents while 2 machines are on their way counts only the run that neither is there for",
    "aggressive",
    async (scene) => {
      const { look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look();
      const before = kept();
      for (const name of ["b", "c"]) await handsIn(name);
      await look();
      assert.deepEqual(kept().slice(before.length), [rented(Date.now(), ["rent-10003"], "1 run waited, with 2 of 32 rented"), rented(Date.now(), ["rent-10004"], "a spare, with 2 of 32 rented")]);
    },
  ],
  [
    "a look at low counts only the run that has waited 10 minutes, and not 3 that have waited a minute",
    "low",
    async (scene) => {
      const { look, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      await look(9 * MINUTE);
      for (const name of ["b", "c", "d"]) await handsIn(name);
      await look(MINUTE);
      assert.deepEqual(kept(), [rented(Date.now(), ["rent-10001"], "1 run waited, with 0 of 5 rented")]);
    },
  ],
  [
    "a look at max keeps one line, with only the machines that it rented",
    "off",
    async ({ cloud, look }) => {
      for (const name of names(30)) cloud.add(name);
      await setLevel("max", "2h");
      await look();
      assert.deepEqual(kept(), [rented(Date.now(), drawn(2), "the level max holds 32")]);
    },
  ],
  ...([
    ["is refused", (cloud) => cloud.refuses("rent-10002", "An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized")],
    ["may not have worked", (cloud) => cloud.garbles("rent-10002")],
  ] as [string, (cloud: Scene["cloud"]) => void][]).map(([what, breaks]): (typeof SCENES)[number] => [
    `a look whose second launch ${what} keeps a line with the first machine alone`,
    "aggressive",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      breaks(cloud);
      await busyMini(scene);
      for (const name of ["a", "b"]) await handsIn(name);
      await look();
      assert.deepEqual(kept(), [rented(Date.now(), ["rent-10001"], "2 runs waited, with 0 of 32 rented")]);
    },
  ]),
  [
    "the time of a line is when its machine was launched, also when AWS lists it only later",
    "low",
    async (scene) => {
      const { cloud, pass, handsIn } = scene;
      await busyMini(scene);
      await handsIn("a");
      cloud.hides();
      pass(10 * MINUTE);
      const launched = Date.now();
      await until("a machine is launched, and the dispatcher asks whether AWS lists it", () => cloud.answeredLaunches() > 0);
      pass(MINUTE); // For so long, the dispatcher waits until AWS lists it.
      await until("there is a line", () => kept().length > 0);
      assert.deepEqual(kept(), [rented(launched, ["rent-10001"], "1 run waited, with 0 of 5 rented")]);
    },
  ],
  [
    "the dispatcher drops the old lines of the scaler as it starts and a day later, and still rents when it can't write one, which it says once",
    "aggressive",
    async (scene) => {
      const { cloud, look, pass, handsIn, again } = scene;
      const file = dispatcherFile("scaler.jsonl");
      const [old, next, newer] = [31 * DAY, 30 * DAY - LOOK, LOOK].map((ago) => lineOf(Date.now() - ago)) as [string, string, string];
      writeFileSync(file, old + next + newer);
      await again();
      assert.equal(readFileSync(file, "utf8"), next + newer);
      pass(DAY);
      await until("the next one is dropped", () => readFileSync(file, "utf8") === newer);
      rmSync(file);
      mkdirSync(file);
      await busyMini(scene);
      await handsIn("a");
      await look();
      assert.deepEqual(cloud.launched(), drawn(2));
      const says = scene.here.said().match(/^What the dispatcher rented can't be kept in .*$/gm) ?? [];
      assert.equal(says.length, 1, "one line of two is said");
      assert.ok(says[0]!.includes(`${file}: EISDIR`), says[0]);
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level)));
