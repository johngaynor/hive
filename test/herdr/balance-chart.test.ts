import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceChart } from "../../herdr/mods/hive/balance-chart.js";

/** A line of 22 Dec by the local time, or of the day before for an hour below 0. */
const line = (hour: number, minute: number, own: number, rented: number, running = 0, waiting = 0, second = 0) => ({ time: new Date(2026, 11, 22, hour, minute, second).toISOString(), own, rented, running, waiting });
type Line = ReturnType<typeof line>;
/** 3 minutes into the last bar, which is from 14:00, so that the first is from 06:05. */
const NOW = new Date(2026, 11, 22, 14, 3).getTime();
const near = (figure: number) => Number(figure.toFixed(6));

/** Each row is the lines, and the bars that there are, by how many each is before the last, as the machines of your own with a run and idle, the rented ones with a run and idle, and the runs beyond the machines. */
const BARS: [what: string, lines: Line[], bars: Record<number, [ownBusy: number, ownIdle: number, rentedBusy: number, rentedIdle: number, waiting: number]>][] = [
  ["only your own machines with none rented", [line(14, 1, 3, 0, 1)], { 0: [1, 2, 0, 0, 0] }],
  ["all of your own machines as idle with no run", [line(14, 1, 4, 0)], { 0: [0, 4, 0, 0, 0] }],
  ["the rented machines as the first of the idle ones", [line(14, 1, 3, 2, 2)], { 0: [2, 1, 0, 2, 0] }],
  ["the rented machines as the first of the idle ones, also with most of your own idle", [line(14, 1, 3, 2, 1)], { 0: [1, 2, 0, 2, 0] }],
  ["no more idle rented machines than are idle at all", [line(14, 1, 3, 3, 5)], { 0: [3, 0, 2, 1, 0] }],
  ["shares of a scale above 4", [line(14, 1, 5, 2, 1)], { 0: [1, 4, 0, 2, 0] }],
  ["many rented machines, some with a run and most idle", [line(14, 1, 4, 32, 9)], { 0: [4, 0, 5, 27, 0] }],
  ["the runs that no machine is there for, which aren't all that wait, below the machines that are up", [line(14, 1, 3, 1, 3, 6)], { 0: [3, 0, 1, 0, 5] }],
  ["only the runs beyond the machines with no machine up", [line(14, 1, 0, 0, 1)], { 0: [0, 0, 0, 0, 1] }],
  ["the machines that are up at a balance of zero", [line(14, 1, 3, 1, 3, 1)], { 0: [3, 0, 1, 0, 0] }],
  ["nothing above or below the middle with no machine and no run, which isn't a bar that is missing", [line(14, 1, 0, 0)], { 0: [0, 0, 0, 0, 0] }],
  ["no bar for 5 minutes with no line", [line(13, 44, 1, 0), line(14, 1, 2, 0)], { 0: [0, 2, 0, 0, 0], 4: [0, 1, 0, 0, 0] }],
  ["the last line of 5 minutes, wherever it is in the list", [line(14, 0, 4, 0), line(14, 2, 1, 0), line(14, 1, 3, 0)], { 0: [0, 1, 0, 0, 0] }],
  ["5 minutes from their first moment up to the next ones'", [line(13, 55, 1, 0), line(13, 59, 2, 0, 0, 0, 59), line(14, 0, 3, 0)], { 0: [0, 3, 0, 0, 0], 1: [0, 2, 0, 0, 0] }],
  ["nothing from before the first bar, nor from after now", [line(6, 4, 9, 0, 0, 0, 59), line(6, 5, 1, 0), line(14, 4, 9, 0)], { 95: [0, 1, 0, 0, 0] }],
];
for (const [what, lines, has] of BARS) {
  test(`the balance chart has ${what}`, () => {
    const { bars, marks } = balanceChart(lines, NOW)!;
    assert.equal(bars.length, 96);
    const count = (percent: number) => near((percent * Number(marks[0])) / 100);
    assert.deepEqual(Object.fromEntries(bars.flatMap((bar, i) => (bar === null ? [] : [[95 - i, [bar.ownBusy, bar.ownIdle, bar.rentedBusy, bar.rentedIdle, bar.waiting].map(count)]]))), has);
  });
}

/** Each row is the lines beside one at zero, and the marks from the top down. */
const SCALES: [what: string, lines: Line[], marks: string[]][] = [
  ["no machine and no run", [line(9, 5, 0, 0)], ["+4", "+2", "0", "−2", "−4"]],
  ["3 machines", [line(9, 5, 3, 0)], ["+4", "+2", "0", "−2", "−4"]],
  ["5 machines", [line(9, 5, 5, 0)], ["+6", "+3", "0", "−3", "−6"]],
  ["6 machines", [line(9, 5, 6, 0)], ["+6", "+3", "0", "−3", "−6"]],
  ["7 runs beyond the 3 machines", [line(9, 5, 3, 0, 1, 9)], ["+8", "+4", "0", "−4", "−8"]],
  ["36 machines, of which 27 are idle, and 5 runs beyond the 4 machines of another bar", [line(9, 5, 4, 32, 9), line(9, 10, 3, 1, 3, 6)], ["+36", "+18", "0", "−18", "−36"]],
];
for (const [what, lines, marks] of SCALES) {
  test(`the balance chart's scale for ${what} goes to ${marks[0]} and ${marks.at(-1)}`, () => assert.deepEqual(balanceChart([line(9, 0, 0, 0), ...lines], NOW)!.marks, marks));
}

/** Each row is a line of the first bar, and what pointing at that says. */
const TIPS: [what: string, line: Line, tip: string][] = [
  ["how many are idle above zero", line(6, 9, 3, 0, 1), "06:05 · 1 running, 0 in the queue · 3 machines up (0 rented) · 2 idle"],
  ["how many wait below zero", line(6, 9, 3, 1, 3, 6), "06:05 · 3 running, 6 in the queue · 4 machines up (1 rented) · 5 waiting"],
  ["neither at zero", line(6, 9, 0, 1, 1), "06:05 · 1 running, 0 in the queue · 1 machine up (1 rented)"],
];
for (const [what, its, tip] of TIPS) {
  test(`pointing at a bar of the balance chart says ${what}`, () => assert.equal(balanceChart([its], NOW)!.bars[0]!.tip, tip));
}

test("the balance chart names five times, 2 hours apart, from the first bar's to now", () => {
  assert.deepEqual(balanceChart([line(14, 1, 1, 0)], NOW)!.times, ["06:05", "08:05", "10:05", "12:05", "now"]);
});

/** Each row is the lines, the rented machines of the newest one, their mean and the minutes that runs waited. */
const FIGURES: [what: string, lines: Line[], figures: { rented: number; mean: string; waited: number }][] = [
  ["every line, not only the last of each 5 minutes", [line(14, 0, 1, 4, 0, 2), line(14, 1, 1, 0, 0, 3), line(14, 2, 1, 1, 0, 0)], { rented: 1, mean: "1.7", waited: 5 }],
  ["the newest line, wherever it is in the list", [line(14, 2, 1, 3), line(14, 1, 1, 1)], { rented: 3, mean: "2.0", waited: 0 }],
  ["only the lines of the 8 hours", [line(6, 4, 1, 9, 0, 9), line(6, 5, 1, 1, 0, 1), line(14, 4, 1, 9, 0, 9)], { rented: 1, mean: "1.0", waited: 1 }],
];
for (const [what, lines, figures] of FIGURES) {
  test(`the balance chart's figures are of ${what}`, () => {
    const { rented, mean, waited } = balanceChart(lines, NOW)!;
    assert.deepEqual({ rented, mean, waited }, figures);
  });
}

for (const [what, lines] of [["no line", []], ["only lines of before and after the 8 hours", [line(5, 0, 1, 1), line(15, 0, 1, 1)]]] as const) {
  test(`there is no balance chart with ${what}`, () => assert.equal(balanceChart([...lines], NOW), null));
}
