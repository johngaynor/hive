import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceChart } from "../../herdr/mods/hive/balance-chart.js";

/** A line of 22 Dec by the local time, or of the day before for an hour below 0. */
const line = (hour: number, minute: number, own: number, rented: number, running = 0, waiting = 0, second = 0) => ({ time: new Date(2026, 11, 22, hour, minute, second).toISOString(), own, rented, running, waiting });
type Line = ReturnType<typeof line> & { shards?: number };
/** That line with how many of its runs were shards, which one from before they were counted lacks. */
const sharded = (its: Line, shards: number): Line => ({ ...its, shards });
/** 3 minutes into the last bar of the 8 hours, which is from 14:00, so that their first is from 06:05. The last bar of the 2 hours, of the hour and of the 30 minutes is from this very moment, and their first from 12:04, from 13:04 and from 13:34. */
const NOW = new Date(2026, 11, 22, 14, 3).getTime();
type View = Parameters<typeof balanceChart>[2];
const near = (figure: number) => Number(figure.toFixed(6));

/** Each row is the lines, and the bars that there are, by how many each is before the last, as the runs that machines have but for the shards, your own idle machines, the rented idle ones, the runs that waited, and the shards, which are 0 where a bar names none. The view is that of the 8 hours where a row names none. */
const BARS: [what: string, lines: Line[], bars: Record<number, [others: number, ownIdle: number, rentedIdle: number, waiting: number, shards?: number]>, view?: View][] = [
  ["the shards apart from the other runs, beside idle machines", [sharded(line(14, 1, 3, 4, 5, 1), 2)], { 0: [3, 0, 2, 1, 2] }],
  ["only shards when all the runs are", [sharded(line(14, 1, 3, 1, 3), 3)], { 0: [0, 0, 1, 0, 3] }],
  ["the shards of only the lines that have them", [line(13, 59, 3, 0, 2), sharded(line(14, 1, 3, 0, 2), 1)], { 0: [1, 1, 0, 0, 1], 1: [2, 1, 0, 0] }],
  ["all the shards and fewer other runs when more runs than machines were counted", [sharded(line(14, 1, 3, 1, 6), 2)], { 0: [2, 0, 0, 0, 2] }],
  ["no other run, and no more shards than machines, when more shards than those were counted", [sharded(line(14, 1, 3, 1, 6), 5)], { 0: [0, 0, 0, 0, 4] }],
  ["only your own machines with none rented", [line(14, 1, 3, 0, 1)], { 0: [1, 2, 0, 0] }],
  ["all of your own machines as idle with no run", [line(14, 1, 4, 0)], { 0: [0, 4, 0, 0] }],
  ["the rented machines as the first of the idle ones", [line(14, 1, 3, 2, 1)], { 0: [1, 2, 2, 0] }],
  ["no more idle rented machines than are idle at all", [line(14, 1, 3, 3, 5)], { 0: [5, 0, 1, 0] }],
  ["shares of a scale above 4", [line(14, 1, 5, 2, 1)], { 0: [1, 4, 2, 0] }],
  ["many rented machines, some with a run and most idle", [line(14, 1, 4, 32, 9)], { 0: [9, 0, 27, 0] }],
  ["all the runs that wait, and beside them the machine that is idle", [line(14, 1, 3, 1, 3, 6)], { 0: [3, 0, 1, 6] }],
  ["your own idle machines and the rented ones while runs wait", [line(14, 1, 3, 1, 2, 5)], { 0: [2, 1, 1, 5] }],
  ["both the idle machines and the runs that wait when they are as many", [line(14, 1, 3, 1, 3, 1)], { 0: [3, 0, 1, 1] }],
  ["no more runs than machines that are up when more were counted", [line(14, 1, 3, 1, 6, 2)], { 0: [4, 0, 0, 2] }],
  ["only the runs that wait with no machine up", [line(14, 1, 0, 0, 0, 1)], { 0: [0, 0, 0, 1] }],
  ["nothing above or below the middle with no machine and no run, which isn't a bar that is missing", [line(14, 1, 0, 0)], { 0: [0, 0, 0, 0] }],
  ["no bar for 5 minutes with no line", [line(13, 44, 1, 0), line(14, 1, 2, 0)], { 0: [0, 2, 0, 0], 4: [0, 1, 0, 0] }],
  ["the last line of 5 minutes, wherever it is in the list", [line(14, 0, 4, 0), line(14, 2, 1, 0), line(14, 1, 3, 0)], { 0: [0, 1, 0, 0] }],
  ["5 minutes from their first moment up to the next ones'", [line(13, 55, 1, 0), line(13, 59, 2, 0, 0, 0, 59), line(14, 0, 3, 0)], { 0: [0, 3, 0, 0], 1: [0, 2, 0, 0] }],
  ["nothing from before the first bar, nor from after now", [line(6, 4, 9, 0, 0, 0, 59), line(6, 5, 1, 0), line(14, 4, 9, 0)], { 95: [0, 1, 0, 0] }],
  ["the minute that goes on at the right, and no bar for a minute with no line", [line(14, 0, 1, 0), line(14, 3, 2, 0)], { 0: [0, 2, 0, 0], 3: [0, 1, 0, 0] }, "2h"],
  ["the last line of a minute, wherever it is in the list", [line(14, 1, 4, 0, 0, 0, 5), line(14, 1, 1, 0, 0, 0, 40), line(14, 1, 3, 0, 0, 0, 20)], { 2: [0, 1, 0, 0] }, "2h"],
  ["a minute from its first moment up to the next one's, and no bar yet for the one that goes on, before its line is there",[line(14, 1, 1, 0), line(14, 0, 2, 0, 0, 0, 59), line(14, 2, 3, 0)], { 1: [0, 3, 0, 0], 2: [0, 1, 0, 0], 3: [0, 2, 0, 0] }, "2h"],
  ["nothing from before the first minute, nor from after now", [line(12, 3, 9, 0, 0, 0, 59), line(12, 4, 1, 0), line(14, 3, 9, 0, 0, 0, 1)], { 119: [0, 1, 0, 0] }, "2h"],
  ["the minute that goes on at the right, and no bar for a minute with no line", [line(14, 0, 1, 0), line(14, 3, 2, 0)], { 0: [0, 2, 0, 0], 3: [0, 1, 0, 0] }, "1h"],
  ["the last line of a minute, wherever it is in the list", [line(14, 1, 4, 0, 0, 0, 5), line(14, 1, 1, 0, 0, 0, 40), line(14, 1, 3, 0, 0, 0, 20)], { 2: [0, 1, 0, 0] }, "1h"],
  ["nothing from before the first minute, nor from after now", [line(13, 3, 9, 0, 0, 0, 59), line(13, 4, 1, 0), line(14, 3, 9, 0, 0, 0, 1)], { 59: [0, 1, 0, 0] }, "1h"],
  ["the minute that goes on at the right, and no bar for a minute with no line", [line(14, 0, 1, 0), line(14, 3, 2, 0)], { 0: [0, 2, 0, 0], 3: [0, 1, 0, 0] }, "30m"],
  ["the last line of a minute, wherever it is in the list", [line(14, 1, 4, 0, 0, 0, 5), line(14, 1, 1, 0, 0, 0, 40), line(14, 1, 3, 0, 0, 0, 20)], { 2: [0, 1, 0, 0] }, "30m"],
  ["nothing from before the first minute, nor from after now", [line(13, 33, 9, 0, 0, 0, 59), line(13, 34, 1, 0), line(14, 3, 9, 0, 0, 0, 1)], { 29: [0, 1, 0, 0] }, "30m"],
];
for (const [what, lines, has, view = "8h"] of BARS) {
  test(`the balance chart of ${view} has ${what}`, () => {
    const { bars, marks } = balanceChart(lines, NOW, view)!;
    assert.equal(bars.length, { "30m": 30, "1h": 60, "2h": 120, "8h": 96 }[view]);
    const count = (percent: number) => near((percent * Number(marks[0])) / 100);
    const whole = Object.fromEntries(Object.entries(has).map(([i, [others, ownIdle, rentedIdle, waiting, shards = 0]]) => [i, [others, ownIdle, rentedIdle, waiting, shards]]));
    assert.deepEqual(Object.fromEntries(bars.flatMap((bar, i) => (bar === null ? [] : [[bars.length - 1 - i, [bar.others, bar.ownIdle, bar.rentedIdle, bar.waiting, bar.shards].map(count)]]))), whole);
  });
}

/** Each row is the lines beside one at zero, and the marks from the top down. */
const SCALES: [what: string, lines: Line[], marks: string[]][] = [
  ["no machine and no run", [line(9, 5, 0, 0)], ["+4", "+2", "0", "−2", "−4"]],
  ["3 machines", [line(9, 5, 3, 0)], ["+4", "+2", "0", "−2", "−4"]],
  ["5 machines", [line(9, 5, 5, 0)], ["+6", "+3", "0", "−3", "−6"]],
  ["6 machines", [line(9, 5, 6, 0)], ["+6", "+3", "0", "−3", "−6"]],
  ["9 runs that wait beside 2 idle machines", [line(9, 5, 3, 0, 1, 9)], ["+10", "+5", "0", "−5", "−10"]],
  ["3 machines and more runs than those", [line(9, 5, 3, 0, 9)], ["+4", "+2", "0", "−2", "−4"]],
  ["36 machines, of which 27 are idle, and 6 runs that wait in another bar", [line(9, 5, 4, 32, 9), line(9, 10, 3, 1, 3, 6)], ["+36", "+18", "0", "−18", "−36"]],
];
for (const [what, lines, marks] of SCALES) {
  test(`the balance chart's scale for ${what} goes to ${marks[0]} and ${marks.at(-1)}`, () => assert.deepEqual(balanceChart([line(9, 0, 0, 0), ...lines], NOW, "8h")!.marks, marks));
}

/** Each row is a line of the first bar, and what pointing at that says. */
const TIPS: [what: string, line: Line, tip: string, view?: View][] = [
  ["how many machines were idle", line(6, 9, 3, 0, 1), "06:05 · 1 running, 0 waiting · 3 machines up (0 rented) · 2 idle"],
  ["how many machines were idle while runs waited", line(6, 9, 3, 1, 3, 6), "06:05 · 3 running, 6 waiting · 4 machines up (1 rented) · 1 idle"],
  ["nothing of idle machines when there was none", line(6, 9, 0, 1, 1), "06:05 · 1 running, 0 waiting · 1 machine up (1 rented)"],
  ["all the runs that were counted when they are more than the machines", line(6, 9, 3, 1, 5, 2), "06:05 · 5 running, 2 waiting · 4 machines up (1 rented)"],
  ["how many of the runs were shards", sharded(line(6, 9, 4, 14, 18, 1), 8), "06:05 · 18 running (8 in shards), 1 waiting · 18 machines up (14 rented)"],
  ["how many of the runs were shards and how many machines were idle", sharded(line(6, 9, 4, 14, 16, 1), 8), "06:05 · 16 running (8 in shards), 1 waiting · 18 machines up (14 rented) · 2 idle"],
  ["that none of the runs was a shard, when the line counts them", sharded(line(6, 9, 3, 0, 3), 0), "06:05 · 3 running (0 in shards), 0 waiting · 3 machines up (0 rented)"],
  ["all the shards that were counted when they are more than the machines", sharded(line(6, 9, 3, 1, 6), 5), "06:05 · 6 running (5 in shards), 0 waiting · 4 machines up (1 rented)"],
  ["the bar's own minute", line(12, 4, 1, 3, 2, 0, 30), "12:04 · 2 running, 0 waiting · 4 machines up (3 rented) · 2 idle", "2h"],
  ["the bar's own minute", line(13, 4, 1, 3, 2, 0, 30), "13:04 · 2 running, 0 waiting · 4 machines up (3 rented) · 2 idle", "1h"],
  ["the bar's own minute", line(13, 34, 1, 3, 2, 0, 30), "13:34 · 2 running, 0 waiting · 4 machines up (3 rented) · 2 idle", "30m"],
];
for (const [what, its, tip, view = "8h"] of TIPS) {
  test(`pointing at a bar of the balance chart of ${view} says ${what}`, () => assert.equal(balanceChart([its], NOW, view)!.bars[0]!.tip, tip));
}

/** Each row is a view, how far apart its times are, and those. */
const TIMES: [view: View, apart: string, times: string[]][] = [
  ["8h", "2 hours", ["06:05", "08:05", "10:05", "12:05", "now"]],
  ["2h", "30 minutes", ["12:04", "12:34", "13:04", "13:34", "now"]],
  ["1h", "15 minutes", ["13:04", "13:19", "13:34", "13:49", "now"]],
  ["30m", "10 minutes", ["13:34", "13:44", "13:54", "now"]],
];
for (const [view, apart, times] of TIMES) {
  test(`the balance chart of ${view} names the times ${apart} apart, from the first bar's to now`, () => assert.deepEqual(balanceChart([line(14, 1, 1, 0)], NOW, view)!.times, times));
}

/** Lines of the 8 hours, of which only the last two are of the 2 hours. */
const OLD_AND_NEW = [line(8, 0, 1, 6, 0, 5), line(12, 3, 1, 3, 0, 2, 59), line(12, 4, 1, 1, 0, 1), line(14, 3, 1, 2)];
/** Each row is the lines, the rented machines of the newest one, their mean, the minutes that runs waited and how many percent of the runs were shards, which is null where a row names none. */
const FIGURES: [what: string, lines: Line[], figures: { rented: number; mean: string; waited: number; inShards?: number }, view?: View][] = [
  ["the shards and runs of only the lines that have the shards, rounded", [line(14, 0, 9, 0, 9), sharded(line(14, 1, 9, 0, 5), 2), sharded(line(14, 2, 9, 0, 1), 0), sharded(line(14, 3, 9, 0), 0)], { rented: 0, mean: "0.0", waited: 0, inShards: 33 }],
  ["runs that all were shards", [sharded(line(14, 0, 9, 0, 5), 5)], { rented: 0, mean: "0.0", waited: 0, inShards: 100 }],
  ["runs of which none was a shard", [sharded(line(14, 0, 9, 0, 5), 0)], { rented: 0, mean: "0.0", waited: 0, inShards: 0 }],
  ["runs in only lines without the shards, so of no share", [line(14, 0, 9, 0, 5), line(14, 1, 9, 0, 3)], { rented: 0, mean: "0.0", waited: 0 }],
  ["no run in the lines that have the shards, so of no share", [line(14, 0, 9, 0, 5), sharded(line(14, 1, 9, 0), 0)], { rented: 0, mean: "0.0", waited: 0 }],
  ["the shards of only the 30 minutes", [sharded(line(13, 33, 9, 0, 6, 0, 59), 6), sharded(line(13, 34, 9, 0, 3), 1), sharded(line(14, 3, 9, 0, 3), 3)], { rented: 0, mean: "0.0", waited: 0, inShards: 67 }, "30m"],
  ["every line, not only the last of each 5 minutes", [line(14, 0, 1, 4, 0, 2), line(14, 1, 1, 0, 0, 3), line(14, 2, 1, 1, 0, 0)], { rented: 1, mean: "1.7", waited: 5 }],
  ["the newest line, wherever it is in the list", [line(14, 2, 1, 3), line(14, 1, 1, 1)], { rented: 3, mean: "2.0", waited: 0 }],
  ["only the lines of the 8 hours", [line(6, 4, 1, 9, 0, 9), line(6, 5, 1, 1, 0, 1), line(14, 4, 1, 9, 0, 9)], { rented: 1, mean: "1.0", waited: 1 }],
  ["all the lines of the 8 hours, also those older than 2", OLD_AND_NEW, { rented: 2, mean: "3.0", waited: 8 }],
  ["only the lines of the 2 hours", OLD_AND_NEW, { rented: 2, mean: "1.5", waited: 1 }, "2h"],
  ["only the lines of the hour", [line(13, 3, 1, 6, 0, 5, 59), line(13, 4, 1, 3, 0, 2), line(14, 3, 1, 2)], { rented: 2, mean: "2.5", waited: 2 }, "1h"],
  ["only the lines of the 30 minutes", [line(13, 33, 1, 6, 0, 5, 59), line(13, 34, 1, 3, 0, 2), line(14, 3, 1, 2)], { rented: 2, mean: "2.5", waited: 2 }, "30m"],
];
for (const [what, lines, figures, view = "8h"] of FIGURES) {
  test(`the figures of the balance chart of ${view} are of ${what}`, () => {
    const { rented, mean, waited, inShards } = balanceChart(lines, NOW, view)!;
    assert.deepEqual({ rented, mean, waited, inShards }, { inShards: null, ...figures });
  });
}

for (const [what, lines] of [["no line", []], ["only lines of before and after the 8 hours", [line(5, 0, 1, 1), line(15, 0, 1, 1)]]] as const) {
  test(`there is no balance chart with ${what}`, () => assert.equal(balanceChart([...lines], NOW, "8h"), null));
}

/** Each row is a view, and two lines of the 8 hours that are older than its time, the second by a second. */
const OLDER: [view: View, lines: Line[]][] = [
  ["2h", [line(8, 0, 1, 6), line(12, 3, 1, 3, 0, 0, 59)]],
  ["1h", [line(8, 0, 1, 6), line(13, 3, 1, 3, 0, 0, 59)]],
  ["30m", [line(8, 0, 1, 6), line(13, 33, 1, 3, 0, 0, 59)]],
];
for (const [view, older] of OLDER) {
  test(`there is no balance chart of ${view} with only lines that are older, while there is one of 8h`, () => {
    assert.equal(balanceChart(older, NOW, view), null);
    assert.equal(balanceChart(older, NOW, "8h")!.bars.filter((bar) => bar !== null).length, 2);
  });
}
