// Starts hive: rent usage
// hive rent usage sums up what the rented machines did, from the lines that the
// dispatcher added to ~/.hive/rented.jsonl, and says what it leaves out, also
// the machines that were up when it last saved ~/.hive/dispatcher/up.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as anyTest } from "node:test";
import { beforeAt, levelsAt, usageAt } from "../../src/runner/rent-usage.ts";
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

/** A line from before hive kept busy, and what the command says of one. */
const BEFORE = line(ago(3), 4, 0, { ...OLD, cost: 0.32 });
const ONE_BEFORE = "1 stretch from before hive kept this isn't counted. It cost $0.32.\n";

const STILL_UP = "Machines that are still up count once they have left.\n";

/** Each row is a line that is left out, beside those that count. The command speaks only of the first. */
const LEFT_OUT: [what: string, line: unknown][] = [
  ["from before hive kept busy", BEFORE],
  ["from before hive kept busy that ended before the 30 days", line(ago(40), 4, 0, OLD)],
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

/** The `up` file with a machine for each price, or for null one that isn't rented. */
const up = (...prices: (number | null)[]) =>
  JSON.stringify(prices.map((price, i) => ({ name: `up-${i}`, since: ago(1), heard: Date.now(), price, from: ago(1), before: 0 })));

/** Each row is the text of rented.jsonl, or null for no file, what the command prints, and the text of the `up` file when there is one. */
const PRINTS: [what: string, text: string | null, stdout: string, up?: string][] = [
  ["both tables, and the one stretch from before, without the other lines that don't count", `{"name":"rent-1"\n${asText([...COUNTED, ...LEFT_OUT.map(([, one]) => one)])}`, `${TABLE}\n${ONE_BEFORE}`],
  ["the levels by their idle cost and then by name", asText(LEVELS), BY_LEVEL],
  ["that two stretches are from before", asText([...COUNTED, BEFORE, BEFORE]), `${TABLE}\n2 stretches from before hive kept this aren't counted. They cost $0.64.\n`],
  ["that a machine is still up right under the stretch from before", asText([...COUNTED, BEFORE]), `${TABLE}\n${ONE_BEFORE}${STILL_UP}`, up(null, 0.357)],
  ["that a machine is still up after an empty line", asText(COUNTED), `${TABLE}\n${STILL_UP}`, up(0.357)],
  ["only the tables when no machine that is up has a price", asText(COUNTED), TABLE, up(null)],
  ["that none is counted yet with no file", null, NONE],
  ["that none is counted yet, and the stretch from before, with only lines that don't count", asText(LEFT_OUT.map(([, one]) => one)), `${NONE}\n${ONE_BEFORE}`, up(0.357)],
  ["that none is counted yet, and the stretch from before, also when the file of the machines that are up is damaged", asText([BEFORE]), `${NONE}\n${ONE_BEFORE}`, "{"],
];

for (const [what, text, stdout, upText] of PRINTS) {
  test(`hive rent usage prints ${what}, with no dispatcher, and asks AWS nothing`, async (t) => {
    const home = ownHome(t, "exit 0");
    const calls = fakeAws(t, { says: "not to be asked" });
    mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
    if (text !== null) writeFileSync(path.join(home, ".hive/rented.jsonl"), text);
    if (upText !== undefined) writeFileSync(path.join(home, ".hive/dispatcher/up"), upText);
    assert.deepEqual(await usage(), { status: 0, stdout, stderr: "" });
    assert.deepEqual(calls(), []);
  });
}

/** Each row is a file that can't be read, what the command says of it, and the text of rented.jsonl when that is another file. */
const UNREADABLE: [file: string, says: string, text?: string][] = [
  ["rented.jsonl", "What the rented machines cost can't be read from"],
  ["dispatcher/up", "Since when the rented machines are up can't be read from", asText(COUNTED)],
];

for (const [name, says, text] of UNREADABLE) {
  test(`hive rent usage ends with 1 and says why when ${name} can't be read`, async (t) => {
    const hive = path.join(ownHome(t, "exit 0"), ".hive");
    const file = path.join(hive, name);
    mkdirSync(file, { recursive: true }); // Which no one can read as a file, not even root.
    if (text !== undefined) writeFileSync(path.join(hive, "rented.jsonl"), text);
    assert.deepEqual(await usage(), { status: 1, stdout: "", stderr: `${says} ${file}: EISDIR: illegal operation on a directory, read\n` });
  });
}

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

anyTest("a stretch from before over the start of the 30 days costs only its part", () => {
  const { count, cost } = beforeAt([line(at(30, 21), 4, 0, OLD), line(at(3, 1), 2, 0, OLD), line(at(31, 1), 2, 0, OLD), line(at(3, 1), 2, 1)] as Stretch[], NOW);
  assert.deepEqual([count, Number(cost.toFixed(6))], [2, 3]);
});
