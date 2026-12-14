import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { compute } from "../src/compute.ts";
import type { Use } from "../src/compute.ts";
import "./fake-claude.ts"; // For a home folder of its own.

const CLI = path.join(import.meta.dirname, "../src/cli.ts");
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
