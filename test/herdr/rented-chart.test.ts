import assert from "node:assert/strict";
import { test } from "node:test";
import { machinesChart } from "../../herdr/mods/hive/rented-chart.js";

const MINUTE = 60_000;
/** 7 minutes into a quarter hour, so the last bar is from 10:30, and the first from 10:45 the day before. */
const NOW = Date.parse("2026-12-15T10:37:00.000Z");
const line = (time: string, own: number, rented: number, running = 0, waiting = 0) => ({ time, own, rented, running, waiting });
/** The bars that aren't empty, in machines, by how many bars each is before the last. */
function bars(lines: ReturnType<typeof line>[]): Record<number, [own: number, rented: number]> {
  const { bars, scale } = machinesChart(lines, NOW)!;
  assert.equal(bars.length, 96);
  const count = (percent: number) => Number(((percent * scale.at(-1)!) / 100).toFixed(6));
  return Object.fromEntries(bars.flatMap((each, i) => (each === null ? [] : [[95 - i, [count(each.own), count(each.rented)]]])));
}

/** Each row is the lines, and the machines in each bar that there is, by how many bars it is before the last. */
const BARS: [what: string, lines: ReturnType<typeof line>[], bars: Record<number, [number, number]>][] = [
  ["the most of each figure in a period, also when they weren't there at once", [line("2026-12-15T10:31:00.000Z", 4, 0), line("2026-12-15T10:32:00.000Z", 2, 6), line("2026-12-15T10:33:00.000Z", 3, 1)], { 0: [4, 6] }],
  ["a period from its first moment up to the next one's", [line("2026-12-15T10:15:00.000Z", 1, 0), line("2026-12-15T10:29:59.999Z", 2, 0), line("2026-12-15T10:30:00.000Z", 3, 0)], { 0: [3, 0], 1: [2, 0] }],
  ["no bar for a period with no line", [line("2026-12-15T09:50:00.000Z", 1, 1), line("2026-12-15T10:36:00.000Z", 1, 0)], { 0: [1, 0], 3: [1, 1] }],
  ["a period whose lines have no machine apart from one with no line", [line("2026-12-15T10:36:00.000Z", 0, 0)], { 0: [0, 0] }],
  ["nothing from before the 96 periods, nor from after now's", [line("2026-12-14T10:44:59.000Z", 9, 9), line("2026-12-14T10:45:00.000Z", 1, 0), line("2026-12-15T10:45:00.000Z", 9, 9)], { 95: [1, 0] }],
];
for (const [what, lines, has] of BARS) {
  test(`the chart of the machines has ${what}`, () => assert.deepEqual(bars(lines), has));
}

for (const [what, lines] of [["no line", []], ["only lines of other days", [line("2026-12-13T10:36:00.000Z", 1, 1), line("2026-12-16T10:36:00.000Z", 1, 1)]]] as const) {
  test(`there is no chart of the machines with ${what}`, () => assert.equal(machinesChart([...lines], NOW), null));
}

/** The points of each stretch of the line, each as how many bars it is before the last, over the middle of that bar's place, and its runs. */
function stretches(lines: ReturnType<typeof line>[]): [ago: number, runs: number][][] {
  const { line: its, scale } = machinesChart(lines, NOW)!;
  const near = (figure: number) => Number(figure.toFixed(6));
  return its.map((points) => points.map(([x, y]) => [near(95.5 - (96 * x) / 100), near(((100 - y) * scale.at(-1)!) / 100)]));
}

/** Each row is the lines, and the stretches of the line for the runs. */
const STRETCHES: [what: string, lines: ReturnType<typeof line>[], stretches: [number, number][][]][] = [
  ["the most runs at once in a period, running and waiting together, and not the most of each", [line("2026-12-15T10:31:00.000Z", 1, 0, 5, 1), line("2026-12-15T10:32:00.000Z", 1, 0, 2, 6), line("2026-12-15T10:33:00.000Z", 1, 0, 3, 0)], [[[0, 8]]]],
  ["a break where a period has no line", [line("2026-12-15T09:31:00.000Z", 1, 0, 1), line("2026-12-15T09:46:00.000Z", 1, 0, 2), line("2026-12-15T10:16:00.000Z", 1, 0, 3), line("2026-12-15T10:31:00.000Z", 1, 0, 4)], [[[4, 1], [3, 2]], [[1, 3], [0, 4]]]],
  ["a point of its own for a period alone between two gaps", [line("2026-12-15T09:31:00.000Z", 1, 0, 1), line("2026-12-15T10:01:00.000Z", 1, 0, 0, 2), line("2026-12-15T10:31:00.000Z", 1, 0, 3)], [[[4, 1]], [[2, 2]], [[0, 3]]]],
  ["no break where a period's lines have no run", [line("2026-12-15T10:01:00.000Z", 1, 0, 2), line("2026-12-15T10:16:00.000Z", 1, 0), line("2026-12-15T10:31:00.000Z", 1, 0, 1)], [[[2, 2], [1, 0], [0, 1]]]],
  ["a point at the first of the 96 periods", [line("2026-12-14T10:44:59.000Z", 1, 0, 9), line("2026-12-14T10:45:00.000Z", 1, 0, 1)], [[[95, 1]]]],
];
for (const [what, lines, has] of STRETCHES) {
  test(`the line for the runs has ${what}`, () => assert.deepEqual(stretches(lines), has));
}

/** Each row is the machines of the highest bar, the runs of the line's highest point, and the figures that fit both. */
const SCALES: [own: number, rented: number, running: number, waiting: number, scale: number[]][] = [
  [0, 0, 0, 0, [0, 1, 2, 3, 4]],
  [1, 0, 0, 0, [0, 1, 2, 3, 4]],
  [2, 2, 0, 0, [0, 1, 2, 3, 4]],
  [2, 3, 0, 0, [0, 2, 4, 6, 8]],
  [4, 6, 2, 1, [0, 3, 6, 9, 12]],
  [5, 32, 0, 0, [0, 10, 20, 30, 40]],
  [1, 0, 1, 8, [0, 3, 6, 9, 12]],
  [0, 0, 0, 5, [0, 2, 4, 6, 8]],
];
for (const [own, rented, running, waiting, scale] of SCALES) {
  test(`the scale for ${own} own and ${rented} rented machines, and runs of which ${running} run and ${waiting} wait, goes to ${scale.at(-1)}`, () => {
    const at = (ago: number) => new Date(NOW - ago * MINUTE).toISOString();
    const chart = machinesChart([line(at(20), 0, 0), line(at(1), own, rented, running, waiting)], NOW)!;
    const share = (count: number) => (100 * count) / scale.at(-1)!;
    assert.deepEqual(chart.scale, scale);
    const last = chart.bars.at(-1)!;
    assert.deepEqual([last.own, last.rented], [share(own), share(rented)]);
    assert.equal(chart.line.at(-1)!.at(-1)![1], 100 - share(running + waiting), "from the top");
  });
}

/** A line of the 15th by the local time, or of the 14th for an hour below 0. */
const local = (hour: number, minute: number, ...figures: [own: number, rented: number, running: number, waiting: number]) => line(new Date(2026, 11, 15, hour, minute).toISOString(), ...figures);
/** Each row is the lines, and what pointing at the bar before the last one says when it is 14:37, or 00:07 for the one across midnight, or null for no bar. */
const TIPS: [what: string, lines: ReturnType<typeof line>[], tip: string | null, now?: [hour: number, minute: number]][] = [
  ["several of each", [local(14, 20, 4, 6, 6, 3)], "14:15 to 14:30 · 4 own machines · 6 rented · 9 runs, 3 of them waiting"],
  ["one of each", [local(14, 20, 1, 1, 0, 1)], "14:15 to 14:30 · 1 own machine · 1 rented · 1 run, 1 of them waiting"],
  ["none of each", [local(14, 20, 0, 0, 0, 0)], "14:15 to 14:30 · 0 own machines · 0 rented · 0 runs, 0 of them waiting"],
  ["a period across midnight", [local(-1, 50, 2, 0, 2, 0)], "23:45 to 00:00 · 2 own machines · 0 rented · 2 runs, 0 of them waiting", [0, 7]],
  ["the most machines of any line, and the runs that waited when there were the most runs", [local(14, 16, 4, 0, 1, 5), local(14, 17, 3, 6, 7, 2), local(14, 18, 2, 1, 0, 6)], "14:15 to 14:30 · 4 own machines · 6 rented · 9 runs, 2 of them waiting"],
  ["the most that waited of the lines with the most runs", [local(14, 16, 4, 0, 6, 3), local(14, 17, 4, 0, 4, 5), local(14, 18, 4, 0, 5, 4)], "14:15 to 14:30 · 4 own machines · 0 rented · 9 runs, 5 of them waiting"],
  ["nothing for a period with no line", [local(14, 10, 4, 6, 6, 3), local(14, 31, 4, 6, 6, 3)], null],
];
for (const [what, lines, tip, [hour, minute] = [14, 37]] of TIPS) {
  test(`pointing at a bar of the machines says ${what}`, () => {
    const before = machinesChart(lines, new Date(2026, 11, 15, hour, minute).getTime())!.bars.at(-2)!;
    assert.equal(before === null ? null : before.tip, tip);
  });
}
