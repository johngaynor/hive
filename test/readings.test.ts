import assert from "node:assert/strict";
import { test } from "node:test";
import { aboutOf, lastLineOf, readingsOf, runningTests, specTagsOf, upFor, verdictOf } from "../herdr/mods/hive/readings.js";

const GB = 1024 ** 3;
const ok = (value: unknown) => ({ value });

/** What machine.ts prints, for a Mac at ease, with `more` on top. */
const mac = (more: object = {}) => ({
  chip: "M5 Max", cores: 18, memory: 36 * GB, up: 7 * 3600 + 53 * 60, diskSize: 500277792768,
  cpu: ok(31), gpu: ok({ use: 9, cores: 32 }), mem: ok({ used: 25.8 * GB, total: 36 * GB }), swap: ok({ used: 0, total: 0 }),
  disk: ok({ total: 483e9, free: 391e9 }), os: ok("27.2.1"), update: ok(null),
  ...more,
});
const levels = (data: unknown) => readingsOf(data).map(({ level }: { level: string }) => level);

test("the card has five readings, each with a figure, what it is out of, and how much of its meter is full", () => {
  const rows = readingsOf(mac({ cpu: ok(78.6), swap: ok({ used: 1.2 * GB, total: 4 * GB }) }));
  assert.deepEqual(rows.map(({ name, figure, of, share }: { name: string; figure: string; of: string; share: number }) => [name, figure, of, Math.round(share)]), [
    ["CPU", "79%", "on 18 cores", 79],
    ["GPU", "9%", "on 32 GPU cores", 9],
    ["MEM", "25.8 GB", "of 36 GB", 72],
    ["SWAP", "1.2 GB", "of 4 GB set aside", 30],
    ["DISK", "19%", "391 GB free of 483", 19],
  ]);
  const idle = readingsOf(mac({ gpu: ok({ use: 0, cores: null }) }));
  assert.deepEqual([idle[1]!.of, idle[3]!.figure, idle[3]!.of], ["", "0 GB", "none in use"]);
});

// The warning is from 75% and the critical from 90%, by the figure as it shows. Swap has no limits, however full it is.
const LEVELS: [share: number, level: string][] = [[74, "ok"], [75, "warning"], [89, "warning"], [90, "critical"], [100, "critical"]];
for (const [share, level] of LEVELS) {
  test(`a reading of ${share}% is ${level}, on all four that have limits`, () => {
    const data = mac({ cpu: ok(share), gpu: ok({ use: share, cores: 32 }), mem: ok({ used: share * GB, total: 100 * GB }), disk: ok({ total: 100e9, free: (100 - share) * 1e9 }) });
    assert.deepEqual(levels(data), [level, level, level, "ok", level]);
  });
}

test("swap is never past a limit, and has no tick on its meter, as the others do", () => {
  const rows = readingsOf(mac({ swap: ok({ used: 4 * GB, total: 4 * GB }) }));
  assert.deepEqual(rows.map(({ limits }: { limits: boolean }) => limits), [true, true, true, false, true]);
  assert.equal(rows[3]!.level, "ok");
});

// Each row is a Mac, and what the verdict says of it: how many, in which colour, in which words.
const VERDICTS: [what: string, data: object | null, count: number, level: string, text: string][] = [
  ["nothing to do", mac(), 0, "ok", "all fine"],
  ["one reading to watch", mac({ cpu: ok(79) }), 1, "warning", "1 to watch"],
  ["an update alone", mac({ update: ok("27.3") }), 1, "warning", "1 to watch"],
  ["a critical reading", mac({ disk: ok({ total: 494e9, free: 44e9 }) }), 1, "critical", "1 to do"],
  ["a critical disk and an update", mac({ disk: ok({ total: 494e9, free: 44e9 }), update: ok("27.3") }), 2, "critical", "2 to do"],
  ["a warning and a critical reading", mac({ cpu: ok(79), disk: ok({ total: 494e9, free: 44e9 }) }), 2, "critical", "2 to do"],
  ["a reading that can't be taken, with the rest fine", mac({ gpu: { problem: "ioreg isn't there" } }), 0, "problem", "can't tell"],
  ["updates that can't be checked, with the rest fine", mac({ update: { problem: "no" } }), 0, "problem", "can't tell"],
  ["a reading that can't be taken, and one to watch", mac({ gpu: { problem: "no" }, cpu: ok(80) }), 1, "warning", "1 to watch"],
  ["nothing read yet", null, 0, "pending", "reading…"],
];
for (const [what, data, count, level, text] of VERDICTS) {
  test(`the verdict for ${what} is ${text}`, () => {
    const rows = readingsOf(data);
    const { update } = (data ?? {}) as { update?: unknown };
    assert.deepEqual(verdictOf(rows, update), { count, level, text });
  });
}

test("a Mac whose reading failed as a whole has no figure on any row, and no old one", () => {
  const data = { problem: "node ended with 1" };
  const rows = readingsOf(data);
  assert.deepEqual(rows.map(({ name, figure, of, level, share }: { name: string; figure: string; of: string; level: string; share: number }) => [name, figure, of, level, share]),
    ["CPU", "GPU", "MEM", "SWAP", "DISK"].map((name) => [name, "–", "node ended with 1", "problem", 0]));
  assert.deepEqual(verdictOf(rows, undefined), { count: 0, level: "problem", text: "can't tell" });
  assert.equal(lastLineOf(data).text, "");
  assert.deepEqual(specTagsOf(data), []);
});

test("one reading that can't be taken says why, with a dash for its figure, and the others stay", () => {
  const rows = readingsOf(mac({ gpu: { problem: "macOS didn't say how busy the GPU is" } }));
  assert.deepEqual([rows[1]!.figure, rows[1]!.of, rows[1]!.problem, rows[1]!.share], ["–", "macOS didn't say how busy the GPU is", "macOS didn't say how busy the GPU is", 0]);
  assert.deepEqual([rows[0]!.figure, rows[4]!.figure], ["31%", "19%"]);
});

test("the tags are the chip, the cores, the GPU's cores, the memory and the disk, and leave out what isn't known", () => {
  assert.deepEqual(specTagsOf(mac()), ["M5 Max", "18 cores", "32-core GPU", "36 GB", "500 GB"]);
  assert.deepEqual(specTagsOf(mac({ gpu: ok({ use: 0, cores: null }), diskSize: null })), ["M5 Max", "18 cores", "36 GB"]);
  assert.deepEqual(specTagsOf(mac({ gpu: { problem: "no" } })), ["M5 Max", "18 cores", "36 GB", "500 GB"]);
  assert.deepEqual(specTagsOf(null), []);
});

const UPS: [seconds: number, text: string][] = [[30, "0m"], [59 * 60, "59m"], [7 * 3600 + 53 * 60, "7h 53m"], [6 * 86400 + 4 * 3600, "6d 4h"], [23 * 86400, "23d"]];
for (const [seconds, text] of UPS) test(`${seconds} seconds up is ${text}`, () => assert.equal(upFor(seconds), text));

test("the last line says the macOS version and how long it has been up, and which update is ready, in the warning colour", () => {
  assert.deepEqual(lastLineOf(mac()), { text: "macOS 27.2.1 · up 7h 53m", warning: false });
  assert.deepEqual(lastLineOf(mac({ os: ok("27.1"), update: ok("27.2.1"), up: 23 * 86400 })), { text: "macOS 27.1 · 27.2.1 ready · up 23d", warning: true });
  assert.deepEqual(lastLineOf(mac({ os: { problem: "no" }, update: { problem: "no" } })), { text: "macOS unknown · updates couldn't be checked · up 7h 53m", warning: false });
  assert.deepEqual(lastLineOf(null), { text: "", warning: false });
});

const CARD = (status: string, text: string) => ({ status, text });
// Each row is what this Mac is doing: how many cards are working, whether it runs tests, and what the line says.
const ABOUT: [working: number, tests: boolean, text: string][] = [
  [3, false, "3 agents working"],
  [1, false, "1 agent working"],
  [1, true, "1 agent working · running tests"],
  [0, true, "running tests"],
  [0, false, "idle"],
];
for (const [working, tests, text] of ABOUT) test(`this Mac with ${working} working and tests ${tests ? "running" : "not running"} says ${text}`, () => assert.equal(aboutOf(working, tests), text));

// Each row is a card's status and text, and whether its tests run on this Mac, by what its text says. Only a card that works runs any.
const RUNS: [status: string, text: string, runs: boolean][] = [
  ["Working", "build, running the tests", true],
  ["Working", "build, running the tests: 143 so far, 1 failed", true],
  ["Working", "pr, running the tests, as its pull request conflicts with main", true],
  ["Working", "build, running the tests on mini", false],
  ["Working", "build, running the tests on mini: 143 so far", false],
  ["Working", "build", false],
  ["Stuck", "running the tests", false],
  ["Finished", "running the tests", false],
];
for (const [status, text, runs] of RUNS) test(`a card that is ${status} and whose text is "${text}" ${runs ? "runs" : "doesn't run"} its tests here`, () => assert.equal(runningTests([CARD(status, text)]), runs));
