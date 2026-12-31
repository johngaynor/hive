// Starts hive: dispatcher, worker, test
// The line that the dispatcher notes for the Services tile as a hive test hands its
// tests in: how many shards they go as, how many they wanted and why, or where a
// pinned area goes.

import assert from "node:assert/strict";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { HOST, OWN, ask, dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { NAMED, PINNED_AREA, cardAt, countedBefore, didFor, dispatchHere, letEnd, otherComputer, ownHome, ownTokenOf, portOf, repoWithFile, startDispatcher, startTest, startUnfit, startWorker, statuses, tokenOf } from "../dispatching.ts";
import { until } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { nameThisMac, ofRoutine, startAll, test } from "./dispatcher-shared.ts";

/** Tests that pass at once in the checkout whose name is "t", and are NAMED in the others, which keep the dispatcher's worker busy or wait. */
const PASSES_OR_NAMED = `if [ "$(cat name)" = t ]; then exit 0; fi
${NAMED}`;

/** The lines on queueing among those of the card or checkout called `name`, without that name. */
const queuedIn = (home: string, name: string) => didFor(home, name).map((line) => line.slice(`${name}: `.length)).filter((text) => text.startsWith("Queued "));

/** What a row of QUEUED has of its own. */
interface Given {
  /** The test-shards of the repo's hive.yaml. */
  shards?: number | true;
  /** How many seconds the tests took before, or none when hive has counted no run. */
  seconds?: number;
  /** Whether a worker called mini is free beside the dispatcher's own. */
  mini?: boolean;
  /** How many runs wait. */
  waiting?: number;
  isPinned?: boolean;
  isRoutine?: boolean;
  areas?: string[];
  /** The shards that are set at off, which is the level that holds, or none when none were ever set. */
  setting?: number | "off";
}

const PINNED_TO_MINI = `Queued ${PINNED_AREA} for mini, where hive.yaml pins it`;

/** Each row is what a run is, and its lines on queueing, in order. */
const QUEUED: [what: string, given: Given, lines: string[]][] = [
  ["in 2 shards, since 2 machines could take them,", { shards: true, seconds: 600, mini: true }, ["Queued as 2 shards of 6 wanted: only 2 machines could take them"]],
  ["in 2 shards, since hive.yaml says so, though no more machines could take them,", { shards: 2, seconds: 600, mini: true }, ["Queued as 2 shards of 6 wanted: test-shards in hive.yaml is 2"]],
  ["in as many shards as it wanted", { shards: true, seconds: 200, mini: true }, ["Queued as 2 shards, as wanted"]],
  ["as one, since the only machine is busy, while 1 run waits,", { shards: true, seconds: 600, waiting: 1 }, ["Queued as one run of 6 wanted: only 1 machine could take them"]],
  ["as one, since only the dispatcher's own worker is there, and free,", { shards: true, seconds: 600 }, ["Queued as one run of 6 wanted: only 1 machine could take them"]],
  ["as one, since the level's shards are off,", { shards: true, seconds: 600, mini: true, setting: "off" }, ["Queued as one run of 6 wanted: shards at off is off"]],
  ["in 2 shards, since the level's shards are 2, though no more machines could take them,", { shards: true, seconds: 600, mini: true, setting: 2 }, ["Queued as 2 shards of 6 wanted: shards at off is 2"]],
  ["as one, since its tests are short",{ shards: true, seconds: 100, mini: true }, ["Queued as one run"]],
  ["as one, in a repo with no test-shards", { seconds: 600, mini: true }, ["Queued as one run"]],
  ["as one, with no earlier run", { shards: true, mini: true }, ["Queued as one run"]],
  ["as one, for a routine", { shards: true, seconds: 600, mini: true, isRoutine: true }, ["Queued as one run"]],
  ["of only a pinned area", { shards: true, seconds: 600, mini: true, isPinned: true, areas: [PINNED_AREA] }, [PINNED_TO_MINI]],
  ["of a pinned area and the rest in 2 shards", { shards: true, seconds: 600, mini: true, isPinned: true }, [PINNED_TO_MINI, "Queued as 2 shards of 6 wanted: only 2 machines could take them"]],
];

for (const [what, { shards, seconds, mini = false, waiting = 0, isPinned = false, isRoutine = false, areas = [], setting }, lines] of QUEUED) {
  test(`the dispatcher notes how a run ${what} was queued, once and before it starts`, async (t) => {
    const { home, said } = await startDispatcher(t, PASSES_OR_NAMED);
    await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
    if (mini) {
      startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini");
      await until("both machines are idle", async () => (await standsHere())!.machines.filter(({ state }) => state === "idle").length === 2);
    }
    const before = waiting === 0 ? [] : await startAll(t, home, ["a", "b", "c"].slice(0, waiting + 1));
    if (setting !== undefined) writeFileSync(dispatcherFile("rent-figures.json"), JSON.stringify({ off: { shards: setting } }));
    if (seconds !== undefined) countedBefore(seconds, [], isPinned ? [PINNED_AREA] : []);
    const { checkout } = repoWithFile(t, shards, isPinned ? "mini" : undefined);
    writeFileSync(path.join(checkout, "name"), "t");
    if (isRoutine) ofRoutine(home, checkout);
    const run = startTest(t, checkout, ...areas);
    if (waiting > 0) await until("it waits too", () => statuses(home).length === before.length + 1);
    for (const { name } of before) letEnd(home, name);
    for (const { ended, said } of before) assert.equal(await ended, 0, said());
    assert.equal(await run.ended, 0, run.said());

    assert.deepEqual(queuedIn(home, "repo"), lines);
    const did = didFor(home, "repo").map((line) => line.slice("repo: ".length));
    assert.equal(did[0], lines[0], did.join("\n"));
    const rest = did.findIndex((text) => text.startsWith("Queued as "));
    const starts = did.flatMap((text, i) => (text.startsWith("Started on ") && (!isPinned || text.includes("(shard ")) ? [i] : []));
    assert.ok(starts.every((at) => at > rest), did.join("\n"));
  });
}

test("a shard that goes back in the queue gets no second line on how its run was queued", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  await startUnfit(t, home, portOf(home), said);
  countedBefore(600);
  const run = startTest(t, cardAt(t, "a", 2).folder);
  const wentBack = () => didFor(home, "a-card").some((line) => line.startsWith("a-card: Back in the queue: "));
  await until("a shard has gone back", wentBack);
  letEnd(home, "a");
  assert.equal(await run.ended, 0, run.said());
  assert.deepEqual(queuedIn(home, "a-card"), ["Queued as 2 shards of 6 wanted: test-shards in hive.yaml is 2"]);
});

/** Hands in a run of the checkout /code/posted, as a hive test does that sends `query` with it, and gives back the status that it gets. */
async function post(home: string, port: number, query: Record<string, string>): Promise<number> {
  const request = ask({ host: HOST, port, token: ownTokenOf(home) }, "POST", "/runs", { queue: "mine", checkout: "/code/posted", ...query });
  request.on("error", () => {}); // The dispatcher may stop before the run has ended.
  request.end("files");
  const [answer] = (await once(request, "response")) as [IncomingMessage];
  answer.on("error", () => {}).resume();
  return answer.statusCode!;
}

const SPLIT = "0b0e7a52-6c1f-4d0c-9a55-3f1f5d2c7e10";

test("shards that are handed in before and after the dispatcher starts again get one line on how their run was queued, and another run gets its own", async (t) => {
  const home = ownHome(t, "exit 0");
  const first = await dispatchHere(t, {});
  const sent = { split: SPLIT, wanted: "6", why: "only 2 machines could take them" };
  assert.equal(await post(home, first.port, { ...sent, shard: "1/2" }), 200);
  const line = "Queued as 2 shards of 6 wanted: only 2 machines could take them";
  assert.deepEqual(queuedIn(home, "posted"), [line]);
  remember();
  await first.stop();
  const { port } = await dispatchHere(t, {});
  assert.equal(await post(home, port, { ...sent, shard: "2/2" }), 200);
  assert.deepEqual(queuedIn(home, "posted"), [line]);
  assert.equal(await post(home, port, { ...sent, split: SPLIT.replace("0b", "1b"), wanted: "1" }), 200);
  assert.deepEqual(queuedIn(home, "posted"), [line, "Queued as one run"]);
});

/** Each row is what a run is handed in with that no hive test of this version sends, and its lines on queueing. */
const POSTED: [what: string, query: Record<string, string>, lines: string[]][] = [
  ["none of the values, as by an older hive test", {}, []],
  ["a pin and no split", { areas: "tests", pinned: OWN }, []],
  ["a split and no wanted", { split: SPLIT }, []],
  ["wanted and why, and no split", { wanted: "6", why: "it is late" }, []],
  ["2 shards of more wanted, and no why", { split: SPLIT, shard: "1/2", wanted: "6" }, ["Queued as 2 shards of 6 wanted"]],
  ["more wanted for one run, and no why", { split: SPLIT, wanted: "6" }, ["Queued as one run of 6 wanted"]],
  ["a why that this dispatcher doesn't know", { split: SPLIT, wanted: "6", why: "it is late" }, ["Queued as one run of 6 wanted: it is late"]],
  ["a why beside as many shards as wanted", { split: SPLIT, shard: "1/2", wanted: "2", why: "it is late" }, ["Queued as 2 shards, as wanted"]],
  ["a why beside 1 wanted", { split: SPLIT, wanted: "1", why: "it is late" }, ["Queued as one run"]],
  ["a pin to the dispatcher's own computer, which has a name, and wanted and why", { split: SPLIT, areas: "tests card", pinned: OWN, wanted: "6", why: "it is late" }, ["Queued tests card for studio, where hive.yaml pins it"]],
];

for (const [what, query, lines] of POSTED) {
  test(`a run that is handed in with ${what} is taken, and gets ${lines.length === 0 ? "no line" : "its line"} on how it was queued`, async (t) => {
    const home = ownHome(t, "exit 0");
    const { port } = await dispatchHere(t, {});
    nameThisMac("studio");
    assert.equal(await post(home, port, query), 200);
    await until("it has ended", () => didFor(home, "posted").some((line) => line.startsWith("posted: Failed"))); // What was handed in can't be unpacked.
    assert.deepEqual(queuedIn(home, "posted"), lines);
  });
}

test("a run whose checkout can't be kept gets no line on how it was queued", async (t) => {
  const home = ownHome(t, "exit 0");
  const { port } = await dispatchHere(t, {});
  rmSync(dispatcherFile("runs"), { recursive: true, force: true });
  writeFileSync(dispatcherFile("runs"), "a file where its folder goes");
  assert.equal(await post(home, port, { split: SPLIT, wanted: "1" }), 507);
  const did = didFor(home, "posted");
  assert.equal(did.length, 1, did.join("\n"));
  assert.match(did[0]!, /^posted: Failed: The checkout couldn't be kept: /);
});
