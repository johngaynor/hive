// Starts hive: none
// What the tile Fleet of the layout hive-v3 shows, worked out from the rows of tests.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { barsOf, fleetOf, pickedOf, withReading } from "../../herdr/mods/hive/fleet.js";

const NOW = 1_000_000_000_000;
const MINUTE = 60_000;

const row = (name: string, state: string, more: object = {}) => ({ name, state, text: state, more: null, since: null, ...more });
const WHY = "can't run the tests: it has gone";
const lost = (name: string, more: object = {}) => row(name, "unreachable", { more: WHY, ...more });
const busy = (name: string, more: object = {}) => row(name, "busy", { text: "a-card · build", since: NOW - MINUTE, ...more });
const rented = (price: number, minutes: number | null = 38) => ({ rented: { price, since: minutes === null ? null : NOW - minutes * MINUTE, cost: minutes === null ? null : 0.1 } });
const MAC = row("this Mac", "idle");

/** Each row is a machine, whether it is rented, and what its row says: its state, what it runs, with its shard, its tooltip, how long it is up and its price for an hour. */
const MACHINES: [what: string, machine: ReturnType<typeof row>, isRented: boolean, says: [word: string, runs: string, shard: string, tip: string, up: string, price: string]][] = [
  ["one of yours that runs", busy("mini"), false, ["Running", "a-card · build", "", "a-card · build", "–", "–"]],
  ["one of yours that runs a shard", busy("mini", { shard: "1/3" }), false, ["Running", "a-card · build", "1/3", "a-card · build", "–", "–"]],
  ["one of yours that is idle", row("mini", "idle", { since: NOW - 6 * MINUTE }), false, ["Idle", "idle 6m", "", "idle 6m", "–", "–"]],
  ["one that is idle since an unknown time", row("mini", "idle"), false, ["Idle", "idle", "", "idle", "–", "–"]],
  ["one of yours that is lost", lost("mini"), false, ["Lost", WHY, "", WHY, "–", "–"]],
  ["one of yours that is off", row("mini", "off", { more: "switched off for test runs" }), false, ["Off", "–", "", "switched off for test runs", "–", "–"]],
  ["a rented one that runs a shard", busy("rent-1", { shard: "2/3", ...rented(0.17) }), true, ["Running", "a-card · build", "2/3", "a-card · build", "38m", "$0.17"]],
  ["a rented one that is idle, for over an hour", row("rent-1", "idle", { since: NOW - 30_000, ...rented(0.357, 72) }), true, ["Idle", "idle 30s", "", "idle 30s", "1h 12m", "$0.357"]],
  ["a rented one that is lost", lost("rent-1", rented(0.2, null)), true, ["Lost", WHY, "", WHY, "–", "$0.20"]],
  ["a rented one that is off", row("rent-1", "off", rented(2)), true, ["Off", "–", "", "off", "38m", "$2.00"]],
  ["a rented one that is up since a moment to come, as after the clock was set back", row("rent-1", "idle", rented(0.0125, -5)), true, ["Idle", "idle", "", "idle", "0m", "$0.0125"]],
];
for (const [what, machine, isRented, says] of MACHINES) {
  test(`in Fleet, ${what} has a row that says ${says.filter(Boolean).join(", ")}`, () => {
    const { sections } = fleetOf([MAC, machine], null, NOW);
    assert.deepEqual(sections.map(({ title, note, rows }) => [title, note, rows.length]), isRented ? [["Yours · 1", "no cost", 1], ["Rented · 1", "", 1]] : [["Yours · 2", "no cost", 2]]);
    const { word, runs, shard, tip, up, price, state, full, canGiveBack } = sections.at(-1)!.rows.at(-1)!;
    assert.deepEqual([word, runs, shard, tip, up, price], says);
    assert.equal(canGiveBack, isRented && word === "Idle");
    assert.deepEqual([state, full], [machine.state, machine.name]);
  });
}

const reading = (cpu: number, memory: number, pressure: string | null = null) => ({ cpu, memory, pressure });
const NONE = ["–", 0, "none"];
/** Each row is another machine, what was read of it, and the text, share and level of its CPU and of its memory. */
const LOADS: [what: string, machine: ReturnType<typeof row>, read: ReturnType<typeof reading> | null | undefined, cpu: unknown[], memory: unknown[]][] = [
  ["with 74% and 75%", busy("mini"), reading(74, 75), ["74%", 74, "ok"], ["75%", 75, "warning"]],
  ["with 75% and 90%", row("rent-1", "idle", rented(1)), reading(75, 90), ["75%", 75, "warning"], ["90%", 90, "critical"]],
  ["with 90% and 74%", row("mini", "off"), reading(90, 74), ["90%", 90, "critical"], ["74%", 74, "ok"]],
  ["with 74.6%, which shows as 75%, and 89.4%", busy("mini"), reading(74.6, 89.4), ["75%", 74.6, "warning"], ["89%", 89.4, "warning"]],
  ["with little memory in use, though macOS finds the pressure critical", busy("mini"), reading(5, 20, "critical"), ["5%", 5, "ok"], ["20%", 20, "ok"]],
  ["whose read gave nothing", busy("mini"), null, NONE, NONE],
  ["that wasn't read", busy("mini"), undefined, NONE, NONE],
  ["that is lost since it was read", lost("mini"), reading(50, 60), NONE, NONE],
];
for (const [what, machine, read, cpu, memory] of LOADS) {
  test(`in Fleet, a machine ${what} has the CPU ${cpu[0]}, ${cpu[2]}, and the memory ${memory[0]}, ${memory[2]}`, () => {
    const { sections } = fleetOf([MAC, machine], null, NOW, "all", { here: reading(1, 2), others: read === undefined ? {} : { [machine.name]: read } });
    const says = ({ cpu, memory }: any) => [cpu, memory].map(({ text, share, level }) => [text, share, level]);
    assert.deepEqual(says(sections.at(-1)!.rows.at(-1)), [cpu, memory]);
    assert.deepEqual(says(sections[0]!.rows[0]), [["1%", 1, "ok"], ["2%", 2, "ok"]], "this Mac has its own");
  });
}

test("this Mac keeps its CPU and memory in Fleet while it can't run the tests, since it is still read", () => {
  const [mac] = fleetOf([lost("this Mac")], null, NOW, "all", { here: reading(50, 60), others: {} }).sections[0]!.rows;
  assert.deepEqual([mac!.cpu.text, mac!.memory.text], ["50%", "60%"]);
});

test("the history of a machine has its readings of the last 30 minutes with their times, and none for a read that failed", () => {
  const at = (minutes: number) => NOW + minutes * MINUTE;
  let history: any[] = [];
  for (const [minutes, read] of [[0, reading(1, 2)], [10, reading(3, 4)], [20, null]] as const) history = withReading(history, read, at(minutes));
  const [first, second] = [{ time: at(0), cpu: 1, memory: 2 }, { time: at(10), cpu: 3, memory: 4 }];
  assert.deepEqual(history, [first, second]);
  assert.deepEqual(withReading(history, null, at(30)), [first, second]);
  assert.deepEqual(withReading(history, reading(5, 6), at(30) + 1), [second, { time: at(30) + 1, cpu: 5, memory: 6 }]);
  assert.deepEqual(withReading(history, null, at(41)), [], "also when nothing new comes");
});

test("Fleet counts the machines by their state, one that is off among the machines only, and sums up the prices of the rented ones, also of one that is lost", () => {
  const rows = [busy("this Mac"), busy("mini-1"), row("mini-2", "idle"), lost("mini-3"), row("mini-4", "off"), busy("rent-1", rented(0.17)), lost("rent-2", rented(0.357, null)), row("rent-3", "off", rented(0.17)), row("rent-4", "off", rented(1))];
  assert.deepEqual(fleetOf(rows, null, NOW).counts, { machines: 9, running: 3, idle: 1, trouble: 2, rented: 4, hour: "$1.70" });
});

/** A machine of each state, yours and rented, and some states more than once, so that each filter keeps another number of them. */
const EACH = [
  busy("john-ms-m5m"), busy("mini-1"), row("mini-2", "idle"), lost("mini-3"), row("mini-4", "off"), lost("mini-5"),
  busy("rent-1", rented(0.17)), row("rent-2", "idle", rented(0.17)), lost("rent-3", rented(0.17, null)), row("rent-4", "off", rented(0.17)), lost("rent-5", rented(0.17, null)),
];
/** Each row is a filter, how many machines it keeps, and the title and the names of each section that it leaves. */
const FILTERED: [filter: string, count: number, sections: [title: string, ...names: string[]][]][] = [
  ["all", 11, [["Yours · 6", "john-ms-m5m", "mini-1", "mini-2", "mini-3", "mini-4", "mini-5"], ["Rented · 5", "rent-1", "rent-2", "rent-3", "rent-4", "rent-5"]]],
  ["running", 3, [["Yours · 2", "john-ms-m5m", "mini-1"], ["Rented · 1", "rent-1"]]],
  ["idle", 2, [["Yours · 1", "mini-2"], ["Rented · 1", "rent-2"]]],
  ["trouble", 4, [["Yours · 2", "mini-3", "mini-5"], ["Rented · 2", "rent-3", "rent-5"]]],
  ["yours", 6, [["Yours · 6", "john-ms-m5m", "mini-1", "mini-2", "mini-3", "mini-4", "mini-5"]]],
  ["rented", 5, [["Rented · 5", "rent-1", "rent-2", "rent-3", "rent-4", "rent-5"]]],
];
for (const [filter, count, expected] of FILTERED) {
  test(`Fleet's filter ${filter} keeps ${count} machines, and leaves the counts as they are`, () => {
    const { counts, filters, sections } = fleetOf(EACH, "john-ms-m5m", NOW, filter);
    assert.deepEqual(sections.map(({ title, rows }) => [title, ...rows.map(({ name }) => name)]), expected);
    assert.deepEqual(filters, Object.fromEntries(FILTERED.map(([filter, count]) => [filter, count])));
    assert.deepEqual(counts, { machines: 11, running: 3, idle: 2, trouble: 4, rented: 5, hour: "$0.85" });
  });
}

test("a machine has its own CPU and memory in Fleet also under a filter that leaves out this Mac", () => {
  const readings = { here: reading(1, 2), others: { "mini-2": reading(3, 4), "rent-2": reading(5, 6) } };
  const { sections } = fleetOf(EACH, "john-ms-m5m", NOW, "idle", readings);
  assert.deepEqual(sections.map(({ rows }) => rows.map(({ name, cpu, memory }) => [name, cpu.text, memory.text])), [[["mini-2", "3%", "4%"]], [["rent-2", "5%", "6%"]]]);
});

test("Fleet has no section under any filter and counts nothing with no machine at all", () => {
  for (const [filter] of FILTERED) {
    assert.deepEqual(fleetOf([], null, NOW, filter), {
      counts: { machines: 0, running: 0, idle: 0, trouble: 0, rented: 0, hour: "$0.00" },
      filters: { all: 0, running: 0, idle: 0, trouble: 0, yours: 0, rented: 0 },
      sections: [],
    }, filter);
  }
});

const tests = (ended: number, all: number | null) => ({ tests: { ended, failed: 0, all } });
const up = (cost: number) => ({ rented: { price: 0.17, since: NOW - 52 * MINUTE, cost } });
/** Each row is a machine, and what the pane says of it once it is picked: the word for its state, its lines, and the button that gives it back, when it has one. */
const PICKED: [what: string, machine: ReturnType<typeof row>, word: string, lines: [label: string, text: string][], back?: string][] = [
  ["one of yours that runs", busy("mini", tests(41, 96)), "Running", [["Running", "a-card · build · 41 of 96 tests"], ["Kind", "yours"]]],
  ["one whose run has just begun", busy("mini", tests(0, 96)), "Running", [["Running", "a-card · build · 0 of 96 tests"], ["Kind", "yours"]]],
  ["one whose run has a number of tests that isn't known", busy("mini", tests(87, null)), "Running", [["Running", "a-card · build · 87 tests so far"], ["Kind", "yours"]]],
  ["one whose run has ended one test of a number that isn't known", busy("mini", tests(1, null)), "Running", [["Running", "a-card · build · 1 test so far"], ["Kind", "yours"]]],
  ["one whose run has ended none of a number that isn't known", busy("mini", tests(0, null)), "Running", [["Running", "a-card · build"], ["Kind", "yours"]]],
  ["one whose run has no count", busy("mini", { tests: null }), "Running", [["Running", "a-card · build"], ["Kind", "yours"]]],
  ["one of yours that is idle", row("mini", "idle", { tests: null }), "Idle", [["Kind", "yours"]]],
  ["one of yours that is lost with a run", lost("mini", tests(41, 96)), "Lost", [["Kind", "yours"]]],
  ["one of yours that is off", row("mini", "off", { tests: null }), "Off", [["Kind", "yours"]]],
  ["a rented one that runs", busy("rent-1", { ...tests(41, 96), ...up(0.15) }), "Running", [["Running", "a-card · build · 41 of 96 tests"], ["Kind", "rented"], ["Up", "52m · $0.15 so far at $0.17 an hour"]], "Give back when done"],
  ["a rented one that is idle", row("rent-1", "idle", up(0.15)), "Idle", [["Kind", "rented"], ["Up", "52m · $0.15 so far at $0.17 an hour"]], "Give back"],
  ["a rented one that is off", row("rent-1", "off", up(0.15)), "Off", [["Kind", "rented"], ["Up", "52m · $0.15 so far at $0.17 an hour"]]],
  ["a rented one that is lost", lost("rent-1", rented(0.17, null)), "Lost", [["Kind", "rented"], ["Up", "$0.17 an hour"]]],
  ["a rented one that is connected but can't run the tests", lost("rent-1", up(0.1)), "Lost", [["Kind", "rented"], ["Up", "52m · $0.10 so far at $0.17 an hour"]]],
];
for (const [what, machine, word, lines, back = null] of PICKED) {
  test(`picked in Fleet, ${what} has the lines ${lines.map((line) => line.join(" ")).join(", ")}, and ${back === null ? "no button" : `the button ${back}`}`, () => {
    const full = `you@john-${machine.name}`;
    const { cpu, memory, high, bars, ...its } = pickedOf([row("john-ms", "idle"), { ...machine, name: full }], full, "john-ms", NOW)!;
    assert.deepEqual(its, { name: machine.name, full, state: machine.state, word, isRented: "rented" in machine, lines, back });
    assert.deepEqual([cpu.text, memory.text, high, bars], ["–", "–", [], Array(15).fill(null)], "nothing was read");
  });
}

/** A machine whose short name is another one, since its readings go by its full name. */
const MINI = "you@john-mini";
/** Each row is the machine that is picked, what was read of it, and what the head of the pane says is high, with its level. */
const HIGH: [what: string, machine: ReturnType<typeof row>, read: ReturnType<typeof reading> | null, high: [text: string, level: string][]][] = [
  ["with both at 74%", busy(MINI), reading(74, 74), []],
  ["with the CPU at 75%", busy(MINI), reading(75, 74), [["CPU high", "warning"]]],
  ["with the CPU at 90%", busy(MINI), reading(90, 74), [["CPU high", "critical"]]],
  ["with the memory at 75%", busy(MINI), reading(74, 75), [["memory high", "warning"]]],
  ["with the memory at 90%", busy(MINI), reading(74, 90), [["memory high", "critical"]]],
  ["with both high", busy(MINI), reading(95, 83), [["CPU high", "critical"], ["memory high", "warning"]]],
  ["with no reading", busy(MINI), null, []],
  ["that is lost since it was read", lost(MINI), reading(95, 95), []],
  ["that is this Mac", MAC, reading(75, 74), [["CPU high", "warning"]]],
];
for (const [what, machine, read, high] of HIGH) {
  test(`picked in Fleet, a machine ${what} has ${high.map(([text, level]) => `${text}, ${level},`).join(" and ") || "nothing high"} in its head, the figures of its row, and its own bars`, () => {
    const isMac = machine === MAC;
    const other = reading(1, 2);
    const readings = isMac ? { here: read, others: { [MINI]: other } } : { here: other, others: { [MINI]: read } };
    const [its, theirs] = [[{ time: NOW, cpu: 50, memory: 60 }], [{ time: NOW, cpu: 1, memory: 2 }]];
    const rows = isMac ? [MAC, busy(MINI)] : [MAC, machine];
    const picked = pickedOf(rows, machine.name, null, NOW, readings, isMac ? { here: its, others: { [MINI]: theirs } } : { here: theirs, others: { [MINI]: its } })!;
    assert.deepEqual(picked.high.map(({ text, level }) => [text, level]), high);
    const inList = fleetOf(rows, null, NOW, "all", readings).sections[0]!.rows.find(({ full }) => full === machine.name)!;
    assert.deepEqual([picked.cpu, picked.memory], [inList.cpu, inList.memory]);
    assert.deepEqual(picked.bars.at(-1), { cpu: 50, memory: 60 }, "also when it can't be read now");
  });
}

/** Each row is the readings of a machine, each as how long ago in ms and its CPU, with a memory of 1 more, and the bars that there are, each as its place, from 0 for the oldest, and its CPU. */
const BARS: [what: string, readings: [ago: number, cpu: number][], bars: [place: number, cpu: number][]][] = [
  ["with no readings", [], []],
  ["with some readings in 2 minutes, their mean", [[90_000, 10], [60_000, 20], [5000, 60]], [[14, 30]]],
  ["with means of 74.33 and 74.67, those rounded down and up", [[130_000, 74], [125_000, 74], [121_000, 75], [10_000, 74], [5000, 75], [0, 75]], [[13, 74], [14, 75]]],
  ["with a gap, an empty place", [[7 * MINUTE, 40], [MINUTE, 50]], [[11, 40], [14, 50]]],
  ["with readings at the edges of 2 minutes, each in its own", [[2 * MINUTE, 30], [2 * MINUTE - 1, 50], [0, 70]], [[13, 30], [14, 60]]],
  ["with readings from 30 minutes ago and before, none for those", [[45 * MINUTE, 80], [30 * MINUTE, 90], [30 * MINUTE - 1, 20]], [[0, 20]]],
  ["with a reading from a moment to come, as after the clock was set back, none for that", [[-1, 80]], []],
];
for (const [what, readings, bars] of BARS) {
  test(`Fleet has 15 places for the last 30 minutes of a machine, and ${what}`, () => {
    const places = Array(15).fill(null);
    for (const [place, cpu] of bars) places[place] = { cpu, memory: cpu + 1 };
    assert.deepEqual(barsOf(readings.map(([ago, cpu]) => ({ time: NOW - ago, cpu, memory: cpu + 1 })), NOW), places);
  });
}

test("Fleet has no picked machine with none picked, and once the one that was is gone", () => {
  for (const picked of [null, "mini"]) assert.equal(pickedOf([MAC], picked, null, NOW), null);
});

/** Each row is the name that the user gave this Mac, or null for none, and the names in the two sections. */
const NAMES: [own: string | null, yours: string[], rented: string[]][] = [
  [null, ["Mac", "studio", "john-mini-10", "john-mini-2"], ["rent-2", "rent-11", "rent-100"]],
  ["john-ms-m5m", ["john-ms-m5m", "studio", "mini-10", "mini-2"],["rent-2", "rent-11", "rent-100"]],
];
for (const [own, yours, theirs] of NAMES) {
  test(`Fleet has this Mac first, as ${yours[0]}, then your others in the order they come in, and the rented ones by their number, each by its short name`, () => {
    const others = ["studio", "you@john-mini-10", "john-mini-2"].map((name) => row(name, "idle"));
    const rent = ["b@rent-100", "z@rent-11", "rent-2"].map((name) => row(name, "idle", rented(1)));
    const { sections } = fleetOf([row(own ?? "this Mac", "idle"), ...rent, ...others], own, NOW);
    assert.deepEqual(sections.map(({ rows }) => rows.map(({ name }) => name)), [yours, theirs]);
  });
}
