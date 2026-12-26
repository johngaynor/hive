// Starts hive: none
// The line that the dispatcher keeps of each rent, also of one that was refused,
// and of each machine that it gives back, with why, the one of each change of the
// rent level, and how the dispatcher drops those older than 30 days: the modules
// alone, by a clock that the test sets, and then through the dispatcher that
// rent-level-shared.ts has.

import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as plainTest } from "node:test";
import type { TestContext } from "node:test";
import { keepEnds, levelNow, setFigure, setLevel } from "../../src/runner/level.ts";
import { switchMachine } from "../../src/runner/off.ts";
import { setProfile } from "../../src/runner/profile.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { openScalerLog, readScaled } from "../../src/runner/scaler-log.ts";
import type { GaveBack, Refused, Rented } from "../../src/runner/scaler-log.ts";
import { ownHome, test, until } from "../dispatching.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { DAY, LOOK, SECOND, allEnded, busyMini, cantReach, drawn, isFree, names, sceneOf, sorted } from "./rent-level-shared.ts";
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
  const [before, after] = [`What the dispatcher did can't be kept in ${file}: EISDIR`, ". Until it can, the file has gaps."];
  assert.ok(first.startsWith(before) && first.endsWith(after), first);
  assert.deepEqual(says(), []);
  log.tries((add) => keepEnds({ forAWhile: [{ level: "low", ends: BEGAN }], last: "low" }, BEGAN, add));
  assert.deepEqual(says(), [], "an end after which the same level holds wrote nothing");
  renameSync(folder, `${folder}-gone`);
  assert.match(says().join("\n"), /^What the dispatcher did .*: ENOENT.* has gaps\.$/);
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

/** A line of the level, as it is in the file. */
const levelLine = (time: number, from: string, to: string, why: string) => `${JSON.stringify({ time: new Date(time).toISOString(), did: "level", from, to, why })}\n`;

/** Each row is the file of the level, or null for none, the levels that are set with no dispatcher running, each with the minute at which it is and the time that it is set for, if any, and then the lines, each with its minute. */
const SETS: [what: string, file: string | null, sets: [minute: number, level: string, time?: string][], lines: [minute: number, from: string, to: string, why: string][]][] = [
  ["a level set without a time", "low\n", [[0, "moderate"]], [[0, "low", "moderate", "you set it, from now on"]]],
  ["the first level that is set, for 1h", null, [[0, "low", "1h"]], [[0, "off", "low", "you set it, for 1h"]]],
  ["a level set for 60m, which isn't said as 1h", "off\n", [[0, "low", "60m"]], [[0, "off", "low", "you set it, for 60m"]]],
  ["the level that holds already", "low\n", [[0, "low"]], []],
  ["the level that holds already for a while, and then the end of that", "low\n", [[0, "low", "1h"], [90, "low"]], []],
  ["a level set over a file that can't be understood", "fast\n", [[0, "low"]], []],
  [
    "two levels for a while whose ends have passed when the next one is set",
    "off\n",
    [[0, "moderate", "2h"], [10, "low", "30m"], [200, "aggressive"]],
    [
      [0, "off", "moderate", "you set it, for 2h"],
      [10, "moderate", "low", "you set it, for 30m"],
      [40, "low", "moderate", "its time ended"],
      [120, "moderate", "off", "its time ended"],
      [200, "off", "aggressive", "you set it, from now on"],
    ],
  ],
  ["a level whose time ended over 30 days ago, which has no line of its end", "off\n", [[0, "low", "1h"], [31 * 24 * 60, "moderate"]], [[0, "off", "low", "you set it, for 1h"], [31 * 24 * 60, "off", "moderate", "you set it, from now on"]]],
];

for (const [what, level, sets, lines] of SETS) {
  plainTest(`${what}: ${lines.length === 0 ? "no line is kept" : `the lines say ${lines.map(([, from, to, why]) => `${from} to ${to}, ${why}`).join("; ")}`}`, async (t) => {
    const { file, at } = begin(t);
    if (level !== null) writeFileSync(dispatcherFile("rent-level"), level);
    for (const [minute, word, time] of sets) {
      at(minute * MINUTE);
      await setLevel(word, time);
      assert.equal(levelNow(), word);
    }
    const kept = existsSync(file) ? readFileSync(file, "utf8") : "";
    assert.equal(kept, lines.map(([minute, from, to, why]) => levelLine(BEGAN + minute * MINUTE, from, to, why)).join(""));
  });
}

plainTest("a level whose line can't be written is set all the same, and why is said in one sentence, also when the end before it can't be kept either", async (t) => {
  const { file, at } = begin(t);
  mkdirSync(file);
  const says = async (word: string, time?: string) => {
    const lines = (await setLevel(word, time)).split("\n");
    assert.equal(levelNow(), word);
    assert.equal(lines.length, 3, lines.join("\n"));
    assert.ok(lines[1]!.startsWith(`When the level changed can't be kept in ${file}: EISDIR`) && lines[1]!.endsWith("."), lines[1]);
  };
  await says("low", "1h");
  at(120 * MINUTE);
  await says("moderate");
});

/** The lines of the level in the file, as it has them. */
const levelLines = () => readFileSync(dispatcherFile("scaler.jsonl"), "utf8").split("\n").filter((line) => line.includes('"did":"level"')).map((line) => `${line}\n`);

/** The lines of what was rented, refused and given back, each with its time as milliseconds, and with its machines sorted, since max launches some at the same time. */
const kept = () => (readScaled().filter(({ did }) => did !== "level") as (Rented | Refused | GaveBack)[]).map((line) => ({ ...line, time: Date.parse(line.time), machines: sorted(line.machines) }));
const rented = (time: number, machines: string[], why: string) => ({ time, did: "rented" as const, machines, why });
const refused = (time: number, machines: string[], why: string) => ({ time, did: "refused" as const, machines, why });

const NOT_ALLOWED = "An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized";
/** What the dispatcher has of a launch of that machine to which AWS said that. */
const notAllowed = (name: string) => `No machine was rented as ${name}. AWS said:\n  hive-rent-arm64: ${NOT_ALLOWED}`;
const NO_SIGN_IN = "Unable to locate credentials";

const gaveBack = (time: number, name: string, why: string) => ({ time, did: "gave-back" as const, machines: [name], why });
const IDLE_AT_LOW = "idle for 1 min, with no run waiting";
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
    ["is idle for a minute at low", "low", IDLE_AT_LOW, async ({ look }) => {
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
    }],
    ["is idle for a minute at moderate", "moderate", "idle for 1 min, with no run waiting", async ({ look }) => {
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
    }],
    ["is idle for the 5 minutes that are set, which are 1 again before its worker goes,", "low", "idle for 5 min, with no run waiting", async ({ cloud, look }) => {
      await setFigure("low", "idle", "5m");
      assert.deepEqual(await look(5 * MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      await setFigure("low", "idle", "1m");
      assert.deepEqual(await look(), ["rent-1"], "its worker is still there, and the dispatcher has read the new time");
    }],
    ["was idle for 2 of the 5 minutes that are set at low alone when the level went to moderate", "low", "idle for 1 min, with no run waiting", async ({ look }) => {
      await setFigure("low", "idle", "5m");
      assert.deepEqual(await look(2 * MINUTE), []);
      await setLevel("moderate");
      assert.deepEqual(await look(), ["rent-1"]);
    }],
    ["is idle for a minute at low, and whose worker goes only once the level is off,", "low", IDLE_AT_LOW, async ({ cloud, look }) => {
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
      await until("it is terminated", () => cloud.terminated().length > 0);
      await setLevel("off");
      assert.deepEqual(await look(), ["rent-1"], "its worker is still there, and the dispatcher has read the new level");
    }],
    ["was idle for 5 minutes at max when the level went to low", "low", IDLE_AT_LOW, async ({ cloud, look }) => {
      for (const name of names(32).slice(1)) cloud.add(name); // So that max rents none.
      await setLevel("max", "2h");
      assert.deepEqual(await look(5 * MINUTE), []);
      await setLevel("low");
      assert.deepEqual(await look(), ["rent-1"]);
    }],
    ["was idle for 30 seconds at low when the level went to off", "low", "the level went to off, and it had no run", async ({ look }) => {
      assert.deepEqual(await look(2 * LOOK), []);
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
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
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
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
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
      assert.deepEqual(await look(MINUTE), ["rent-1"]);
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
    "a look that rents 3 spares keeps one line that says so, and one that then rents only 1 of the 3 that are set says a spare",
    "aggressive",
    async ({ cloud, look, works, handsIn }) => {
      await setFigure("aggressive", "spares", "3");
      for (const name of names(2)) {
        cloud.add(name);
        const machine = await works(`ubuntu@${name}`);
        await handsIn(name);
        await until(`${name} has a run`, () => machine.has() !== null);
      }
      await look();
      const lines = [rented(Date.now(), drawn(3), "3 spares, with 2 of 32 rented")];
      assert.deepEqual(kept(), lines);
      await handsIn("a");
      const machine = await works("ubuntu@rent-10001");
      await until("rent-10001 has a run", () => machine.has() !== null);
      await look();
      assert.deepEqual(kept(), [...lines, rented(Date.now(), drawn(1, 3), "a spare, with 5 of 32 rented")]);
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
    "a look at low that rents by the most that is set has that in its line",
    "low",
    async (scene) => {
      const { look, handsIn } = scene;
      await setFigure("low", "most", "2");
      await busyMini(scene);
      for (const name of ["a", "b", "c"]) await handsIn(name);
      await look(10 * MINUTE);
      assert.deepEqual(kept(), [rented(Date.now(), drawn(2), "3 runs waited, with 0 of 2 rented")]);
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
  ...([32, 10] as const).map((most): (typeof SCENES)[number] => [
    `a look at max keeps one line, with only the machines that it rented, up to ${most}`,
    "off",
    async ({ cloud, look }) => {
      for (const name of names(most - 2)) cloud.add(name);
      if (most !== 32) await setFigure("max", "most", String(most));
      await setLevel("max", "2h");
      await look();
      assert.deepEqual(kept(), [rented(Date.now(), drawn(2), `the level max holds ${most}`)]);
    },
  ]),
  ...([
    ["is refused", (cloud) => cloud.refuses("rent-10002", NOT_ALLOWED), notAllowed("rent-10002")],
    ["may not have worked", (cloud) => cloud.garbles("rent-10002"), "hive can't read what aws answered, since it isn't JSON. So hive can't tell whether rent-10002 was launched from hive-rent-arm64. See whether hive rent lists it before you rent again."],
  ] as [string, (cloud: Scene["cloud"]) => void, string][]).map(([what, breaks, why]): (typeof SCENES)[number] => [
    `a look whose second launch ${what} keeps a line with the first machine alone, and a refused one with the second`,
    "aggressive",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      breaks(cloud);
      await busyMini(scene);
      for (const name of ["a", "b"]) await handsIn(name);
      await look();
      assert.deepEqual(kept(), [rented(Date.now(), ["rent-10001"], "2 runs waited, with 0 of 32 rented"), refused(Date.now(), ["rent-10002"], why)]);
    },
  ]),
  [
    "a rent that AWS refuses keeps a line for each try, also when the reason is said no more, and none for the looks in between",
    "low",
    async (scene) => {
      const { cloud, here, look, handsIn } = scene;
      cloud.refuses("hive-rent-arm64", NOT_ALLOWED);
      await busyMini(scene);
      await handsIn("a");
      await look(10 * MINUTE);
      const first = refused(Date.now(), ["rent-10001"], notAllowed("rent-10001"));
      for (let looks = 0; looks < 3; looks++) await look();
      assert.deepEqual(kept(), [first]);
      await look(5 * MINUTE);
      assert.deepEqual(kept(), [first, refused(Date.now(), ["rent-10002"], notAllowed("rent-10002"))]);
      assert.equal(here.said().split(NOT_ALLOWED).length - 1, 1);
    },
  ],
  [
    "at max, each machine that AWS refuses has a line of its own, and so has each that is tried in its place a minute later",
    "off",
    async ({ cloud, look }) => {
      const [first, second] = [["rent-10005", "rent-10007"], ["rent-10033", "rent-10034"]];
      for (const name of [...first, ...second]) cloud.refuses(name, NOT_ALLOWED);
      const refusals = (names: string[]) => names.map((name) => refused(Date.now(), [name], notAllowed(name)));
      /** The lines, with those of machines that were launched at the same time by name. */
      const lines = () => kept().sort((a, b) => a.time - b.time || (a.did === "refused" && b.did === "refused" ? a.machines[0]!.localeCompare(b.machines[0]!) : 0));
      await setLevel("max", "2h");
      await look();
      const before = [rented(Date.now(), drawn(32).filter((name) => !first.includes(name)), "the level max holds 32"), ...refusals(first)];
      for (let looks = 0; looks < 3; looks++) await look();
      assert.deepEqual(lines(), before);
      await look();
      assert.deepEqual(lines(), [...before, ...refusals(second)]);
    },
  ],
  [
    "a rent that fails on this computer before a machine has a name keeps one line, with no machine",
    "low",
    async (scene) => {
      const { look, handsIn } = scene;
      const prices = dispatcherFile("prices");
      mkdirSync(prices); // Which can't be read as a file.
      await busyMini(scene);
      await handsIn("a");
      await look(10 * MINUTE);
      const all = kept();
      assert.deepEqual(all, [refused(Date.now(), [], all[0]?.why ?? "")]);
      assert.ok(all[0]!.why.startsWith(`The prices of the rented machines can't be read from ${prices}: EISDIR`), all[0]!.why);
    },
  ],
  [
    "a launch that ends as the dispatcher stops keeps no line",
    "low",
    async (scene) => {
      const { cloud, pass, handsIn, again } = scene;
      await busyMini(scene);
      await handsIn("a");
      cloud.holdsLaunches();
      pass(10 * MINUTE);
      await until("a machine is being launched", () => cloud.launched().length > 0);
      await again();
      assert.deepEqual(kept(), []);
    },
  ],
  [
    "a launch at max that fails once the level has ended keeps no refused line",
    "off",
    async ({ cloud, look }) => {
      cloud.garbles("rent-10001");
      const goesOn = cloud.holdsLaunches();
      await setLevel("max", "30m");
      const looked = look();
      await until("8 are being launched", () => cloud.launched().length >= 8);
      await setLevel("off");
      goesOn();
      await looked;
      assert.deepEqual(kept(), [rented(Date.now(), drawn(7, 1), "the level max holds 32")]);
    },
  ],
  ...([
    ["at low, while a run waits", async (scene) => {
      await busyMini(scene);
      await scene.handsIn("a");
      await scene.look(10 * MINUTE);
    }],
    ["at max, with no run", async ({ look }) => {
      await setLevel("max", "2h");
      await look();
    }],
  ] as [string, (scene: Scene) => Promise<void>][]).map(([what, begins]): (typeof SCENES)[number] => [
    `while AWS can't be reached ${what}, each try keeps a line with no machine, and the looks in between keep none`,
    "low",
    async (scene) => {
      const { cloud, look } = scene;
      cloud.fails(NO_SIGN_IN);
      await begins(scene);
      const why = cantReach(NO_SIGN_IN).trimEnd();
      const first = refused(Date.now(), [], why);
      for (let looks = 0; looks < 3; looks++) await look();
      assert.deepEqual(kept(), [first]);
      await look(5 * MINUTE);
      assert.deepEqual(kept(), [first, refused(Date.now(), [], why)]);
    },
  ]),
  [
    "an AWS profile that is set between two looks is the one of the next look, and a refused line names it once AWS can't be reached with it",
    "low",
    async (scene) => {
      const { cloud, look, handsIn } = scene;
      await look();
      const before = cloud.profiles();
      assert.deepEqual([...new Set(before)], [process.env.AWS_PROFILE ?? ""]);
      await setProfile("hive-rent");
      await look();
      assert.deepEqual(cloud.profiles().slice(before.length), ["hive-rent", "hive-rent"], "the check before it is saved, and the look");
      await busyMini(scene);
      await handsIn("a");
      cloud.fails(NO_SIGN_IN);
      await look(10 * MINUTE);
      assert.deepEqual(kept(), [refused(Date.now(), [], `hive can't reach AWS with the profile hive-rent: ${NO_SIGN_IN}. Check it with aws configure list --profile hive-rent, and run this again.`)]);
    },
  ],
  ...([
    ["no run waits", async () => {}],
    ["the machine for the one run that waits is on its way", async (scene) => {
      await busyMini(scene);
      await scene.handsIn("a");
      await scene.look(10 * MINUTE);
      assert.equal(kept().length, 1);
    }],
  ] as [string, (scene: Scene) => Promise<void>][]).map(([what, arrange]): (typeof SCENES)[number] => [
    `while AWS can't be reached and ${what}, no refused line is kept`,
    "low",
    async (scene) => {
      const { cloud, here, look } = scene;
      await arrange(scene);
      const before = kept();
      cloud.fails(NO_SIGN_IN);
      for (const ms of [LOOK, 5 * MINUTE]) await look(ms);
      assert.ok(here.said().includes(cantReach(NO_SIGN_IN)), here.said());
      assert.deepEqual(kept(), before);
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
      const says = () => scene.here.said().match(/^What the dispatcher did can't be kept in .*$/gm) ?? [];
      assert.equal(says().length, 1, "one line of two is said");
      assert.ok(says()[0]!.includes(`${file}: EISDIR`), says()[0]);
      await setLevel("low", "1m");
      await look(MINUTE);
      await look();
      assert.equal(says().length, 2, "that the end can't be kept is said once too, since the file can't be read, which is another reason");
      assert.ok(says()[1]!.includes(`${file}: EISDIR`), says()[1]);
    },
  ],
  [
    "a level's time that ends has one line with the moment of the end, also when the dispatcher starts again, and when none ran at that moment",
    "off",
    async (scene) => {
      const { look, pass, again } = scene;
      const lines: string[] = [];
      await setLevel("low", "30m");
      lines.push(levelLine(Date.now(), "off", "low", "you set it, for 30m"));
      await look();
      assert.deepEqual(levelLines(), lines, "its time isn't over");
      const ended = Date.now() - LOOK + 30 * MINUTE;
      await look(30 * MINUTE);
      lines.push(levelLine(ended, "low", "off", "its time ended"));
      await until("the end has a line", () => levelLines().length >= lines.length);
      assert.deepEqual(levelLines(), lines);
      await again();
      await look();
      assert.deepEqual(levelLines(), lines, "it is written once");
      await setLevel("moderate", "1h");
      lines.push(levelLine(Date.now(), "off", "moderate", "you set it, for 1h"));
      await scene.here.stop();
      lines.push(levelLine(Date.now() + 60 * MINUTE, "moderate", "off", "its time ended"));
      pass(3 * 60 * MINUTE);
      assert.equal(levelLines().length, lines.length - 1, "no dispatcher runs");
      await again();
      assert.deepEqual(levelLines(), lines);
      await again();
      assert.deepEqual(levelLines(), lines, "it is still written once");
    },
  ],
  [
    "two levels for a while, one within the other, that end while the same dispatcher runs have a line each",
    "off",
    async ({ look }) => {
      const began = Date.now();
      await setLevel("moderate", "2h");
      await look();
      await setLevel("low", "30m");
      const lines = [levelLine(began, "off", "moderate", "you set it, for 2h"), levelLine(began + LOOK, "moderate", "low", "you set it, for 30m")];
      await look(30 * MINUTE);
      lines.push(levelLine(began + LOOK + 30 * MINUTE, "low", "moderate", "its time ended"));
      await until("the first end has a line", () => levelLines().length >= lines.length);
      assert.deepEqual(levelLines(), lines);
      await look(90 * MINUTE);
      lines.push(levelLine(began + 120 * MINUTE, "moderate", "off", "its time ended"));
      await until("the second end has a line", () => levelLines().length >= lines.length);
      assert.deepEqual(levelLines(), lines);
    },
  ],
  [
    "a level's time that ends while the file of the level can't be understood has its line only once it can be again",
    "off",
    async ({ look }) => {
      const ended = Date.now() + 30 * MINUTE;
      await setLevel("low", "30m");
      await look();
      const [lines, file] = [levelLines(), dispatcherFile("rent-level")];
      const text = readFileSync(file, "utf8");
      writeFileSync(file, "fast\n");
      await look(30 * MINUTE);
      await look();
      assert.deepEqual(levelLines(), lines, "the level may have been replaced");
      writeFileSync(file, text);
      lines.push(levelLine(ended, "low", "off", "its time ended"));
      await until("the end has a line", () => levelLines().length >= lines.length);
      assert.deepEqual(levelLines(), lines);
    },
  ],
  [
    "a level for a while that another one replaced before its end has no line of that end",
    "off",
    async ({ look }) => {
      await setLevel("low", "30m");
      await look();
      const lines = levelLines();
      await setLevel("moderate");
      lines.push(levelLine(Date.now(), "low", "moderate", "you set it, from now on"));
      await look(30 * MINUTE);
      await look();
      assert.deepEqual(levelLines(), lines);
    },
  ],
];

for (const [what, level, play] of SCENES) test(what, async (t) => play(await sceneOf(t, level)));
