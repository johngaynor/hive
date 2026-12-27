// Starts hive: test
// What comes of a number that hive rent shards has set: into how many shards hive
// test splits a run, which runs go as they do while it is auto, and which machines the
// dispatcher rents for the shards. Also that no run is split while it is off.
// rent-shards.test.ts has what the command says, and rent-level-shared.ts has the
// dispatcher that these run.

import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import path from "node:path";
import type { Readable } from "node:stream";
import type { TestContext } from "node:test";
import { hiveFolder } from "../../src/files.ts";
import { fileOf } from "../../src/git/git.ts";
import { setFigure } from "../../src/runner/level.ts";
import { readLoads } from "../../src/runner/load.ts";
import { AREAS, OWN, PINNED, SHARDS, WITHOUT, asText, dispatcherFile } from "../../src/runner/reach.ts";
import { setRentShards } from "../../src/runner/rent-shards-text.ts";
import { readScaled } from "../../src/runner/scaler-log.ts";
import type { Rented } from "../../src/runner/scaler-log.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { AGAIN, PINNED_AREA, countedBefore, didFor, ownHome, repoWithFile, startTest, tableIn, test, until } from "../dispatching.ts";
import type { Started } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { heard } from "../heard.ts";
import { MINUTE } from "./dispatcher-shared.ts";
import { busyMini, drawn, sceneOf, sorted } from "./rent-level-shared.ts";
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

const BY_SETTING = "as hive rent shards says";
const BY_FILE = "as the repo's hive.yaml says";

/** The shards that hive test has said passed. */
const passedIn = ({ said }: Started) => sorted(said().match(/^Shard \d+ of \d+ passed on /gm) ?? []);
const allPassed = (shards: number) => sorted(Array.from({ length: shards }, (_, i) => `Shard ${i + 1} of ${shards} passed on `));

/** How the dispatcher noted that the run of the clone was queued, but for its pinned area. */
const queuedIn = () => didFor(process.env.HOME!, "repo").map((line) => line.slice("repo: ".length)).filter((text) => text.startsWith("Queued as "));

/** The runs of the clone that the dispatcher has in its table, each as its shard, or as the machine that it is pinned to, and whether it is marked as one that rents. */
function marksIn(checkout: string): string[] {
  const table = tableIn(process.env.HOME!, true);
  try {
    return sorted(table.prepare("SELECT shard, pinned, rents FROM runs WHERE checkout = ?").all(checkout).map(({ shard, pinned, rents }) => `${pinned || shard || "whole"}: ${rents === "yes" ? "rents" : "none"}`));
  } finally {
    table.close();
  }
}

/** How many runs of the clone wait for a machine. */
function waitingOf(checkout: string): number {
  const table = tableIn(process.env.HOME!, true);
  try {
    return Number(table.prepare("SELECT count(*) AS many FROM runs WHERE checkout = ? AND status = 'waiting'").get(checkout)!.many);
  } finally {
    table.close();
  }
}

/** Each row is the number that is set, the repo's test-shards, how many seconds the tests took before, or null when no run was counted, whether 3 machines are idle, or else mini is busy and another run waits, whether the repo pins PINNED_AREA to mini, then how many shards the run goes as, what decided that, and how it was queued, and last what is given with --over, if anything. */
const SPLITS: [set: number, testShards: number | boolean, seconds: number | null, idle: boolean, isPinned: boolean, shards: number, why: string, queued: string, over?: string][] = [
  [8, true, 301, false, false, 8, BY_SETTING, "Queued as 8 shards, as wanted"],
  [8, 4, 301, false, false, 4, BY_FILE, "Queued as 4 shards of 8 wanted: test-shards in hive.yaml is 4"],
  [8, 8, 301, false, false, 8, BY_SETTING, "Queued as 8 shards, as wanted"],
  [2, true, 600, true, false, 2, BY_SETTING, "Queued as 2 shards, as wanted"],
  [8, true, 301, false, true, 8, BY_SETTING, "Queued as 8 shards, as wanted"],
  [8, true, null, false, false, 8, BY_SETTING, "Queued as 8 shards, as wanted"],
  [8, 4, null, false, false, 4, BY_FILE, "Queued as 4 shards of 8 wanted: test-shards in hive.yaml is 4"],
  [8, true, null, false, true, 8, BY_SETTING, "Queued as 8 shards, as wanted"],
  [8, true, 601, false, false, 8, BY_SETTING, "Queued as 8 shards, as wanted", "10m"],
  [8, true, 61, false, false, 8, BY_SETTING, "Queued as 8 shards, as wanted", "1m"], // At auto, such a run is too short to be split.
  [8, true, null, false, false, 8, BY_SETTING, "Queued as 8 shards, as wanted", "10m"],
];

for (const [set, testShards, seconds, idle, isPinned, shards, why, queued, over] of SPLITS) {
  const before = seconds === null ? "of which no run was counted" : `that took ${seconds} seconds before`;
  const stands = idle ? "3 machines are idle" : "the only machine is busy and another run waits";
  test(`with hive rent shards ${set}${over === undefined ? "" : ` --over ${over}`} and test-shards: ${testShards}, a run of all the tests ${before} goes as ${shards} shards${isPinned ? " beside its pinned area" : ""}, ${why}, while ${stands}`, async (t) => {
    const scene = await sceneOf(t, "aggressive"); // Its clock stands still, so nothing is rented.
    await setRentShards(String(set), undefined, over);
    const machines = idle ? await Promise.all(["mini", "studio", "imac"].map(scene.works)) : [await busyMini(scene)];
    if (!idle) await scene.handsIn("a");
    if (seconds !== null) countedBefore(seconds, [], isPinned ? [PINNED_AREA] : []);
    const { checkout } = repoWithFile(t, testShards, isPinned ? "mini" : undefined);
    const run = starts(t, checkout);
    await run.has("The tests run as ");
    for (const machine of machines) machine.passAll();
    assert.equal(await run.ended, 0, run.said());
    assert.deepEqual(goesIn(run), [goesAs(shards, why)]);
    assert.deepEqual(passedIn(run), allPassed(shards));
    assert.deepEqual(queuedIn(), [queued]);
    assert.deepEqual(marksIn(checkout), sorted([...(isPinned ? ["mini: none"] : []), ...Array.from({ length: shards }, (_, i) => `${i + 1}/${shards}: rents`)]));
  });
}

/** How a run that wants 6 shards goes with 3 machines, where low has room to rent 5 more. */
const USUAL = goesAs(6, "by how long they took before");
const QUEUED = "Queued as 6 shards, as wanted";
/** How it goes with those 3 and none that can be rented. */
const BY_CONNECTED = goesAs(3, "one for each machine that could take them");
const QUEUED_FEWER = "Queued as 3 shards of 6 wanted: only 3 machines could take them";
const AS_AUTO = "The tests go as if hive rent shards were auto, since hive can't tell what it is set to:";
const UNREAD = `${AS_AUTO} What hive rent shards is set to can't be read from ~/.hive/dispatcher/rent-shards: EISDIR: illegal operation on a directory, read`;
const UNKNOWN = `${AS_AUTO} ~/.hive/dispatcher/rent-shards can't be understood, since it isn't as hive rent shards saves it. Set it again with hive rent shards auto, off or a number.`;
const NONE_COUNTED = "The tests run as one, since hive has counted no run of these tests that passed, so it can't tell how long they take.";
/** How a run that wants 6 shards goes while hive rent shards is off. */
const KEPT_WHOLE = "The tests run as one, since hive rent shards is off.";
const QUEUED_WHOLE = "Queued as one run of 6 wanted: hive rent shards is off";

/** What a row of GOES_AS_AUTO or NEVER_SPLIT has that isn't the usual: the setting's file, or "a folder" in its place, or null for none, where it is 8 otherwise, the level, where it is low, the file of the figures with which the dispatcher starts, where there is none, the repo's test-shards, where that is true, or null for none, how long the tests took before, where that is 600 seconds, or null when no run was counted, or "a folder" in place of the history, whether the repo pins PINNED_AREA to mini, which those seconds then leave out, the area that the run is of, and what else happens while only the first of the 3 machines is there. */
interface Given {
  setting?: string | null;
  level?: string;
  figures?: string;
  testShards?: boolean | null;
  before?: number | "a folder" | null;
  isPinned?: boolean;
  area?: string;
  first?: (scene: Scene) => Promise<void>;
}

/** Has the dispatcher say that it can't rent, since this computer has no sign-in for AWS. */
async function noSignIn({ cloud, look }: Scene): Promise<void> {
  cloud.fails("Unable to locate credentials");
  await look();
  assert.notEqual((await standsHere())!.renting!.why, null);
}

/** Why a run goes as it does, what is so then, and what hive test and the dispatcher say of how it goes, when that isn't USUAL and QUEUED. In each, 3 machines are idle. */
type Goes = [why: string, given: Given, says?: string[], queued?: string];

/** Each row is of a run that goes as it does while hive rent shards is auto. */
const GOES_AS_AUTO: Goes[] = [
  ["it is auto", { setting: "auto\n" }],
  ["it was never set", { setting: null }],
  ["it is auto again, since the time of a number that was set for a while is over", { setting: "16 until 2020-12-22T10:32:00.000Z\nauto\n" }],
  ["the tests took 300 seconds before", { before: 300 }, [goesAs(3, "by how long they took before")], "Queued as 3 shards, as wanted"],
  ["the tests beside a pinned area took 300 seconds before", { before: 300, isPinned: true }, [goesAs(3, "by how long they took before")], "Queued as 3 shards, as wanted"],
  ["the tests took 600 seconds before, and it is for runs that took longer than 10 minutes", { setting: "8 over 10m\n" }],
  ["the run is of one area", { area: "runner" }],
  ["the run is of one area, and the setting can't be read", { area: "runner", setting: "a folder" }, [UNREAD, USUAL]],
  ["the run is of one area, whose tests took 100 seconds before, and the setting can't be read, of which nothing is said", { area: "runner", setting: "a folder", before: 100 }, [], "Queued as one run"],
  ["the level is off", { level: "off" }, [BY_CONNECTED], QUEUED_FEWER],
  ["the level is off, also when no run was counted", { level: "off", before: null }, [NONE_COUNTED], "Queued as one run"],
  ["the dispatcher says that it can't rent", { first: noSignIn }, [BY_CONNECTED], QUEUED_FEWER],
  ["the dispatcher says that it can't rent, also when no run was counted", { first: noSignIn, before: null }, [NONE_COUNTED], "Queued as one run"],
  ...([
    ["AWS has just refused to launch a machine for a run", {}],
    ["AWS has just refused to launch a machine that max holds", { level: "max 2099-12-22T10:32:00.000Z\nlow", figures: '{"max":{"most":1}}' }],
  ] as [string, Given][]).map(([why, given]): Goes => [why, {
    ...given,
    first: async ({ cloud, look, handsIn }) => {
      cloud.fails("An error occurred (UnauthorizedOperation) when calling the RunInstances operation: No launch for you", "run-instances");
      for (const run of ["a", "b"]) await handsIn(run); // mini has the first, so that low rents for the second after 10 minutes.
      await look(10 * MINUTE);
      assert.match((await standsHere())!.renting!.why!, /^No machine was rented as rent-10001\. AWS said:\n {2}hive-rent-arm64: .*No launch for you/);
    },
  }, [BY_CONNECTED], QUEUED_FEWER]),
  ["the dispatcher rents nothing, since it started with figures of the levels that it can't use", { figures: "{" }, [BY_CONNECTED], QUEUED_FEWER],
  ["test-shards is false", { testShards: false }, [], "Queued as one run"],
  ["there is no test-shards", { testShards: null }, [], "Queued as one run"],
  ["there is no test-shards, and the setting can't be read, of which nothing is said", { testShards: null, setting: "a folder" }, [], "Queued as one run"],
  ["the setting can't be read", { setting: "a folder" }, [UNREAD, USUAL]],
  ["the setting can't be understood", { setting: "soon\n" }, [UNKNOWN, USUAL]],
  ["the setting can't be understood, also when the tests took 300 seconds before", { setting: "soon\n", before: 300 }, [UNKNOWN, goesAs(3, "by how long they took before")], "Queued as 3 shards, as wanted"],
  ["the setting can't be understood, which is said also when the tests took 100 seconds before", { setting: "soon\n", before: 100 }, [UNKNOWN], "Queued as one run"],
  ["the run is of one area, of which no run was counted", { area: "runner", before: null }, [NONE_COUNTED], "Queued as one run"],
  ["the run is of one area, of which no run was counted, and the setting can't be read, of which nothing is said", { area: "runner", setting: "a folder", before: null }, [NONE_COUNTED], "Queued as one run"],
  ["the history can't be read", { before: "a folder" }, ["The tests run as one, since hive can't read how long these tests took: EISDIR: illegal operation on a directory, read"], "Queued as one run"],
];

/** Each row is of a run while hive rent shards is off. */
const NEVER_SPLIT: Goes[] = [
  ["it is of all the tests", { setting: "off\n" }, [KEPT_WHOLE], QUEUED_WHOLE],
  ["it is of one area", { setting: "off\n", area: "runner" }, [KEPT_WHOLE], QUEUED_WHOLE],
  ["it has a pinned area, which goes beside the rest", { setting: "off\n", isPinned: true }, ["The other tests run as one, since hive rent shards is off.", "The tests go as 2 runs, and what they print shows once all have ended."], QUEUED_WHOLE],
  ["it is off again, since the time of a number that was set for a while is over", { setting: "16 until 2020-12-22T10:32:00.000Z\noff\n" }, [KEPT_WHOLE], QUEUED_WHOLE],
  ["the tests took 100 seconds before, of which nothing is said", { setting: "off\n", before: 100 }, [], "Queued as one run"],
  ["no run was counted, which isn't why", { setting: "off\n", before: null }, [KEPT_WHOLE], "Queued as one run"],
  ["it is of one area, of which no run was counted, which isn't why", { setting: "off\n", before: null, area: "runner" }, [KEPT_WHOLE], "Queued as one run"],
  ["the history can't be read, which isn't why", { setting: "off\n", before: "a folder" }, [KEPT_WHOLE], "Queued as one run"],
];

const GOES = [
  ...GOES_AS_AUTO.map((row) => ["a run goes as it does while hive rent shards is auto, and rents by none of its shards, when", ...row] as const),
  ...NEVER_SPLIT.map((row) => ["with hive rent shards off, a run isn't split when", ...row] as const),
];

for (const [how, why, { setting = "8\n", level = "low", figures, testShards = true, before = 600, isPinned = false, area, first }, says = [USUAL], queued = QUEUED] of GOES) {
  test(`${how} ${why}`, async (t) => {
    const scene = await sceneOf(t, level);
    if (figures !== undefined) {
      writeFileSync(dispatcherFile("rent-figures.json"), figures);
      await scene.again();
    }
    if (setting === "a folder") mkdirSync(dispatcherFile("rent-shards"));
    else if (setting !== null) writeFileSync(dispatcherFile("rent-shards"), setting);
    const mini = await scene.works("mini");
    await first?.(scene);
    mini.passAll();
    for (const name of ["studio", "imac"]) (await scene.works(name)).passAll();
    await until("the 3 machines are idle and no run waits", async () => {
      const { machines, waiting } = (await standsHere())!;
      return waiting === 0 && machines.filter(({ state, isOwn }) => state === "idle" && !isOwn).length === 3;
    });
    if (before === "a folder") mkdirSync(path.join(hiveFolder(), "compute.jsonl"));
    else if (before !== null) countedBefore(before, area === undefined ? [] : [area], isPinned ? [PINNED_AREA] : []);
    const { checkout } = repoWithFile(t, testShards ?? undefined, isPinned ? "mini" : undefined);
    const run = starts(t, checkout, ...(area === undefined ? [] : [area]));
    assert.equal(await run.ended, 0, run.said());
    assert.deepEqual(goesIn(run), says);
    assert.deepEqual(queuedIn(), [queued]);
    const shards = Number(/^Queued as (\d+) shards/.exec(queued)?.[1] ?? 1);
    assert.deepEqual(marksIn(checkout), sorted([...(isPinned ? ["mini: none"] : []), ...(shards === 1 ? ["whole: none"] : Array.from({ length: shards }, (_, i) => `${i + 1}/${shards}: none`))]));
  });
}

const CANT_SAY = "the dispatcher couldn't say which machines are free";
const answers500 = "the dispatcher can't say which machines are free: The dispatcher didn't say how its machines stand. It answered with 500.";

/** A dispatcher that has 3 idle machines and says that much of how it rents. */
const older = (says: object) => (to: ServerResponse) => void to.writeHead(200).end(JSON.stringify({ workers: [OWN, "mini", "studio"].map((name) => ({ name, state: "idle", why: null, since: 5, checkout: null })), waiting: [], ...says }));

/** Each row is what the dispatcher is that hive test asks how it stands, whether the repo pins PINNED_AREA to mini, how many seconds the tests took before, or null when no run was counted, how it answers, what hive test says of how the tests go, and each run that it hands in but for the pinned one: its shard, how many were wanted, why it got fewer, and its mark. Last is what is given with --over, if anything. */
const CANT_TELL: [what: string, isPinned: boolean, seconds: number | null, state: (to: ServerResponse) => void, says: string[], runs: (string | null)[][], over?: string][] = [
  ...[600, null].flatMap((seconds): typeof CANT_TELL => [
    ["can't say how it stands", false, seconds, (to) => void to.writeHead(500).end(), [`The tests run as one, since ${answers500}`], [[null, "8", CANT_SAY, null]]],
    ["has just ended", false, seconds, (to) => {
      rmSync(dispatcherFile("lock"));
      to.destroy(); // It still takes the run, so that the test sees what is sent with it.
    }, [], [[null, "8", CANT_SAY, null]]],
  ]),
  ["can't say how it stands", false, 100, (to) => void to.writeHead(500).end(), [`The tests run as one, since ${answers500}`], [[null, "8", CANT_SAY, null]], "1m"],
  ["can't say how it stands, beside a pinned area", true, 600, (to) => void to.writeHead(500).end(), [`The other tests run as one, since ${answers500}`, "The tests go as 2 runs, and what they print shows once all have ended."], [[null, "8", CANT_SAY, null]]],
  ...([
    ["the level", { renting: { rented: 0, why: null }, cantRent: null }],
    ["whether it can rent", { renting: { rented: 0, why: null }, level: "low" }],
  ] as [string, object][]).flatMap(([what, says]): typeof CANT_TELL => [
    [`is of an older hive and doesn't say ${what}`, false, 600, older(says), [BY_CONNECTED],["1/3", "2/3", "3/3"].map((shard) => [shard, "6", "only 3 machines could take them", null])],
    [`is of an older hive and doesn't say ${what}`, false, null, older(says), [NONE_COUNTED], [[null, "1", null, null]]],
  ]),
];

for (const [what, isPinned, seconds, state, says, runs, over] of CANT_TELL) {
  const long = over === undefined ? "a long run of all the tests" : `a run of all the tests that took ${seconds} seconds before`;
  test(`with hive rent shards 8${over === undefined ? "" : ` --over ${over}`}, ${seconds === null ? "a run of all the tests of which no run was counted" : long} goes as ${runs.length === 1 ? "one" : `${runs.length} shards that rent nothing`} when the dispatcher ${what}`, async (t) => {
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
      if (!searchParams.has("pinned")) handedIn.push(["shard", "wanted", "why", "rents"].map((name) => searchParams.get(name)));
      to.writeHead(200, { "x-run": "7", [AREAS]: "yes", [SHARDS]: "yes", [PINNED]: "yes", [WITHOUT]: "yes" }).end(asText({ running: true }) + asText({ code: 0 }));
    });
    writeFileSync(dispatcherFile("rent-shards"), over === undefined ? "8\n" : `8 over ${over}\n`);
    if (seconds !== null) countedBefore(seconds, [], isPinned ? [PINNED_AREA] : []);
    const run = starts(t, repoWithFile(t, true, isPinned ? "mini" : undefined).checkout);
    assert.equal(await run.ended, 0, run.said());
    assert.deepEqual(goesIn(run), says);
    assert.deepEqual(handedIn.sort((a, b) => String(a[0]).localeCompare(String(b[0]))), runs);
    if (runs.length === 1) assert.equal(looks, 1, "it is asked once");
  });
}

/** Sets the number, starts a run of all the tests that took 10 minutes before, and waits until so many of its shards wait for a machine. */
async function shardsWait(t: TestContext, set: number, waiting = set): Promise<Started> {
  await setRentShards(String(set));
  countedBefore(600);
  const run = starts(t, repoWithFile(t, true).checkout);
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
      const run = await shardsWait(t, 8, 7);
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
    "at low, the first look rents the 5 machines that are its most, though no shard has waited 10 minutes, and none more while each of those has a shard and 3 wait, and load.jsonl counts the run once",
    "low",
    async (scene, t) => {
      const { cloud, look, works } = scene;
      const mini = await busyMini(scene);
      const run = await shardsWait(t, 8);
      await look(MINUTE);
      assert.deepEqual(cloud.launched(), drawn(5));
      await until("load.jsonl has the minute", () => existsSync(dispatcherFile("load.jsonl")));
      assert.deepEqual(readLoads().map(({ running, waiting }) => [running, waiting]), [[1, 1]]);
      const rented = await Promise.all(drawn(5).map((name) => works(`ubuntu@${name}`)));
      await until("each has a shard", () => rented.every(({ has }) => has() === run.checkout));
      await look();
      assert.deepEqual([cloud.launched(), waitingOf(run.checkout)], [drawn(5), 3]);
      for (const worker of [...rented, mini]) worker.passAll();
      await passes(run, 8);
    },
  ],
  ...([
    ["8 shards, more than low rents by default, once its most was set to 10", 8, { before: () => setFigure("low", "most", "10") }],
    ["3 shards that were handed in once the file of the figures couldn't be used any more, since the dispatcher keeps those that it had", 3, {
      before: async ({ look }) => {
        writeFileSync(dispatcherFile("rent-figures.json"), "{");
        await look();
      },
    }],
    ["3 shards that were handed in once the file of the figures was put right, which the dispatcher couldn't use as it started", 3, {
      before: async ({ again, look }) => {
        writeFileSync(dispatcherFile("rent-figures.json"), "{");
        await again();
        assert.match((await standsHere())!.cantRent!, /it isn't JSON/);
        writeFileSync(dispatcherFile("rent-figures.json"), "{}");
        await look();
      },
    }],
    ["3 shards that were handed in before the number was set to 2", 3, { after: () => setRentShards("2") }],
    ["3 shards that were handed in before it was turned off", 3, { after: () => setRentShards("off") }],
    ["3 shards that were handed in before the dispatcher started again", 3, {
      after: async ({ again }, { checkout }) => {
        await again();
        const parts = [1, 2, 3].map((n) => fileOf(checkout, `hive-tests-part-${n}.txt`));
        await until("each shard's hive test is back", () => parts.every((file) => readFileSync(file, "utf8").includes(AGAIN))); // Each notes it there until all have ended.
      },
    }],
  ] as [string, number, { before?: (scene: Scene) => Promise<unknown>; after?: (scene: Scene, run: Started) => Promise<unknown> }][]).map(([what, shards, { before, after }]): (typeof RENTS)[number] => [
    `at low, the next look rents a machine for each of ${what}`,
    "low",
    async (scene, t) => {
      await before?.(scene);
      await busyMini(scene);
      const run = await shardsWait(t, shards);
      await after?.(scene, run);
      await scene.look();
      assert.deepEqual(scene.cloud.launched(), drawn(shards));
      (await scene.works("imac")).passAll();
      await passes(run, shards);
    },
  ]),
  [
    "the event that no machine can be rented counts each of the 3 shards that wait",
    "low",
    async (scene, t) => {
      const mini = await busyMini(scene);
      const run = await shardsWait(t, 3);
      scene.cloud.fails("Unable to locate credentials");
      await scene.look();
      const events = readFileSync(path.join(process.env.HOME!, ".hive/events.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { event: string; summary: string });
      assert.deepEqual(events.map(({ event, summary }) => [event, summary.split("\n").at(-1)!.slice(-"3 runs wait.".length)]), [["cant-rent", "3 runs wait."]]);
      mini.passAll();
      await passes(run, 3);
    },
  ],
];

for (const [what, level, play] of RENTS) test(`with hive rent shards, ${what}`, async (t) => play(await sceneOf(t, level), t));
