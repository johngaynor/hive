// Starts hive: none
// The rows of the table and the figures over it in the tile Card timeline of hive-v3, from
// the lines of a card's run. card-timeline-log.test.ts has which lines these are, and
// card-timeline-tile.test.ts how the two are drawn.
import assert from "node:assert/strict";
import { test } from "node:test";
import { figuresOf, rowsOf } from "../../herdr/mods/hive/card-timeline.js";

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
