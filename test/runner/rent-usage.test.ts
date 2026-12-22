// Starts hive: rent usage
// hive rent usage sums up what the rented machines did, from the lines that the
// dispatcher added to ~/.hive/rented.jsonl.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as anyTest } from "node:test";
import { levelsAt, usageAt } from "../../src/runner/rent-usage.ts";
import type { Stretch } from "../../src/runner/rented.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeAws } from "../fake-aws.ts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** A line that begins at that moment and goes on for so many hours, at $1 an hour, with a run for `busy` of them, and with something else in place of some of it. */
const line = (from: number, hours: number, busy: number, other: Record<string, unknown> = {}) =>
  ({ name: "rent-1", from: new Date(from).toISOString(), to: new Date(from + hours * HOUR).toISOString(), price: 1, cost: hours, busy: busy * 3600, runs: 1, level: "low", ...other });

const OLD = { busy: undefined, runs: undefined, level: undefined };
const NONE = "No rented machine's time has been counted yet. From now on, each one's is once it has left.\n";

const ago = (days: number) => Date.now() - days * DAY;

/** A line for 3 and for 20 days ago, so that none is of today, whatever the hour is. */
const COUNTED = [line(ago(3), 4, 1, { cost: 0.53 }), line(ago(20), 20, 5.5, { cost: 2.6, level: "a level that hive doesn't know" })];

/** What it prints for those: the second has 72.5% of its cost idle. */
const TABLE = `What the rented machines did

               today    7 days   30 days
Up (hours)      0.00      4.00     24.00
With a run      0.00      1.00      6.50
                   -       25%       27%
Cost           $0.00     $0.53     $3.13
Idle cost      $0.00     $0.40     $2.28

By level, in the last 30 days

                                 Up (hours)   With a run     Cost   Idle cost
a level that hive doesn't know        20.00          28%    $2.60       $1.89
low                                    4.00          25%    $0.53       $0.40
`;

/** Lines of several levels, in another order than the one that they are printed in. The one of burst is from before the 30 days. */
const LEVELS = [
  line(ago(3), 4, 2, { cost: 1.008 }),
  line(ago(20), 4, 0, { cost: 2, runs: 0, level: "moderate" }),
  line(ago(40), 4, 0, { cost: 9, level: "burst" }),
  line(ago(4), 12, 11, { cost: 6, level: "aggressive" }),
  line(ago(3), 2, 1, { cost: 1, level: "moderate" }),
];

/** What it prints for those: moderate has the most idle cost, though aggressive was up for longer, cost more and is first by name. aggressive and low have the same to the cent, so they go by name. */
const BY_LEVEL = `What the rented machines did

               today    7 days   30 days
Up (hours)      0.00     18.00     22.00
With a run      0.00     14.00     14.00
                   -       78%       64%
Cost           $0.00     $8.01    $10.01
Idle cost      $0.00     $1.50     $3.50

By level, in the last 30 days

             Up (hours)   With a run     Cost   Idle cost
moderate           6.00          17%    $3.00       $2.50
aggressive        12.00          92%    $6.00       $0.50
low                4.00          50%    $1.01       $0.50
`;

/** Each row is a line that is left out, beside those that count. */
const LEFT_OUT: [what: string, line: unknown][] = [
  ["from before hive kept busy", line(ago(3), 4, 0, OLD)],
  ["that ended before the 30 days", line(ago(40), 4, 1)],
  ["whose busy is a text", line(ago(3), 4, 0, { busy: "3600" })],
  ["whose busy is null", line(ago(3), 4, 0, { busy: null })],
  ["whose busy is below 0", line(ago(3), 4, -1)],
  ["whose busy is longer than the stretch", line(ago(3), 4, 4.01)],
  ["with no runs", line(ago(3), 4, 1, { runs: undefined })],
  ["whose runs aren't a whole number", line(ago(3), 4, 1, { runs: 1.5 })],
  ["whose runs are below 0", line(ago(3), 4, 1, { runs: -1 })],
  ["with no level", line(ago(3), 4, 1, { level: undefined })],
  ["whose level is no text", line(ago(3), 4, 1, { level: 5 })],
];

/** Runs hive rent usage. */
function usage(...args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, "rent", "usage", ...args], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : null, stdout, stderr });
    });
  });
}

const asText = (lines: unknown[]) => lines.map((one) => `${JSON.stringify(one)}\n`).join("");

/** Each row is the text of the file, or null for no file, and what the command prints. */
const PRINTS: [what: string, text: string | null, stdout: string][] = [
  ["both tables, without the lines that don't count", `{"name":"rent-1"\n${asText([...COUNTED, ...LEFT_OUT.map(([, one]) => one)])}`, TABLE],
  ["the levels by their idle cost and then by name", asText(LEVELS), BY_LEVEL],
  ["that none is counted yet with no file", null, NONE],
  ["that none is counted yet with only lines that don't count", asText(LEFT_OUT.map(([, one]) => one)), NONE],
];

for (const [what, text, stdout] of PRINTS) {
  test(`hive rent usage prints ${what}, with no dispatcher, and asks AWS nothing`, async (t) => {
    const home = ownHome(t, "exit 0");
    const calls = fakeAws(t, { says: "not to be asked" });
    mkdirSync(path.join(home, ".hive"));
    if (text !== null) writeFileSync(path.join(home, ".hive/rented.jsonl"), text);
    assert.deepEqual(await usage(), { status: 0, stdout, stderr: "" });
    assert.deepEqual(calls(), []);
  });
}

test("hive rent usage ends with 1 and says why when the file can't be read", async (t) => {
  const file = path.join(ownHome(t, "exit 0"), ".hive/rented.jsonl");
  mkdirSync(file, { recursive: true }); // Which no one can read as a file, not even root.
  assert.deepEqual(await usage(), { status: 1, stdout: "", stderr: `What the rented machines cost can't be read from ${file}: EISDIR: illegal operation on a directory, read\n` });
});

test("hive rent usage with an argument is no command, so it prints the usage", async (t) => {
  ownHome(t, "exit 0");
  const { status, stdout, stderr } = await usage("today");
  assert.deepEqual([status, stdout], [2, ""]);
  assert.match(stderr, /^Usage:\n/);
  assert.match(stderr, /\n  hive rent usage +\S.*(\n {30}.*)*for each rent level/);
});

/** It is 09:00 on 14 December, by the local time of wherever the test runs. */
const NOW = new Date(2026, 11, 14, 9, 0).getTime();
const at = (daysAgo: number, hour: number) => new Date(2026, 11, 14 - daysAgo, hour, 0).getTime();

/** The hours up, those with a run, the cost and the idle cost of a period. */
type Sums = [up: number, busy: number, cost: number, idle: number];
const ZERO: Sums = [0, 0, 0, 0];

/** Each row is the lines, and the sums of today, 7 days and 30 days. */
const PERIODS: [what: string, lines: unknown[], today: Sums, week: Sums, month: Sums][] = [
  ["over midnight counts on each day for its part", [line(at(1, 22), 5, 2)], [3, 1.2, 3, 1.8], [5, 2, 5, 3], [5, 2, 5, 3]],
  ["over the start of the 7 days counts there for its part", [line(at(7, 23), 4, 1)], ZERO, [3, 0.75, 3, 2.25], [4, 1, 4, 3]],
  ["over the start of the 30 days counts there for its part", [line(at(30, 21), 4, 2)], ZERO, ZERO, [1, 0.5, 1, 0.5]],
  ["is summed with another by its own idle part", [line(at(0, 1), 2, 2), line(at(0, 4), 1, 0, { cost: 6, runs: 0 })], [3, 2, 8, 6], [3, 2, 8, 6], [3, 2, 8, 6]],
];

for (const [what, lines, ...sums] of PERIODS) {
  anyTest(`a stretch ${what}`, () => {
    const got = usageAt(lines as Stretch[], NOW)!.map(({ up, busy, cost, idle }) => [up, busy, cost, idle].map((sum) => Number(sum.toFixed(6))));
    assert.deepEqual(got, sums);
  });
}

anyTest("a stretch over the start of the 30 days counts for its level for its part", () => {
  assert.deepEqual(levelsAt([line(at(30, 21), 4, 2)] as Stretch[], NOW), [["low", { up: 1, busy: 0.5, cost: 1, idle: 0.5 }]]);
});
