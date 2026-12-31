// Starts hive: test
// What comes of the shards that are set at the rent level that holds: into how many
// hive test splits a run, of which a number is the most, how a run goes at auto, that
// none is split at off, and which machines the dispatcher rents for the shards.
// rent-set.test.ts has what hive rent set says of them, and rent-level-shared.ts has
// the dispatcher that these run.

import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import path from "node:path";
import type { Readable } from "node:stream";
import type { TestContext } from "node:test";
import { hiveFolder } from "../../src/files.ts";
import type { Shards } from "../../src/runner/figures.ts";
import { levelNow, setFigure } from "../../src/runner/level.ts";
import { readLoads } from "../../src/runner/load.ts";
import { AREAS, OWN, PINNED, SHARDS, WITHOUT, asText, dispatcherFile } from "../../src/runner/reach.ts";
import { readScaled } from "../../src/runner/scaler-log.ts";
import type { Rented } from "../../src/runner/scaler-log.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { PINNED_AREA, countedBefore, didFor, ownHome, repoWithFile, startTest, tableIn, test, until } from "../dispatching.ts";
import type { Started } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { heard } from "../heard.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { LOOK, busyMini, drawn, sceneOf, sorted } from "./rent-level-shared.ts";
import type { Scene } from "./rent-level-shared.ts";

/** Starts hive test, which is ended with the test, since it would wait for a dispatcher for good once a test has failed. `has` waits until it has printed a text, as heard() has it. */
function starts(t: TestContext, checkout: string, ...areas: string[]) {
  const run = startTest(t, checkout, ...areas);
  t.after(() => run.process.kill("SIGKILL"));
  const { has } = heard("hive test", run.process as ChildProcess & { stdout: Readable; stderr: Readable }); // Both are pipes there.
  return { ...run, has };
}

/** All that hive test has said of how the tests go. */
const goesIn = ({ said }: Started) => (said().match(/^The (other )?tests (run|go) .*$/gm) ?? []).map((line) => line.replaceAll(process.env.HOME!, "~"));
const goesAs = (shards: number, why: string) => `The tests run as ${shards} shards, ${why}, and what they print shows once all have ended.`;

const BY_TIME = "by how long they took before";
const bySetting = (level: string) => `as hive rent set ${level} shards says`;
const BY_FILE = "as the repo's hive.yaml says";
const BY_MACHINES = "one for each machine that could take them";

/** The shards that hive test has said passed. */
const passedIn = ({ said }: Started) => sorted(said().match(/^Shard \d+ of \d+ passed on /gm) ?? []);
const allPassed = (shards: number) => sorted(Array.from({ length: shards }, (_, i) => `Shard ${i + 1} of ${shards} passed on `));

/** How the dispatcher noted that the run of the clone was queued, but for its pinned area. */
const queuedIn = () => didFor(process.env.HOME!, "repo").map((line) => line.slice("repo: ".length)).filter((text) => text.startsWith("Queued as "));

/** How many runs of the clone wait for a machine. */
function waitingOf(checkout: string): number {
  const table = tableIn(process.env.HOME!, true);
  try {
    return Number(table.prepare("SELECT count(*) AS many FROM runs WHERE checkout = ? AND status = 'waiting'").get(checkout)!.many);
  } finally {
    table.close();
  }
}

/** The area that a run is of in the rows below, where it isn't of all the tests. */
const AREA = "runner";

/** Each row is the number that is set at the level that holds, the repo's test-shards, how many seconds the tests took before, what the run is of, then how many shards it goes as, what decided that, and how it was queued, and last what else there is, if anything: `few` for 3 idle machines at the level off, where no other may come, in place of a busy mini, a run that waits and room to rent 32 at the level aggressive, or `pinned` for a repo that pins PINNED_AREA to mini. */
const SPLITS: [set: number, testShards: number | boolean, seconds: number, of: "all" | typeof AREA, shards: number, why: string, queued: string, more?: "few" | "pinned"][] = [
  ...(["all", AREA] as const).flatMap((of): typeof SPLITS => [
    [4, true, 1300, of, 4, bySetting("aggressive"), "Queued as 4 shards of 13 wanted: shards at aggressive is 4"],
    [4, true, 200, of, 2, BY_TIME, "Queued as 2 shards, as wanted"],
  ]),
  [4, true, 400, "all", 4, BY_TIME, "Queued as 4 shards, as wanted"],
  [8, 4, 1300, "all", 4, BY_FILE, "Queued as 4 shards of 13 wanted: test-shards in hive.yaml is 4"],
  [4, 4, 1300, "all", 4, bySetting("aggressive"), "Queued as 4 shards of 13 wanted: shards at aggressive is 4"],
  [4, 8, 1300, "all", 4, bySetting("aggressive"), "Queued as 4 shards of 13 wanted: shards at aggressive is 4"],
  [8, true, 1300, "all", 3, BY_MACHINES, "Queued as 3 shards of 13 wanted: only 3 machines could take them", "few"],
  [3, true, 1300, "all", 3, bySetting("off"), "Queued as 3 shards of 13 wanted: shards at off is 3", "few"],
  [4, true, 1300, "all", 4, bySetting("aggressive"), "Queued as 4 shards of 13 wanted: shards at aggressive is 4", "pinned"],
];

for (const [set, testShards, seconds, of, shards, why, queued, more] of SPLITS) {
  const [isFew, isPinned] = [more === "few", more === "pinned"];
  const stands = isFew ? "only 3 machines could take it" : "a machine may come for each shard";
  const level = isFew ? "off" : "aggressive";
  test(`with the shards ${set} at ${level}, 2 at low and test-shards: ${testShards}, a run of ${of === "all" ? "all the tests" : "one area"} that took ${seconds} seconds before goes as ${shards} shards${isPinned ? " beside its pinned area" : ""}, ${why}, while ${stands}`, async (t) => {
    const scene = await sceneOf(t, level); // Its clock stands still, so nothing is rented.
    await setFigure(level, "shards", String(set));
    await setFigure("low", "shards", "2"); // It doesn't hold, so it counts for nothing.
    const machines = isFew ? await Promise.all(["mini", "studio", "imac"].map((name) => scene.works(name))) : [await busyMini(scene)];
    if (!isFew) await scene.handsIn("a");
    const areas = of === "all" ? [] : [of];
    countedBefore(seconds, areas, isPinned ? [PINNED_AREA] : []);
    const { checkout } = repoWithFile(t, testShards, isPinned ? "mini" : undefined);
    const run = starts(t, checkout, ...areas);
    await run.has("The tests run as ");
    for (const machine of machines) machine.passAll();
    assert.equal(await run.ended, 0, run.said());
    assert.deepEqual(goesIn(run), [goesAs(shards, why)]);
    assert.deepEqual(passedIn(run), allPassed(shards));
    assert.deepEqual(queuedIn(), [queued]);
  });
}

/** How a run that wants 6 shards goes at auto with 3 machines, where low has room to rent 5 more. */
const USUAL = goesAs(6, BY_TIME);
const QUEUED = "Queued as 6 shards, as wanted";
/** How it goes with those 3 and none that can be rented. */
const BY_CONNECTED = goesAs(3, BY_MACHINES);
const QUEUED_FEWER = "Queued as 3 shards of 6 wanted: only 3 machines could take them";
/** How it goes while the level's shards are 2. */
const capped = (level = "low") => goesAs(2, bySetting(level));
const queuedCapped = (level = "low") => `Queued as 2 shards of 6 wanted: shards at ${level} is 2`;
const AS_AUTO = "The tests go as if the level's shards were auto, since hive can't tell what they are set to:";
const UNREAD = `${AS_AUTO} The shards can't be read from ~/.hive/dispatcher/rent-shards: EISDIR: illegal operation on a directory, read`;
const UNKNOWN = `${AS_AUTO} ~/.hive/dispatcher/rent-shards has no shards that hive knows. Put a whole number from 2 to 32, auto or off on its last line, or remove it for auto at each level where none is set.`;
const NO_FIGURES = `${AS_AUTO} ~/.hive/dispatcher/rent-figures.json can't be used, since it isn't JSON. Put it right, or remove it for hive's own figures.`;
const NO_LEVEL = `${AS_AUTO} ~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.`;
const LEVEL_UNREAD = `${AS_AUTO} The level at which the dispatcher rents can't be read from ~/.hive/dispatcher/rent-level: EISDIR: illegal operation on a directory, read`;
const NONE_COUNTED = "The tests run as one, since hive has counted no run of these tests that passed, so it can't tell how long they take.";
const HISTORY_UNREAD = "The tests run as one, since hive can't read how long these tests took: EISDIR: illegal operation on a directory, read";
/** How it goes while the level's shards are off. */
const KEPT_WHOLE = "The tests run as one, since shards at low is off.";
const QUEUED_WHOLE = "Queued as one run of 6 wanted: shards at low is off";

/** What a row of a table below has that isn't the usual: the level, where it is low, the file of the figures with which the dispatcher starts, where there is none, what rent-shards has, or "a folder" in its place, where there is none, what rent-level has by the time of the run, in the same way, where that is the level, the repo's test-shards, where that is true, or null for none, how long the tests took before, where that is 600 seconds, or null when no run was counted, or "a folder" in place of the history, whether no run of the area was counted, so that hive estimates those seconds by HALF_LIST and a run of all the tests that took twice as long, whether the repo pins PINNED_AREA to mini, which those seconds then leave out, the area that the run is of, and what else happens while only the first of the 3 machines is there. */
interface Given {
  level?: string;
  figures?: string;
  old?: string;
  levelThen?: string;
  testShards?: boolean | null;
  before?: number | "a folder" | null;
  isEstimated?: boolean;
  isPinned?: boolean;
  area?: string;
  first?: (scene: Scene) => Promise<void>;
}

/** A test/times.txt that gives AREA half of all the seconds, in 6 files, so that a run of it can want 6 shards. */
const HALF_LIST = `${["a", "b", "c", "d", "e", "f"].map((name) => `10.0 test/${AREA}/${name}.test.ts\n`).join("")}60.0 test/watch/a.test.ts\n`;

/** Has the dispatcher say that it can't rent, since this computer has no sign-in for AWS. */
async function noSignIn({ cloud, look }: Scene): Promise<void> {
  cloud.fails("Unable to locate credentials");
  await look();
  assert.notEqual((await standsHere())!.renting!.why, null);
}

/** What is so, the shards that are set at the level that holds in rent-figures.json, or null for none, what else is so then, and what hive test and the dispatcher say of how the run goes. In each, 3 machines are idle. */
type Goes = [what: string, shards: Shards | null, given: Given, says: string[], queued: string];

const AUTO = "auto";
/** Each row is of a run while the level's shards are auto, or count as auto. */
const AT_AUTO: Goes[] = [
  ["they are auto", AUTO, {}, [USUAL], QUEUED],
  ["they are auto, whatever rent-shards has", AUTO, { old: "2\n" }, [USUAL], QUEUED],
  ["none were ever set", null, {}, [USUAL], QUEUED],
  ["only the other levels have a number", null, { figures: '{"moderate":{"shards":2},"off":{"shards":2}}' }, [USUAL], QUEUED],
  ["rent-shards has auto, below a number that was set for a while", null, { old: "2 until 2099-12-22T10:32:00.000Z\nauto\n" }, [USUAL], QUEUED],
  ["the tests beside a pinned area took 300 seconds before", AUTO, { before: 300, isPinned: true }, [goesAs(3, BY_TIME)], "Queued as 3 shards, as wanted"],
  ["the run is of one area", AUTO, { area: AREA }, [USUAL], QUEUED],
  ["the level is off", AUTO, { level: "off" }, [BY_CONNECTED], QUEUED_FEWER],
  ["the dispatcher says that it can't rent", AUTO, { first: noSignIn }, [BY_CONNECTED], QUEUED_FEWER],
  ...([
    ["AWS has just refused to launch a machine for a run", {}],
    ["AWS has just refused to launch a machine that max holds", { level: "max 2099-12-22T10:32:00.000Z\nlow", figures: '{"max":{"most":1}}' }],
  ] as [string, Given][]).map(([what, given]): Goes => [what, AUTO, {
    ...given,
    first: async ({ cloud, look, handsIn }) => {
      cloud.fails("An error occurred (UnauthorizedOperation) when calling the RunInstances operation: No launch for you", "run-instances");
      for (const run of ["a", "b"]) await handsIn(run); // mini has the first, so that low rents for the second after 10 minutes.
      await look(10 * MINUTE);
      assert.match((await standsHere())!.renting!.why!, /^No machine was rented as rent-10001\. AWS said:\n {2}hive-rent-arm64: .*No launch for you/);
    },
  }, [BY_CONNECTED], QUEUED_FEWER]),
  ["the dispatcher rents nothing, since it started with figures of the levels that it can't use, which the shards are among", null, { figures: "{" }, [NO_FIGURES, BY_CONNECTED], QUEUED_FEWER],
  ["rent-shards can't be read", null, { old: "a folder" }, [UNREAD, USUAL], QUEUED],
  ["rent-shards can't be read and the run is of one area", null, { old: "a folder", area: AREA }, [UNREAD, USUAL], QUEUED],
  ["rent-shards can't be understood", null, { old: "soon\n" }, [UNKNOWN, USUAL], QUEUED],
  ["rent-level has no level that hive knows, though low, which held before, has 2", 2, { levelThen: "fast\n" }, [NO_LEVEL, USUAL], QUEUED],
  ["rent-level can't be read, though low, which held before, has 2", 2, { levelThen: "a folder" }, [LEVEL_UNREAD, USUAL], QUEUED],
  ["rent-shards can't be read and the tests took 100 seconds before, of which nothing is said", null, { old: "a folder", before: 100 }, [], "Queued as one run"],
  ["rent-shards can't be read and the run is of one area, whose tests took 100 seconds before, of which nothing is said", null, { old: "a folder", area: AREA, before: 100 }, [], "Queued as one run"],
  ["rent-shards can't be read and there is no test-shards, of which nothing is said", null, { old: "a folder", testShards: null }, [], "Queued as one run"],
];

const TWO = 2;
/** Each row is of a run while the level's shards are 2. */
const AT_TWO: Goes[] = [
  ["the level is off", TWO, { level: "off" }, [capped("off")], queuedCapped("off")],
  ["the level max holds for a while, and low, which holds after it, has another number", TWO, { level: "max 2099-12-22T10:32:00.000Z\nlow", figures: '{"max":{"most":1},"low":{"shards":3}}' }, [capped("max")], queuedCapped("max")],
  ["the dispatcher says that it can't rent", TWO, { first: noSignIn }, [capped()], queuedCapped()],
  ["rent-shards has another number", TWO, { old: "3\n" }, [capped()], queuedCapped()],
  ["rent-shards can't be understood, of which nothing is said", TWO, { old: "soon\n" }, [capped()], queuedCapped()],
  ["rent-shards has it", null, { old: "2\n" }, [capped()], queuedCapped()],
  ["rent-shards has it, and only the other levels have shards of their own", null, { old: "2\n", figures: '{"moderate":{"shards":3},"off":{"shards":"off"}}' }, [capped()], queuedCapped()],
  ["rent-shards has it for runs of more than 10 minutes, by a hive that had that", null, { old: "2 over 10m\n" }, [capped()], queuedCapped()],
  ["rent-shards has it below another number that was set for a while", null, { old: "3 until 2099-12-22T10:32:00.000Z\n2\n" }, [capped()], queuedCapped()],
  ["the tests took 100 seconds before", TWO, { before: 100 }, [], "Queued as one run"],
  ["no run was counted", TWO, { before: null }, [NONE_COUNTED], "Queued as one run"],
  ["the run is of one area, of which no run was counted", TWO, { area: AREA, before: null }, [NONE_COUNTED], "Queued as one run"],
  ["the run is of one area, of which no run was counted, and which is estimated at 600 seconds", TWO, { area: AREA, isEstimated: true }, [capped()], queuedCapped()],
  ["the history can't be read", TWO, { before: "a folder" }, [HISTORY_UNREAD], "Queued as one run"],
  ["test-shards is false", TWO, { testShards: false }, [], "Queued as one run"],
  ["there is no test-shards", TWO, { testShards: null }, [], "Queued as one run"],
];

const OFF = "off";
/** Each row is of a run while the level's shards are off. */
const AT_OFF: Goes[] = [
  ["it is of all the tests", OFF, {}, [KEPT_WHOLE], QUEUED_WHOLE],
  ["it is of one area", OFF, { area: AREA }, [KEPT_WHOLE], QUEUED_WHOLE],
  ["it has a pinned area, which goes beside the rest", OFF, { isPinned: true }, ["The other tests run as one, since shards at low is off.", "The tests go as 2 runs, and what they print shows once all have ended."], QUEUED_WHOLE],
  ["rent-shards has off, below a number that was set for a while", null, { old: "16 until 2099-12-22T10:32:00.000Z\noff\n" }, [KEPT_WHOLE], QUEUED_WHOLE],
  ["the tests took 100 seconds before, of which nothing is said", OFF, { before: 100 }, [], "Queued as one run"],
  ["no run was counted, which is said to be why", OFF, { before: null }, [NONE_COUNTED], "Queued as one run"],
  ["it is of one area, of which no run was counted, which is said to be why", OFF, { before: null, area: AREA }, [NONE_COUNTED], "Queued as one run"],
  ["it is of one area, of which no run was counted, and which is estimated at 600 seconds", OFF, { area: AREA, isEstimated: true }, [KEPT_WHOLE], QUEUED_WHOLE],
  ["the history can't be read, which is said to be why", OFF, { before: "a folder" }, [HISTORY_UNREAD], "Queued as one run"],
];

const GOES = [
  ...AT_AUTO.map((row) => ["a run goes as the level's shards auto have it when", ...row] as const),
  ...AT_TWO.map((row) => [`with the level's shards at 2, a run goes as ${row[4].startsWith("Queued as 2 shards") ? "2 shards" : "one"} when`, ...row] as const),
  ...AT_OFF.map((row) => ["with the level's shards off, a run isn't split when", ...row] as const),
];

/** Has the dispatcher's file of that name have that, or be a folder. */
function has(name: "rent-shards" | "rent-level", what: string): void {
  const file = dispatcherFile(name);
  rmSync(file, { force: true });
  if (what === "a folder") mkdirSync(file);
  else writeFileSync(file, what);
}

for (const [how, what, shards, { level = "low", figures, old, levelThen, testShards = true, before = 600, isEstimated = false, isPinned = false, area, first }, says, queued] of GOES) {
  test(`${how} ${what}`, async (t) => {
    const scene = await sceneOf(t, level);
    if (figures !== undefined) {
      writeFileSync(dispatcherFile("rent-figures.json"), figures);
      await scene.again();
    }
    if (shards !== null) await setFigure(levelNow(), "shards", String(shards));
    if (old !== undefined) has("rent-shards", old); // After the figure, since setting that removes it.
    if (levelThen !== undefined) has("rent-level", levelThen);
    const mini = await scene.works("mini");
    await first?.(scene);
    mini.passAll();
    for (const name of ["studio", "imac"]) (await scene.works(name)).passAll();
    await until("the 3 machines are idle and no run waits", async () => {
      const { machines, waiting } = (await standsHere())!;
      return waiting === 0 && machines.filter(({ state, isOwn }) => state === "idle" && !isOwn).length === 3;
    });
    if (before === "a folder") mkdirSync(path.join(hiveFolder(), "compute.jsonl"));
    else if (before !== null && isEstimated) countedBefore(2 * before);
    else if (before !== null) countedBefore(before, area === undefined ? [] : [area], isPinned ? [PINNED_AREA] : []);
    const { checkout } = repoWithFile(t, testShards ?? undefined, isPinned ? "mini" : undefined);
    if (isEstimated) {
      mkdirSync(path.join(checkout, "test"));
      writeFileSync(path.join(checkout, "test/times.txt"), HALF_LIST);
    }
    const run = starts(t, checkout, ...(area === undefined ? [] : [area]));
    assert.equal(await run.ended, 0, run.said());
    assert.deepEqual(goesIn(run), says);
    assert.deepEqual(queuedIn(), [queued]);
  });
}

const CANT_SAY = "the dispatcher couldn't say which machines are free";
const answers500 = "the dispatcher can't say which machines are free: The dispatcher didn't say how its machines stand. It answered with 500.";

/** Answers as a dispatcher of an older hive that has these machines, all idle, and says nothing of how it rents. */
const older = (...names: string[]) => (to: ServerResponse) => void to.writeHead(200).end(JSON.stringify({ workers: names.map((name) => ({ name, state: "idle", why: null, since: 5, checkout: null })), waiting: [] }));

/** Each row is what the dispatcher is that hive test asks how it stands, whether the repo pins PINNED_AREA to mini, how many seconds the tests took before, or null when no run was counted, how it answers, what hive test says of how the tests go, and each run that it hands in but for the pinned one: its shard, how many were wanted, and why it got fewer. */
const ASKED: [what: string, isPinned: boolean, seconds: number | null, state: (to: ServerResponse) => void, says: string[], runs: (string | null)[][]][] = [
  ["can't say how it stands", false, 600, (to) => void to.writeHead(500).end(), [`The tests run as one, since ${answers500}`], [[null, "6", CANT_SAY]]],
  ["has just ended", false, 600, (to) => {
    rmSync(dispatcherFile("lock"));
    to.destroy(); // It still takes the run, so that the test sees what is sent with it.
  }, [], [[null, "6", CANT_SAY]]],
  ["can't say how it stands, beside a pinned area", true, 600, (to) => void to.writeHead(500).end(), [`The other tests run as one, since ${answers500}`, "The tests go as 2 runs, and what they print shows once all have ended."], [[null, "6", CANT_SAY]]],
  ["can't say how it stands, and no run was counted, so it isn't asked", false, null, (to) => void to.writeHead(500).end(), [NONE_COUNTED], [[null, "1", null]]],
  ["has only 1 machine that could take it", false, 600, older(OWN), ["The tests run as one, since only 1 machine could take them."], [[null, "6", "only 1 machine could take them"]]],
  ["is of an older hive and says nothing of how it rents", false, 600, older(OWN, "mini", "studio"), [capped("off")], ["1/2", "2/2"].map((shard) => [shard, "6", "shards at off is 2"])],
];

for (const [what, isPinned, seconds, state, says, runs] of ASKED) {
  test(`with the shards 2 at off, which holds, a run of all the tests goes as ${runs.length === 1 ? "one" : `${runs.length} shards`} when the dispatcher ${what}`, async (t) => {
    ownHome(t, "exit 0"); // For its just. The stand-in has a home folder of its own.
    const handedIn: (string | null)[][] = [];
    let looks = 0;
    await fakeDispatcher(t, (to) => {
      const { method, url } = to.req;
      const { pathname, searchParams } = new URL(url!, "http://dispatcher");
      to.req.resume();
      if (pathname === "/state") {
        looks++;
        return state(to);
      }
      if (method !== "POST") return void to.writeHead(204).end();
      if (!searchParams.has("pinned")) handedIn.push(["shard", "wanted", "why"].map((name) => searchParams.get(name)));
      to.writeHead(200, { "x-run": "7", [AREAS]: "yes", [SHARDS]: "yes", [PINNED]: "yes", [WITHOUT]: "yes" }).end(asText({ running: true }) + asText({ code: 0 }));
    });
    writeFileSync(dispatcherFile("rent-figures.json"), '{"off":{"shards":2}}');
    if (seconds !== null) countedBefore(seconds, [], isPinned ? [PINNED_AREA] : []);
    const run = starts(t, repoWithFile(t, true, isPinned ? "mini" : undefined).checkout);
    assert.equal(await run.ended, 0, run.said());
    assert.deepEqual(goesIn(run), says);
    assert.deepEqual(handedIn.sort((a, b) => String(a[0]).localeCompare(String(b[0]))), runs);
    if (runs.length === 1) assert.equal(looks, seconds === null ? 0 : 1, "how often it is asked");
  });
}

/** Sets the number at the level that holds, or as the repo's test-shards with `inRepo`, starts a run of all the tests that wants 13 shards, more than any number here, and waits until so many of its shards wait for a machine. */
async function shardsWait(t: TestContext, set: number, { waiting = set, inRepo = false } = {}): Promise<Started> {
  if (!inRepo) await setFigure(levelNow(), "shards", String(set));
  countedBefore(1300);
  const run = starts(t, repoWithFile(t, inRepo ? set : true).checkout);
  await until(`${waiting} shards wait`, async () => waitingOf(run.checkout) === waiting && (await standsHere())!.waiting === waiting);
  return run;
}

/** Waits until the hive test has ended and all of its shards have passed. */
async function passes(run: Started, shards: number): Promise<void> {
  assert.equal(await run.ended, 0, run.said());
  assert.deepEqual(passedIn(run), allPassed(shards));
}

/** Why the dispatcher rented each time that it did. */
const reasons = () => (readScaled().filter(({ did }) => did === "rented") as Rented[]).map(({ why }) => why);

/** Each row is what happens, the level, and how it plays out. */
const RENTS: [what: string, level: string, play: (scene: Scene, t: TestContext) => Promise<void>][] = [
  [
    "at aggressive, the first look rents a machine for each of the 7 shards that wait while studio has the other one, and a spare, and the second look none",
    "aggressive",
    async ({ cloud, look, works }, t) => {
      const studio = await works("studio");
      const run = await shardsWait(t, 8, { waiting: 7 });
      assert.equal(studio.has(), run.checkout);
      await look();
      assert.deepEqual(cloud.launched(), drawn(8));
      await look();
      assert.deepEqual(cloud.launched(), drawn(8));
      assert.deepEqual(reasons(), ["7 runs waited, with 0 of 32 rented", "a spare, with 0 of 32 rented"]);
      studio.passAll();
      await passes(run, 8);
    },
  ],
  [
    "at low, the 5 machines that are its most are rented once the 6 shards have waited 10 minutes and not before, and none more while each of those has a shard and 1 waits, and load.jsonl counts the run once",
    "low",
    async (scene, t) => {
      const { cloud, look, works } = scene;
      const mini = await busyMini(scene);
      const run = await shardsWait(t, 6);
      await look(MINUTE);
      await until("load.jsonl has the minute", () => existsSync(dispatcherFile("load.jsonl")));
      assert.deepEqual(readLoads().map(({ running, waiting }) => [running, waiting]), [[1, 1]]);
      await look(9 * MINUTE - LOOK);
      assert.deepEqual(cloud.launched(), []);
      await look();
      assert.deepEqual(cloud.launched(), drawn(5));
      const rented = await Promise.all(drawn(5).map((name) => works(`ubuntu@${name}`)));
      await until("each has a shard", () => rented.every(({ has }) => has() === run.checkout));
      await look();
      assert.deepEqual([cloud.launched(), waitingOf(run.checkout)], [drawn(5), 1]);
      for (const worker of [...rented, mini]) worker.passAll();
      await passes(run, 6);
    },
  ],
  ...([
    ["8 shards, more than low rents by default, once its most was set to 10", 8, {
      before: async ({ look }) => {
        await setFigure("low", "most", "10");
        await look(); // The dispatcher reads the figures again only then.
      },
    }],
    ["3 shards that were handed in once the file of the figures couldn't be used any more, since the dispatcher keeps those that it had", 3, {
      inRepo: true, // The level's shards are in that file.
      before: async ({ look }) => {
        writeFileSync(dispatcherFile("rent-figures.json"), "{");
        await look();
      },
    }],
    ["3 shards that were handed in once the file of the figures was put right, which the dispatcher couldn't use as it started", 3, {
      before: async ({ again, look }) => {
        writeFileSync(dispatcherFile("rent-figures.json"), "{");
        await again();
        assert.equal((await standsHere())!.mayCome, undefined);
        writeFileSync(dispatcherFile("rent-figures.json"), "{}");
        await look();
        assert.equal((await standsHere())!.mayCome, 5);
      },
    }],
    ["3 shards that were handed in before the number was set to 2", 3, { after: () => setFigure("low", "shards", "2") }],
    ["3 shards that were handed in before it was turned off", 3, { after: () => setFigure("low", "shards", "off") }],
  ] as [string, number, { inRepo?: true; before?: (scene: Scene) => Promise<unknown>; after?: () => Promise<unknown> }][]).map(([what, shards, { inRepo, before, after }]): (typeof RENTS)[number] => [
    `at low, once they have waited 10 minutes and not before, a machine is rented for each of ${what}`,
    "low",
    async (scene, t) => {
      await before?.(scene);
      await busyMini(scene);
      const run = await shardsWait(t, shards, { inRepo: inRepo === true });
      await after?.();
      await scene.look(10 * MINUTE - LOOK);
      assert.deepEqual(scene.cloud.launched(), []);
      await scene.look();
      assert.deepEqual(scene.cloud.launched(), drawn(shards));
      (await scene.works("imac")).passAll();
      await passes(run, shards);
    },
  ]),
  [
    "the event that no machine can be rented counts each of the 3 shards that have waited 10 minutes",
    "low",
    async (scene, t) => {
      const mini = await busyMini(scene);
      const run = await shardsWait(t, 3);
      scene.cloud.fails("Unable to locate credentials");
      await scene.look(10 * MINUTE);
      const events = readFileSync(path.join(process.env.HOME!, ".hive/events.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { event: string; summary: string });
      assert.deepEqual(events.map(({ event, summary }) => [event, summary.split("\n").at(-1)!.slice(-"3 runs wait.".length)]), [["cant-rent", "3 runs wait."]]);
      mini.passAll();
      await passes(run, 3);
    },
  ],
];

for (const [what, level, play] of RENTS) test(`with shards set at the level, ${what}`, async (t) => play(await sceneOf(t, level), t));
