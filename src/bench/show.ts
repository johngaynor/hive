// Compares the two sides of a benchmark for hive bench show: works out the
// figures from the text of its trials.jsonl and its starts.jsonl, which are also
// what --json prints, and lays them out as a table. A difference goes by task,
// since the tasks differ far more from each other than the runs of one do, and
// says with a range or a sign test whether it is more than chance. It reads no
// file itself.

import { homedir } from "node:os";
import path from "node:path";
import { HiveError } from "../error.ts";
import { HIVE } from "../git/code.ts";
import { inOneLine } from "../plain.ts";
import { count } from "../runner/runs.ts";
import { goodIn, skippedShown } from "./record.ts";
import type { Benchmark, Correct, Kept, Side, StartLine, TrialLine } from "./record.ts";

/** A number for each side, the candidate's only when there is one. */
interface BySide {
  "as-is": number;
  candidate?: number;
}

/** What a row has when there is no candidate: the side's figure, or null when no trial has one. */
export interface Alone {
  "as-is": number | null;
}

/** What a row has with a candidate, of either kind. */
interface Compared extends Alone {
  candidate: number | null;
  /** How many tasks have a figure on both sides. The difference is over these. */
  tasks: number;
  /** The candidate's mean against the other's: as a fraction of that for dollars and minutes, and as what it is more or less for the rest. Null with no task to compare, or when the other's is 0 and it would be a fraction of that. */
  difference: number | null;
}

/** A row whose difference has a range. */
export interface Ranged extends Compared {
  range: [low: number, high: number] | null;
}

/** A row of a yes or a no. In place of a range, it has on how many tasks the candidate is better, worse and the same, and how likely chance alone would be to give as uneven a split of the first two. */
export interface Counted extends Compared {
  better: number | null;
  worse: number | null;
  same: number | null;
  p: number | null;
}

export type Row = Alone | Ranged | Counted;

export type RowName = "dollars" | "reviewDollars" | "minutes" | "sentBackByReview" | "asked" | "testsPassed" | "judgedRight";

/** The figures of a benchmark, as hive bench show --json prints them. */
export interface Figures extends Benchmark {
  id: string;
  /** How many trials ended, and how many of those failed, and ended as asked. */
  trials: BySide;
  failed: BySide;
  endedAsked: BySide;
  /** How many of them aren't in sentBackByReview, since hive finds no log of them that agrees with their line. */
  withoutLog: BySide;
  /** How many trials there were to run, of both sides together. */
  planned: number;
  /** How many of the tasks hive finds no trial of on one side or both, or 0 with no candidate. */
  leftOut: number;
  /** How many tasks with a trial aren't in testsPassed, since their tests fail at the commit they start from. Only there when any do. */
  testsFailAtStart?: number;
  /** How many lines of hive-bench.jsonl, of trials.jsonl and of starts.jsonl couldn't be read, the last only there when any couldn't. */
  skipped: { benchmarks: number; trials: number; starts?: number };
  /** Without reviewDollars when no trial has a step called review, and without judgedRight when a judge gave none a label. */
  rows: Partial<Record<RowName, Row>>;
  /** How many tasks have a trial on both sides, the fewest runs that one of them has on a side, about how large a change in a rate so many can show, in points as couldShow works them out, and whether there are enough of them to show any difference. Null with no candidate or no such task. */
  couldShow: { tasks: number; runs: number; points: number; enough: boolean } | null;
  /** What all the trials cost, in US dollars, without their judges. */
  cost: number;
  /** What all their judges cost, or null when no trial's line says what one did. */
  judgeCost: number | null;
  /** How long all their steps took. */
  stepHours: number;
  /** How long it took from its start to its end, or null when it has no end. */
  hours: number | null;
  ended: "done" | "stopped" | null;
}

/** How a row is made and shown. */
interface Spec {
  label: string;
  /** What a trial that review sent back so often counts for, or null when it has no such figure and is left out of the row. */
  of: (trial: TrialLine, byReview: number | null) => number | null;
  /** What its difference is: a percentage, how much more or less it is a trial, the same in points of a percentage, or on how many tasks the candidate is better, where fewer or more are. */
  by: "percent" | "trial" | "points" | "fewer" | "more";
  shown: (value: number) => string;
}

const dollars = (value: number): string => `$${value.toFixed(2)}`;
const points = (value: number): string => rounded(value * 100).toFixed(0);
const percent = (value: number): string => `${points(value)}%`;

/** What a trial counts for by the label that its judge gave it. */
const SCORES: Record<Correct, number> = { right: 1, partly: 0.5, wrong: 0 };

const ROWS: Record<RowName, Spec> = {
  dollars: { label: "Dollars a trial", of: ({ cost }) => cost, by: "percent", shown: dollars },
  reviewDollars: { label: "  review", of: ({ steps }) => steps.review?.cost ?? null, by: "percent", shown: dollars },
  minutes: { label: "Minutes a trial", of: ({ seconds }) => seconds / 60, by: "percent", shown: (value) => value.toFixed(0) },
  sentBackByReview: { label: "Sent back by review", of: (_, byReview) => byReview, by: "trial", shown: (value) => value.toFixed(2) }, // Not the trial's sentBack, which counts what every step sent back.
  asked: { label: "Asked you", of: ({ asks, ended }) => (asks > 0 || ended === "asked" ? 1 : 0), by: "fewer", shown: percent }, // A gate that asks is in no line of the log, so asks doesn't count it.
  testsPassed: { label: "Tests passed at the end", of: ({ testsPassed }) => (testsPassed === null ? null : testsPassed ? 1 : 0), by: "more", shown: percent },
  judgedRight: { label: "Judged right", of: ({ correct }) => (correct ? SCORES[correct] : null), by: "points", shown: percent },
};

/** The rows that aren't there when no trial has a figure for them. */
const LEFT_OUT: RowName[] = ["reviewDollars", "judgedRight"];

/** How often the tasks are drawn again for a range. */
const RESAMPLES = 2000;

/** Where the draws of each range start, so that the same trials always give the same one. */
const SEED = 1870;

/** The fewest tasks that can show a difference. With 5, all of them go the same way by chance alone in 1 of 16 benchmarks, and with 6 in 1 of 32, which is under the usual 5%. */
const FEWEST = 6;

/** The figures of the benchmark `kept`. It throws a HiveError when it finds no trial that ended. */
export function figuresOf(kept: Kept): Figures {
  const { id, time, suite, factories, tasks, runs, end } = kept;
  const { good, skipped } = goodIn(kept.trials, isTrial);
  const starts = goodIn(kept.starts, isStartLine);
  const failAtStart = new Set(starts.good.filter(({ testsPassed }) => testsPassed === false).map(({ task }) => task));
  // In one order, however they ended, so that adding them up always gives the same.
  const sorted = good.sort((a, b) => (a.task < b.task ? -1 : a.task > b.task ? 1 : a.n - b.n));
  // Tests that failed before the trial changed anything say nothing of it, so it counts as one whose tests weren't run.
  const trials = sorted.map((trial) => (failAtStart.has(trial.task) ? { ...trial, testsPassed: null } : trial));
  const testsFailAtStart = [...failAtStart].filter((task) => trials.some((trial) => trial.task === task)).length;
  const skips = { benchmarks: kept.skipped, trials: skipped, ...(starts.skipped > 0 && { starts: starts.skipped }) };
  if (trials.length === 0) throw new HiveError([`hive finds no trial of ${inOneLine(id)} that ended, so there is nothing to show.`, ...skipsShown(skips)].join(" "));
  // By the log also when no step sent the trial back. Otherwise, only trials that were sent back would be missing where logs are gone or damaged, and the mean would be too low.
  const byReview = new Map(trials.map((trial) => [trial, kept.sentBackByReview(trial)]));
  const compares = factories.candidate !== undefined;
  const bySide = (among: TrialLine[]): BySide => {
    const on = (side: Side) => among.filter((trial) => trial.side === side).length;
    return { "as-is": on("as-is"), ...(compares && { candidate: on("candidate") }) };
  };
  const ran = (side: Side) => byTask(trials, side, (own) => own.length);
  const onBoth = compares ? pairsOf(ran("as-is"), ran("candidate")) : [];
  const rows = (Object.keys(ROWS) as RowName[]).map((name) => [name, rowOf(ROWS[name], trials, byReview, compares)] as const);
  const judges = trials.flatMap(({ judgeCost }) => judgeCost ?? []);
  return {
    id,
    suite,
    factories,
    tasks,
    runs,
    trials: bySide(trials),
    failed: bySide(trials.filter(({ ended }) => ended === "failed")),
    endedAsked: bySide(trials.filter(({ ended }) => ended === "asked")),
    withoutLog: bySide(trials.filter((trial) => byReview.get(trial) === null)),
    planned: tasks.length * runs * (compares ? 2 : 1),
    leftOut: compares ? tasks.length - onBoth.length : 0,
    ...(testsFailAtStart > 0 && { testsFailAtStart }),
    skipped: skips,
    rows: Object.fromEntries(rows.filter(([name, row]) => !LEFT_OUT.includes(name) || row["as-is"] !== null || ("candidate" in row && row.candidate !== null))),
    couldShow: onBoth.length === 0 ? null : couldShow(onBoth.length, Math.min(...onBoth.flat())),
    cost: rounded(sum(trials.map(({ cost }) => cost))),
    judgeCost: judges.length === 0 ? null : rounded(sum(judges)),
    stepHours: rounded(sum(trials.map(({ seconds }) => seconds)) / 3600),
    hours: end === null ? null : rounded((Date.parse(end.time) - Date.parse(time)) / 3_600_000),
    ended: end?.ended ?? null,
  };
}

/** Whether a line has all of a trial that the figures go by, each of the right kind. A damaged one can still be JSON. */
function isTrial(line: unknown): line is TrialLine {
  const { task, side, n, ended, cost, seconds, steps, sentBack, asks, testsPassed, correct, judgeCost } = (line ?? {}) as Partial<Record<keyof TrialLine, unknown>>;
  return typeof task === "string" && (side === "as-is" || side === "candidate") && (ended === "done" || ended === "asked" || ended === "failed")
    && [n, cost, seconds, sentBack, asks].every(Number.isFinite) && (testsPassed === null || typeof testsPassed === "boolean")
    && (correct === undefined || correct === null || (typeof correct === "string" && Object.hasOwn(SCORES, correct))) && (judgeCost === undefined || Number.isFinite(judgeCost))
    && typeof steps === "object" && steps !== null && Object.values(steps).every((took) => Number.isFinite((took as { cost?: unknown } | null)?.cost));
}

/** The same for a line on the tests at a task's start. */
function isStartLine(line: unknown): line is StartLine {
  const { task, testsPassed } = (line ?? {}) as Partial<Record<keyof StartLine, unknown>>;
  return typeof task === "string" && (testsPassed === null || typeof testsPassed === "boolean");
}

/** The row that `spec` makes of `trials`, which are all of the benchmark's, with how often review sent each back, and whether there is a candidate to compare. */
function rowOf({ of, by }: Spec, trials: TrialLine[], byReview: Map<TrialLine, number | null>, compares: boolean): Row {
  const figures = (side: Side) =>
    byTask(trials, side, (own) => {
      const values = own.flatMap((trial) => of(trial, byReview.get(trial) ?? null) ?? []);
      return values.length === 0 ? null : mean(values);
    });
  const over = (tasks: Map<string, number>) => (tasks.size === 0 ? null : mean([...tasks.values()]));
  const asIs = figures("as-is");
  if (!compares) return { "as-is": over(asIs) };

  const candidate = figures("candidate");
  const pairs = pairsOf(asIs, candidate);
  const none = pairs.length === 0;
  const change = by === "percent" ? fractionOf : moreIn;
  const compared: Compared = { "as-is": over(asIs), candidate: over(candidate), tasks: pairs.length, difference: none ? null : change(pairs) };
  if (by === "percent" || by === "trial" || by === "points") return { ...compared, range: compared.difference === null ? null : rangeOf(pairs, change) };
  if (none) return { ...compared, better: null, worse: null, same: null, p: null };
  const fewer = pairs.filter(([before, after]) => after < before).length;
  const more = pairs.filter(([before, after]) => after > before).length;
  const [better, worse] = by === "fewer" ? [fewer, more] : [more, fewer];
  return { ...compared, better, worse, same: pairs.length - better - worse, p: signTest(better, worse) };
}

/** What `figure` gives for the trials of each task on that side, by the task, in the order of `trials` and without the tasks that it gives null for. */
function byTask(trials: TrialLine[], side: Side, figure: (own: TrialLine[]) => number | null): Map<string, number> {
  const figures = new Map<string, number>();
  for (const [task, own] of Map.groupBy(trials.filter((trial) => trial.side === side), (trial) => trial.task)) {
    const value = figure(own);
    if (value !== null) figures.set(task, value);
  }
  return figures;
}

/** The figure of a task as it is, and that with the candidate. */
type Pair = [asIs: number, candidate: number];

/** The figures of the tasks that have one on both sides, in the order of the first. */
function pairsOf(asIs: Map<string, number>, candidate: Map<string, number>): Pair[] {
  return [...asIs].flatMap(([task, before]): Pair[] => (candidate.has(task) ? [[before, candidate.get(task)!]] : []));
}

/** How much more the candidate's mean is than the other's. */
function moreIn(pairs: Pair[]): number {
  return rounded(mean(pairs.map(([, after]) => after)) - mean(pairs.map(([before]) => before)));
}

/** The same as a fraction of the other's mean, or null when that is 0. */
function fractionOf(pairs: Pair[]): number | null {
  const before = mean(pairs.map(([asIs]) => asIs));
  return before === 0 ? null : rounded(moreIn(pairs) / before);
}

/**
 * Where the middle 95% of the differences are that as many tasks give when they
 * are drawn from `pairs` again and again, each of them as often as chance has it.
 * It is about how far the difference would vary had other tasks like these been
 * run. A draw that gives no difference, since it is 0 as it is, doesn't count.
 */
function rangeOf(pairs: Pair[], change: (pairs: Pair[]) => number | null): [low: number, high: number] {
  const random = randomFrom(SEED);
  const drawn = Array.from({ length: RESAMPLES }, () => change(pairs.map(() => pairs[Math.floor(random() * pairs.length)]!)));
  const sorted = drawn.filter((one) => one !== null).sort((a, b) => a - b);
  const at = (thousandths: number) => sorted[Math.ceil((sorted.length * thousandths) / 1000) - 1]!;
  return [at(25), at(975)];
}

/** Gives numbers from 0 up to 1 that look random and are always the same for one seed, by the generator mulberry32, since node's own takes no seed. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** How likely as uneven a split as this one is, whichever way it goes, when each of the tasks is as likely to be better as worse: an exact two-sided sign test. */
function signTest(better: number, worse: number): number {
  const all = better + worse;
  let chance = 0.5 ** all; // Of none, and then of one more each time.
  let upTo = chance;
  for (let k = 1; k <= Math.min(better, worse); k++) {
    chance *= (all - k + 1) / k;
    upTo += chance;
  }
  return Math.min(1, 2 * upTo);
}

/** About what `tasks` tasks on both sides with `runs` runs of each could show. The points are how large a change in a rate of about a half has to be for a test that takes every trial as independent to see it in 80% of benchmarks, at the usual 5%. The sign test here goes by task, so it can miss a change of that size more often, most of all with few tasks. */
function couldShow(tasks: number, runs: number): NonNullable<Figures["couldShow"]> {
  return { tasks, runs, points: Math.round(100 * 2.802 * Math.sqrt(0.5 / (runs * tasks))), enough: tasks >= FEWEST };
}

const sum = (values: number[]): number => values.reduce((all, one) => all + one, 0);

const mean = (values: number[]): number => rounded(sum(values) / values.length);

/** Without what adding fractions leaves at the end, which would pass for a difference, and with 0 for -0. */
function rounded(value: number): number {
  return Number(value.toFixed(9)) + 0;
}

/** The figures as a table, with what was compared above it, and below it what it can't show and what the benchmark took. */
export function table(figures: Figures): string {
  const { suite, factories, tasks, runs, trials, planned, rows, couldShow } = figures;
  const { "as-is": asIs, candidate } = factories;
  const ended = trials["as-is"] + (trials.candidate ?? 0);
  return [
    `Suite ${inOneLine(path.basename(suite))}: ${count(tasks.length, "task")}, ${count(runs, "run")}${tasks.length > 1 ? " of each" : ""}, through ${candidate === undefined ? "1 factory" : "2 factories"}. ${ended < planned ? `${ended} of ` : ""}${count(planned, "trial")}.`,
    `As it is:   ${called(asIs)}`,
    ...(candidate === undefined ? [] : [`Candidate:  ${called(candidate)}`]),
    "",
    `${" ".repeat(24)}As it is${candidate === undefined ? "" : "   Candidate   Difference, by task"}`,
    ...(Object.keys(rows) as RowName[]).map((name) => rowShown(rows[name]!, ROWS[name], couldShow?.tasks ?? 0)),
    "",
    ...endedShown(figures),
    ...withoutLogShown(figures),
    ...failAtStartShown(figures),
    ...couldShowShown(figures),
    tookShown(figures),
    ...judgesShown(figures),
    ...skipsShown(figures.skipped),
  ].join("\n");
}

/** What to call the factory in `folder`: as a space's hive.yaml names it when hive ships it, and else by its path. */
function called(folder: string): string {
  if (path.dirname(folder) === path.join(HIVE, "factories")) return inOneLine(`hive:${path.basename(folder)}`);
  const home = `${homedir()}${path.sep}`;
  return inOneLine(folder.startsWith(home) ? `~${path.sep}${folder.slice(home.length)}` : folder);
}

/** A row's line, where `onBoth` tasks have a trial on both sides. */
function rowShown(row: Row, { label, shown, by }: Spec, onBoth: number): string {
  const cell = (value: number | null) => (value === null ? "-" : shown(value));
  const start = `${label.padEnd(23)}${cell(row["as-is"]).padStart(8)}`;
  if (!("candidate" in row)) return start;
  const few = row.tasks < FEWEST && onBoth >= FEWEST ? ", too few to show a difference" : ""; // With fewer on both sides, a line under the table says so of all the rows.
  const over = row.tasks > 0 && row.tasks < onBoth ? `, over ${count(row.tasks, "task")}${few}` : "";
  return `${start}${cell(row.candidate).padStart(11)}     ${differenceShown(row, by)}${over}`;
}

/** The difference of a row, such as `-16% (-27% to -3%)`, `-0.25 a trial (-0.45 to -0.05)`, `-15 points (-30 to -2)` or `2 tasks better, 1 worse, 17 the same, p = 1.00`. */
function differenceShown(row: Ranged | Counted, by: Spec["by"]): string {
  if (row.tasks === 0) return "no task with a figure on both sides";
  if ("p" in row) return `${by === "fewer" ? count(row.better!, "task") : row.better} better, ${row.worse} worse, ${row.same} the same, p = ${row.p!.toFixed(2)}`;
  if (row.difference === null || row.range === null) return "no percentage, since the tasks on both sides have 0 as it is";
  const size = (value: number) => (by === "percent" ? percent(value) : by === "points" ? points(value) : value.toFixed(2));
  const signed = (value: number) => `${value < 0 ? "-" : value > 0 ? "+" : ""}${size(Math.abs(value))}`;
  return `${signed(row.difference)}${by === "trial" ? " a trial" : by === "points" ? " points" : ""} (${signed(row.range[0])} to ${signed(row.range[1])})`;
}

/** A line on how many trials failed, and one on how many ended at a question, each when any did, since these can make their side look better than it is. */
function endedShown({ trials, failed, endedAsked }: Figures): string[] {
  const line = (how: string, on: BySide, so: string) => {
    if (on["as-is"] + (on.candidate ?? 0) === 0) return [];
    const asIs = `${on["as-is"]} of ${count(trials["as-is"], "trial")}`;
    return [`${how}: ${on.candidate === undefined ? asIs : `${asIs} as it is, ${on.candidate} of ${trials.candidate} through the candidate`}. ${so}`];
  };
  return [
    ...line("Failed", failed, "A failed trial can end early, and then it counts as cheap and quick."),
    ...line("Ended at a question", endedAsked, "Such a trial can count as cheap and quick, since its later steps didn't run."),
  ];
}

/** A line on how many trials aren't in the row of the send-backs, when any aren't. It says only what hive finds, since a log may be gone, damaged, or one that hive couldn't keep. */
function withoutLogShown({ withoutLog }: Figures): string[] {
  const without = withoutLog["as-is"] + (withoutLog.candidate ?? 0);
  return without === 0 ? [] : [`${ROWS.sentBackByReview.label} is without ${count(without, "trial")}, since hive finds no log of ${without === 1 ? "it" : "them"} that agrees with trials.jsonl.`];
}

/** A line on how many tasks aren't in the row of the tests, when any aren't, since their tests failed before a trial changed anything. */
function failAtStartShown({ testsFailAtStart: tasks = 0 }: Figures): string[] {
  const [are, why] = tasks === 1 ? ["is", "its tests fail at the commit it starts from"] : ["are", "their tests fail at the commits they start from"];
  return tasks === 0 ? [] : [`${count(tasks, "task")} ${are} left out of ${ROWS.testsPassed.label}, since ${why}.`];
}

/** A line for each file that hive skipped lines of. */
function skipsShown({ benchmarks, trials, starts = 0 }: Figures["skipped"]): string[] {
  return [...skippedShown(benchmarks, "hive-bench.jsonl"), ...skippedShown(trials, "trials.jsonl"), ...skippedShown(starts, "starts.jsonl")];
}

/** The lines on which tasks are in no difference, and on what the others could show. They say only what hive finds, since a trial that ran may have no line that can be read. */
function couldShowShown({ factories, leftOut, rows, couldShow }: Figures): string[] {
  if (factories.candidate === undefined) return [];
  if (couldShow === null) return ["hive finds no task with a trial on both sides, so there is no difference to show."];
  const { tasks, runs, points, enough } = couldShow;
  const often = runs === 1 ? "once" : runs === 2 ? "twice" : `${runs} times`;
  const what = enough ? "A difference shows where its range leaves out 0." : `${count(tasks, "task")} ${tasks === 1 ? "is" : "are"} too few to show a difference: it takes at least ${FEWEST}.`;
  const where = rows.judgedRight === undefined ? "" : " in a row with a p"; // That row is a rate too, but goes by its range, which can show a smaller change.
  return [
    ...(leftOut === 0 ? [] : [`${count(leftOut, "task")} ${leftOut === 1 ? "is" : "are"} left out of the differences, since hive finds no trial of ${leftOut === 1 ? "it" : "them"} on one side or both.`]),
    `${what} With ${count(tasks, "task")} run ${often}, a change in a rate under about ${points} points can't show${where}.`,
  ];
}

/** A sum of dollars, with its cents only when it is under $100. */
const inAll = (cost: number): string => `$${cost.toFixed(cost < 99.995 ? 2 : 0)}`;

/** A line on what the judges cost, when any trial's line says so, also when that is nothing. */
function judgesShown({ judgeCost }: Figures): string[] {
  return judgeCost === null ? [] : [`${inAll(judgeCost)} for the judges, which is in none of the figures above.`];
}

/** What the trials cost, and how long they and the whole benchmark took. */
function tookShown({ cost, stepHours, hours, ended }: Figures): string {
  const long = (of: number) => `${of.toFixed(of < 9.95 ? 1 : 0)} hours`;
  const start = `${inAll(cost)} for the trials. ${long(stepHours)} of steps`;
  if (hours === null) return `${start}. hive finds no line of its end: it still runs, its hive was killed, or that line couldn't be written or read.`;
  return `${start}, ${long(hours)} ${ended === "done" ? "from start to end" : "until it was stopped"}.`;
}
