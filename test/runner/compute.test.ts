// Starts hive: compute
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { compute, usage } from "../../src/runner/compute.ts";
import type { Use } from "../../src/runner/compute.ts";
import "../fake-claude.ts"; // For a home folder of its own.

const CLI = path.join(import.meta.dirname, "../../src/cli.ts");
const RUNS = path.join(import.meta.dirname, "../../herdr/mods/hive/runs.ts");
const FILE = path.join(homedir(), ".hive/compute.jsonl");
const HOUR = 3600;

test("until a run is counted, hive compute says that there is none, in any folder, and the Tests view has none", () => {
  const { status, stdout } = spawnSync(process.execPath, [CLI, "compute"], { cwd: tmpdir(), encoding: "utf8" });
  assert.deepEqual([status, stdout], [0, "No run of the tests has been counted yet. From now on, each hive test is.\n"]);
  assert.deepEqual(usage(), { since: null, hours: 0, runs: 0, waited: 0, rent: 0, name: null, machines: [], last: [], ran: [] });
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

test("the Tests view has every run since the first, by machine, with the last 24 hours and the CPU seconds a run, and the runs of the last 5 days, and leaves out damaged lines", () => {
  const now = new Date(2026, 11, 14, 9, 0);
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * HOUR * 1000).toISOString();
  const used = (hoursAgo: number, cpu: number, on?: string, more: object = {}) => JSON.stringify({ time: at(hoursAgo), repo: "api", on, seconds: 60, cpu, ...more });
  const ended = { waited: 3, passed: false, tests: 12, card: { id: "LAB-1", title: "A title" } };
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE, [
    used(40 * 24, 2 * HOUR, "you@mini-1"),
    "null",
    "{}",
    '{"time":"yesterday","repo":"api","seconds":60,"cpu":60}',
    JSON.stringify({ time: at(2), seconds: 60, cpu: HOUR }), // No repo.
    JSON.stringify({ time: at(2), repo: "api", cpu: HOUR }), // No seconds.
    used(5 * 24 + 0.1, 1.5 * HOUR), // Just over 5 days ago, so it is no run of the charts.
    used(24.1, 1 * HOUR),
    used(23.9, 0.5 * HOUR, undefined, { waited: 2, shard: "1/2" }),
    used(1, 1 * HOUR, "you@mini-1", { ...ended, areas: ["step"] }),
    ...[{ areas: "step" }, { areas: ["step", 1] }, { shard: 2 },{ waited: "3" }, { waited: null }, { passed: "yes" }, { tests: "12" }, { card: null }, { card: { id: 1, title: "A title" } }, { card: { id: null } }].map((damaged) => used(2, HOUR, undefined, { ...ended, ...damaged })),
    '{"time":"2026-12-1',
  ].join("\n"));
  const before = { waited: null, waitedLong: false, passed: null, tests: null, card: null }; // A line from before hive kept these.
  const kept = [{ ...ended, waitedLong: true }, { ...before, waited: 2 }];
  assert.deepEqual(usage(now), {
    since: new Date(now.getTime() - 40 * 24 * HOUR * 1000).toISOString(),
    hours: 6,
    runs: 5,
    waited: 1,
    rent: 0.24,
    name: null,
    machines: [
      { on: "you@mini-1", hours: 3, day: 1, runs: 2, cpu: 1.5 * HOUR },
      { on: null, hours: 3, day: 0.5, runs: 3, cpu: 1 * HOUR },
    ],
    last: [[1, 1, "you@mini-1"], [23.9, 0.5, null], [24.1, 1, null], [5 * 24 + 0.1, 1.5, null], [40 * 24, 2, "you@mini-1"]].map(([hoursAgo, hours, on], i) => (
      { time: at(Number(hoursAgo)), repo: "api", on, seconds: 60, cpu: Number(hours) * HOUR, ...(kept[i] ?? before) }
    )),
    ran: [
      { on: null, ended: at(24.1), seconds: 60 },
      { on: null, ended: at(23.9), seconds: 60 },
      { on: "you@mini-1", ended: at(1), seconds: 60 },
    ],
  });
});

test("the Tests view has the runs of this computer as one machine, with its name, also those that are stored under that name", (t) => {
  const now = new Date(2026, 11, 14, 9, 0);
  const name = path.join(homedir(), ".hive/name");
  mkdirSync(path.dirname(FILE), { recursive: true });
  t.after(() => rmSync(name));
  writeFileSync(name, "john-ms-m5m\n");
  const runs: [hoursAgo: number, cpu: number, on?: string][] = [[30, 4], [3, 5, "mini-1"], [2, 2, "john-ms-m5m"], [1, 3, "you@John-MS-M5M.local"]];
  writeFileSync(FILE, runs.map(([hoursAgo, cpu, on]) => `${JSON.stringify({ time: new Date(now.getTime() - hoursAgo * HOUR * 1000).toISOString(), repo: "api", on, seconds: 60, cpu: cpu * HOUR })}\n`).join(""));
  const used = usage(now);
  assert.equal(used.name, "john-ms-m5m");
  assert.deepEqual(used.machines, [
    { on: null, hours: 9, day: 5, runs: 3, cpu: 3 * HOUR },
    { on: "mini-1", hours: 5, day: 5, runs: 1, cpu: 5 * HOUR },
  ]);
  assert.deepEqual(used.last.map(({ on }) => on), [null, null, "mini-1", null]);
  assert.deepEqual(used.ran.map(({ on }) => on), [null, "mini-1", null, null]);
});

test("the Tests view has the 15 runs that ended last, newest first, wherever their lines are, and counts them all, and those of them all that waited 3 seconds or more", () => {
  const ended = (minute: number) => new Date(2026, 11, 14, 8, minute).toISOString();
  const minutes = [9, 3, 16, 0, 12, 7, 1, 14, 5, 10, 2, 15, 8, 4, 13, 6, 11];
  mkdirSync(path.dirname(FILE), { recursive: true });
  const waits: Record<number, number> = { 0: 40, 5: 3, 9: 2, 12: 0 }; // By minute. The first is too old for the list, and the runs of the other minutes are from before hive kept this.
  writeFileSync(FILE, minutes.map((minute) => `${JSON.stringify({ time: ended(minute), repo: `repo-${minute}`, seconds: 60, waited: waits[minute], cpu: 120 })}\n`).join(""));
  const { runs, waited, last } = usage();
  assert.deepEqual([runs, waited], [17, 2]);
  assert.deepEqual(last.map(({ time, repo }) => [time, repo]), [16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((minute) => [ended(minute), `repo-${minute}`]));
});

test("when the runs can't be read, the Tests view's script says why", () => {
  rmSync(FILE, { force: true });
  mkdirSync(FILE, { recursive: true });
  const { status, stderr } = spawnSync(process.execPath, [RUNS], { encoding: "utf8" });
  rmSync(FILE, { recursive: true });
  assert.equal(status, 1);
  assert.match(stderr, /^Error: EISDIR: illegal operation on a directory/m);
});
