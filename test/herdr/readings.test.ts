import assert from "node:assert/strict";
import { test } from "node:test";
import { otherMac, readingsOf, upFor, verdictOf } from "../../herdr/mods/hive/readings.js";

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

test("a Mac has five readings, each with a figure, what it is out of, and how much of that is in use", () => {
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

test("swap is never past a limit, and says that it has none, as the others don't", () => {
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
});

test("one reading that can't be taken says why, with a dash for its figure, and the others stay", () => {
  const rows = readingsOf(mac({ gpu: { problem: "macOS didn't say how busy the GPU is" } }));
  assert.deepEqual([rows[1]!.figure, rows[1]!.of, rows[1]!.problem, rows[1]!.share], ["–", "macOS didn't say how busy the GPU is", "macOS didn't say how busy the GPU is", 0]);
  assert.deepEqual([rows[0]!.figure, rows[4]!.figure], ["31%", "19%"]);
});

test("a machine whose facts couldn't be read leaves them out", () => {
  assert.equal(readingsOf(mac({ chip: null, cores: null, memory: null, up: null }))[0]!.of, "");
});

const UPS: [seconds: number, text: string][] = [[30, "0m"], [59 * 60, "59m"], [7 * 3600 + 53 * 60, "7h 53m"], [6 * 86400 + 4 * 3600, "6d 4h"], [23 * 86400, "23d"]];
for (const [seconds, text] of UPS) test(`${seconds} seconds up is ${text}`, () => assert.equal(upFor(seconds), text));

const NOON = new Date(2026, 0, 5, 12, 13).getTime();
const MINUTE = 60_000;
const idle = { state: "idle", text: "idle", more: null, since: NOON - 9 * MINUTE };

// Each row is how the dispatcher has a machine, and what is said of it: the line of what it does, and more on that. Its light is by its state.
const DOES: [what: string, stand: { state: string; text: string; more: string | null; since: number | null }, about: string, tip: string][] = [
  ["runs a card's tests", { state: "busy", text: "a-card · build", more: "a-card · build, in /code/a-card", since: NOON - 4 * MINUTE }, "a-card · build · 4m", "a-card · build, in /code/a-card"],
  ["is idle", idle, "idle · 9m", "idle · 9m"],
  ["is idle since no one knows when", { ...idle, since: null }, "idle", "idle"],
  ["is switched off", { state: "off", text: "off", more: "switched off for test runs", since: NOON - 9 * MINUTE }, "off · 9m", "switched off for test runs"],
  ["can't be reached", { state: "unreachable", text: "unreachable", more: "can't run the tests: the connection to its worker broke", since: NOON - 2 * MINUTE }, "unreachable · 2m", "can't run the tests: the connection to its worker broke"],
];
for (const [what, stand, about, tip] of DOES) {
  test(`a machine that ${what} says ${about}, with its name without the user in front, and more on it`, () => {
    assert.deepEqual(otherMac({ name: "you@mini", ...stand }, NOON), { name: "mini", full: "you@mini", state: stand.state, about, tip });
  });
}
