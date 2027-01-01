// Starts hive: dispatcher, worker, test
// The line that the dispatcher notes for the Services tile once the last shard of
// a run has ended: how long the shards took together and which was the slowest,
// and when there is none. rent-level-shared.ts has the dispatcher that the rows run.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { cancelOne } from "../../src/runner/purge.ts";
import type { Line } from "../../src/runner/reach.ts";
import { SAYS_SHARD, cardAt, countedBefore, didFor, dispatchHere, ownHome, shardsIn, startTest, startUnfit, statuses, until } from "../dispatching.ts";
import { MINUTE, test } from "./dispatcher-shared.ts";
import { SECOND, sceneOf } from "./rent-level-shared.ts";
import type { Scene, Working } from "./rent-level-shared.ts";

/** Whether the line is one that sums up how the shards of a run went. */
const sumsUp = (line: string) => /: \d+ shards (?:passed|failed) in /.test(line);

test("once the last shard of a hive test has ended, the dispatcher notes how long the shards took together and which was the slowest", async (t) => {
  const home = ownHome(t, `${SAYS_SHARD}; until [ -e "$HOME/go-\${TEST_SHARD%/*}" ]; do sleep 0.05; done`);
  const began = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: began }); // The dispatcher is in this process, and all else goes by the real time.
  const { port, said } = await dispatchHere(t, {});
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  await startUnfit(t, home, port, said); // So one shard waits until the other has ended.
  countedBefore(600);
  const run = startTest(t, cardAt(t, "a", 2).folder);
  const did = () => didFor(home, "a-card");
  await until("a shard runs, and the other has gone back", () => shardsIn(home).length === 1 && did().some((line) => line.startsWith("a-card: Back in the queue: ")));
  /** Has the shard that runs end, that long after the first began. */
  const letLastEnd = (ms: number) => {
    t.mock.timers.setTime(began + ms);
    writeFileSync(path.join(home, `go-${shardsIn(home).at(-1)!.split("/")[0]}`), "");
  };
  letLastEnd(240 * SECOND);
  await until("the other shard runs", () => shardsIn(home).length === 2);
  assert.deepEqual(did().filter(sumsUp), [], "there is none while a shard still runs");
  letLastEnd(425 * SECOND);
  assert.equal(await run.ended, 0, run.said());

  const first = shardsIn(home)[0]!.split("/")[0]; // The other took 3m 05s.
  assert.deepEqual(did().slice(-2), ["a-card: Passed on this Mac", `a-card: 2 shards passed in 7m 05s, slowest: shard ${first} at 4m 00s`]);
  assert.equal(did().filter((line) => line === "a-card: Passed on this Mac").length, 2);
  assert.equal(did().filter(sumsUp).length, 1);
});

const PASSED: Line = { code: 0 };
const FAILED: Line = { code: 1 };
const UNABLE = "just isn't installed";

/** What hive test tells the dispatcher as it hands in a shard. A pinned area beside it has the same split alone. */
const SPLIT = { split: "0b0e7a52-6c1f-4d0c-9a55-3f1f5d2c7e10" };
const TOLD = { ...SPLIT, wanted: "2" };

/** What the dispatcher noted of the run whose shards are handed in here. */
const noted = () => didFor(process.env.HOME!, "posted");

const handsIn = (scene: Scene, shard: number, told: Record<string, string> = TOLD) => scene.handsIn("posted", `${shard}/2`, undefined, told);

/** Waits until the worker of that name has the shard. */
const starts = (worker: Working, name: string, shard: number) => until(`shard ${shard} runs on ${name}`, () => noted().includes(`posted: Started on ${name} (shard ${shard} of 2)`) && worker.has() !== null);

/** Ends the run that the worker has, and waits until the dispatcher has noted that. */
async function ends(worker: Working, how: Line): Promise<void> {
  const before = noted().length;
  worker.ends(how);
  await until("it has ended", () => noted().length > before);
}

/** Has mini run shard 1, and studio shard 2 from `after` milliseconds later on. */
async function bothRun(scene: Scene, after = 0, told = TOLD as Record<string, string>): Promise<{ mini: Working; studio: Working }> {
  const mini = await scene.works("mini");
  await handsIn(scene, 1, told);
  await starts(mini, "mini", 1);
  scene.pass(after);
  const studio = await scene.works("studio");
  await handsIn(scene, 2, told);
  await starts(studio, "studio", 2);
  return { mini, studio };
}

/** Has studio run something else, so that what is handed in waits for it. */
async function busyStudio(scene: Scene): Promise<Working> {
  const studio = await scene.works("studio");
  await scene.handsIn("first");
  await until("studio is busy", () => studio.has() !== null);
  return studio;
}

/** Each row is how the shards of a run went, what makes that happen, and the line on it. */
const SUMMED: [what: string, play: (scene: Scene) => Promise<void>, line: string][] = [
  [
    "that passed",
    async (scene) => {
      const { mini, studio } = await bothRun(scene, 8 * SECOND);
      scene.pass(20 * SECOND);
      await ends(mini, PASSED);
      scene.pass(397 * SECOND);
      await ends(studio, PASSED);
    },
    "2 shards passed in 7m 05s, slowest: shard 2 at 6m 57s",
  ],
  [
    "of which one failed",
    async (scene) => {
      const { mini, studio } = await bothRun(scene, 8 * SECOND);
      scene.pass(20 * SECOND);
      await mini.rests(UNABLE); // Or the other shard would go back for it.
      scene.pass(397 * SECOND);
      await ends(studio, FAILED);
    },
    "2 shards failed in 7m 05s, slowest: shard 2 at 6m 57s",
  ],
  [
    "of which one timed out",
    async (scene) => {
      const { mini } = await bothRun(scene, 8 * SECOND);
      scene.pass(20 * SECOND);
      await ends(mini, PASSED);
      scene.pass(65 * MINUTE);
      await until("its hour is over", () => noted().includes("posted: Timed out on studio, after 1 hour"));
    },
    "2 shards failed in 1h 05m, slowest: shard 2 at 1h 05m",
  ],
  [
    "of which one went back in the queue, with the time from its first start and its own from its last",
    async (scene) => {
      const studio = await busyStudio(scene);
      const mini = await scene.works("mini");
      await handsIn(scene, 1);
      await starts(mini, "mini", 1);
      await handsIn(scene, 2);
      scene.pass(60 * SECOND);
      await mini.leave();
      scene.pass(5 * SECOND);
      studio.ends(PASSED);
      await starts(studio, "studio", 1);
      scene.pass(35 * SECOND);
      await ends(studio, PASSED);
      await starts(studio, "studio", 2);
      scene.pass(50 * SECOND);
      await ends(studio, PASSED);
    },
    "2 shards passed in 2m 30s, slowest: shard 2 at 0m 50s",
  ],
  [
    "of which the slowest failed before the other passed",
    async (scene) => {
      const mini = await scene.works("mini");
      await handsIn(scene, 1);
      await starts(mini, "mini", 1);
      const studio = await scene.works("studio");
      await ends(mini, FAILED); // It goes back for studio at once, and so ends when it fails there too.
      await starts(studio, "studio", 1);
      scene.pass(90 * SECOND);
      await handsIn(scene, 2);
      await starts(mini, "mini", 2);
      scene.pass(10 * SECOND);
      await ends(studio, FAILED);
      scene.pass(20 * SECOND);
      await ends(mini, PASSED);
    },
    "2 shards failed in 2m 00s, slowest: shard 1 at 1m 40s",
  ],
  [
    "that are equally slow, of which the first ended first",
    async (scene) => {
      const { mini, studio } = await bothRun(scene);
      scene.pass(45 * SECOND);
      await ends(mini, PASSED);
      await ends(studio, PASSED);
    },
    "2 shards passed in 0m 45s, slowest: shard 1 at 0m 45s",
  ],
  [
    "that are equally slow, of which the second ended first",
    async (scene) => {
      const { mini, studio } = await bothRun(scene);
      scene.pass(45 * SECOND);
      await ends(studio, PASSED);
      await ends(mini, PASSED);
    },
    "2 shards passed in 0m 45s, slowest: shard 1 at 0m 45s",
  ],
  [
    "of which one failed with no machine",
    async (scene) => {
      const mini = await scene.works("mini");
      await handsIn(scene, 1);
      await starts(mini, "mini", 1);
      await handsIn(scene, 2);
      scene.pass(35 * SECOND);
      await mini.rests(UNABLE);
      await until("no machine can run the other", () => statuses(process.env.HOME!).join() === "passed,failed");
    },
    "2 shards failed in 0m 35s, slowest: shard 1 at 0m 35s",
  ],
  [
    "beside a pinned area that started before them and failed",
    async (scene) => {
      await busyStudio(scene);
      for (const shard of [1, 2]) await handsIn(scene, shard);
      await scene.handsIn("posted", undefined, "mini", SPLIT);
      const mini = await scene.works("mini");
      await until("the pinned area runs", () => mini.has() !== null);
      scene.pass(10 * SECOND);
      await ends(mini, FAILED);
      await starts(mini, "mini", 1); // It is free again, and kept for pinned runs, but studio is busy.
      scene.pass(30 * SECOND);
      await ends(mini, PASSED);
      await starts(mini, "mini", 2);
      scene.pass(50 * SECOND);
      await ends(mini, PASSED);
    },
    "2 shards passed in 1m 20s, slowest: shard 2 at 0m 50s",
  ],
];

for (const [what, play, line] of SUMMED) {
  test(`the dispatcher sums up shards ${what} in one line, right after the last one's own`, async (t) => {
    await play(await sceneOf(t, null));
    assert.deepEqual(noted().filter(sumsUp), [`posted: ${line}`]);
    assert.equal(noted().at(-1), `posted: ${line}`, noted().join("\n"));
  });
}

/** Each row is a run that isn't summed up, what makes that happen, and how its shards have ended then. */
const NOT_SUMMED: [what: string, play: (scene: Scene) => Promise<void>, ended: string[]][] = [
  [
    "shards of which one was cancelled before the other passed",
    async (scene) => {
      const { studio } = await bothRun(scene);
      await cancelOne("1");
      await ends(studio, PASSED);
    },
    ["cancelled", "passed"],
  ],
  [
    "shards of which one was cancelled after the other passed",
    async (scene) => {
      const { mini } = await bothRun(scene);
      await ends(mini, PASSED);
      await cancelOne("2");
    },
    ["passed", "cancelled"],
  ],
  [
    "shards that all failed with no machine",
    async (scene) => {
      for (const shard of [1, 2]) await handsIn(scene, shard);
      await until("both have failed", () => statuses(process.env.HOME!).join() === "failed,failed");
    },
    ["failed", "failed"],
  ],
  [
    "shards that ran as the dispatcher started again",
    async (scene) => {
      const { mini, studio } = await bothRun(scene);
      await scene.again();
      scene.pass(10 * SECOND); // Within the time that a run is kept whose hive test isn't connected.
      await ends(mini, PASSED);
      await ends(studio, PASSED);
    },
    ["passed", "passed"],
  ],
  [
    "shards of which one was handed in before the dispatcher started again, and the other after",
    async (scene) => {
      const mini = await scene.works("mini");
      await handsIn(scene, 1);
      await starts(mini, "mini", 1);
      await scene.again();
      const studio = await scene.works("studio");
      await handsIn(scene, 2);
      await starts(studio, "studio", 2);
      scene.pass(10 * SECOND);
      await ends(mini, PASSED);
      await ends(studio, PASSED);
    },
    ["passed", "passed"],
  ],
  [
    "a run that went as one",
    async (scene) => {
      const mini = await scene.works("mini");
      await scene.handsIn("posted", undefined, undefined, { ...SPLIT, wanted: "1" });
      await until("it runs", () => mini.has() !== null);
      await ends(mini, PASSED);
    },
    ["passed"],
  ],
  [
    "shards of an older hive test, which tells of no split",
    async (scene) => {
      const { mini, studio } = await bothRun(scene, 0, {});
      await ends(mini, PASSED);
      await ends(studio, PASSED);
    },
    ["passed", "passed"],
  ],
];

for (const [what, play, ended] of NOT_SUMMED) {
  test(`the dispatcher doesn't sum up ${what}`, async (t) => {
    await play(await sceneOf(t, null));
    assert.deepEqual(statuses(process.env.HOME!), ended);
    assert.deepEqual(noted().filter(sumsUp), []);
  });
}
