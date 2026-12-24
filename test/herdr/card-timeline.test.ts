// Starts hive: none
// The rows of the table in the tile Card timeline of hive-v3, the figures over it and the
// places in its chart, from the lines of a card's run. card-timeline-log.test.ts has which
// lines these are, and card-timeline-tile.test.ts how the three are drawn.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chartOf, figuresOf, rowsOf } from "../../herdr/mods/hive/card-timeline.js";

/** That time of the day by the local clock, as the rows have it. */
const at = (hour: number, minute: number) => new Date(2026, 11, 23, hour, minute);
const NOW = at(14, 22).getTime();
const line = (hour: number, minute: number, step: string, event: string, more: object = {}) => ({ time: at(hour, minute).toISOString(), step, event, ...more });
const PLANNED = [line(13, 1, "plan", "started"), line(13, 4, "plan", "done", { seconds: 185, cost: 0.114, next: "build" })];
const PLAN_ROW = ["13:01", "plan", "3m", "$0.11", "done", "to build"];
const ASKED = [line(12, 40, "plan", "started"), line(12, 49, "plan", "needs-human", { seconds: 540, cost: 1 })];
const ASKED_ROW = ["12:40", "plan", "9m", "$1.00", "asked you", ""];

/** Each row is a run, the process of the hive that runs the card, or null, its lines, and the rows of the table, the newest first. */
const RUNS: [what: string, pid: number | null, lines: ReturnType<typeof line>[], rows: string[][]][] = [
  ["with no line", 7, [], []],
  ["with a step that still runs", 7, [...PLANNED, line(13, 4, "build", "started")], [["13:04", "build", "1h 18m", "–", "running", ""], PLAN_ROW]],
  ["with a wait that was answered", null, [...ASKED, ...PLANNED], [PLAN_ROW, ["12:49", "–", "12m", "–", "waited for you", ""], ASKED_ROW]],
  ["with a wait that goes on", null, ASKED, [["12:49", "–", "1h 33m", "–", "waited for you", ""], ASKED_ROW]],
  ["that was sent back", null, [line(13, 32, "review", "started"), line(13, 40, "review", "done", { seconds: 480, cost: 0.6, next: "build", sentBack: true })], [["13:32", "review", "8m", "$0.60", "sent back", "to build"]]],
  ["with a step that failed, one that crashed and one that was killed", null, [
    line(9, 0, "plan", "started"), line(9, 2, "plan", "failed", { seconds: 120, cost: 12.5 }),
    line(10, 0, "plan", "started"), line(10, 1, "plan", "crashed", { seconds: 60, why: "The API\n  gave no answer" }),
    line(11, 0, "plan", "started"), line(11, 5, "plan", "killed", { seconds: 300 }),
  ], [
    ["11:00", "plan", "5m", "–", "killed", ""],
    ["10:00", "plan", "1m", "–", "crashed", "The API\n  gave no answer"],
    ["09:00", "plan", "2m", "$12.50", "failed", ""],
  ]],
  ["whose last step was stopped, since no hive runs the card", null, [...PLANNED, line(13, 4, "build", "started")], [["13:04", "build", "–", "–", "stopped", ""], PLAN_ROW]],
  ["with a step that was stopped and then resumed", 7, [line(13, 4, "build", "started"), line(14, 0, "build", "started")], [["14:00", "build", "22m", "–", "running", ""], ["13:04", "build", "–", "–", "stopped", ""]]],
  ["with a step that started later than now, as when the clock was set back", 7, [line(14, 30, "plan", "started")], [["14:30", "plan", "0m", "–", "running", ""]]],
  ["whose last step ended, though a hive runs the card", 7, PLANNED, [PLAN_ROW]],
  ["with tests, which have no row", 7, [
    line(13, 0, "build", "started"), line(13, 1, "build/tests", "started"), line(13, 2, "build/tests", "failed", { seconds: 60 }), line(13, 9, "build", "done", { seconds: 540, cost: 2, next: "review" }),
    line(13, 9, "review", "started"), line(13, 10, "review/tests", "started"),
  ], [["13:09", "review", "1h 13m", "–", "running", ""], ["13:00", "build", "9m", "$2.00", "done", "to review"]]],
  ["with a line that has no time and no cost", null, [line(13, 0, "plan", "started"), line(13, 1, "plan", "done", { next: "end" })], [["13:00", "plan", "–", "–", "done", "to end"]]],
  ["where the end of a step and the start of the next can't be read", null, [line(13, 0, "plan", "started"), line(13, 9, "build", "done", { seconds: 60, next: "review" })], [["13:00", "plan", "–", "–", "stopped", ""]]],
];
for (const [what, pid, lines, rows] of RUNS) {
  test(`the table of a run ${what} has a row for each step and each wait, the newest first`, () => {
    assert.deepEqual(rowsOf({ pid }, lines, NOW).map(({ at, step, took, cost, ended, then }) => [at, step, took, cost, ended, then]), rows);
  });
}

/** The chart of a card with these steps, 10 wide for each minute from `from` to NOW unless `width` is given. */
const chartFrom = (from: Date, pid: number | null, lines: ReturnType<typeof line>[], width = (NOW - from.getTime()) / 6000) => chartOf({ pid }, ["plan", "build"], lines, NOW, width)!;
const PLAN_AT_14 = [line(14, 0, "plan", "started"), line(14, 4, "plan", "done", { seconds: 240, next: "build" })];
/** The middles of the lanes of plan, build and the one after them. */
const [PLAN_Y, BUILD_Y, THIRD_Y] = [22, 42, 62];

/** Each row is a run that starts at 14:00, 22 minutes ago, in a chart 220 wide, with the process of the hive that runs the card, and then its bars and waits, each as its step, its left, its width and its words, its joining lines, each as its points and whether it is a send-back, the marks of its stopped steps, each as its step and its left, the step that runs, if any, and the runs of its tests, each as its step, its left, its width, or null for one that was stopped, how it went and how long it took. */
type Place = [step: string, left: number, width: number, words: string];
type Tests = [step: string, left: number, width: number | null, went: string, took: string];
const CHARTS: [what: string, pid: number | null, lines: ReturnType<typeof line>[], bars: Place[], waits: Place[], joins: [number[][], boolean][], stops: [string, number][], running?: string | undefined, tests?: Tests[]][] = [
  ["with a step that still runs", 7, [...PLAN_AT_14, line(14, 4, "build", "started")],
    [["plan", 0, 40, "4m"], ["build", 40, 180, "18m · now"]], [], [[[[40, PLAN_Y], [40, BUILD_Y]], false]], [], "build"],
  ["with a wait that was answered, and has room only for its time", null, [line(14, 0, "plan", "started"), line(14, 5, "plan", "needs-human", { seconds: 300 }), line(14, 15, "plan", "started"), line(14, 22, "plan", "done", { seconds: 420 })],
    [["plan", 0, 50, "5m"], ["plan", 150, 70, "7m"]], [["plan", 50, 100, "10m"]], [], []],
  ["with a wait that goes on, and has room for all its words", null, [line(14, 0, "build", "started"), line(14, 5, "build", "needs-human", { seconds: 300 })],
    [["build", 0, 50, "5m"]], [["build", 50, 170, "waits for you · 17m"]], [], []],
  ["with a wait that has no room for its time", 7, [line(14, 0, "plan", "started"), line(14, 5, "plan", "needs-human", { seconds: 300 }), line(14, 7, "plan", "started")],
    [["plan", 0, 50, "5m"], ["plan", 70, 150, "15m · now"]], [["plan", 50, 20, ""]], [], [], "plan"],
  ["that was sent back, by a step that isn't among the card's", null, [
    line(14, 0, "build", "started"), line(14, 6, "build", "done", { seconds: 360, next: "review" }), line(14, 6, "review", "started"), line(14, 10, "review", "done", { seconds: 240, next: "build", sentBack: true }),
    line(14, 10, "build", "started"), line(14, 22, "build", "done", { seconds: 720, next: "review" }),
  ], [["build", 0, 60, "6m"], ["review", 60, 40, "4m"], ["build", 100, 120, "12m"]], [], [[[[60, BUILD_Y], [60, THIRD_Y]], false], [[[100, THIRD_Y], [100, BUILD_Y]], true]], []],
  ["with a step that crashed and one that was killed, and time between them", null, [
    line(14, 0, "plan", "started"), line(14, 5, "plan", "crashed", { seconds: 300 }), line(14, 8, "plan", "started"), line(14, 13, "plan", "killed", { seconds: 300 }), line(14, 16, "build", "started"), line(14, 22, "build", "failed", { seconds: 360 }),
  ], [["plan", 0, 50, "5m"], ["plan", 80, 50, "5m"], ["build", 160, 60, "6m"]], [], [[[[50, PLAN_Y], [80, PLAN_Y]], false], [[[130, PLAN_Y], [130, BUILD_Y], [160, BUILD_Y]], false]], []],
  ["whose last step was stopped", null, [...PLAN_AT_14, line(14, 4, "build", "started")], [["plan", 0, 40, "4m"]], [], [], [["build", 40]]],
  ["with a step that was stopped and then resumed", 7, [...PLAN_AT_14, line(14, 4, "build", "started"), line(14, 12, "build", "started")],
    [["plan", 0, 40, "4m"], ["build", 120, 100, "10m · now"]], [], [[[[40, PLAN_Y], [40, BUILD_Y], [120, BUILD_Y]], false]], [["build", 40]], "build"],
  ["with a bar that is 30 wide, one with no time in its line and one of no length", null, [
    line(14, 0, "plan", "started"), line(14, 3, "plan", "failed", { seconds: 180 }), line(14, 3, "plan", "started"), line(14, 13, "plan", "done"), line(14, 22, "build", "started"), line(14, 22, "build", "crashed", { seconds: 0 }),
  ], [["plan", 0, 30, ""], ["plan", 30, 100, ""], ["build", 218, 2, ""]], [], [[[[130, PLAN_Y], [130, BUILD_Y], [218, BUILD_Y]], false]], []],
  ["with tests that still run", 7, [line(14, 0, "build", "started"), line(14, 1, "build/tests", "started")], [["build", 0, 220, "22m · now"]], [], [], [], "build", [["build", 10, 210, "running", "21m"]]],
  ["with tests that failed and then passed in one step", null, [
    line(14, 0, "build", "started"), line(14, 1, "build/tests", "started"), line(14, 4, "build/tests", "failed", { seconds: 180 }), line(14, 5, "build/tests", "started"), line(14, 10, "build/tests", "passed", { seconds: 300 }), line(14, 22, "build", "done", { seconds: 1320 }),
  ], [["build", 0, 220, "22m"]], [], [], [], undefined, [["build", 10, 30, "failed", "3m"], ["build", 50, 50, "passed", "5m"]]],
  ["with tests that were stopped and then run again", 7, [line(14, 0, "build", "started"), line(14, 1, "build/tests", "started"), line(14, 5, "build/tests", "started")],
    [["build", 0, 220, "22m · now"]], [], [], [], "build", [["build", 10, null, "stopped", ""], ["build", 50, 170, "running", "17m"]]],
  ["with tests that were stopped, in a step that ended and in the next one after that began", 7, [line(14, 0, "plan", "started"), line(14, 1, "plan/tests", "started"), line(14, 4, "plan", "done", { seconds: 240 }), line(14, 4, "build", "started"), line(14, 6, "plan/tests", "started")],
    [["plan", 0, 40, "4m"], ["build", 40, 180, "18m · now"]], [], [[[[40, PLAN_Y], [40, BUILD_Y]], false]], [], "build", [["plan", 10, null, "stopped", ""], ["plan", 60, null, "stopped", ""]]],
  ["with tests that were stopped with their step, since no hive runs the card", null, [line(14, 0, "build", "started"), line(14, 1, "build/tests", "started")], [], [], [], [["build", 0]], undefined, [["build", 10, null, "stopped", ""]]],
  ["with tests from before their step was stopped and resumed", 7, [line(14, 0, "build", "started"), line(14, 1, "build/tests", "started"), line(14, 12, "build", "started")],
    [["build", 120, 100, "10m · now"]], [], [], [["build", 0]], "build", [["build", 10, null, "stopped", ""]]],
  ["with an end of tests whose start can't be read, tests from before the first line and tests of no length and no time", 7, [
    line(14, 0, "build", "started"), line(14, 2, "build/tests", "passed", { seconds: 60 }), line(13, 50, "build/tests", "started"), line(14, 10, "build/tests", "passed", { seconds: 1200 }), line(14, 22, "build/tests", "started"), line(14, 22, "build/tests", "failed"),
  ], [["build", 0, 220, "22m · now"]], [], [], [], "build", [["build", 0, 100, "passed", "20m"], ["build", 218, 2, "failed", ""]]],
  ["with tests of a step that isn't among the card's, whose own lines can't be read", null, [...PLAN_AT_14, line(14, 5, "review/tests", "started"), line(14, 7, "review/tests", "passed", { seconds: 120 })],
    [["plan", 0, 40, "4m"]], [], [], [], undefined, [["review", 50, 20, "passed", "2m"]]],
  ["with a line of before the first one, as when the clock was set back", null, [...PLAN_AT_14, line(13, 50, "build", "started"), line(14, 10, "build", "done", { seconds: 1200 })], [["plan", 0, 40, "4m"], ["build", 0, 100, "20m"]], [], [[[[40, PLAN_Y], [40, BUILD_Y]], false]], []],
  ["with a line of later than now, as when the clock was set back", 7, [...PLAN_AT_14, line(14, 30, "build", "started")], [["plan", 0, 40, "4m"], ["build", 218, 2, ""]], [], [[[[40, PLAN_Y], [40, BUILD_Y], [218, BUILD_Y]], false]], [], "build"],
];
for (const [what, pid, lines, bars, waits, joins, stops, running, tests = []] of CHARTS) {
  test(`the chart of a run ${what} has a bar for each step, each wait and each run of the tests, the first two joined in their order, up to now`, () => {
    const chart = chartFrom(at(14, 0), pid, lines);
    const nameOf = (lane: number) => chart.lanes[lane]!.step;
    const placed = (list: { lane: number; left: number; width: number; words: string }[]) => list.map(({ lane, left, width, words }) => [nameOf(lane), left, width, words]);
    assert.deepEqual(chart.lanes.map(({ step }) => step), ["plan", "build", ...(what.includes("isn't among") ? ["review"] : [])]);
    assert.deepEqual(placed(chart.bars), bars);
    assert.deepEqual(chart.bars.filter(({ runs }) => runs).map(({ lane }) => nameOf(lane)), running === undefined ? [] : [running]);
    assert.deepEqual(placed(chart.waits), waits);
    assert.deepEqual(chart.joins.map(({ points, isBack }) => [points, isBack]), joins);
    assert.deepEqual(chart.stops.map(({ lane, left }) => [nameOf(lane), left]), stops);
    assert.deepEqual(chart.tests.map(({ lane, left, width, went, took }) => [nameOf(lane), left, width, went, took]), tests);
    assert.equal(chart.now, "14:22");
  });
}

test("a bar of the chart has its time from 36 wide on", () => {
  const words = (width: number) => chartFrom(at(14, 0), null, [line(14, 0, "plan", "started"), line(14, 11, "plan", "done", { seconds: 660 })], width).bars.map((bar) => [bar.width, bar.words]);
  assert.deepEqual([words(70), words(72)], [[[35, ""]], [[36, "11m"]]]);
});

/** Each row is when a run began, how wide its chart is, and the marks under it, each as its left and its words. */
const MARKS: [what: string, from: Date, width: number, marks: [number, string][]][] = [
  ["of 80 minutes has 9", at(13, 2), 800, ["13:02", "13:12", "13:22", "13:32", "13:42", "13:52", "14:02", "14:12", "14:22"].map((words, i) => [100 * i, words])],
  ["of 3 minutes has one for each", at(14, 19), 900, [[0, "14:19"], [300, "14:20"], [600, "14:21"], [900, "14:22"]]],
  ["in a narrow chart has as many as there is room for", at(13, 2), 80, [[0, "13:02"], [40, "13:42"], [80, "14:22"]]],
  ["under a minute has only that of now", new Date(NOW - 30_000), 900, [[900, "14:22"]]],
  ["that has only just begun has only that of now", new Date(NOW), 900, [[900, "14:22"]]],
  ["that begins later than now has only that of now", at(14, 30), 900, [[900, "14:22"]]],
];
for (const [what, from, width, marks] of MARKS) {
  test(`the time under the chart of a run ${what}`, () => {
    const chart = chartFrom(from, 7, [{ ...line(0, 0, "plan", "started"), time: from.toISOString() }], width);
    assert.deepEqual(chart.marks.map(({ left, words }) => [left, words]), marks);
    const [bar] = chart.bars;
    assert.equal(bar!.left + bar!.width, width, "the step that runs goes to now");
  });
}

test("the lanes of the chart are 20 high up to 6 of them, and more share that room, down to 12 each", () => {
  const highs = (many: number) => {
    const { lanes, height } = chartOf({ pid: 7 }, Array.from({ length: many }, (_, i) => `step-${i}`), [line(14, 0, "step-0", "started")], NOW, 500)!;
    assert.deepEqual([lanes.length, height], [many, lanes.at(-1)!.top + lanes.at(-1)!.high]);
    return lanes[0]!.high;
  };
  assert.deepEqual([highs(1), highs(6), highs(8), highs(20)], [20, 20, 15, 12]);
});

test("there is no chart with no step in the lines, or with no room or no known width for it", () => {
  const none = (lines: object[], width: number) => chartOf({ pid: 7 }, ["plan"], lines as typeof PLANNED, NOW, width);
  assert.deepEqual([none([], 500), none([line(14, 0, "plan/tests", "started")], 500), none(PLANNED, 39), none(PLANNED, Infinity)], [null, null, null, null]);
});

const CARD = { model: "sonnet", cost: 5.584, steps: ["plan", "build", "review"], at: 1 };
const [COST, ON_NOW] = ["$5.58", "sonnet · build"];
/** Each row is a run, what its card has other than CARD, its lines, and the figures: in all, waited for you, sent back, cost and on now. */
const SUMS: [what: string, more: { model?: string; cost?: number | null; steps?: string[]; at?: number }, lines: ReturnType<typeof line>[], figures: string[] | null][] = [
  ["with no line", {}, [], null],
  ["with a wait that was answered, before tests that started", {}, [...ASKED, line(12, 50, "plan/tests", "started"), ...PLANNED], ["1h 42m", "12m", "0", COST, ON_NOW]],
  ["with a wait that was answered and one that goes on, of half a minute more than their minutes each", {}, [
    line(13, 0, "plan", "started"), line(13, 10, "plan", "needs-human", { time: new Date(2026, 11, 23, 13, 10, 30).toISOString() }),
    line(13, 20, "plan", "started"), line(14, 0, "plan", "needs-human", { time: new Date(2026, 11, 23, 14, 0, 30).toISOString() }),
  ], ["1h 22m", "31m", "0", COST, ON_NOW]],
  ["that was sent back once", {}, [...PLANNED, line(13, 32, "review", "started"), line(13, 40, "review", "done", { next: "build", sentBack: true })], ["1h 21m", "0m", "1", COST, ON_NOW]],
  ["that was sent back twice", {}, [
    ...PLANNED, line(13, 40, "review", "done", { next: "build", sentBack: true }), line(13, 50, "build", "done", { next: "review" }), line(14, 0, "review", "done", { next: "build", sentBack: true }),
  ], ["1h 21m", "0m", "2", COST, ON_NOW]],
  ["whose first line is the end of a step, since that of its start can't be read", {}, [line(13, 4, "plan", "done", { next: "build" }), line(13, 10, "build", "started")], ["1h 18m", "0m", "0", COST, ON_NOW]],
  ["whose card has no cost", { cost: null }, PLANNED, ["1h 21m", "0m", "0", "–", ON_NOW]],
  ["whose card cost nothing", { cost: 0 }, PLANNED, ["1h 21m", "0m", "0", "$0.00", ON_NOW]],
  ["whose card has no steps, as when what hive keeps of its run can't be read", { model: "", cost: null, steps: [], at: 0 }, PLANNED, ["1h 21m", "0m", "0", "–", "–"]],
  ["whose card has no model", { model: "" }, PLANNED, ["1h 21m", "0m", "0", COST, "build"]],
  ["whose card is past all its steps", { at: 3 }, PLANNED, ["1h 21m", "0m", "0", COST, "–"]],
  ["that started later than now, as when the clock was set back", {}, [line(14, 30, "plan", "started"), line(14, 31, "plan", "needs-human")], ["0m", "0m", "0", COST, ON_NOW]],
];
for (const [what, more, lines, figures] of SUMS) {
  test(`the figures of a run ${what} are how long it took, how long it waited, how often it was sent back, its cost and what it is on`, () => {
    const its = figuresOf({ ...CARD, ...more }, lines, NOW);
    assert.deepEqual(its && [its.inAll, its.waited, its.sentBack, its.cost, its.onNow], figures);
  });
}
