// Starts hive: compute
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { compute, usesOf } from "../../src/runner/compute.ts";
import type { Use } from "../../src/runner/compute.ts";
import "../fake-claude.ts"; // For a home folder of its own.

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

test("the runs of a repo leave out each damaged line, also one that is JSON, and are the oldest first, wherever their lines are", () => {
  const now = Date.now(); // usesOf goes by the clock.
  const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR * 1000).toISOString();
  const used = (hoursAgo: number, more: object = {}) => ({ time: at(hoursAgo), repo: "api", seconds: 60, cpu: HOUR, ...more });
  const ended = { on: "you@mini-1", waited: 3, passed: false, tests: 12, areas: ["step"], shard: "1/2" };
  const card = { id: "LAB-1", title: "A title" };
  const damaged = [{ time: "yesterday" }, { repo: undefined }, { seconds: undefined }, { cpu: "60" }, { on: 1 }, { areas: "step" }, { areas: ["step", 1] }, { shard: 2 }, { without: "step" }, { without: ["step", 1] }, { waited: "3" }, { waited: null }, { passed: "yes" }, { tests: "12" }, { card: null }, { card: { id: 1, title: "A title" } }, { card: { id: null } }];
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE, [
    JSON.stringify(used(1, { ...ended, card })),
    "null",
    "{}",
    ...damaged.map((more) => JSON.stringify(used(2, { ...ended, card, ...more }))),
    JSON.stringify(used(30)), // As a line from before hive kept the rest.
    '{"time":"2026-12-1',
  ].join("\n"));
  assert.deepEqual(usesOf("api", 5).map((use) => JSON.parse(JSON.stringify(use))), [used(30), used(1, ended)]);
});
