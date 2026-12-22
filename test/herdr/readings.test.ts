import assert from "node:assert/strict";
import { test } from "node:test";
import { aboutOf, keepRead, lastLineOf, machineCards, otherMac, readingsOf, runningTests, specTagsOf, sumOf, thisMac, upFor, verdictOf } from "../../herdr/mods/hive/readings.js";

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
const RUNS: [status: string, text: string, runs: boolean, name?: string][] = [
  ["Working", "build, running the tests", true],
  ["Working", "build, running the tests: 143 so far, 1 failed", true],
  ["Working", "pr, running the tests, as its pull request conflicts with main", true],
  ["Working", "build, running the tests on this Mac: 143 so far", true],
  ["Working", "build, running the tests on mini", false],
  ["Working", "build, running the tests on mini: 143 so far", false],
  ["Working", "build", false],
  ["Stuck", "running the tests", false],
  ["Finished", "running the tests", false],
  ["Working", "build, running the tests", true, "mini-1"],
  ["Working", "build, running the tests on mini-1", true, "mini-1"],
  ["Working", "build, running the tests on mini-1: 143 so far", true, "mini-1"],
  ["Working", "pr, running the tests on mini-1, as its pull request conflicts with main: 143 so far", true, "mini-1"],
  ["Working", "build, running the tests on this Mac: 143 so far", true, "mini-1"], // It began before this computer had the name.
  ["Working", "build, running the tests on mini-10", false, "mini-1"],
  ["Working", "build, running the tests on mini-1.local: 143 so far", false, "mini-1"],
  ["Working", "build, running the tests on mini:1", false, "mini"],
  ["Working", "build, running the tests on m+1.local: 143 so far", true, "m+1.local"],
  ["Working", "build, running the tests on mm1-local", false, "m+1.local"],
  ["Finished", "running the tests on mini-1", false, "mini-1"],
  // A subagent can have any description.
  ["Working", "review, 1 subagent: running the tests", false],
  ["Working", "review, 2 subagents: Read for defects, running the tests", false],
  ["Working", "build, running the tests on mini-1 · 2 subagents", true, "mini-1"],
];
for (const [status, text, runs, name] of RUNS) test(`a card that is ${status} and whose text is "${text}" ${runs ? "runs" : "doesn't run"} its tests here, on ${name ?? "a computer with no name"}`, () => assert.equal(runningTests([CARD(status, text)], name), runs));

const NOON = new Date(2026, 0, 5, 12, 13).getTime();
const MINUTE = 60_000;
/** What is kept of a machine that was read with nothing wrong at 11:51, and couldn't be reached from then on. */
const lost = (last: object = mac()) => keepRead(keepRead(undefined, last, NOON - 22 * MINUTE), { unreachable: "Operation timed out" }, NOON - 22 * MINUTE);
const idle = { state: "idle", text: "idle", more: null, since: NOON - 9 * MINUTE };

// Each row is the dispatcher's other machines, and the names on the cards.
const NAMED: [what: string, names: string[], cards: string[]][] = [
  ["no other machine", [], ["This Mac"]],
  ["three others, one of them read and with a user in front", ["mini-2", "you@mini-1", "studio.local"], ["This Mac", "mini-2", "mini-1", "studio.local"]],
];
for (const [what, names, cards] of NAMED) {
  test(`with ${what}, there is a card for this Mac, and then one for each other in order`, () => {
    const kept = { "you@mini-1": keepRead(undefined, mac({ cpu: ok(80) }), NOON), gone: keepRead(undefined, mac(), NOON) };
    const others = names.map((name) => ({ name, ...idle, ...(name === "you@mini-1" ? { state: "busy", text: "a-card · build" } : {}) }));
    const drawn = machineCards(thisMac(mac(), 3, false), others, kept, NOON);
    assert.deepEqual(drawn.map(({ name }: { name: string }) => name), cards);
    assert.deepEqual(drawn.map(({ full }: { full: string }) => full), ["This Mac", ...names]);
    const [, second, read] = drawn;
    if (read !== undefined) assert.deepEqual([second!.verdict.text, read.verdict.text, read.about, read.state], ["reading…", "1 to watch", "a-card · build · 9m", "busy"]);
  });
}

// Each row is what the Tests section knows of a machine that was read, and what the line under its name says, with the light.
const DOES: [what: string, stand: object, about: string, state: string][] = [
  ["runs a card's tests", { state: "busy", text: "a-card · build", more: "a-card · build, in /code/a-card", since: NOON - 4 * MINUTE }, "a-card · build · 4m", "busy"],
  ["is idle", idle, "idle · 9m", "idle"],
  ["is idle since no one knows when", { ...idle, since: null }, "idle", "idle"],
  ["is switched off", { state: "off", text: "off", more: "switched off for test runs", since: NOON - 9 * MINUTE, isOff: true }, "off · 9m", "off"],
];
for (const [what, stand, about, state] of DOES) {
  test(`a machine that was read and ${what} says ${about}, with its own verdict`, () => {
    const card = otherMac({ name: "mini", ...stand }, keepRead(undefined, mac({ cpu: ok(80) }), NOON), NOON);
    assert.deepEqual([card.about, card.state, card.verdict], [about, state, { count: 1, level: "warning", text: "1 to watch" }]);
  });
}

const gone = { name: "mini", state: "unreachable", text: "unreachable", more: "can't run the tests: the connection to its worker broke", since: NOON - 2 * MINUTE };
const runs = { name: "mini", state: "busy", text: "a-card · build", more: "a-card · build, in /code/a-card", since: NOON - 4 * MINUTE };
const off = { name: "mini", state: "off", text: "off", more: "switched off for test runs", since: NOON - 9 * MINUTE, isOff: true };

// Each row is what is kept of a machine that has gone, and that SSH can't read, with the figures, what they are out of, the tags and the last line that stay.
const LOST: [what: string, kept: object, figures: string[], of: string[], tags: number, last: string][] = [
  ["was read before, with a disk past its limit and an update", lost(mac({ disk: ok({ total: 494e9, free: 44e9 }), update: ok("27.3") })),
    ["–", "–", "25.8 GB", "0 GB", "91%"], ["on 18 cores", "on 32 GPU cores", "of 36 GB", "", "44 GB free of 494"], 5, "macOS 27.2.1, as of 11:51"],
  ["was read before, but for its memory", lost(mac({ mem: { problem: "no" } })), ["–", "–", "–", "0 GB", "19%"], ["on 18 cores", "on 32 GPU cores", "", "", "391 GB free of 483"], 5, "macOS 27.2.1, as of 11:51"],
  ["was never reached", keepRead(undefined, { unreachable: "Operation timed out" }, NOON - 22 * MINUTE), ["–", "–", "–", "–", "–"], ["", "", "", "", ""], 0, ""],
];
for (const [what, kept, figures, of, tags, last] of LOST) {
  test(`a machine that can't be reached and ${what} says so, and only its last readings stay, greyed`, () => {
    const card = otherMac(gone, kept, NOON);
    assert.deepEqual([card.about, card.state, card.tip, card.verdict], ["unreachable · 2m", "unreachable", `${gone.more}. SSH can't read it: Operation timed out`, { count: 1, level: "critical", text: "unreachable" }]);
    assert.deepEqual(card.rows.map(({ figure }: { figure: string }) => figure), figures);
    assert.deepEqual(card.rows.map((row: { of: string }) => row.of), of);
    assert.deepEqual([...new Set(card.rows.map(({ level }: { level: string }) => level))], ["stale"]);
    assert.deepEqual(card.rows.slice(0, 2).map(({ share }: { share: number }) => share), [0, 0]);
    assert.deepEqual([card.tags.length, card.last], [tags, { text: last, warning: false }]);
  });
}

const FULL = { count: 1, level: "warning", text: "1 to watch" };
const DOWN = { count: 1, level: "critical", text: "unreachable" };
// Each row is what the dispatcher has of a machine, what is kept of what SSH read there, and what its card says: the light, the line, more on that, the verdict and the figure for its memory.
const WORKERS: [what: string, stand: object, kept: object, says: unknown[]][] = [
  ["runs tests and can be read", runs, keepRead(undefined, mac({ cpu: ok(80) }), NOON), ["busy", "a-card · build · 4m", runs.more, FULL, "25.8 GB"]],
  ["runs tests and SSH can't read", runs, lost(), ["busy", "a-card · build · 4m", `${runs.more}. SSH can't read it: Operation timed out`, { count: 0, level: "problem", text: "can't tell" }, "25.8 GB"]],
  ["has gone, also for SSH", gone, lost(), ["unreachable", "unreachable · 2m", `${gone.more}. SSH can't read it: Operation timed out`, DOWN, "25.8 GB"]],
  ["has gone, though SSH can read it", gone, keepRead(undefined, mac({ cpu: ok(80) }), NOON), ["unreachable", "unreachable · 2m", gone.more, DOWN, "25.8 GB"]],
  ["is switched off and can be read", off, keepRead(undefined, mac({ cpu: ok(80) }), NOON), ["off", "off · 9m", off.more, FULL, "25.8 GB"]],
];
for (const [what, stand, kept, says] of WORKERS) {
  test(`with a dispatcher, the card of a machine that ${what} says so`, () => {
    const card = otherMac(stand, kept, NOON);
    assert.deepEqual([card.state, card.about, card.tip, card.verdict, card.rows[2]!.figure], says);
  });
}

test("with a dispatcher, this Mac's card says when its own worker can't run tests, with its readings as ever", () => {
  const card = thisMac(mac(), 3, false, gone, NOON);
  assert.deepEqual([card.state, card.about, card.tip, card.verdict, card.rows[0]!.figure], ["unreachable", "unreachable · 2m", gone.more, DOWN, thisMac(mac(), 3, false).rows[0]!.figure]);
  assert.equal(thisMac(mac(), 3, true, runs, NOON).about, "3 agents working · running tests");
});

test("with a dispatcher, this Mac's card says off when it is switched off and runs nothing, with its readings as ever and no unreachable verdict, and a run that it has still shows", () => {
  const card = thisMac(mac(), 0, false, { ...off, name: "this Mac" }, NOON);
  const on = thisMac(mac(), 0, false);
  assert.deepEqual([card.state, card.about, card.verdict, card.rows[0]!.figure, card.isOff], ["idle", "off · 9m", on.verdict, on.rows[0]!.figure, true]);
  assert.equal(thisMac(mac(), 3, false, { ...off, name: "this Mac" }, NOON).about, "3 agents working");
  const busy = thisMac(mac(), 0, true, { ...runs, isOff: true }, NOON);
  assert.deepEqual([busy.about, busy.isOff], ["running tests", true]);
  assert.equal(thisMac(mac(), 0, false, { ...idle, name: "this Mac" }, NOON).isOff, undefined, "with no dispatcher there is no switch");
});

/** Each row is how this computer stands in the Tests section, the name it was given, and the name on its card, with that in full. */
const MINE: [what: string, stand: object | undefined, given: string | null, name: string, full: string][] = [
  ["is idle", idle, "john-ms-m5m", "john-ms-m5m", "john-ms-m5m"],
  ["has no row", undefined, "you@john-ms-m5m", "john-ms-m5m", "you@john-ms-m5m"],
  ["can't run tests", gone, "you@john-ms-m5m", "john-ms-m5m", "you@john-ms-m5m"],
  ["can't run tests", gone, null, "This Mac", "This Mac"],
];
for (const [what, stand, given, name, full] of MINE) {
  test(`the card of this computer, which ${what} and has ${given === null ? "no name" : `the name ${given}`}, is called ${name}`, () => {
    const card = thisMac(mac(), 0, false, stand, NOON, given);
    assert.deepEqual([card.name, card.full], [name, full]);
  });
}

test("a machine that SSH can't read keeps why, and its last readings are those before any that failed as a whole", () => {
  let kept = keepRead(undefined, mac(), 1);
  kept = keepRead(kept, { problem: "node ended with 1" }, 2);
  assert.deepEqual([verdictOf(readingsOf(kept.data), undefined).text, kept.lost], ["can't tell", null]);
  for (const now of [3, 4]) kept = keepRead(kept, { unreachable: "off" }, now);
  assert.deepEqual([kept.lost, kept.last], ["off", { data: mac(), at: 1 }]);
  kept = keepRead(kept, mac({ cpu: ok(1) }), 5);
  assert.deepEqual([kept.lost, kept.last!.at], [null, 5]);
});

const FINE = { count: 0, level: "ok" };
// Each row is how the cards stand, and the count that the tab says, with its level, which is its colour.
const SUMS: [what: string, verdicts: { count: number; level: string }[], sum: object][] = [
  ["nothing to do on any", [FINE, FINE, { count: 0, level: "problem" }, { count: 0, level: "pending" }], FINE],
  ["some to watch on two", [{ count: 1, level: "warning" }, FINE, { count: 2, level: "warning" }], { count: 3, level: "warning" }],
  ["one to do, and more to watch", [{ count: 1, level: "warning" }, { count: 2, level: "critical" }], { count: 3, level: "critical" }],
  ["one that can't be reached", [FINE, otherMac(gone, lost(), NOON).verdict], { count: 1, level: "critical" }],
];
for (const [what, verdicts, sum] of SUMS) test(`the tab's count is the sum over the cards, with ${what}`, () => assert.deepEqual(sumOf(verdicts), sum));

test("a machine whose facts couldn't be read leaves them out", () => {
  const data = mac({ chip: null, cores: null, memory: null, up: null });
  assert.deepEqual(specTagsOf(data), ["32-core GPU", "500 GB"]);
  assert.equal(readingsOf(data)[0]!.of, "");
  assert.equal(lastLineOf(data).text, "macOS 27.2.1");
});
