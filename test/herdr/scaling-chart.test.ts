// Starts hive: none
// The chart of the Scaling trends tile of hive-v3: its bars, scales, day marks and
// what pointing at a bar says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { scalingChart } from "../../herdr/mods/hive/scaling-chart.js";
import { setEnv } from "../fake-claude.ts";

/** A line of a day of December by the local time. */
const line = (day: number, hour: number, minute: number, own: number, rented: number, running = 0, waiting = 0, second = 0) => ({ time: new Date(2026, 11, day, hour, minute, second).toISOString(), own, rented, running, waiting });
type Line = ReturnType<typeof line>;
/** 3 minutes into the last bar, which is from 14:00 of Tue 22, so that the first is from 15:00 of Tue 15. */
const NOW = new Date(2026, 11, 22, 14, 3).getTime();
const near = (figure: number) => Number(figure.toFixed(6));

/** Each row is the lines, and the bars that there are, by how many each is before the last, as the machines with a run, the idle ones and the runs that wait. */
const BARS: [what: string, lines: Line[], bars: Record<number, [running: number, idle: number, waiting: number]>][] = [
  ["the machines of your own and the rented ones together", [line(22, 14, 1, 3, 2, 1, 4)], { 0: [1, 4, 4] }],
  ["the means of the lines of an hour, wherever they are in the list", [line(22, 14, 2, 4, 4, 6, 3), line(22, 13, 9, 1, 0), line(22, 14, 0, 4, 0, 3, 0)], { 0: [4.5, 1.5, 1.5], 1: [0, 1, 0] }],
  ["no more machines with a run than are up", [line(22, 14, 1, 2, 1, 5, 1)], { 0: [3, 0, 1] }],
  ["the mean of the runs held to the mean of the machines, and not line by line", [line(22, 14, 0, 0, 0, 2), line(22, 14, 1, 4, 0, 0)], { 0: [1, 1, 0] }],
  ["nothing up or down with no machine and no run, which isn't a bar that is missing", [line(22, 14, 1, 0, 0)], { 0: [0, 0, 0] }],
  ["no bar for an hour with no line", [line(22, 10, 5, 1, 0), line(22, 14, 1, 2, 0)], { 0: [0, 2, 0], 4: [0, 1, 0] }],
  ["an hour from its first moment up to the next one's", [line(22, 13, 0, 1, 0), line(22, 13, 59, 3, 0, 0, 0, 59), line(22, 14, 0, 4, 0)], { 0: [0, 4, 0], 1: [0, 2, 0] }],
  ["nothing from before the first bar, nor from after now", [line(15, 14, 59, 9, 0, 0, 0, 59), line(15, 15, 0, 1, 0), line(22, 14, 4, 9, 0)], { 167: [0, 1, 0] }],
];
for (const [what, lines, has] of BARS) {
  test(`the scaling chart has ${what}`, () => {
    const { bars, up, down } = scalingChart(lines, NOW)!;
    assert.equal(bars.length, 168);
    const count = (percent: number, scale: number) => near((percent * scale) / 100);
    assert.deepEqual(Object.fromEntries(bars.flatMap((bar, i) => (bar === null ? [] : [[167 - i, [count(bar.running, up[0]!), count(bar.idle, up[0]!), count(bar.waiting, down.at(-1)!)]]]))), has);
  });
}

/** Each row is the lines, and the marks of each side, from the top down. */
const SCALES: [what: string, lines: Line[], up: number[], down: number[]][] = [
  ["nothing at all", [line(22, 9, 5, 0, 0)], [2, 1, 0], [0, 1, 2]],
  ["2 machines and 2 runs that wait", [line(22, 9, 5, 2, 0, 2, 2)], [2, 1, 0], [0, 1, 2]],
  ["an odd number on each side, which differ", [line(22, 9, 5, 4, 5), line(22, 8, 5, 1, 0, 1, 3)], [10, 5, 0], [0, 2, 4]],
  ["a mean just over an even number", [line(22, 9, 5, 4, 0, 0, 6), line(22, 9, 6, 5, 0, 0, 7)], [6, 3, 0], [0, 4, 8]],
  ["the largest mean and not the largest line", [line(22, 9, 5, 8, 0), line(22, 9, 6, 0, 0)], [4, 2, 0], [0, 1, 2]],
];
for (const [what, lines, up, down] of SCALES) {
  test(`the scaling chart's scales for ${what} go to ${up[0]} and ${down.at(-1)}`, () => {
    const chart = scalingChart(lines, NOW)!;
    assert.deepEqual([chart.up, chart.down], [up, down]);
  });
}

const DAYS = ["Wed 16", "Thu 17", "Fri 18", "Sat 19", "Sun 20", "Mon 21", "Tue 22"];
/** Each row is the hour that goes on, the bar at which the first day starts, and the days. */
const MARKS: [what: string, hour: number, first: number, days: string[]][] = [
  ["in the middle of a day", 14, 9, DAYS],
  ["in the last hour of a day, when the first bar starts one", 23, 0, DAYS],
  ["in the first hour of a day, when the last bar starts one", 0, 23, DAYS],
];
for (const [what, hour, first, days] of MARKS) {
  test(`the scaling chart has a mark where each day starts, ${what}`, () => {
    const marks = scalingChart([line(22, hour, 1, 1, 0)], new Date(2026, 11, 22, hour, 3).getTime())!.days;
    assert.deepEqual(marks.map(({ name, at }) => [name, near(at)]), days.map((day, i) => [day, near((100 * (first + 24 * i)) / 168)]));
  });
}

test("pointing at a bar of the scaling chart says its day, its hour and the means", () => {
  const lines = [line(17, 10, 5, 4, 2, 4, 2), line(17, 10, 6, 4, 2, 5, 2), line(17, 10, 7, 4, 2, 4, 3), line(17, 10, 8, 4, 2, 5, 2)];
  assert.deepEqual(scalingChart(lines, NOW)!.bars.filter((bar) => bar !== null).map(({ tip }) => tip), ["Thu 17 10:00 · 6.0 machines up, 4.5 with a run · 2.3 runs waiting"]);
});

/** Each row is a time zone, now, two moments, and what pointing at their bars says, the last bar's second. */
const ZONES: [what: string, zone: string, now: string, times: [string, string], tips: [string, string]][] = [
  ["are the clock's where that is half an hour off", "Asia/Kolkata", "2026-12-22T08:33:00Z", ["2026-12-22T08:29:00Z", "2026-12-22T08:31:00Z"], ["Tue 22 13:00", "Tue 22 14:00"]],
  ["are two for an hour that the clock has twice", "America/New_York", "2026-11-01T06:33:00Z", ["2026-11-01T05:31:00Z", "2026-11-01T06:31:00Z"], ["Sun 1 01:00", "Sun 1 01:00"]],
];
for (const [what, zone, now, times, tips] of ZONES) {
  test(`the hours of the scaling chart ${what}`, (t) => {
    setEnv(t, "TZ", zone);
    const { bars } = scalingChart(times.map((time) => ({ time, own: 1, rented: 0, running: 0, waiting: 0 })), Date.parse(now))!;
    assert.deepEqual(bars.slice(-2).map((bar) => bar?.tip.split(" · ")[0]), tips);
  });
}

for (const [what, lines] of [["no line", []], ["only lines of before and after the 7 days", [line(15, 14, 0, 1, 1), line(22, 15, 0, 1, 1)]]] as const) {
  test(`there is no scaling chart with ${what}`, () => assert.equal(scalingChart([...lines], NOW), null));
}
