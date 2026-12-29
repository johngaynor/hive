// Starts hive: compute
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { noteTrial, saveRun } from "../../src/card/run-file.ts";
import { fileOf } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { compute, countUse, readUses, secondsBefore, unevenBefore, usesOf } from "../../src/runner/compute.ts";
import type { Use } from "../../src/runner/compute.ts";
import { clonedRepo, newRun, spoilRecords } from "../fake-claude.ts"; // Which also gives this file a home folder of its own.

const CLI = path.join(import.meta.dirname, "../../src/cli.ts");
const FILE = path.join(homedir(), ".hive/compute.jsonl");
const HOUR = 3600;

test("until a run is counted, hive compute says that there is none, in any folder", () => {
  const { status, stdout } = spawnSync(process.execPath, [CLI, "compute"], { cwd: tmpdir(), encoding: "utf8" });
  assert.deepEqual([status, stdout], [0, "No run of the tests has been counted yet. From now on, each hive test is.\n"]);
});

test("hive compute sums up the vCPU-hours by machine and by repo, with what they would cost to rent", () => {
  const now = new Date(2026, 11, 14, 9, 0);
  const used = (daysAgo: number, repo: string, cpu: number, on?: string): Use => ({ time: new Date(2026, 11, 14 - daysAgo, 8, 0).toISOString(), repo, on, seconds: 60, cpu });
  const uses = [
    used(40, "gone", 900 * HOUR, "old"),
    used(20, "api", 100 * HOUR, "mini-2"),
    used(6, "web", 1.5 * HOUR, "mini-1"),
    used(7, "api", 1 * HOUR), // The 7 days are today and the six before it.
    used(1, "api", 10 * HOUR),
    used(0, "web", 72),
  ];
  mkdirSync(path.join(homedir(), ".hive"), { recursive: true });
  const lines = uses.map((use) => JSON.stringify(use));
  writeFileSync(path.join(homedir(), ".hive/compute.jsonl"), [lines[0], '{"time":"2026-12-1', ...lines.slice(1), ""].join("\n"));
  assert.equal(
    compute(now),
    `vCPU-hours that the tests used

           today    7 days   30 days
mini-2      0.00      0.00    100.00
here        0.02     10.02     11.02
mini-1      0.00      1.50      1.50

api         0.00     10.00    111.00
web         0.02      1.52      1.52

All         0.02     11.52    112.52
Runs           1         3         5
Rent      <$0.01     $0.46     $4.50

Rent is what Linux VMs on AWS would cost, at $0.04 for each vCPU-hour. That is the least it
could be, since you also pay for a VM while it starts and while its tests wait.`,
  );
});

/** Each row is what the file with this computer's name has, and the rows of hive compute by machine, with their hours. */
const NAMES: [what: string, text: string, rows: string[][]][] = [
  ["a name", "john-ms-m5m\n", [["john-ms-m5m", "7.00"], ["mini-1", "5.00"]]],
  ["nothing", "\n", [["mini-1", "5.00"], ["here", "4.00"], ["john-ms-m5m", "2.00"], ["you@John-MS-M5M.local", "1.00"]]],
  ["a name with a space", "john ms\n", [["mini-1", "5.00"], ["here", "4.00"], ["john-ms-m5m", "2.00"], ["you@John-MS-M5M.local", "1.00"]]],
];

for (const [what, text, rows] of NAMES) {
  test(`hive compute has the runs of this computer, also those from before, in one row when ~/.hive/name has ${what}`, (t) => {
    const now = new Date(2026, 11, 14, 9, 0);
    const name = path.join(homedir(), ".hive/name");
    mkdirSync(path.dirname(FILE), { recursive: true });
    t.after(() => rmSync(name));
    writeFileSync(name, text);
    const runs: [cpu: number, on?: string][] = [[4], [2, "john-ms-m5m"], [1, "you@John-MS-M5M.local"], [5, "mini-1"]];
    writeFileSync(FILE, runs.map(([cpu, on]) => `${JSON.stringify({ time: now.toISOString(), repo: "api", on, seconds: 60, cpu: cpu * HOUR })}\n`).join(""));
    const byMachine = compute(now).split("\n\n")[1]!.split("\n").slice(1);
    assert.deepEqual(byMachine.map((line) => line.split(/ +/).slice(0, 2)), rows);
  });
}

test("hive compute has the runs of a repo's benchmark trials in the repo's row, shows a line break in the name of a repo or a machine as a sign, and leaves out a damaged line that is JSON", () => {
  const now = new Date(2026, 11, 14, 9, 0);
  const used = (repo: string, cpu: number, more: object = {}) => ({ time: now.toISOString(), repo, seconds: 60, cpu: cpu * HOUR, ...more });
  mkdirSync(path.dirname(FILE), { recursive: true });
  const damaged = [null, used("shop", 8, { repo: undefined }), used("shop", 8, { cpu: "8" }), used("shop", 8, { on: 1 })];
  writeFileSync(FILE, [used("shop", 4), used("shop", 2, { trial: true }), ...damaged, used("web\nAll 0.00", 1, { on: "mini-1\nAll 0.00" })].map((use) => `${JSON.stringify(use)}\n`).join(""));
  const [, byMachine, byRepo] = compute(now).split("\n\n").map((part) => part.split("\n").map((line) => line.split(/ {2,}/).slice(0, 2)));
  assert.deepEqual(byMachine!.slice(1), [["here", "6.00"], ["mini-1␊All 0.00", "1.00"]]);
  assert.deepEqual(byRepo, [["shop", "6.00"], ["web␊All 0.00", "1.00"]]);
});

test("the runs of a repo leave out those of its benchmark trials and each damaged line, also one that is JSON, and are the oldest first, wherever their lines are", () => {
  const now = Date.now(); // usesOf goes by the clock.
  const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR * 1000).toISOString();
  const used = (hoursAgo: number, more: object = {}) => ({ time: at(hoursAgo), repo: "api", seconds: 60, cpu: HOUR, ...more });
  const ended = { on: "you@mini-1", waited: 3, passed: false, tests: 12, areas: ["step"], shard: "1/2", split: "a" };
  const card = { id: "LAB-1", title: "A title" };
  const damaged = [{ time: "yesterday" }, { repo: undefined }, { seconds: undefined }, { cpu: "60" }, { on: 1 }, { areas: "step" }, { areas: ["step", 1] }, { shard: 2 }, { split: 2 }, { without: "step" }, { without: ["step", 1] }, { waited: "3" }, { waited: null }, { passed: "yes" }, { trial: "yes" }, { tests: "12" }, { card: null }, { card: { id: 1, title: "A title" } }, { card: { id: null } }];
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE, [
    JSON.stringify(used(1, { ...ended, card })),
    "null",
    "{}",
    ...damaged.map((more) => JSON.stringify(used(2, { ...ended, card, ...more }))),
    JSON.stringify(used(3, { ...ended, card, trial: true })),
    JSON.stringify(used(30)), // As a line from before hive kept the rest.
    '{"time":"2026-12-1',
  ].join("\n"));
  assert.deepEqual(usesOf("api", 5).map((use) => JSON.parse(JSON.stringify(use))), [used(30), used(1, ended)]);
});

/** A run of the areas runner and card that passed as one, in 500 seconds. Each row below has a second one, of 100 seconds in all, a day later unless it says when. */
const PASSED = { time: "2026-12-20T10:00:00.000Z", repo: "repo", seconds: 500, cpu: 900, passed: true, tests: 510, areas: ["runner", "card"] };
const LATER = { ...PASSED, time: "2026-12-21T10:00:00.000Z", seconds: 100 };

/** The areas that a run leaves out in the rows below that end with this, as PASSED does there. */
const LEFT_OUT = ["card/deep", "runner/deep"];

/** A shard of the split run `split` of the same areas, a day later at that minute unless `more` says when. */
const shardOf = (split: string | undefined, shard: string, seconds: number, minute = 0, more: object = {}) => ({ ...LATER, time: `2026-12-21T10:0${minute}:00.000Z`, seconds, shard, split, ...more });

/** How long the areas card and runner took before, for a run that leaves out `without`, by a history of these lines. */
function tookBefore(t: TestContext, lines: object[], without?: string[]): number | null {
  const { checkout } = clonedRepo(t);
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE, lines.map((one) => `${JSON.stringify(one)}\n`).join(""));
  return secondsBefore(checkout, ["card", "runner"], without);
}

/** Each row is the second run of the history, by its line or lines, and whether it counts for a run of the areas card and runner. Then the areas that the run leaves out, when it does any. */
const BEFORE: [what: string, run: object | object[], counts: boolean, without?: string[]][] = [
  ["a run of the same areas", LATER, true],
  ["a run of the same areas in another order, one with a / at its end and one twice", { ...LATER, areas: ["card/", "runner", "card"] }, true],
  ["an earlier run that stands later in the file", { ...LATER, time: "2026-12-19T10:00:00.000Z" }, true],
  ["a shard", { ...LATER, shard: "1/2" }, false],
  ["a run that failed", { ...LATER, passed: false }, false],
  ["a run that reported no number of tests", { ...LATER, tests: undefined }, true],
  ["a run of another repo", { ...LATER, repo: "api" }, false],
  ["a run of one of the areas", { ...LATER, areas: ["card"] }, false],
  ["a run of the areas and another", { ...LATER, areas: ["card", "runner", "watch"] }, false],
  ["a run of as many areas, one of them another", { ...LATER, areas: ["card", "watch"] }, false],
  ["a run of all the tests", { ...LATER, areas: undefined }, false],
  ["a run that left an area out", { ...LATER, without: ["card/deep"] }, false],
  ["a run that left the same areas out", { ...LATER, without: LEFT_OUT }, true, LEFT_OUT],
  ["a run that left the same areas out in another order", { ...LATER, without: LEFT_OUT.toReversed() }, true, LEFT_OUT],
  ["a run that left no area out", LATER, false, LEFT_OUT],
  ["a run that left out only one of the areas", { ...LATER, without: ["card/deep"] }, false, LEFT_OUT],
  ["a run that left out as many areas, one of them another", { ...LATER, without: ["card/deep", "runner/other"] }, false, LEFT_OUT],
  ["a shard that left the same areas out", { ...LATER, without: LEFT_OUT, shard: "1/2" }, false, LEFT_OUT],
  ["the sum of a split run that left the same areas out", [shardOf("a", "1/2", 40, 0, { without: LEFT_OUT }), shardOf("a", "2/2", 60, 0, { without: LEFT_OUT })], true, LEFT_OUT],
  ["a split run that left no area out", [shardOf("a", "1/2", 40), shardOf("a", "2/2", 60)], false, LEFT_OUT],
  ["the sum of a split run", [shardOf("a", "2/2", 60), shardOf("a", "1/2", 40, 1)], true],
  ["a split run with a shard that failed", [shardOf("a", "1/2", 40), shardOf("a", "2/2", 60, 0, { passed: false })], false],
  ["a split run with a shard that has no line", [shardOf("a", "1/3", 40), shardOf("a", "3/3", 60)], false],
  ["shards with no id, though all are there", [shardOf(undefined, "1/2", 40), shardOf(undefined, "2/2", 60)], false],
  ["the sum of a split run that reported no number of tests", [shardOf("a", "1/2", 40, 0, { tests: undefined }), shardOf("a", "2/2", 60, 0, { tests: undefined })], true],
];

for (const [what, run, counts, without] of BEFORE) {
  test(`how long some areas took before${without === undefined ? "" : ", for a run that leaves areas out,"} goes by the other run${counts ? " and " : ", and not by "}${what}`, (t) => {
    const lines = [run].flat();
    assert.equal(tookBefore(t, [{ ...PASSED, without }, ...lines], without), counts ? 300 : 500);
    assert.equal(tookBefore(t, lines, without), counts ? 100 : null, "as the only run");
  });
}

/** Writes a run into `file` that says that it is of a trial of the repo in `repo`, as something other than hive could. */
const forge = (file: string, repo: string) => writeFileSync(file, JSON.stringify({ ...newRun("A card", "/code/repo"), trial: { stopBefore: [], repo } }));

/** Each row is where the tests run, in a trial of the repo shop, or in a card's worktree or the main folder of the repo called repo, what is done to the run there, and whether they then count as a trial's of shop, or else as repo's. The trial's own repo is called repo too. */
const COUNTED: [what: string, where: "trial" | "card" | "main folder", act: (file: string, t: TestContext) => void, isTrial: boolean][] = [
  ["a benchmark's trial", "trial", () => {}, true],
  ["a trial whose run something else changed to be of another repo", "trial", (file) => forge(file, "/code/web"), true],
  ["a trial whose run something else changed to no JSON", "trial", (file) => writeFileSync(file, "{"), true],
  ["a trial whose run something else removed", "trial", (file) => rmSync(file), true],
  ["a trial, while the folder of hive's records can't be read", "trial", (_, t) => spoilRecords(t), false],
  ["a repo that a benchmark made for the tests at the commit that a task starts from, where no run is", "main folder", (file) => noteTrial(path.dirname(path.dirname(file)), "/code/shop"), true],
  ["a card", "card", () => {}, false],
  ["a card whose run something else changed to be a trial's", "card", (file) => forge(file, "/code/shop"), false],
  ["a repo's main folder that something else put a trial's run in", "main folder", (file) => forge(file, "/code/shop"), false],
];

for (const [what, where, act, isTrial] of COUNTED) {
  test(`the tests of ${what} count ${isTrial ? "as a trial's under the real repo's name" : "under the name of the repo that they ran in, and as no trial's"}, and hive goes by runs of the same kind for how long they take, and by the others only when there are none`, (t) => {
    const { checkout } = clonedRepo(t);
    const folder = where === "main folder" ? checkout : makeWorktree(checkout, "A card").folder;
    if (where !== "main folder") saveRun({ ...newRun("A card", folder), ...(where === "trial" && { trial: { stopBefore: [], repo: "/code/shop" } }) });
    act(fileOf(folder), t);
    const kind = isTrial ? { repo: "shop", trial: true } : { repo: "repo" };
    const history = [{ repo: "shop", seconds: 100 }, { repo: "shop", trial: true, seconds: 200 }, { repo: "repo", seconds: 400 }, { repo: "repo", trial: true, seconds: 800 }];
    const has = (lines: typeof history) => writeFileSync(FILE, lines.map((line) => `${JSON.stringify({ ...PASSED, areas: undefined, ...line })}\n`).join(""));
    mkdirSync(path.dirname(FILE), { recursive: true });

    has(history);
    assert.equal(secondsBefore(folder, []), isTrial ? 200 : 400);
    has(history.filter(({ trial = false }) => trial !== isTrial));
    assert.equal(secondsBefore(folder, []), isTrial ? 100 : 800, "with none of the same kind");

    has([]);
    countUse(folder, { seconds: 5, cpu: 9 });
    assert.deepEqual(readUses().map(({ time: _time, ...use }) => use), [{ ...kind, seconds: 5, cpu: 9 }]);
  });
}

/** A run that went as one and ended on that day of the month. */
const onDay = (day: number, seconds: number) => ({ ...PASSED, time: `2026-12-${day}T10:00:00.000Z`, seconds });

/** Five runs whose newest stands last. The one in the middle by its seconds is in the middle neither by its time nor in the file. */
const FIVE = [onDay(14, 1100), onDay(13, 620), onDay(12, 650), onDay(11, 630), onDay(15, 640)];

/** Each row is the lines of the history, and the seconds that a run goes by then. */
const MEDIANS: [what: string, lines: object[], seconds: number][] = [
  ["5 runs is the one in the middle", FIVE, 640],
  // By the oldest 5, the first 5 or the last 5 of the file it would be 630, and by all 6 it would be 635.
  ["6 runs is that of the newest 5, wherever the oldest stands in the file", [...FIVE.slice(0, 1), onDay(10, 100), ...FIVE.slice(1)], 640],
  ["4 runs is the mean of the two in the middle", [onDay(14, 900), onDay(13, 100), onDay(12, 401), onDay(11, 200)], 300.5],
  // The split ones took 100 and 300. With the shards of one given to the other they would take 200 each, and the median would be 200. With neither counted, it would be 400.
  ["one run that went as one and two split runs that overlap has each split one with its own shards", [onDay(14, 400), shardOf("a", "1/2", 40), shardOf("b", "1/2", 140, 1), shardOf("a", "2/2", 60, 2), shardOf("b", "2/2", 160, 3)], 300],
  ["6 runs has a split one among the newest by its last shard, though its first ended before all the others", [shardOf("a", "1/2", 40, 0, { time: "2026-12-09T10:00:00.000Z" }), shardOf("a", "2/2", 60), onDay(14, 200), onDay(13, 300), onDay(12, 400), onDay(11, 500), onDay(10, 600)], 300],
];

for (const [what, lines, seconds] of MEDIANS) {
  test(`how long some areas took before by ${what}`, (t) => {
    assert.equal(tookBefore(t, lines), seconds);
  });
}

/** The lines of a split run of all the tests on that day of December, whose shards took so many seconds each, from the first on. */
const splitOn = (day: number, seconds: number[], more: object = {}): object[] =>
  seconds.map((took, i) => ({ time: `2026-12-${day}T10:00:00.000Z`, repo: "repo", seconds: took, cpu: 90, passed: true, tests: 100, shard: `${i + 1}/${seconds.length}`, split: `on ${day}`, ...more }));

const UNEVEN = [289, 61, 75, 79, 81, 90, 75, 75];
const EVEN = [158, 170, 171, 186];

/** Each row is the history of the runs of a repo, and the slowest shard that hive finds for a run of all its tests: its number, of how many, its seconds, and those of the others on average, rounded. It is null when hive finds none. */
const SLOWEST: [what: string, lines: object[], slowest: [shard: number, of: number, seconds: number, others: number] | null][] = [
  ["an uneven run", splitOn(20, UNEVEN), [1, 8, 289, 77]],
  ["an even run", splitOn(20, EVEN), null],
  ["an even run and an older uneven one", [...splitOn(21, EVEN), ...splitOn(20, UNEVEN)], null],
  ["an uneven run and an older even one", [...splitOn(21, UNEVEN), ...splitOn(20, EVEN)], [1, 8, 289, 77]],
  ["an uneven run and a newer one that went as one", [...splitOn(20, UNEVEN), { ...PASSED, time: "2026-12-21T10:00:00.000Z", areas: undefined }], [1, 8, 289, 77]],
  ["a run whose slowest shard took exactly twice as long as the other", splitOn(20, [200, 100]), null],
  ["a run whose slowest shard took a second more than that", splitOn(20, [100, 201]), [2, 2, 201, 100]],
  ["a run with two slowest shards, whose lines aren't in order", splitOn(20, [10, 300, 10, 10, 10, 10, 10, 10, 10, 300]).reverse(), [2, 10, 300, 42]],
  ["an uneven run that reported no tests", splitOn(20, UNEVEN, { tests: undefined }), [1, 8, 289, 77]],
  ["an even run and a newer uneven one with a shard that failed", [...splitOn(20, EVEN), ...splitOn(21, UNEVEN).map((line, i) => (i === 3 ? { ...line, passed: false } : line))], null],
  ["an even run and a newer uneven one with a shard that has no line", [...splitOn(20, EVEN), ...splitOn(21, UNEVEN).toSpliced(3, 1)], null],
  ["an even run and a newer uneven one of some areas", [...splitOn(20, EVEN), ...splitOn(21, UNEVEN, { areas: ["card"] })], null],
  ["an even run and a newer uneven one of a benchmark's trial", [...splitOn(20, EVEN), ...splitOn(21, UNEVEN, { trial: true })], null],
  ["only a run that went as one", [{ ...PASSED, areas: undefined }], null],
  ["no run", [], null],
];

for (const [what, lines, slowest] of SLOWEST) {
  test(`with ${what} in the history, hive finds ${slowest === null ? "no shard that held up the last split run" : `that shard ${slowest[0]} of ${slowest[1]} held up the last split run`}`, (t) => {
    const { checkout } = clonedRepo(t);
    mkdirSync(path.dirname(FILE), { recursive: true });
    writeFileSync(FILE, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    const found = unevenBefore(checkout, []);
    assert.deepEqual(found && [found.shard, found.of, found.seconds, Math.round(found.others)], slowest);
  });
}
