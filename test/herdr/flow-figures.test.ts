// Starts hive: none
// What the tile Flow of hive-v3 says of a range, from the lines of the logs: which runs
// count, the four figures, and the rows of the steps.
import assert from "node:assert/strict";
import { test } from "node:test";
import { flowOf } from "../../herdr/mods/hive/flow-figures.ts";
import type { CardEntry, Flow, RepoLog } from "../../herdr/mods/hive/flow-figures.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 23, 12);

/** What happened to a card, so many minutes after its run began. `seconds` and `next` are those of a line that ended. */
type Did = [after: number, step: string, event: CardEntry["event"], minutes?: number, next?: string];
/** The lines of a run that ended `ago` days before NOW. */
function run(card: string, ago: number, did: Did[], began = "1"): CardEntry[] {
  const start = NOW - ago * DAY - did.at(-1)![0] * MINUTE;
  return did.map(([after, step, event, minutes, next]) => ({
    time: new Date(start + after * MINUTE).toISOString(),
    card,
    run: began,
    step,
    event,
    ...(minutes === undefined ? {} : { seconds: minutes * 60 }),
    ...(next === undefined ? {} : { next }),
  }));
}
const log = (entries: CardEntry[], ...underWay: string[]): RepoLog => ({ entries, underWay });

/** A run of 40 minutes, straight through two steps. */
const STRAIGHT: Did[] = [[0, "plan", "started"], [10, "plan", "done", 10, "build"], [10, "build", "started"], [40, "build", "done", 30, "end"]];
/** One that review sends back to build as often as `times` says, and then ends. */
const sentBack = (times: number): Did[] => [
  [0, "build", "done", 10, "review"],
  ...Array.from({ length: times }, (_, i): Did[] => [[10 * i + 5, "review", "done", 5, "build"], [10 * i + 10, "build", "done", 5, "review"]]).flat(),
  [10 * times + 5, "review", "done", 5, "end"],
];
/** One that asks after 6 minutes of work, and goes on an hour later, where it crashes and starts again. */
const ASKED: Did[] = [[0, "plan", "started"], [10, "plan", "needs-human", 6], [70, "plan", "started"], [75, "plan", "crashed", 5], [76, "plan", "started"], [80, "plan", "done", 10, "end"]];

const NONE = { merged: 0, took: null, sentBack: null, neededYou: null, steps: [], waits: "–" };
const STRAIGHTS = { merged: 1, took: "40m", sentBack: 0, neededYou: 0, steps: ["plan 10m 10m", "build 30m 30m"], waits: "–" };

/** The figures with each row as one text, without where its bar goes. */
function said({ steps, waits, ...figures }: Flow) {
  const times = ({ median, most }: Flow["waits"]) => (median === null && most === null ? "–" : `${median} ${most}`);
  return { ...figures, steps: steps.map((row) => `${row.name} ${times(row)}`), waits: times(waits) };
}

/** Each row is what the logs have, those logs, and what the 14 days up to NOW say of them. */
const LOGS: [what: string, logs: RepoLog[], says: object][] = [
  ["no run", [log([])], NONE],
  ["a run that ended", [log(run("a", 1, STRAIGHT))], STRAIGHTS],
  ["a run of a card that is under way", [log(run("a", 1, STRAIGHT), "a")], NONE],
  ["an older run of a card that is under way", [log([...run("a", 3, STRAIGHT), ...run("a", 0, STRAIGHT.slice(0, 2), "2")], "a")], STRAIGHTS],
  ["a run whose last step failed", [log(run("a", 1, [...STRAIGHT.slice(0, 3), [40, "build", "failed", 30]]))], NONE],
  ["a run that ended before the range, and one that ended just in it", [log([...run("a", 14, STRAIGHT), ...run("b", 13.99, STRAIGHT)])], STRAIGHTS],
  ["a run that was sent back once, and one that wasn't", [log([...run("a", 2, sentBack(1)), ...run("b", 1, sentBack(0))])], { merged: 2, took: "10m", sentBack: 50, neededYou: 0, steps: ["build 10m 10m", "review 5m 5m"], waits: "–" }],
  ["a run that was sent back twice, and two that weren't", [log([...run("a", 3, sentBack(2)), ...run("b", 2, sentBack(0)), ...run("c", 1, sentBack(0))])], { merged: 3, took: "5m", sentBack: 33, neededYou: 0, steps: ["build 10m 10m", "review 5m 5m"], waits: "–" }],
  ["a question that was answered", [log(run("a", 1, ASKED))], { merged: 1, took: "1h 20m", sentBack: 0, neededYou: 100, steps: ["plan 8m 10m"], waits: "1h 0m 1h 0m" }],
  ["a question with no step started after it", [log(run("a", 1, ASKED.toSpliced(2, 3)))], { merged: 1, took: "1h 20m", sentBack: 0, neededYou: 100, steps: ["plan 8m 10m"], waits: "–" }],
  ["a step that never ended in a way that counts", [log(run("a", 1, [[0, "plan", "started"], [1, "plan", "crashed", 1], [2, "plan", "killed", 1], [40, "build", "done", 4, "end"]]))], { ...STRAIGHTS, steps: ["plan –", "build 4m 4m"] }],
  ["a step that ended in each way", [log(run("a", 1, [[0, "plan", "killed", 100], [1, "plan", "crashed", 200], [2, "plan", "failed", 2], [40, "plan", "done", 4, "end"]]))], { ...STRAIGHTS, steps: ["plan 3m 4m"] }],
  ["the tests of a step, also after it", [log(run("a", 1, [...STRAIGHT.toSpliced(3, 0, [20, "build/tests", "started"], [25, "build/tests", "passed", 5]), [40, "build/tests", "failed", 1]]))], STRAIGHTS],
  ["two repos, each with a card and a run of the same name", [log(run("a", 1, STRAIGHT)), log(run("a", 1, STRAIGHT))], { ...STRAIGHTS, merged: 2 }],
  ["two repos, with a card of the same name under way in one", [log(run("a", 1, STRAIGHT), "a"), log(run("a", 1, STRAIGHT))], STRAIGHTS],
];
for (const [what, logs, says] of LOGS) {
  test(`the figures of Flow for ${what}`, () => assert.deepEqual(said(flowOf(logs, NOW, "14d")), says));
}

test("the figures of Flow for each range are of the runs that ended in it", () => {
  const logs = [log([3, 10, 20, 40].flatMap((ago) => run(`card-${ago}`, ago, STRAIGHT)))];
  assert.deepEqual((["7d", "14d", "30d"] as const).map((range) => flowOf(logs, NOW, range).merged), [1, 2, 3]);
});

/** Each row is how many minutes a step took each time, not in order, and its median and 90th percentile, by hand. */
const TIMES: [minutes: number[], median: string, most: string][] = [
  [[7], "7m", "7m"],
  [[9, 1, 8, 2, 7, 3, 6, 4, 5], "5m", "9m"],
  [[10, 1, 8, 2, 7, 3, 6, 4, 5, 20], "5m", "10m"], // The mean of 5 and 6 is 5m 30s.
  [[11, 1, 8, 2, 7, 3, 6, 4, 5, 20, 9], "6m", "11m"],
];
for (const [minutes, median, most] of TIMES) {
  test(`the median and the 90th percentile of ${minutes.length} times`, () => {
    const { steps } = flowOf([log(minutes.flatMap((took, i) => run(`card-${i}`, 1, [[0, "plan", "done", took, "end"]])))], NOW, "14d");
    assert.deepEqual(steps.map(({ name, median, most }) => [name, median, most]), [["plan", median, most]]);
  });
}

test("the steps of Flow are in the order of the run that ended last, and then those that only older runs have", () => {
  const steps = (...names: string[]) => names.map((name, i): Did => [i, name, "done", 1, "next"]);
  const entries = [...run("old", 5, steps("research", "plan", "qa", "build")), ...run("new", 1, steps("plan", "build", "pr")), ...run("middle", 3, steps("plan", "qa", "review"))];
  assert.deepEqual(flowOf([log(entries)], NOW, "14d").steps.map(({ name }) => name), ["plan", "build", "pr", "qa", "review", "research"]);
});

test("the bars of Flow are shares of the largest 90th percentile of all rows, also that of the waits", () => {
  const bars = (did: Did[]) => {
    const { steps, waits } = flowOf([log(run("a", 1, did))], NOW, "14d");
    return [...steps, waits].map(({ medianAt, mostAt }) => [medianAt, mostAt]);
  };
  assert.deepEqual(bars(STRAIGHT.toSpliced(2, 0, [10, "plan", "done", 20, "build"])), [[50, (100 * 20) / 30], [100, 100], [null, null]]);
  assert.deepEqual(bars(ASKED), [[(100 * 8) / 60, (100 * 10) / 60], [100, 100]]);
  assert.deepEqual(bars([[0, "plan", "done", 0, "end"]]), [[0, 0], [null, null]], "with no time at all");
});
