import assert from "node:assert/strict";
import { test } from "node:test";
import { chartOf } from "../../herdr/mods/hive/chart.js";
import { machinesOf } from "../../herdr/mods/hive/used.js";

/** A Tuesday. The last bar of the chart of 24 hours is from 10:07, and the one before it from 9:37. */
const NOW = new Date(2026, 11, 15, 10, 37).getTime();
const MINUTE = 60_000;
/** What makes it the chart of the last 5 days, whose last bar is from 8:07, and the one before it from 5:37. */
const DAYS = { hours: 5 * 24, byDay: true };

/** A run that ended so many minutes ago, after so many minutes. */
const run = (ago: number, minutes: number, on: string | null = null) => ({ on, ended: new Date(NOW - ago * MINUTE).toISOString(), seconds: minutes * 60 });
const chart = (ran: ReturnType<typeof run>[], more: object = {}) =>
  chartOf(ran, machinesOf(["you@mini-1", "mini-2"], []), { since: new Date(2026, 10, 1).toISOString(), now: NOW, hours: 24, bars: 48, width: 800, ...more });

test("the chart has 48 bars, and one stacks its machines in their order and colours, this Mac at the bottom", () => {
  const { bars, scale } = chart([run(10, 5, "mini-2"), run(5, 8, "you@mini-1"), run(2, 10)]);
  assert.equal(bars.length, 48);
  assert.equal(scale.at(-1), 40);
  assert.deepEqual(bars.at(-1)!.parts, [
    { on: null, color: "#ffaf00", percent: 25 },
    { on: "you@mini-1", color: "#875f00", percent: 20 },
    { on: "mini-2", color: "#ffffd7", percent: 12.5 },
  ]);
  assert.ok(bars.slice(0, -1).every(({ parts, tip }) => parts.length === 0 && tip === null), "the others are empty");
});

/** Each row is the runs, the minutes in each bar that has any, by how many bars it is before the last, and what differs from the chart of 24 hours. */
const SPREAD: [what: string, ran: ReturnType<typeof run>[], minutes: Record<number, number>, more?: object][] = [
  ["in one half hour", [run(5, 10)], { 0: 10 }],
  ["that ended as its half hour did", [run(30, 10)], { 1: 10 }],
  ["over the edge of two", [run(20, 15)], { 0: 10, 1: 5 }],
  ["over three", [run(20, 50)], { 0: 10, 1: 30, 2: 10 }],
  ["that began before the chart does", [run(24 * 60 - 10, 60)], { 47: 10 }],
  ["beside another on the same machine", [run(5, 20), run(10, 20)], { 0: 40 }],
  ["in one bar of 2½ hours", [run(5, 90)], { 0: 90 }, DAYS],
  ["over the edge of two bars of 2½ hours", [run(135, 60)], { 0: 15, 1: 45 }, DAYS],
];
for (const [what, ran, minutes, more] of SPREAD) {
  test(`a run ${what} counts for as long as it went on in each bar`, () => {
    const { bars, scale } = chart(ran, more);
    const found = bars.flatMap(({ parts }, i) => parts.map(({ percent }) => [47 - i, (percent * scale.at(-1)!) / 100] as const));
    assert.deepEqual(Object.fromEntries(found), minutes);
  });
}

/** Each row is the minutes of the highest bar, and the figures that fit it. */
const SCALES: [highest: number, scale: number[]][] = [
  [0, [0, 5, 10, 15, 20]],
  [68.5, [0, 20, 40, 60, 80]],
  [80, [0, 20, 40, 60, 80]],
  [80.1, [0, 30, 60, 90, 120]],
  [304, [0, 90, 180, 270, 360]],
  [481, [0, 180, 360, 540, 720]],
];
for (const [highest, scale] of SCALES) {
  test(`the scale for ${highest} minutes goes to ${scale.at(-1)}`, () => {
    // Runs of at most 20 minutes, all at once.
    const ran = Array.from({ length: Math.ceil(highest / 20) }, (_, i) => run(1, Math.min(20, highest - 20 * i)));
    assert.deepEqual(chart(ran).scale, scale);
  });
}

/** Each row is what differs from the chart of 24 hours, and how long ago and when each label says. */
const LABELS: [what: string, more: object, labels: [ago: string, at: string][]][] = [
  ["24 hours are five times, each with its time of day", {}, [["24h ago", "03:07"], ["18h ago", "09:07"], ["12h ago", "15:07"], ["6h ago", "21:07"], ["now", "03:07"]]],
  ["5 days are six times, each with its day", DAYS, [["5d ago", "Thu"], ["4d ago", "Fri"], ["3d ago", "Sat"], ["2d ago", "Sun"], ["1d ago", "Mon"], ["now", "Tue"]]],
];
for (const [what, more, labels] of LABELS) {
  test(`below the chart of ${what}`, () => {
    const now = new Date(2026, 11, 15, 3, 7).getTime();
    assert.deepEqual(chart([], { now, ...more }).labels.map(({ ago, at }) => [ago, at]), labels);
  });
}

/** Each row is the runs, how many bars before the last, what pointing at that one says, and what differs from the chart of 24 hours. */
const TIPS: [what: string, ran: ReturnType<typeof run>[], back: number, tip: string, more?: object][] = [
  ["its half hour, its total and each machine, by its short name", [run(35, 9, "you@mini-1"), run(32, 19)], 1, "09:37 to 10:07 · 28m · This Mac 19m · mini-1 9m"],
  ["that the last one goes up to now", [run(1, 0.75)], 0, "10:07 to now · 45s · This Mac 45s"],
  ["the hours of more than 60 minutes", [run(1, 25), run(1, 25), run(1, 18.2, "mini-2")], 0, "10:07 to now · 1h 8m · This Mac 50m · mini-2 18m"],
  ["whole hours with no minutes", Array.from({ length: 6 }, () => run(1, 20)), 0, "10:07 to now · 2h 0m · This Mac 2h 0m"],
  ["a minute for what rounds to 60 seconds", [run(1, 59.7 / 60)], 0, "10:07 to now · 1m · This Mac 1m"],
  ["in the chart of 5 days, the day that it starts on, also when it goes over midnight", [run(10 * 60, 150)], 4, "Mon 22:07 to 00:37 · 2h 30m · This Mac 2h 30m", DAYS],
  ["in the chart of 5 days, the day of the last one, which goes up to now", [run(1, 19), run(100, 9, "you@mini-1")], 0, "Tue 08:07 to now · 28m · This Mac 19m · mini-1 9m", DAYS],
];
for (const [what, ran, back, tip, more] of TIPS) {
  test(`pointing at a bar says ${what}`, () => assert.equal(chart(ran, more).bars.at(-1 - back)!.tip, tip));
}

test("a bar over a change of the clocks is as long as the others, and says the local times", (t) => {
  const { TZ } = process.env;
  t.after(() => {
    if (TZ === undefined) delete process.env.TZ;
    else process.env.TZ = TZ;
  });
  process.env.TZ = "America/New_York"; // Its clocks went back an hour at 06:00 in UTC.
  const { bars } = chart([{ on: null, ended: "2026-11-01T07:00:00.000Z", seconds: 150 * 60 }], { now: Date.parse("2026-11-01T12:00:00.000Z"), ...DAYS });
  assert.deepEqual(bars.flatMap(({ tip }, i) => (tip === null ? [] : [[47 - i, tip]])), [[2, "Sun 00:30 to 02:00 · 2h 30m · This Mac 2h 30m"]]);
});

/** Each row is the runs, when the first one ever ended, how wide the plot is, what the empty part says over which share of it, and what differs from the chart of 24 hours. */
const NOTES: [what: string, ran: ReturnType<typeof run>[], since: number | null, width: number, note: object | null, more?: object][] = [
  ["with room for it", [run(5, 10), run(12 * 60 - 10, 5)], 12 * 60 - 10, 800, { text: "nothing counted before 14 Dec", share: 50 }],
  ["with no room for it", [run(12 * 60 - 10, 5)], 12 * 60 - 10, 200, null],
  ["with a first run from before the chart", [run(5, 10)], 25 * 60, 800, null],
  ["with a first run that goes over the chart's start", [run(24 * 60 - 10, 20)], 24 * 60 - 10, 800, null],
  ["with no runs", [], null, 800, null],
  ["with a first run of days before the chart, which is among the runs", [run(5, 10), run(60 * 60 - 10, 5)], 60 * 60 - 10, 800, null],
  ["with room for it in the chart of 5 days", [run(5, 10), run(60 * 60 - 10, 5)], 60 * 60 - 10, 800, { text: "nothing counted before 12 Dec", share: 50 }, DAYS],
  ["with no room for it in the chart of 5 days", [run(5, 10), run(60 * 60 - 10, 5)], 60 * 60 - 10, 200, null, DAYS],
];
for (const [what, ran, since, width, note, more] of NOTES) {
  test(`the chart ${note === null ? "doesn't say" : "says"} since when runs are counted ${what}`, () => {
    assert.deepEqual(chart(ran, { since: since === null ? null : run(since, 0).ended, width, ...more }).note, note);
  });
}
