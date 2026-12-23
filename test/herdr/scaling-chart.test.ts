// Starts hive: none
// The chart of the Scaling trends tile of hive-v3, for each of its ranges: its bars,
// scales, marks of the time and what pointing at a bar says. Then the median wait, the
// rents and the refusals. Then what the rented machines did in each range: the two
// figures, and the bars of Cost a day. Then its grid of when runs wait: its rows, how
// opaque each cell is and what pointing at one says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { medianWait, rentedCost, rentsOf, scalingChart, waitsGrid } from "../../herdr/mods/hive/scaling-chart.js";
import { setEnv } from "../fake-claude.ts";

const [DAY, WEEK, MONTH] = ["24 hours", "7 days", "30 days"] as const;
type Range = typeof DAY | typeof WEEK | typeof MONTH;
/** How many bars each range has. */
const COUNTS = { [DAY]: 144, [WEEK]: 168, [MONTH]: 180 };

/** A line of a day of December by the local time. One of day 0 or before is of November. */
const line = (day: number, hour: number, minute: number, own: number, rented: number, running = 0, waiting = 0, second = 0) => ({ time: new Date(2026, 11, day, hour, minute, second).toISOString(), own, rented, running, waiting });
type Line = ReturnType<typeof line>;
/** 3 minutes into Tue 22 14:00. The last bar is from 14:00 at 24 hours and 7 days, and from 12:00 at 30 days. So the first is from Mon 21 14:10, Tue 15 15:00 and Sun 22 November 16:00. */
const NOW = new Date(2026, 11, 22, 14, 3).getTime();
const near = (figure: number) => Number(figure.toFixed(6));

/** Each row is the range, the lines, and the bars that there are, by how many each is before the last, as the machines with a run, the idle ones and the runs that wait. */
const BARS: [what: string, range: Range, lines: Line[], bars: Record<number, [running: number, idle: number, waiting: number]>][] = [
  ["the machines of your own and the rented ones together", WEEK, [line(22, 14, 1, 3, 2, 1, 4)], { 0: [1, 4, 4] }],
  ["the means of the lines of an hour, wherever they are in the list", WEEK, [line(22, 14, 2, 4, 4, 6, 3), line(22, 13, 9, 1, 0), line(22, 14, 0, 4, 0, 3, 0)], { 0: [4.5, 1.5, 1.5], 1: [0, 1, 0] }],
  ["the means of the lines of 10 minutes", DAY, [line(22, 14, 2, 4, 4, 6, 3), line(22, 13, 59, 1, 0), line(22, 14, 0, 4, 0, 3, 0)], { 0: [4.5, 1.5, 1.5], 1: [0, 1, 0] }],
  ["the means of the lines of 4 hours", MONTH, [line(22, 14, 2, 4, 4, 6, 3), line(22, 11, 9, 1, 0), line(22, 12, 0, 4, 0, 3, 0)], { 0: [4.5, 1.5, 1.5], 1: [0, 1, 0] }],
  ["no more machines with a run than are up", WEEK, [line(22, 14, 1, 2, 1, 5, 1)], { 0: [3, 0, 1] }],
  ["the mean of the runs held to the mean of the machines, and not line by line", WEEK, [line(22, 14, 0, 0, 0, 2), line(22, 14, 1, 4, 0, 0)], { 0: [1, 1, 0] }],
  ["nothing up or down with no machine and no run, which isn't a bar that is missing", WEEK, [line(22, 14, 1, 0, 0)], { 0: [0, 0, 0] }],
  ["no bar for an hour with no line", WEEK, [line(22, 10, 5, 1, 0), line(22, 14, 1, 2, 0)], { 0: [0, 2, 0], 4: [0, 1, 0] }],
  ["no bar for 10 minutes with no line", DAY, [line(22, 13, 25, 1, 0), line(22, 14, 1, 2, 0)], { 0: [0, 2, 0], 4: [0, 1, 0] }],
  ["no bar for 4 hours with no line", MONTH, [line(21, 21, 0, 1, 0), line(22, 14, 1, 2, 0)], { 0: [0, 2, 0], 4: [0, 1, 0] }],
  ["an hour from its first moment up to the next one's", WEEK, [line(22, 13, 0, 1, 0), line(22, 13, 59, 3, 0, 0, 0, 59), line(22, 14, 0, 4, 0)], { 0: [0, 4, 0], 1: [0, 2, 0] }],
  ["10 minutes from their first moment up to the next ones'", DAY, [line(22, 13, 50, 1, 0), line(22, 13, 59, 3, 0, 0, 0, 59), line(22, 14, 0, 4, 0)], { 0: [0, 4, 0], 1: [0, 2, 0] }],
  ["4 hours from their first moment up to the next ones'", MONTH, [line(22, 8, 0, 1, 0), line(22, 11, 59, 3, 0, 0, 0, 59), line(22, 12, 0, 4, 0)], { 0: [0, 4, 0], 1: [0, 2, 0] }],
  ["nothing from before the first bar, nor from after now", WEEK, [line(15, 14, 59, 9, 0, 0, 0, 59), line(15, 15, 0, 1, 0), line(22, 14, 4, 9, 0)], { 167: [0, 1, 0] }],
  ["nothing from before the first bar, nor from after now", DAY, [line(21, 14, 9, 9, 0, 0, 0, 59), line(21, 14, 10, 1, 0), line(22, 14, 4, 9, 0)], { 143: [0, 1, 0] }],
  ["nothing from before the first bar, nor from after now", MONTH, [line(-8, 15, 59, 9, 0, 0, 0, 59), line(-8, 16, 0, 1, 0), line(22, 14, 4, 9, 0)], { 179: [0, 1, 0] }],
];
for (const [what, range, lines, has] of BARS) {
  test(`the scaling chart of ${range} has ${what}`, () => {
    const { bars, up, down } = scalingChart(lines, NOW, range)!;
    assert.equal(bars.length, COUNTS[range]);
    const count = (percent: number, scale: number) => near((percent * scale) / 100);
    assert.deepEqual(Object.fromEntries(bars.flatMap((bar, i) => (bar === null ? [] : [[bars.length - 1 - i, [count(bar.running, up[0]!), count(bar.idle, up[0]!), count(bar.waiting, down.at(-1)!)]]]))), has);
  });
}

/** Each row is the lines, and the marks of each side, from the top down. */
const SCALES: [what: string, lines: Line[], up: number[], down: number[]][] = [
  ["nothing at all", [line(22, 9, 5, 0, 0)], [2, 1, 0], [0, 1, 2]],
  ["2 machines and 2 runs that wait", [line(22, 9, 5, 2, 0, 2, 2)], [2, 1, 0], [0, 1, 2]],
  ["an odd number on each side, which differ", [line(22, 9, 5, 4, 5), line(22, 7, 5, 1, 0, 1, 3)], [10, 5, 0], [0, 2, 4]],
  ["a mean just over an even number", [line(22, 9, 5, 4, 0, 0, 6), line(22, 9, 6, 5, 0, 0, 7)], [6, 3, 0], [0, 4, 8]],
  ["the largest mean and not the largest line", [line(22, 9, 5, 8, 0), line(22, 9, 6, 0, 0)], [4, 2, 0], [0, 1, 2]],
];
for (const [what, lines, up, down] of SCALES) {
  test(`the scaling chart's scales for ${what} go to ${up[0]} and ${down.at(-1)}, at each range`, () => {
    for (const range of [DAY, WEEK, MONTH]) {
      const chart = scalingChart(lines, NOW, range)!;
      assert.deepEqual([chart.up, chart.down], [up, down], range);
    }
  });
}

const DAYS = ["Wed 16", "Thu 17", "Fri 18", "Sat 19", "Sun 20", "Mon 21", "Tue 22"];
const HOURS = ["18:00", "22:00", "02:00", "06:00", "10:00", "14:00"];
const FIFTHS = ["Fri 27", "Wed 2", "Mon 7", "Sat 12", "Thu 17", "Tue 22"];
/** Each row is the range, now, the bar at which the first mark is, how many bars the marks are apart, and the marks. */
const MARKS: [what: string, range: Range, now: [hour: number, minute: number], first: number, apart: number, marks: string[]][] = [
  ["where each day starts, in the middle of a day", WEEK, [14, 3], 9, 24, DAYS],
  ["where each day starts, in the last hour of a day, when the first bar starts one", WEEK, [23, 3], 0, 24, DAYS],
  ["where each day starts, in the first hour of a day, when the last bar starts one", WEEK, [0, 3], 23, 24, DAYS],
  ["each 4 hours back from the last whole hour, just after that", DAY, [14, 3], 23, 24, HOURS],
  ["each 4 hours back from the last whole hour, just before the next", DAY, [14, 59], 18, 24, HOURS],
  ["where each fifth day back from today starts, in the middle of a day", MONTH, [14, 3], 26, 30, FIFTHS],
  ["where each fifth day back from today starts, in the last bar of a day", MONTH, [23, 3], 24, 30, FIFTHS],
  ["where each fifth day back from today starts, in the first bar of a day", MONTH, [0, 3], 29, 30, FIFTHS],
];
for (const [what, range, [hour, minute], first, apart, marks] of MARKS) {
  test(`the scaling chart of ${range} has a mark ${what}`, () => {
    const { ticks } = scalingChart([line(22, hour, 1, 1, 0)], new Date(2026, 11, 22, hour, minute).getTime(), range)!;
    assert.deepEqual(ticks.map(({ name, at }) => [name, near(at)]), marks.map((mark, i) => [mark, near((100 * (first + apart * i)) / COUNTS[range])]));
  });
}

/** Each row is the range, a time zone, now, and the marks, each with the bar at which it is. */
const ZONE_MARKS: [what: string, range: Range, zone: string, now: string, marks: [name: string, bar: number][]][] = [
  ["at the clock's whole hours where that is half an hour off", DAY, "Asia/Kolkata", "2026-12-22T08:33:00Z", [["18:00", 23], ["22:00", 47], ["02:00", 71], ["06:00", 95], ["10:00", 119], ["14:00", 143]]],
  ["where each day starts, also before a day with an hour less", WEEK, "America/New_York", "2026-03-12T16:00:00Z", [["Fri 6", 12], ["Sat 7", 36], ["Sun 8", 60], ["Mon 9", 83], ["Tue 10", 107], ["Wed 11", 131], ["Thu 12", 155]]],
  ["where each fifth day starts, also before a day with an hour less", MONTH, "America/New_York", "2026-03-12T16:00:00Z", [["Sun 15", 26], ["Fri 20", 56], ["Wed 25", 86], ["Mon 2", 116], ["Sat 7", 146], ["Thu 12", 176]]],
];
for (const [what, range, zone, now, marks] of ZONE_MARKS) {
  test(`the scaling chart of ${range} has its marks ${what}`, (t) => {
    setEnv(t, "TZ", zone);
    const { ticks } = scalingChart([{ time: now, own: 1, rented: 0, running: 0, waiting: 0 }], Date.parse(now), range)!;
    assert.deepEqual(ticks.map(({ name, at }) => [name, near((at * COUNTS[range]) / 100)]), marks);
  });
}

/** Each row is the range, the day and the hour of which the lines are, 10 minutes past it, and when the bar starts, as pointing at it says. The day isn't that of NOW. */
const TIPS: [range: Range, day: number, hour: number, starts: string][] = [[DAY, 21, 15, "Mon 21 15:10"], [WEEK, 17, 10, "Thu 17 10:00"], [MONTH, 17, 10, "Thu 17 08:00"]];
for (const [range, day, hour, starts] of TIPS) {
  test(`pointing at a bar of the scaling chart of ${range} says its day, when it starts and the means`, () => {
    const lines = [line(day, hour, 10, 4, 2, 4, 2), line(day, hour, 11, 4, 2, 5, 2), line(day, hour, 12, 4, 2, 4, 3), line(day, hour, 13, 4, 2, 5, 2)];
    assert.deepEqual(scalingChart(lines, NOW, range)!.bars.filter((bar) => bar !== null).map(({ tip }) => tip), [`${starts} · 6.0 machines up, 4.5 with a run · 2.3 runs waiting`]);
  });
}

/** Each row is the range, a time zone, now, the moments that have a line, and how what pointing at the last two bars says starts, up to how many machines were up. */
const ZONES: [what: string, range: Range, zone: string, now: string, times: string[], tips: [string, string]][] = [
  ["are the clock's where that is half an hour off", WEEK, "Asia/Kolkata", "2026-12-22T08:33:00Z", ["2026-12-22T08:29:00Z", "2026-12-22T08:31:00Z"], ["Tue 22 13:00 · 1.0", "Tue 22 14:00 · 1.0"]],
  ["are two for an hour that the clock has twice", WEEK, "America/New_York", "2026-11-01T06:33:00Z", ["2026-11-01T05:31:00Z", "2026-11-01T06:31:00Z"], ["Sun 1 01:00 · 1.0", "Sun 1 01:00 · 1.0"]],
  ["start at the clock's midnight also on a day with an hour twice", MONTH, "America/New_York", "2026-11-01T10:00:00Z", ["2026-11-01T04:30:00Z", "2026-11-01T08:59:00Z", "2026-11-01T09:00:00Z"], ["Sun 1 00:00 · 1.5", "Sun 1 04:00 · 3.0"]],
];
for (const [what, range, zone, now, times, tips] of ZONES) {
  test(`the bars of the scaling chart of ${range} ${what}`, (t) => {
    setEnv(t, "TZ", zone);
    // Three lines have 1, 2 and 3 machines, so that the mean says which of them a bar has.
    const { bars } = scalingChart(times.map((time, i) => ({ time, own: times.length === 3 ? i + 1 : 1, rented: 0, running: 0, waiting: 0 })), Date.parse(now), range)!;
    assert.deepEqual(bars.slice(-2).map((bar) => bar?.tip.split(" machines")[0]), tips);
  });
}

/** Each row is the range and lines that are all outside it. */
const NONE: [what: string, range: Range, lines: Line[]][] = [
  ["no line", WEEK, []],
  ["only lines of before and after them", WEEK, [line(15, 14, 0, 1, 1), line(22, 15, 0, 1, 1)]],
  ["only lines of before and after them", DAY, [line(21, 14, 0, 1, 1), line(22, 15, 0, 1, 1)]],
  ["only lines of before and after them", MONTH, [line(-8, 14, 0, 1, 1), line(22, 15, 0, 1, 1)]],
];
for (const [what, range, lines] of NONE) {
  test(`there is no scaling chart of ${range} with ${what}`, () => assert.equal(scalingChart(lines, NOW, range), null));
}

const HOUR = 60 * 60_000;
/** How long each range is. */
const LENGTHS = { [DAY]: 24 * HOUR, [WEEK]: 7 * 24 * HOUR, [MONTH]: 30 * 24 * HOUR };
/** The time that is this long before NOW. */
const timeAgo = (ms: number) => new Date(NOW - ms).toISOString();
/** A run that waited for so many seconds, or that doesn't say, and that ended an hour ago, or so long before NOW. */
const run = (waited?: number, before = HOUR) => ({ time: timeAgo(before),...(waited === undefined ? {} : { waited }) });

/** Each row is the range, the runs and their median wait. */
const WAITS: [what: string, range: Range, uses: ReturnType<typeof run>[], median: string | null][] = [
  ["the one in the middle, by size and not as text, wherever it is in the list", WEEK, [run(10), run(100), run(9)], "10s"],
  ["the mean of the two in the middle, in whole seconds", WEEK, [run(50), run(1), run(45), run(900)], "48s"],
  ["that of the runs that say how long they waited", WEEK, [run(), run(7), run(), run()], "7s"],
  ["0s when most runs didn't wait", WEEK, [run(0), run(0), run(30)], "0s"],
  ["seconds up to a minute", WEEK, [run(59)], "59s"],
  ["a minute that the mean is rounded up to", WEEK, [run(59), run(60)], "1m 00s"],
  ["minutes with two digits of seconds", WEEK, [run(125)], "2m 05s"],
  ["an hour from 60 minutes on", WEEK, [run(3600)], "1h 00m"],
  ["hours with two digits of minutes", WEEK, [run(3900)], "1h 05m"],
  ["none with no run", WEEK, [], null],
  ["none when no run says how long it waited", WEEK, [run()], null],
  ...([DAY, WEEK, MONTH] as const).flatMap((range): typeof WAITS => [
    ["that of the runs in the range, up to now", range, [run(5, LENGTHS[range] - 1), run(7, 0), run(500, LENGTHS[range]), run(600, LENGTHS[range]), run(700, -1), run(800, -1)], "6s"],
    ["none with only runs of before and after it", range, [run(5, LENGTHS[range]), run(7, -1)], null],
  ]),
];
for (const [what, range, uses, median] of WAITS) {
  test(`the median wait of ${range} is ${what}`, () => assert.equal(medianWait(uses, NOW, range), median));
}

/** What the scaler did an hour ago, or so long before NOW, to these machines. */
const did = (what: string, machines?: unknown, before = HOUR) => ({ time: timeAgo(before), did: what, ...(machines === undefined ? {} : { machines }) });

/** Each row is the range, what the scaler did, and the rents and the refusals. */
const RENTS: [what: string, range: Range, lines: ReturnType<typeof did>[], figures: { rents: number; refused: number } | null][] = [
  ["each machine of a rent", WEEK, [did("rented", ["rent-1", "rent-2"]), did("rented", ["rent-3"])], { rents: 3, refused: 0 }],
  ["each refusal once, also one that names no machine", WEEK, [did("refused", []), did("refused", ["rent-1"])], { rents: 0, refused: 2 }],
  ["no machine that was given back and no change of the level", WEEK, [did("gave-back", ["rent-1"]), did("level")], { rents: 0, refused: 0 }],
  ["no rent whose machines aren't a list", WEEK, [did("rented"), did("rented", "rent-1"), did("rented", ["rent-2"])], { rents: 1, refused: 0 }],
  ["nothing at all when nothing was kept", WEEK, [], null],
  ...([DAY, WEEK, MONTH] as const).flatMap((range): typeof RENTS => [
    ["only what is in the range, up to now", range, [LENGTHS[range] - 1, 0, LENGTHS[range], -1].flatMap((before, i) => [did("rented", Array.from({ length: 10 ** i }, () => "rent-1"), before), did("refused", [], before)]), { rents: 11, refused: 2 }],
    ["0 when all that was kept is of before it", range, [did("rented", ["rent-1"], LENGTHS[range]), did("refused", [], LENGTHS[range])], { rents: 0, refused: 0 }],
  ]),
];
for (const [what, range, lines, figures] of RENTS) {
  test(`the rents and refusals of ${range} count ${what}`, () => assert.deepEqual(rentsOf(lines, NOW, range), figures));
}

/** A stretch of a rented machine between two moments, at that price for an hour, with a run for that many hours of it. */
const stretch = (from: number, to: number, price: number, busy: number) => ({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), price, busy: busy * 3600 });
/** The same, by how many hours before NOW it is. */
const ago = (from: number, to: number, price: number, busy: number) => stretch(NOW - from * HOUR, NOW - to * HOUR, price, busy);
/** Each row is the stretches in a range of `long` hours, and the two figures. */
const FIGURES: [what: string, stretches: (long: number) => ReturnType<typeof stretch>[], share: string, idle: string][] = [
  ["a stretch inside it", () => [ago(5, 1, 0.5, 3)], "75%", "$0.50"],
  ["stretches at two prices", () => [ago(5, 1, 0.5, 3), ago(4, 2, 2, 1)], "67%", "$2.50"],
  ["a stretch that starts before it, for its part inside", (long) => [ago(long + 3, long - 1, 1, 1), ago(5, 1, 0.5, 3)], "65%", "$1.25"],
  ["a stretch that ends after now, since the clock was set back, for its part before", () => [ago(1, -3, 1, 1), ago(5, 1, 0.5, 3)], "65%", "$1.25"],
  ["no idle time", () => [ago(3, 1, 1, 2)], "100%", "$0.00"],
  ["no run", () => [ago(3, 1, 1, 0)], "0%", "$2.00"],
  ["no stretch", () => [], "–", "–"],
  ["only stretches from before it", (long) => [ago(long + 3, long, 1, 1)], "–", "–"],
];
for (const [what, stretches, share, idle] of FIGURES) {
  test(`the rented time with a run and the idle cost of each range are ${share} and ${idle} with ${what}`, () => {
    for (const [range, long] of [[DAY, 24], [WEEK, 7 * 24], [MONTH, 30 * 24]] as const) {
      const cost = rentedCost(stretches(long), NOW, range);
      assert.deepEqual([cost.share, cost.idle, cost.bars === null], [share, idle, share === "–"], range);
    }
  });
}

/** Each row is the stretches in a range of `long` hours that say nothing of their runs, and whether the range has some of their time. */
const LEFT_OUT: [what: string, left: (long: number) => ReturnType<typeof stretch>[], uncounted: boolean][] = [
  ["one inside it", () => [ago(5, 1, 5, 0)], true],
  ["one that starts before it", (long) => [ago(long + 3, long - 1, 5, 0)], true],
  ["one that ends as it starts", (long) => [ago(long + 3, long, 5, 0)], false],
  ["one that starts after now, since the clock was set back", () => [ago(-1, -3, 5, 0)], false],
  ["none", () => [], false],
];
for (const [what, left, uncounted] of LEFT_OUT) {
  test(`of the stretches that aren't counted, each range ${uncounted ? "says that it has" : "has no"} time with ${what}, and they change no figure`, () => {
    for (const [range, long] of [[DAY, 24], [WEEK, 7 * 24], [MONTH, 30 * 24]] as const) {
      assert.deepEqual(rentedCost([], NOW, range, left(long)), { share: "–", idle: "–", bars: null, uncounted }, range);
      const counted = [ago(5, 1, 0.5, 3)];
      assert.deepEqual(rentedCost(counted, NOW, range, left(long)), { ...rentedCost(counted, NOW, range, []), uncounted }, range);
    }
  });
}

/** A moment of a day of December by the local time. */
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const EACH = [DAY, WEEK, MONTH];
/** Each row is the ranges, the stretches, and the bars that aren't empty, by how many days before today each is: its two parts in percent of the dearest day, and what pointing at it says. */
const COSTS: [what: string, ranges: Range[], stretches: ReturnType<typeof stretch>[], bars: Record<number, [running: number, idle: number, tip: string]>][] = [
  ["a stretch over midnight on both of its days", EACH, [stretch(at(21, 20), at(22, 2), 1, 3)], { 0: [25, 25, "Tue 22 · $2.00"], 1: [50, 50, "Mon 21 · $4.00"] }],
  ["the stretches of a day together, each at its price", EACH, [stretch(at(22, 1), at(22, 3), 1, 2), stretch(at(22, 2), at(22, 4), 3, 0)], { 0: [25, 75, "Tue 22 · $8.00"] }],
  ["also the days before the range, at 24 hours", EACH, [stretch(at(16, 0), at(16, 2), 3, 1), stretch(at(22, 10), at(22, 12), 1.5, 2)], { 0: [50, 0, "Tue 22 · $3.00"], 6: [50, 50, "Wed 16 · $6.00"] }],
  ["nothing from after now", EACH, [stretch(at(22, 13, 3), at(22, 17, 3), 1, 4)], { 0: [100, 0, "Tue 22 · $1.00"] }],
  ["nothing with rented time only between the range's start and the first day's", [WEEK], [stretch(at(15, 16), at(15, 20), 1, 2)], {}],
  ["nothing with rented time only between the range's start and the first day's", [MONTH], [stretch(at(-8, 16), at(-8, 20), 1, 2)], {}],
];
for (const [what, ranges, stretches, has] of COSTS) {
  test(`Cost a day of ${ranges.join(", ")} has ${what}`, () => {
    for (const range of ranges) {
      const bars = rentedCost(stretches, NOW, range).bars!;
      assert.equal(bars.length, range === MONTH ? 30 : 7, range);
      const all = bars.map(({ running, idle, tip }) => [near(running), near(idle), tip]);
      const names = bars.map((_, i) => new Date(2026, 11, 22 - (bars.length - 1 - i))).map((date) => [["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getDay()]!, date.getDate()] as const);
      assert.deepEqual(all, names.map(([name, day], i) => has[bars.length - 1 - i] ?? [0, 0, `${name} ${day} · $0.00`]), range);
      assert.deepEqual(bars.map(({ day, sum }) => [day, sum]), names.map(([name], i) => [name, all[i]![2]!.toString().split(" · ")[1]]), "the day and the sum by themselves");
    }
  });
}

/** Each row is now, and a stretch from one midnight in New York to the next, on a day of so many hours. */
const LONG_DAYS: [hours: number, now: string, from: string, to: string, tip: string][] = [
  [23, "2026-03-09T16:00:00Z", "2026-03-08T05:00:00Z", "2026-03-09T04:00:00Z", "Sun 8 · $23.00"],
  [25, "2026-11-02T17:00:00Z", "2026-11-01T04:00:00Z", "2026-11-02T05:00:00Z", "Sun 1 · $25.00"],
];
for (const [hours, now, from, to, tip] of LONG_DAYS) {
  test(`Cost a day has a whole day of ${hours} hours in one bar`, (t) => {
    setEnv(t, "TZ", "America/New_York");
    const { bars } = rentedCost([stretch(Date.parse(from), Date.parse(to), 1, 0)], Date.parse(now), WEEK);
    assert.deepEqual(bars!.filter(({ idle }) => idle > 0).map((bar) => bar.tip), [tip]);
  });
}

/** A line of when that many runs waited. */
const waits = (day: number, hour: number, minute: number, waiting: number, second = 0) => line(day, hour, minute, 1, 0, 0, waiting, second);
/** The rows of the grid at each range, from the top down. */
const ROWS = { [DAY]: DAYS, [WEEK]: DAYS, [MONTH]: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] };

/** Each row is the range, the lines, and the cells that have one, by their row and hour, as how opaque each is. It is null for no grid. */
const GRIDS: [what: string, range: Range, lines: Line[], cells: Record<string, Record<number, number>> | null][] = [
  ["the mean of the lines of an hour, and others by their share of the largest", WEEK, [waits(17, 10, 0, 6), waits(22, 14, 1, 1), waits(17, 10, 59, 2, 59), waits(16, 0, 0, 2), waits(16, 23, 9, 3)], { "Wed 16": { 0: 0.65, 23: 0.825 }, "Thu 17": { 10: 1 }, "Tue 22": { 14: 0.475 } }],
  ["the last 7 days, and not just its own day", DAY, [waits(16, 9, 0, 4), waits(22, 9, 0, 2)], { "Wed 16": { 9: 1 }, "Tue 22": { 9: 0.65 } }],
  ["the mean over the same weekday of each week", MONTH, [waits(1, 9, 0, 4), waits(8, 9, 0, 2), waits(22, 9, 0, 0), waits(20, 9, 0, 4), waits(21, 9, 0, 1)], { Mon: { 9: 0.475 }, Tue: { 9: 0.65 }, Sun: { 9: 1 } }],
  ["0 for an hour in which no run waited, which isn't one with no line", WEEK, [waits(22, 9, 0, 0), waits(22, 10, 0, 1)], { "Tue 22": { 9: 0, 10: 1 } }],
  ["only 0 when no run waited at all", MONTH, [waits(22, 9, 0, 0)], { Tue: { 9: 0 } }],
  ["nothing from before its first day, nor from after now", WEEK, [waits(15, 23, 59, 9, 59), waits(16, 0, 0, 1), waits(22, 14, 4, 9)], { "Wed 16": { 0: 1 } }],
  ["nothing from before the 30 times 24 hours, nor from after now", MONTH, [waits(-8, 13, 0, 9), waits(-8, 14, 2, 9, 59), waits(-8, 14, 3, 1), waits(22, 9, 0, 2), waits(22, 14, 4, 9)], { Tue: { 9: 1 }, Sun: { 14: 0.65 } }],
  ["its rows with a line of just 24 hours ago", DAY, [waits(21, 14, 3, 1)], { "Mon 21": { 14: 1 } }],
  ["no cell with a line when the only ones are of before its first day", WEEK, [waits(15, 14, 3, 1)], {}],
  ["no rows with no line", WEEK, [], null],
  ["no rows with only lines of before and after the 24 hours", DAY, [waits(21, 14, 2, 1), waits(22, 14, 4, 1)], null],
  ["no rows with only lines of before and after the 7 times 24 hours", WEEK, [waits(15, 14, 2, 1), waits(22, 14, 4, 1)], null],
  ["no rows with only lines of before and after the 30 times 24 hours", MONTH, [waits(-8, 14, 2, 1), waits(22, 14, 4, 1)], null],
];
for (const [what, range, lines, cells] of GRIDS) {
  test(`the grid of when runs wait at ${range} has ${what}`, () => {
    const grid = waitsGrid(lines, NOW, range);
    if (grid === null || cells === null) return assert.equal(grid, cells);
    assert.deepEqual(grid.map((row) => [row.name, row.cells.length]), ROWS[range].map((name) => [name, 24]));
    const has = grid.map((row) => [row.name, Object.fromEntries(row.cells.flatMap((cell, hour) => (cell === null ? [] : [[hour, near(cell.opacity)]])))] as const);
    assert.deepEqual(Object.fromEntries(has.filter(([, those]) => Object.keys(those).length > 0)), cells);
  });
}

/** What pointing at the cells that have a line says, from the top down. */
const tipsOf = (lines: Line[], now: number, range: Range) => waitsGrid(lines, now, range)!.flatMap(({ cells }) => cells.flatMap((cell) => (cell === null ? [] : [cell.tip])));

for (const [range, days] of [[DAY, ["Thu 17", "Tue 22"]], [WEEK, ["Thu 17", "Tue 22"]], [MONTH, ["Tue", "Thu"]]] as const) {
  test(`pointing at a cell of the grid of when runs wait at ${range} says its day, its hour and the mean, also of 0`, () => {
    const lines = [4, 4, 4, 5, 4].map((waiting, minute) => waits(17, 10, minute, waiting));
    const said = { "Thu 17": "10:00 · 4.2", "Tue 22": "09:00 · 0.0", Tue: "09:00 · 0.0", Thu: "10:00 · 4.2" };
    assert.deepEqual(tipsOf([...lines, waits(22, 9, 5, 0)], NOW, range), days.map((day) => `${day} ${said[day]} runs waiting on average`));
  });
}

const TO_NOVEMBER = ["Mon 26", "Tue 27", "Wed 28", "Thu 29", "Fri 30", "Sat 31", "Sun 1"];
/** Each row is now, the lines as when each is of and how many runs waited, the names of the grid's rows at 7 days in New York, and what pointing at the cells that have a line says, up to the mean. */
const NEW_YORK: [what: string, now: string, lines: [time: string, waiting: number][], names: string[], tips: string[]][] = [
  ["one cell for an hour that the clock has twice", "2026-11-01T06:33:00Z", [["2026-11-01T05:31:00Z", 1], ["2026-11-01T06:31:00Z", 3]], TO_NOVEMBER, ["Sun 1 01:00 · 2.0"]],
  ["a row for each day, late on a day with an hour more", "2026-11-02T04:30:00Z", [["2026-10-26T05:00:00Z", 1]], TO_NOVEMBER, ["Mon 26 01:00 · 1.0"]],
  ["nothing of the day a month before that has the name of one of its rows", "2027-03-16T18:03:00Z", [["2027-02-16T14:00:00Z", 9], ["2027-03-16T13:00:00Z", 1]], ["Wed 10", "Thu 11", "Fri 12", "Sat 13", "Sun 14", "Mon 15", "Tue 16"], ["Tue 16 09:00 · 1.0"]],
];
for (const [what, now, lines, names, tips] of NEW_YORK) {
  test(`the grid of when runs wait has ${what}`, (t) => {
    setEnv(t, "TZ", "America/New_York");
    const all = lines.map(([time, waiting]) => ({ time, own: 1, rented: 0, running: 0, waiting }));
    assert.deepEqual(waitsGrid(all, Date.parse(now), WEEK)!.map(({ name }) => name), names);
    assert.deepEqual(tipsOf(all, Date.parse(now), WEEK), tips.map((tip) => `${tip} runs waiting on average`));
  });
}
