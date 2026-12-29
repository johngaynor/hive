// What hive bench show makes of the text of a trials.jsonl, on made-up trials whose figures are known. What the command
// prints as a whole, and what it refuses, is in test/cli.test.ts.
// Starts hive: none
import assert from "node:assert/strict";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Correct, Kept, TrialLine } from "../../src/bench/record.ts";
import { figuresOf, table } from "../../src/bench/show.ts";
import type { Figures } from "../../src/bench/show.ts";
import { DEFAULT } from "../fake-claude.ts";
import { asLines, trialOf } from "./suite-shared.ts";

const [START, END] = ["2026-12-20T00:00:00.000Z", "2026-12-20T15:00:00.000Z"];

/** `n` tasks, called t01 and so on. */
const named = (n: number): string[] => Array.from({ length: n }, (_, i) => `t${String(i + 1).padStart(2, "0")}`);

/** The figures of a benchmark with a candidate that ran each of `tasks` once and ended after 15 hours, whose review sent nothing back, but for what `more` says. */
function figures(trials: TrialLine[], tasks: string[], more: Partial<Kept> = {}): Figures {
  const factories = { "as-is": "/factories/as-is", candidate: "/factories/candidate" };
  return figuresOf({ id: "a-bench", time: START, suite: "/suites/try-it", factories, tasks, runs: 1, end: { ended: "done", time: END }, skipped: 0, trials: asLines(trials), starts: "", sentBackByReview: () => 0, ...more });
}

/** The steps of a trial that had one, so that hive kept a log of it, and those of one whose review cost `cost`. */
const BUILT = { build: { cost: 1, seconds: 1 } };
const reviewed = (cost: number) => ({ ...BUILT, review: { cost, seconds: 1 } });

/** A trial of each of `tasks` on both sides, with what `more` gives for its place among them. */
const both = (tasks: string[], asIs: (i: number) => Partial<TrialLine>, candidate: (i: number) => Partial<TrialLine>): TrialLine[] =>
  tasks.flatMap((task, i) => [trialOf(task, "as-is", 1, asIs(i)), trialOf(task, "candidate", 1, candidate(i))]);

/** The line of the table that starts with `start`. */
function lineOf(shown: Figures, start: string): string {
  const text = table(shown);
  return text.split("\n").find((line) => line.startsWith(start)) ?? assert.fail(`no line starts with ${start}:\n${text}`);
}

/** The lines under the table. */
const under = (shown: Figures): string[] => table(shown).split("\n\n")[2]!.split("\n");

const NO_CANDIDATE: Partial<Kept> = { factories: { "as-is": "/factories/as-is" } };

test("a task's runs are averaged before the tasks, and each row counts what it says of a trial", () => {
  const trials = [
    // A mean over the three trials would be 5 dollars, 25 minutes, 2 send-backs and a third each.
    trialOf("one", "as-is", 1, { cost: 2, seconds: 600, steps: reviewed(1), sentBack: 3, testsPassed: false }),
    trialOf("one", "as-is", 2, { cost: 4, seconds: 1200, steps: reviewed(2), sentBack: 5, asks: 2 }),
    trialOf("two", "as-is", 1, { cost: 9, seconds: 2700, steps: { build: { cost: 9, seconds: 2700 } }, testsPassed: false }),
  ];
  const logs: Record<string, number> = { "one 1": 1, "one 2": 5, "two 1": 0 }; // Two of the three send-backs of the first trial are another step's.
  const { rows } = figures(trials, ["one", "two"], { ...NO_CANDIDATE, sentBackByReview: ({ task, n }) => logs[`${task} ${n}`]! });
  assert.deepEqual(rows, {
    dollars: { "as-is": 6 },
    reviewDollars: { "as-is": 1.5 },
    minutes: { "as-is": 30 },
    sentBackByReview: { "as-is": 1.5 },
    asked: { "as-is": 0.25 },
    testsPassed: { "as-is": 0.25 },
  });
});

test("a trial that ended as asked counts as one that asked, though its log has no ask, as with a gate", () => {
  const { rows } = figures([trialOf("one", "as-is", 1, { ended: "asked" }), trialOf("two", "as-is")], ["one", "two"], NO_CANDIDATE);
  assert.deepEqual(rows.asked, { "as-is": 0.5 });
});

test("a trial whose tests weren't run, or whose log can't be read, is left out of only that row, which says over how many tasks its difference is", () => {
  const tasks = ["one", "two", "three"];
  const trials = both(tasks, (i) => ({ cost: 10, steps: BUILT, sentBack: 2 * i, testsPassed: i === 1 ? null : false }), (i) => ({ cost: i === 1 ? 4 : 10, steps: BUILT, sentBack: 1 }));
  // The log of the first task is gone too, which no step sent back. Were it to count as 0 all the same, only trials that were sent back would be left out.
  const shown = figures(trials, tasks, { sentBackByReview: ({ task, side, sentBack }) => (side === "as-is" && task !== "three" ? null : sentBack) });
  assert.deepEqual(shown.rows.testsPassed, { "as-is": 0, candidate: 1, tasks: 2, difference: 1, better: 2, worse: 0, same: 0, p: 0.5 });
  assert.deepEqual(shown.rows.sentBackByReview, { "as-is": 4, candidate: 1, tasks: 1, difference: -3, range: [-3, -3] });
  assert.equal(shown.rows.dollars!["as-is"], 10);
  assert.deepEqual([(shown.rows.dollars as { tasks: number }).tasks, shown.leftOut, shown.withoutLog], [3, 0, { "as-is": 2, candidate: 0 }]);
  assert.equal(lineOf(shown, "Tests"), "Tests passed at the end      0%       100%     2 better, 0 worse, 0 the same, p = 0.50, over 2 tasks");
  assert.equal(lineOf(shown, "Sent"), "Sent back by review        4.00       1.00     -3.00 a trial (-3.00 to -3.00), over 1 task");
  assert.equal(under(shown)[0], "Sent back by review is without 2 trials, since hive finds no log of them that agrees with trials.jsonl.");
  const one = figures(trials, tasks, { sentBackByReview: ({ task, side }) => (side === "candidate" && task === "two" ? null : 0) });
  assert.equal(under(one)[0], "Sent back by review is without 1 trial, since hive finds no log of it that agrees with trials.jsonl.");
});

const startsOf = (passed: Record<string, boolean | null>): string => asLines(Object.entries(passed).map(([task, testsPassed]) => ({ task, testsPassed })));
const [ONE_FAILS, TWO_FAIL] = ["1 task is left out of Tests passed at the end, since its tests fail at the commit it starts from.", "2 tasks are left out of Tests passed at the end, since their tests fail at the commits they start from."];
/** Each row is how the tests went where the tasks one, two and three start, whether there is a candidate, and what leaves tasks out: how many, the line under the table and the row of the tests, or null when none is left out. */
const STARTS: [what: string, starts: string, compares: boolean, leaves: { count: number; says: string; row: object } | null][] = [
  ["one task whose tests fail at its start", startsOf({ one: false, two: true, three: true }), true, { count: 1, says: ONE_FAILS, row: { "as-is": 0.5, candidate: 1, tasks: 2, difference: 0.5, better: 1, worse: 0, same: 1, p: 1 } }],
  ["two tasks whose tests fail at their start", startsOf({ one: false, two: false, three: true }), true, { count: 2, says: TWO_FAIL, row: { "as-is": 1, candidate: 1, tasks: 1, difference: 0, better: 0, worse: 0, same: 1, p: 1 } }],
  ["one such task with no candidate, and does not count another that has no trial", startsOf({ one: false, four: false }), false, { count: 1, says: ONE_FAILS, row: { "as-is": 0.5 } }],
  ["no task whose tests couldn't be run at its start, or that has no line of them", startsOf({ one: null, three: true }), true, null],
  ["no task of a benchmark with no starts.jsonl", "", true, null],
];
for (const [what, starts, compares, leaves] of STARTS) {
  test(`the row of the tests leaves out ${what}, and the other rows are as they were`, () => {
    const passes = both(["one", "two", "three"], (i) => ({ cost: 10 + i, steps: reviewed(1 + i), testsPassed: i === 2 }), (i) => ({ cost: 5 + i, steps: reviewed(2 + i), asks: i, testsPassed: i > 0 }));
    const trials = passes.filter(({ side }) => compares || side === "as-is");
    const more: Partial<Kept> = { ...(!compares && NO_CANDIDATE), sentBackByReview: ({ task, side, n }) => (task === "three" && side === "as-is" ? null : n) };
    const before = figures(trials, ["one", "two", "three", "four"], more);
    const shown = figures(trials, ["one", "two", "three", "four"], { ...more, starts });
    if (leaves === null) {
      assert.deepEqual(shown.rows.testsPassed, { "as-is": 0.333333333, candidate: 0.666666667, tasks: 3, difference: 0.333333334, better: 1, worse: 0, same: 2, p: 1 }); // Fixed, since with no starts.jsonl the two are made of the same.
      assert.deepEqual(shown, before);
      assert.deepEqual(["testsFailAtStart" in shown, shown.skipped], [false, { benchmarks: 0, trials: 0 }]);
      assert.doesNotMatch(table(shown), /left out of Tests/);
      return;
    }
    assert.deepEqual(shown, { ...before, testsFailAtStart: leaves.count, rows: { ...before.rows, testsPassed: leaves.row } });
    assert.match(under(shown)[0]!, /^Sent back by review is without 1 trial, /);
    assert.equal(under(shown)[1], leaves.says);
  });
}

/** Each row is on how many of 7 tasks both sides had a review, where only the factory as it is had one on the others, and what the row's difference says. */
const REVIEWED: [n: number, says: RegExp][] = [
  [7, /-50% \(-50% to -50%\)$/],
  [6, /-50% \(-50% to -50%\), over 6 tasks$/],
  [5, /-50% \(-50% to -50%\), over 5 tasks, too few to show a difference$/],
  [1, /-50% \(-50% to -50%\), over 1 task, too few to show a difference$/],
  [0, / {5}no task with a figure on both sides$/],
];
for (const [n, says] of REVIEWED) {
  test(`with a review on both sides of ${n} of 7 tasks, its row says over how many tasks its difference is, and when they are too few`, () => {
    const tasks = named(7);
    const shown = figures(both(tasks, () => ({ steps: reviewed(4) }), (i) => ({ steps: i < n ? reviewed(2) : BUILT })), tasks);
    assert.match(lineOf(shown, "  review"), says);
    assert.match(lineOf(shown, "Dollars"), / 0% \(0% to 0%\)$/, "the other rows are over all of them");
    assert.equal(shown.couldShow?.enough, true);
  });
}

test("dollars and minutes differ by the percent of the two means, and not by the mean of each task's percent", () => {
  const [asIs, candidate] = [[10, 2], [5, 2]];
  const trials = both(["one", "two"], (i) => ({ cost: asIs[i]!, seconds: candidate[i]! * 600 }), (i) => ({ cost: candidate[i]!, seconds: asIs[i]! * 600 }));
  const shown = figures(trials, ["one", "two"]);
  const { dollars, minutes } = shown.rows as Record<string, { difference: number; range: number[] }>;
  assert.deepEqual([dollars!.difference, minutes!.difference], [-0.416666667, 0.714285714]);
  assert.match(lineOf(shown, "Dollars"), /^Dollars a trial {11}\$6\.00 {6}\$3\.50 {5}-42% \(/);
  assert.match(lineOf(shown, "Minutes"), /^Minutes a trial {14}35 {9}60 {5}\+71% \(/);
});

test("a task with no trial on one side counts in its own side's column and in no difference, and hive says how many are left out", () => {
  const trials = [...both(["one", "two"], () => ({ cost: 10 }), () => ({ cost: 5 })), trialOf("three", "as-is", 1, { cost: 40 })];
  const shown = figures(trials, ["one", "two", "three", "four"]);
  assert.deepEqual(shown.rows.dollars, { "as-is": 20, candidate: 5, tasks: 2, difference: -0.5, range: [-0.5, -0.5] });
  assert.deepEqual([shown.leftOut, shown.trials, shown.planned, shown.couldShow?.tasks], [2, { "as-is": 3, candidate: 2 }, 8, 2]);
  assert.equal(table(shown).split("\n")[0], "Suite try-it: 4 tasks, 1 run of each, through 2 factories. 5 of 8 trials.");
  assert.equal(under(shown)[0], "2 tasks are left out of the differences, since hive finds no trial of them on one side or both.");
  assert.equal(under(figures(trials, ["one", "two", "three"]))[0], "1 task is left out of the differences, since hive finds no trial of it on one side or both.");
});

test("with no task on both sides there is no difference, and hive says so once", () => {
  const review = { review: { cost: 1, seconds: 1 } };
  const shown = figures([trialOf("one", "as-is", 1, { steps: review }), trialOf("two", "candidate")], ["one", "two"]);
  const none = { tasks: 0, difference: null };
  assert.deepEqual(shown.rows.dollars, { "as-is": 10, candidate: 10, ...none, range: null });
  assert.deepEqual(shown.rows.reviewDollars, { "as-is": 1, candidate: null, ...none, range: null });
  assert.deepEqual(shown.rows.asked, { "as-is": 0, candidate: 0, ...none, better: null, worse: null, same: null, p: null });
  assert.deepEqual([shown.couldShow, shown.leftOut], [null, 2]);
  assert.equal(lineOf(shown, "  review"), "  review                  $1.00          -     no task with a figure on both sides");
  assert.equal(lineOf(shown, "Asked"), "Asked you                    0%         0%     no task with a figure on both sides");
  assert.deepEqual(under(shown), ["hive finds no task with a trial on both sides, so there is no difference to show.", "$20.00 for the trials. 1.3 hours of steps, 15 hours from start to end."]);
});

test("when the tasks on both sides have 0 as it is, there is no percentage, and hive says so, also when another task has more", () => {
  const trials = [...both(["one"], () => ({ cost: 0 }), () => ({ cost: 3 })), trialOf("two", "as-is", 1, { cost: 10 })];
  const shown = figures(trials, ["one", "two"]);
  assert.deepEqual(shown.rows.dollars, { "as-is": 5, candidate: 3, tasks: 1, difference: null, range: null });
  assert.equal(lineOf(shown, "Dollars"), "Dollars a trial           $5.00      $3.00     no percentage, since the tasks on both sides have 0 as it is");
});

test("a range goes from the 2.5th to the 97.5th percentile of what tasks drawn again would give", () => {
  // The mean of 16 drawn tasks is -k/16, where k is of a binomial distribution over 16 at one half, so its percentiles are known. The 5th and the 95th would be -0.69 and -0.31.
  const tasks = named(16);
  const shown = figures(both(tasks, (i) => ({ steps: BUILT, sentBack: i % 2 }), () => ({ steps: BUILT })), tasks, { sentBackByReview: ({ sentBack }) => sentBack });
  assert.deepEqual(shown.rows.sentBackByReview, { "as-is": 0.5, candidate: 0, tasks: 16, difference: -0.5, range: [-0.75, -0.25] });
  assert.equal(lineOf(shown, "Sent"), "Sent back by review        0.50       0.00     -0.50 a trial (-0.75 to -0.25)");
});

/** Trials whose costs add up otherwise in the last digits when they are added in another order. */
const uneven = (i: number) => ({ cost: 0.1 * (i + 1), seconds: 100 * (i + 1), steps: { review: { cost: 0.07 * (i + 1), seconds: 1 } }, sentBack: i % 4 });

test("the same figures on both sides give a difference of 0 and a range that holds 0, also when the candidate has them on other tasks", () => {
  const tasks = named(9);
  const allByReview: Partial<Kept> = { sentBackByReview: ({ sentBack }) => sentBack };
  const same = figures(both(tasks, uneven, uneven), tasks, allByReview);
  const other = figures(both(tasks, uneven, (i) => uneven(8 - i)), tasks, allByReview);
  assert.equal(same.rows.sentBackByReview!["as-is"], 1.333333333);
  for (const name of ["dollars", "reviewDollars", "minutes", "sentBackByReview"] as const) {
    const row = same.rows[name] as { difference: number; range: number[] };
    assert.deepEqual([row.difference, row.range], [0, [0, 0]], name);
  }
  assert.equal(lineOf(same, "Dollars"), "Dollars a trial           $0.50      $0.50     0% (0% to 0%)");
  for (const name of ["dollars", "reviewDollars", "minutes", "sentBackByReview"] as const) {
    const { difference, range: [low, high] } = other.rows[name] as { difference: number; range: [number, number] };
    assert.equal(difference, 0, name);
    assert.ok(low < 0 && high > 0, `${name}: ${low} to ${high}`);
  }
  assert.match(lineOf(other, "Dollars"), / 0% \(-\d+% to \+\d+%\)$/);
});

test("the same trials give the same figures each time, in whatever order they ended", () => {
  const tasks = named(9);
  const trials = both(tasks, uneven, (i) => uneven((i * 5) % 7));
  const first = figures(trials, tasks);
  const { range } = first.rows.dollars as { range: [number, number] };
  assert.ok(range[0] < range[1], "the tasks differ, so another draw would give another range");
  assert.deepEqual(figures(trials, tasks), first);
  assert.deepEqual(figures([...trials].reverse(), tasks), first);
});

test("a difference has a sign unless it is 0, also when it rounds to 0", () => {
  const shown = figures(both(["one"], () => ({ cost: 1000, seconds: 60_000 }), () => ({ cost: 999, seconds: 60_060 })), ["one"]);
  assert.equal(lineOf(shown, "Dollars"), "Dollars a trial        $1000.00    $999.00     -0% (-0% to -0%)");
  assert.equal(lineOf(shown, "Minutes"), "Minutes a trial            1000       1001     +0% (+0% to +0%)");
});

/** Each row is on how many tasks the candidate is better and on how many worse, and the p of the sign test and how it is shown, by the binomial distribution. Two more tasks are the same. */
const SIGNS: [better: number, worse: number, p: number, shown: string][] = [
  [8, 1, 20 / 512, "0.04"],
  [1, 8, 20 / 512, "0.04"],
  [5, 0, 2 / 32, "0.06"],
  [2, 1, 1, "1.00"],
  [0, 0, 1, "1.00"],
];
for (const [better, worse, p, says] of SIGNS) {
  test(`${better} tasks better and ${worse} worse have p = ${says}, where asking less and passing more are better`, () => {
    const tasks = named(better + worse + 2);
    /** 1 for what the task is on the side where it is worse, and 0 on the other. */
    const isOff = (i: number, side: "as-is" | "candidate") => (side === "as-is" ? i < better : i >= better && i < better + worse);
    const more = (side: "as-is" | "candidate") => (i: number) => ({ asks: isOff(i, side) ? 2 : 0, testsPassed: !isOff(i, side) });
    const shown = figures(both(tasks, more("as-is"), more("candidate")), tasks);
    for (const name of ["asked", "testsPassed"] as const) {
      const row = shown.rows[name] as { better: number; worse: number; same: number; p: number };
      assert.deepEqual([row.better, row.worse, row.same], [better, worse, 2], name);
      assert.ok(Math.abs(row.p - p) < 1e-12, `${name}: ${row.p}`);
    }
    assert.ok(lineOf(shown, "Asked").endsWith(`     ${better} ${better === 1 ? "task" : "tasks"} better, ${worse} worse, 2 the same, p = ${says}`), lineOf(shown, "Asked"));
    assert.ok(lineOf(shown, "Tests").endsWith(`     ${better} better, ${worse} worse, 2 the same, p = ${says}`), lineOf(shown, "Tests"));
  });
}

test("a task is better or worse by the share of its runs, and not by any one of them", () => {
  const runs = (task: string, side: "as-is" | "candidate", asked: number[]) => asked.map((asks, i) => trialOf(task, side, i + 1, { asks }));
  const trials = [...runs("less", "as-is", [1, 1]), ...runs("less", "candidate", [0, 1]), ...runs("same", "as-is", [1, 0]), ...runs("same", "candidate", [0, 1])];
  const { rows } = figures(trials, ["less", "same"], { runs: 2 });
  assert.deepEqual(rows.asked, { "as-is": 0.75, candidate: 0.5, tasks: 2, difference: -0.25, better: 1, worse: 0, same: 1, p: 1 });
});

test("how right the trials were judged is a mean of each task's runs, without a trial that has no label", () => {
  const [judged, failed]: Partial<TrialLine>[] = [{ correct: "wrong" }, { correct: null, ended: "failed" }];
  const asIs = [
    trialOf("one", "as-is", 1, { correct: "right" }), trialOf("one", "as-is", 2, judged),
    trialOf("two", "as-is", 1, { correct: "right" }), trialOf("two", "as-is", 2),
    trialOf("three", "as-is", 1, { correct: "partly" }), trialOf("three", "as-is", 2, judged),
  ];
  const candidate = [
    trialOf("one", "candidate", 1, { correct: "right" }), trialOf("one", "candidate", 2, failed),
    trialOf("two", "candidate", 1, judged), trialOf("two", "candidate", 2, judged),
    trialOf("three", "candidate", 1, failed), trialOf("three", "candidate", 2, failed),
  ];
  const tasks = ["one", "two", "three"];
  const shown = figures([...asIs, ...candidate], tasks, { runs: 2 });
  assert.deepEqual(shown.rows.judgedRight, { "as-is": 0.583333333, candidate: 0.5, tasks: 2, difference: -0.25, range: [-1, 0.5] });
  assert.equal(lineOf(shown, "Judged"), "Judged right                58%        50%     -25 points (-100 to +50), over 2 tasks");
  assert.deepEqual(figures(asIs, tasks, { ...NO_CANDIDATE, runs: 2 }).rows.judgedRight, { "as-is": 0.583333333 });
});

/** Each row is how many tasks were run, the label of the first of them on each side, where all the others are right on both, and what the difference says. */
const POINTS: [tasks: number, asIs: Correct, candidate: Correct, says: string][] = [
  [50, "right", "partly", "-1 points (-3 to 0)"],
  [200, "right", "partly", "-0 points (-1 to 0)"],
  [1, "right", "right", "0 points (0 to 0)"],
  [1, "wrong", "partly", "+50 points (+50 to +50)"],
];
for (const [n, asIs, candidate, says] of POINTS) {
  test(`with the first of ${n} tasks judged ${asIs} as it is and ${candidate} through the candidate, the difference is ${says}`, () => {
    const tasks = named(n);
    const shown = figures(both(tasks, (i) => ({ correct: i === 0 ? asIs : "right" }), (i) => ({ correct: i === 0 ? candidate : "right" })), tasks);
    assert.ok(lineOf(shown, "Judged").endsWith(`%     ${says}`), lineOf(shown, "Judged"));
  });
}

/** Each row is what the two trials' lines have of a judge, what all the judges cost, and how that is shown. */
const JUDGES: [what: string, asIs: Partial<TrialLine>, candidate: Partial<TrialLine>, cost: number, shown: string][] = [
  ["under $100", { correct: "right", judgeCost: 0.1 }, { correct: "wrong", judgeCost: 0.2 }, 0.3, "$0.30"],
  ["$100 or more", { correct: "right", judgeCost: 60 }, { correct: "wrong", judgeCost: 40.4 }, 100.4, "$100"],
  ["something for only one of the trials", { correct: "right", judgeCost: 12.4 }, {}, 12.4, "$12.40"],
  ["nothing, since no trial was judged", { correct: null, judgeCost: 0 }, { correct: null, judgeCost: 0 }, 0, "$0.00"],
];
for (const [what, asIs, candidate, cost, says] of JUDGES) {
  test(`a line under that of the trials' dollars, which stay as they are, has what the judges cost when that is ${what}, and the line on what can't show leaves out a row of the judges`, () => {
    const trials = both(["one"], () => asIs, () => candidate);
    const shown = figures([], ["one"], { trials: `${asLines(trials)}null\n` });
    const isJudged = asIs.correct !== null;
    // The row of the judges goes by its range, so with it there, the first line is only on the rows with a p.
    const couldShow = `1 task is too few to show a difference: it takes at least 6. With 1 task run once, a change in a rate under about 198 points can't show${isJudged ? " in a row with a p" : ""}.`;
    assert.deepEqual(under(shown), [couldShow, "$20.00 for the trials. 1.3 hours of steps, 15 hours from start to end.", `${says} for the judges, which is in none of the figures above.`, "1 line of trials.jsonl couldn't be read, and was skipped."]);
    assert.deepEqual([shown.cost, shown.judgeCost], [20, cost]);
    assert.equal("judgedRight" in shown.rows, isJudged,"the row is there only with a label");
  });
}

const SHOWS = "A difference shows where its range leaves out 0.";
/** Each row is how many tasks were run, how often each, and what hive says that the set could show. */
const COULD_SHOW: [tasks: number, runs: number, points: number, enough: boolean, says: string][] = [
  [20, 2, 31, true, `${SHOWS} With 20 tasks run twice, a change in a rate under about 31 points can't show.`],
  [20, 3, 26, true, `${SHOWS} With 20 tasks run 3 times, a change in a rate under about 26 points can't show.`],
  [6, 1, 81, true, `${SHOWS} With 6 tasks run once, a change in a rate under about 81 points can't show.`],
  [5, 1, 89, false, "5 tasks are too few to show a difference: it takes at least 6. With 5 tasks run once, a change in a rate under about 89 points can't show."],
  [3, 2, 81, false, "3 tasks are too few to show a difference: it takes at least 6. With 3 tasks run twice, a change in a rate under about 81 points can't show."],
  [1, 1, 198, false, "1 task is too few to show a difference: it takes at least 6. With 1 task run once, a change in a rate under about 198 points can't show."],
];
const runsOf = (tasks: string[], runs: number) => Array.from({ length: runs }, (_, i) => both(tasks, () => ({}), () => ({})).map((trial) => ({ ...trial, n: i + 1 }))).flat();
for (const [n, runs, points, enough, says] of COULD_SHOW) {
  test(`with ${n} tasks on both sides and ${runs} runs of each, a change under ${points} points can't show`, () => {
    const shown = figures(runsOf(named(n), runs), named(n), { runs });
    assert.deepEqual(shown.couldShow, { tasks: n, runs, points, enough });
    assert.equal(under(shown)[0], says);
  });
}

/** Each row is which trials of the task t07 aren't there, of 20 tasks run twice, and what the set could show without them. */
const WITHOUT: [what: string, gone: (trial: TrialLine) => boolean, shows: object][] = [
  ["a run through the candidate", ({ side, n }) => side === "candidate" && n === 2, { tasks: 20, runs: 1, points: 44, enough: true }],
  ["a run as it is", ({ side, n }) => side === "as-is" && n === 2, { tasks: 20, runs: 1, points: 44, enough: true }],
  ["both runs through the candidate and one as it is", ({ side, n }) => side === "candidate" || n === 2, { tasks: 19, runs: 2, points: 32, enough: true }],
];
for (const [what, gone, shows] of WITHOUT) {
  test(`what the set could show goes by the tasks on both sides, and by the fewest runs that one of them has on a side, without ${what} of a task`, () => {
    const tasks = named(20);
    const trials = runsOf(tasks, 2).filter((trial) => trial.task !== "t07" || !gone(trial));
    assert.deepEqual(figures(trials, tasks, { runs: 2 }).couldShow, shows);
  });
}

/** Each row is the seconds of each of two trials and what each cost, how the benchmark ended, the last line, and its hours for a program. */
const LAST: [what: string, seconds: number, cost: number, end: Kept["end"], says: string, hours: number | null][] = [
  ["ended with all of its trials", 72_000, 50, { ended: "done", time: END }, "$100 for the trials. 40 hours of steps, 15 hours from start to end.", 15],
  ["was stopped", 900, 0.255, { ended: "stopped", time: "2026-12-20T00:24:00.000Z" }, "$0.51 for the trials. 0.5 hours of steps, 0.4 hours until it was stopped.", 0.4],
  ["has no line of its end", 16_200, 49.99, null, "$99.98 for the trials. 9.0 hours of steps. hive finds no line of its end: it still runs, its hive was killed, or that line couldn't be written or read.", null],
];
for (const [what, seconds, cost, end, says, hours] of LAST) {
  test(`the last line has the dollars, the hours of steps and how long it took, for a benchmark that ${what}`, () => {
    const shown = figures(both(["one"], () => ({ seconds, cost }), () => ({ seconds, cost })), ["one"], { end });
    assert.equal(under(shown).at(-1), says);
    assert.deepEqual([shown.cost, shown.stepHours, shown.hours, shown.ended], [cost * 2, (seconds * 2) / 3600, hours, end?.ended ?? null]);
  });
}

const EARLY = "A failed trial can end early, and then it counts as cheap and quick.";
const FAILED: Partial<TrialLine> = { ended: "failed", cost: 0, seconds: 0 };
test("failed trials count in the rows, and a line and the figures for a program say how many there are on each side", () => {
  const tasks = named(6);
  const shown = figures(both(tasks, (i) => (i === 0 ? { ...FAILED, testsPassed: null } : { cost: 12 }), (i) => (i < 3 ? FAILED : { cost: 12 })), tasks);
  assert.deepEqual(shown.failed, { "as-is": 1, candidate: 3 });
  assert.deepEqual([shown.rows.dollars, shown.rows.minutes].map((row) => ({ ...row, range: "any" })), [
    { "as-is": 10, candidate: 6, tasks: 6, difference: -0.4, range: "any" },
    { "as-is": 33.333333333, candidate: 20, tasks: 6, difference: -0.4, range: "any" },
  ]);
  assert.equal(under(shown)[0], `Failed: 1 of 6 trials as it is, 3 of 6 through the candidate. ${EARLY}`);

  const alone = figures([trialOf("one", "as-is", 1, FAILED), trialOf("two", "as-is")], ["one", "two"], NO_CANDIDATE);
  assert.deepEqual(alone.failed, { "as-is": 1 });
  assert.equal(under(alone)[0], `Failed: 1 of 2 trials. ${EARLY}`);

  const none = figures(both(tasks, () => ({}), () => ({})), tasks);
  assert.deepEqual([none.failed, none.endedAsked], [{ "as-is": 0, candidate: 0 }, { "as-is": 0, candidate: 0 }]);
  assert.equal(under(none).length, 2, "only what could show, and what it took");
});

test("a line and the figures for a program say how many trials ended at a question on each side, without those that asked and went on", () => {
  const tasks = named(6);
  const shown = figures(both(tasks, (i) => ({ asks: 1, ended: i === 0 ? "asked" : "done" }), (i) => ({ asks: 1, cost: 1, ended: i < 4 ? "asked" : i === 4 ? "failed" : "done" })), tasks);
  assert.deepEqual([shown.endedAsked, shown.failed], [{ "as-is": 1, candidate: 4 }, { "as-is": 0, candidate: 1 }]);
  assert.deepEqual(under(shown).slice(0, 2), [
    `Failed: 0 of 6 trials as it is, 1 of 6 through the candidate. ${EARLY}`,
    "Ended at a question: 1 of 6 trials as it is, 4 of 6 through the candidate. Such a trial can count as cheap and quick, since its later steps didn't run.",
  ]);
  const alone = figures([trialOf("one", "as-is", 1, { ended: "asked" })], ["one"], NO_CANDIDATE);
  assert.equal(under(alone)[0], "Ended at a question: 1 of 1 trial. Such a trial can count as cheap and quick, since its later steps didn't run.");
});

/** Each row is a factory, its path, and what the table calls it. */
const FACTORIES: [what: string, folder: string, says: string][] = [
  ["one that hive ships", DEFAULT, "hive:default"],
  ["one in the home folder", path.join(homedir(), "factories/cheap"), "~/factories/cheap"],
  ["one beside the home folder", `${homedir()}-other/cheap`, `${homedir()}-other/cheap`],
  ["one inside a factory that hive ships", path.join(DEFAULT, "nested"), path.join(DEFAULT, "nested")],
  ["one with a line break in its path", "/factories/of\nmine", "/factories/of␊mine"],
];
for (const [what, folder, says] of FACTORIES) {
  test(`the table names the suite and the factories on a line each, with ${what}`, () => {
    const shown = figures(both(["one"], () => ({}), () => ({})), ["one"], { factories: { "as-is": folder, candidate: folder }, suite: "/suites/mine\n" });
    assert.deepEqual(table(shown).split("\n").slice(0, 3), ["Suite mine␊: 1 task, 1 run, through 2 factories. 2 trials.", `As it is:   ${says}`, `Candidate:  ${says}`]);
  });
}

test("a line of trials.jsonl that is damaged, or that has not all of a trial, is left out, and hive says how many are", () => {
  const [good, other] = [trialOf("one", "as-is"), trialOf("two", "as-is", 1, { cost: 30 })];
  const { testsPassed: _, ...without } = other;
  const judged = [{ correct: "maybe" }, { correct: 1 }, { correct: ["right"] }, { judgeCost: "0.25" }, { judgeCost: null }].map((wrong) => JSON.stringify({ ...other, correct: "right", judgeCost: 0.25, ...wrong }));
  const text = [JSON.stringify(good), JSON.stringify(other).slice(0, -9), "null", "7", JSON.stringify({ ...other, cost: "30" }), JSON.stringify(without), JSON.stringify({ ...other, side: "neither" }), JSON.stringify({ ...other, steps: { review: null } }), ...judged].join("\n");
  const shown = figures([], ["one", "two"], { ...NO_CANDIDATE, trials: `${text}\n\n`, skipped: 1 });
  assert.deepEqual([shown.trials, shown.rows.dollars, shown.skipped], [{ "as-is": 1 }, { "as-is": 10 }, { benchmarks: 1, trials: 12 }]);
  assert.deepEqual(under(shown).slice(-2), ["1 line of hive-bench.jsonl couldn't be read, and was skipped.", "12 lines of trials.jsonl couldn't be read, and were skipped."]);
});

test("a line of starts.jsonl that is damaged, or that has not all of one, is skipped, and hive says how many are", () => {
  const damaged = ['{"task":"two","testsPas', "null", "7", '{"testsPassed":false}', '{"task":"two"}', '{"task":"two","testsPassed":"false"}'].join("\n");
  const shown = figures([trialOf("one", "as-is"), trialOf("two", "as-is")], ["one", "two"], { ...NO_CANDIDATE, starts: `${startsOf({ one: false })}${damaged}\n\n` });
  assert.deepEqual([shown.testsFailAtStart, shown.skipped], [1, { benchmarks: 0, trials: 0, starts: 6 }]);
  assert.equal(under(shown).at(-1), "6 lines of starts.jsonl couldn't be read, and were skipped.");
});
