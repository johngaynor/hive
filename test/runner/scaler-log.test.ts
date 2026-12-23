// Starts hive: none
// The line that the dispatcher keeps of each rent and why, and how it drops those
// older than 30 days: the module alone, by a clock that the test sets, and then
// through the dispatcher that rent-level-shared.ts has.

import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as plainTest } from "node:test";
import type { TestContext } from "node:test";
import { setLevel } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { openScalerLog, readScaled } from "../../src/runner/scaler-log.ts";
import type { Rented } from "../../src/runner/scaler-log.ts";
import { ownHome, test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { DAY, LOOK, busyMini, drawn, names, sceneOf, sorted } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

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
const kept = () => readScaled().map((line) => ({ ...line, time: Date.parse(line.time), machines: sorted((line as Rented).machines) }));
const rented = (time: number, machines: string[], why: string) => ({ time, did: "rented", machines, why });

/** Each row is how things stand, the level, and what happens then. */
const SCENES: [what: string, level: string, play: (scene: Scene) => Promise<void>][] = [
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
