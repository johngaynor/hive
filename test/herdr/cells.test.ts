import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { age, cellsOf, headingOf, heightOf, keepReadings, levelOf, memoryLevel, pageOf } from "../../herdr/mods/hive/cells.js";

const NOW = 1_000_000_000_000;
const MINUTE = 60_000;

const reading = (cpu: number, memory = 40, pressure: string | null = null) => ({ cpu, memory, pressure });
const gauge = (history: ReturnType<typeof reading>[], now: ReturnType<typeof reading> | null = history.at(-1) ?? null) => ({ history, now });
const row = (name: string, state: string, more: object = {}) => ({ name, state, text: state === "busy" ? "running tests" : state, since: null, ...more });

/** Each row is a share in use, and how high a figure or a bar with it is. */
const LEVELS: [percent: number, level: string][] = [
  [0, "normal"],
  [74, "normal"],
  [74.9, "normal"],
  [75, "warning"],
  [89, "warning"],
  [90, "critical"],
  [100, "critical"],
];

for (const [percent, level] of LEVELS) {
  test(`${percent}% of the processors is ${level}`, () => assert.equal(levelOf(percent), level));
}

/** Each row is a memory reading, and how high it is: a Mac says so itself, and another machine has only its share in use. */
const MEMORY: [what: string, memory: number, pressure: string | null, level: string][] = [
  ["a Mac that is well, with much in use", 95, "normal", "normal"],
  ["a Mac that runs short", 20, "warning", "warning"],
  ["a Mac that runs very short", 20, "critical", "critical"],
  ["another machine with 74% in use", 74, null, "normal"],
  ["another machine with 75% in use", 75, null, "warning"],
  ["another machine with 89% in use", 89, null, "warning"],
  ["another machine with 90% in use", 90, null, "critical"],
];

for (const [what, memory, pressure, level] of MEMORY) {
  test(`the memory of ${what} is ${level}`, () => assert.equal(memoryLevel({ memory, pressure } as Parameters<typeof memoryLevel>[0]), level));
}

/** Each row is how many machines are named, the cells they make, and how high the section is with the sidebar 320 wide, as the layout has it for one row. From five on, there are pages of four, and it is two rows high on each. */
const GRID: [count: number, cells: number, height: number][] = [
  [0, 1, 182],
  [1, 1, 182],
  [2, 2, 182],
  [3, 3, 329],
  [4, 4, 329],
  [5, 5, 329],
  [9, 9, 329],
];

for (const [count, cells, height] of GRID) {
  test(`${count} machines named make ${cells} cells, this Mac first, in a section ${height}px high`, () => {
    const rows = Array.from({ length: count }, (_, i) => row(i === 0 ? "this Mac" : `mini-${i}`, "idle"));
    const made = cellsOf(rows, {}, 0, null, NOW);
    assert.deepEqual(made.map(({ name }) => name), count === 0 ? ["this Mac"] : rows.map(({ name }) => name));
    assert.equal(heightOf(made.length, 320, false), height);
    assert.equal(made.length, cells);
  });
}

/** Each row is how many cells there are, the page asked for, and the page shown, how many pages there are, and the names of the cells on it. A page past the last shows the last. */
const PAGES: [count: number, asked: number, page: number, pages: number, names: string[]][] = [
  [1, 0, 0, 1, ["this Mac"]],
  [4, 0, 0, 1, ["this Mac", "mini-1", "mini-2", "mini-3"]],
  [4, 1, 0, 1, ["this Mac", "mini-1", "mini-2", "mini-3"]],
  [5, 0, 0, 2, ["this Mac", "mini-1", "mini-2", "mini-3"]],
  [5, 1, 1, 2, ["mini-4"]],
  [9, 2, 2, 3, ["mini-8"]],
  [6, 2, 1, 2, ["mini-4", "mini-5"]],
];

for (const [count, asked, page, pages, names] of PAGES) {
  test(`of ${count} cells, page ${asked + 1} asked for shows page ${page + 1} of ${pages}, with ${names.join(", ")}`, () => {
    const cells = cellsOf(Array.from({ length: count }, (_, i) => row(i === 0 ? "this Mac" : `mini-${i}`, "idle")), {}, 0, null, NOW);
    const shown = pageOf(cells, asked);
    assert.deepEqual([shown.page, shown.pages, shown.cells.map(({ name }) => name)], [page, pages, names]);
  });
}

test("with no machines named, the one cell has the name that this computer was given, with its readings and agents", () => {
  const made = cellsOf([], { "john-ms-m5m": gauge([reading(7)]), "this Mac": gauge([reading(99)]) }, 2, null, NOW, "john-ms-m5m");
  assert.deepEqual(made.map(({ name, cpu, tip }) => [name, cpu, tip]), [["john-ms-m5m", "7%", "2 agents"]]);
});

test("the section is as high as the layout has it for one row, and has no height while its width isn't known", () => {
  const find = (block: { id: string; children?: unknown[]; size?: { px: number } }, id: string): typeof block | undefined =>
    block.id === id ? block : block.children?.map((child) => find(child as typeof block, id)).find(Boolean);
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive.json"), "utf8")) as { id: string };
  assert.equal(find(layout, "hive-load")?.size?.px, heightOf(1, 320, false));
  assert.equal(heightOf(1, Infinity, false), null);
});

test("in the narrow form, each machine has a row of its own", () => {
  assert.deepEqual([1, 4].map((count) => heightOf(count, 44, true)), [44, 128]);
});

for (const [what, state] of [["", "idle"], [", also while it is switched off for test runs", "off"]]) {
  test(`a cell has the readings of its machine, with the newest of the chart last, and its share of memory${what}`, () => {
    const history = [reading(10, 30), reading(55, 45), reading(92, 60)];
    const [cell] = cellsOf([row("this Mac", state!)], { "this Mac": gauge(history) }, 0, null, NOW);
    assert.deepEqual(
      [cell!.cpu, cell!.cpuLevel, cell!.memory, cell!.memoryShare, cell!.memoryLevel, cell!.bars, cell!.unreachable, cell!.light],
      ["92%", "critical", "60%", 60, "normal", [{ percent: 10, level: "normal" }, { percent: 55, level: "normal" }, { percent: 92, level: "critical" }], false, "idle"],
    );
  });
}

test("a machine that is reachable but gave no reading has dashes, and keeps its chart", () => {
  const [cell] = cellsOf([row("mini", "idle")], { mini: gauge([reading(10), reading(80)], null) }, 0, null, NOW);
  assert.deepEqual([cell!.cpu, cell!.memory, cell!.memoryLevel, cell!.bars.map(({ percent }) => percent), cell!.unreachable], ["–", "–", "off", [10, 80], false]);
});

test("a machine that can't be reached keeps its last readings, greyed, with a dash for its processors", () => {
  const [cell] = cellsOf([row("mini", "unreachable")], { mini: gauge([reading(10, 30), reading(95, 88)], null) }, 0, null, NOW);
  assert.deepEqual(
    [cell!.cpu, cell!.cpuLevel, cell!.memory, cell!.memoryLevel, cell!.bars, cell!.light, cell!.unreachable],
    ["–", "off", "88%", "off", [{ percent: 10, level: "off" }, { percent: 95, level: "off" }], "unreachable", true],
  );
});

test("the heading says how many machines can't be reached, and nothing when all answer", () => {
  const says = (...states: string[]) => headingOf(cellsOf(states.map((state, i) => row(i === 0 ? "this Mac" : `mini-${i}`, state)), {}, 0, null, NOW));
  assert.deepEqual([says("idle", "busy"), says("idle", "unreachable"), says("idle", "unreachable", "unreachable", "idle"), says("off", "off", "unreachable")], ["", "1 unreachable", "2 unreachable", "1 unreachable"]);
});

/** Each row is how a machine stands, how many agents work on it, and what hovering it says and how its light is. Only this Mac's cell, the first, has agents. */
const TIPS: [what: string, machine: object, agents: number, tip: string, light: string][] = [
  ["runs the tests of a card from an issue", row("this Mac", "busy", { id: "LAB-718", text: "add-a-json-flag · build", since: NOW - 4 * MINUTE }), 0, "LAB-718 · 4m", "busy"],
  ["runs the tests of a card with no ID, which the Tests section names", row("this Mac", "busy", { text: "add-a-json-flag · build", since: NOW - 4 * MINUTE }), 0, "add-a-json-flag · build · 4m", "busy"],
  ["runs tests of a checkout that isn't known", row("this Mac", "busy", { text: "running tests", since: NOW - 30_000 }), 0, "running tests · 30s", "busy"],
  ["runs tests, and agents work on it too", row("this Mac", "busy", { id: "LAB-718", since: NOW - 4 * MINUTE }), 3, "LAB-718 · 4m", "busy"],
  ["is idle since a while", row("this Mac", "idle", { since: NOW - 9 * MINUTE }), 0, "idle · 9m", "idle"],
  ["is idle and no one knows since when", row("this Mac", "idle"), 0, "idle", "idle"],
  ["is idle while 3 agents work on it", row("this Mac", "idle", { since: NOW - 9 * MINUTE }), 3, "3 agents", "busy"],
  ["is idle while 1 agent works on it", row("this Mac", "idle"), 1, "1 agent", "busy"],
  ["is switched off for test runs", row("this Mac", "off", { since: NOW - 9 * MINUTE }), 0, "off · 9m", "idle"],
  ["is switched off and runs a run that it had", row("this Mac", "busy", { id: "LAB-718", since: NOW - 4 * MINUTE, isOff: true }), 0, "LAB-718 · 4m", "busy"],
  ["can't run tests, as its dispatcher has it", row("this Mac", "unreachable", { more: "can't run the tests: just isn't installed", since: NOW - 4 * MINUTE }), 3, "unreachable · 4m. can't run the tests: just isn't installed", "unreachable"],
];

for (const [what, machine, agents, tip, light] of TIPS) {
  test(`this Mac, which ${what}, says "${tip}" and has its light ${light}`, () => {
    const [cell] = cellsOf([machine as ReturnType<typeof row>], {}, agents, null, NOW);
    assert.deepEqual([cell!.tip, cell!.light], [tip, light]);
  });
}

test("a machine other than this Mac has no agents, however many work here, and one that can't be reached says why", () => {
  const cells = cellsOf([row("this Mac", "idle"), row("mini-1", "idle", { since: NOW - 2 * MINUTE }), row("mini-2", "unreachable", { more: "can't run the tests: it has gone" })], {}, 3, null, NOW);
  assert.deepEqual(cells.map(({ tip, light }) => [tip, light]), [["3 agents", "busy"], ["idle · 2m", "idle"], ["unreachable. can't run the tests: it has gone", "unreachable"]]);
});

test("why this Mac couldn't be read is in what hovering its cell says", () => {
  const [cell] = cellsOf([row("this Mac", "idle", { since: NOW - MINUTE })], { "this Mac": gauge([reading(5)], null) }, 0, "macOS didn't say its memory pressure", NOW);
  assert.deepEqual([cell!.tip, cell!.cpu, cell!.bars.length], ["idle · 1m. macOS didn't say its memory pressure", "–", 1]);
});

test("a name has no account in front of it", () => {
  assert.equal(cellsOf([row("this Mac", "idle"), row("you@mini.local", "idle")], {}, 0, null, NOW)[1]!.name, "mini.local");
});

test("what is kept of the readings has the newest last, no more than 80, and the chart of a machine that gave none", () => {
  const eighty = Array.from({ length: 80 }, (_, i) => reading(i));
  const kept = keepReadings({ a: gauge(eighty), b: gauge([reading(1)]), gone: gauge([reading(2)]) }, [
    { name: "a", reading: reading(99) },
    { name: "b", reading: null },
    { name: "c" },
  ]);
  assert.deepEqual(Object.keys(kept), ["a", "b", "c"]);
  assert.deepEqual([kept.a!.history.length, kept.a!.history[0]!.cpu, kept.a!.history.at(-1)!.cpu, kept.a!.now!.cpu], [80, 1, 99, 99]);
  assert.deepEqual(kept.b, { history: [reading(1)], now: null });
  assert.deepEqual(kept.c, { history: [], now: null });
});

/** Each row is how long ago, in seconds, and how it is said. */
const AGES: [seconds: number | null, says: string][] = [
  [null, ""],
  [0, "0s"],
  [59, "59s"],
  [60, "1m"],
  [3599, "59m"],
  [3600, "1h"],
  [86_399, "23h"],
  [86_400, "1d"],
];

for (const [seconds, says] of AGES) {
  test(`${seconds === null ? "no one knowing since when" : `${seconds} seconds`} is "${says}"`, () => assert.equal(age(seconds === null ? null : NOW - seconds * 1000, NOW), says));
}
