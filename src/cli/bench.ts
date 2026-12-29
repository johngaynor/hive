// The hive bench commands: add makes a task of a benchmark suite from a past
// card, with a suite's folder alone, hive bench runs the suite's tasks, and show
// prints how a benchmark that ran went.

import path from "node:path";
import { parseArgs } from "node:util";
import { DONE_WHEN, addTask } from "../bench/add.ts";
import { keptBench, pastRuns } from "../bench/record.ts";
import type { StartLine, TrialLine } from "../bench/record.ts";
import { runBench } from "../bench/run.ts";
import { figuresOf, table } from "../bench/show.ts";
import { readyToRun } from "../bench/suite.ts";
import type { Ready } from "../bench/suite.ts";
import { saidBy } from "../error.ts";
import { worktreesOf } from "../git/worktree.ts";
import { inOneLine, quoted } from "../plain.ts";
import { count } from "../runner/runs.ts";
import { checkout, complain, fail, say } from "./out.ts";
import { USAGE } from "./usage.ts";

/** Makes the task, and says where it is and what to check in it by hand. `folder` is the suite's, from where hive is run. */
export async function benchAdd(folder: string, issue: string): Promise<string> {
  const { file, suite, card, run, start, branch, hasList, noKind } = await addTask(checkout(), path.resolve(folder), issue);
  return [
    `Made the task ${file}, and added it to ${suite}.`,
    ...(hasList ? [] : [`${card} has no list under ${DONE_WHEN}, so successCriteria is its whole text.`]),
    ...(noKind === null ? [] : [`It has no tag for the kind of change, since the subject of its merged commit starts with none of feat, fix and chore: ${noKind}`]),
    "",
    "Check by hand:",
    `- The text of ${card} is as it is now, and may have changed since its run began at ${run}.`,
    `- A trial starts from ${start.hash}, the newest commit on ${branch} before that run: ${start.subject}`,
  ].join("\n");
}

/** What a hive bench that runs a suite is given. */
interface Asked {
  folder: string;
  candidate?: string;
  runs: number;
  atOnce: number;
  /** The tasks to run, or none for all of them. */
  tasks: string[];
}

/** Runs the suite that `args` names, and says what it is about to run, how each trial ended, how the tests went at each task's start, and how to compare the trials. It exits with 130 when it was stopped before all trials had ended. */
export async function benchRun(args: string[]): Promise<void> {
  const asked = askedIn(args);
  if (asked === null) return fail(USAGE, 2);
  const real = worktreesOf(checkout()).repo;
  const ready = readyToRun(real, asked.folder, asked.tasks, asked.candidate);
  say(ahead(real, ready, asked.runs));
  const { id, folder, ended, noted, of } = await runBench(real, ready, asked, { ended: (line) => say(trialShown(line, asked.runs)), started: (line, why) => say(startShown(line, why)), trouble: complain });
  if (ended === of) return say(`${inOneLine(id)} has ended. What it kept is in ${inOneLine(folder)}.${noted === 0 ? "" : ` ${showing(id)}`}`); // With no line of a trial, hive bench show has nothing to show.
  complain(`${inOneLine(id)} was stopped, when ${ended} of its ${count(of, "trial")} had ended.`);
  process.exit(130); // At once, since a trial that was stopped can still be waiting for something.
}

/** Says which command prints the figures of the benchmark `id`, which has just ended. The id ends in the name of the suite's folder, which can hold anything, so it is quoted. With a control character in it, which hive prints as a sign, the command would have another id, so then hive names the one that needs none. */
function showing(id: string): string {
  return /\p{Cc}/u.test(id) ? "hive bench show prints the figures of this repo's newest benchmark." : `hive bench show ${quoted(id)} prints its figures.`;
}

/** Prints how the candidate of the benchmark that `args` names did against the factory as it is, or of the newest when they name none: as a table, or with --json for a program. */
export function benchShow(args: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: "boolean", multiple: true } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values: { json = [] } } = parsed;
  if (positionals.length > 1 || json.length > 1) return fail(USAGE, 2);
  const figures = figuresOf(keptBench(checkout(), positionals[0]));
  say(json.length > 0 ? JSON.stringify(figures, null, 2) : table(figures));
}

/** What `args` ask for, or null when they aren't what the usage says. */
function askedIn(args: string[]): Asked | null {
  const many = { type: "string", multiple: true } as const; // Each of them, so that one that is given twice where only one counts is seen.
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: { candidate: many, runs: many, "at-once": many, task: many } });
  } catch {
    return null;
  }
  const { positionals, values } = parsed;
  const { candidate = [], runs = ["1"], "at-once": atOnce = ["1"], task: tasks = [] } = values;
  if (positionals.length !== 1 || [candidate, runs, atOnce].some((given) => given.length > 1)) return null;
  if (![runs[0]!, atOnce[0]!].every((n) => /^[1-9]\d{0,5}$/.test(n))) return null; // A number that is longer is surely a slip.
  return { folder: positionals[0]!, ...(candidate.length > 0 && { candidate: candidate[0]! }), runs: Number(runs[0]), atOnce: Number(atOnce[0]), tasks };
}

/** How many trials there are to run, and about what they cost, by what a run of a card did before in the real repo. That leaves out the judges of the suite's correctnessScorer, so with one, it says after a cost that they come on top. */
function ahead(real: string, { tasks, factories, scorerModel }: Ready, runs: number): string {
  const sides = Object.keys(factories).length;
  const trials = tasks.length * runs * sides;
  const all = `${count(tasks.length, "task")}, ${count(runs, "run")}${tasks.length > 1 ? " each" : ""}, ${sides} ${sides === 1 ? "factory" : "factories"}: ${count(trials, "trial")}`;
  let past: ReturnType<typeof pastRuns>;
  try {
    past = pastRuns(real);
  } catch (error) {
    return `${all}. This repo's log can't be read, so hive can't say what they cost: ${saidBy(error)}`;
  }
  if (past.runs === 0) return `${all}. This repo's log has no run of a card with a cost, so hive can't say what they cost.`;
  const judges = scorerModel === null ? "" : " The judges of the suite's correctnessScorer come on top."; // A scorer that names no model has an empty one.
  return `${all}, about $${(trials * past.mean).toFixed(2)} by the mean of this repo's ${past.runs === 1 ? "1 run of a card" : `${past.runs} runs of cards`}.${judges}`;
}

/** How the tests went at the commit that a task starts from, such as `lab-123, at its start: tests passed`, or `why` they weren't run, which is on one line. */
function startShown({ task, testsPassed }: StartLine, why = ""): string {
  const tests = testsPassed === null ? `tests not run. ${why}` : testsPassed ? "tests passed" : "tests failed, so its trials' tests say nothing of the factories";
  return `${inOneLine(task)}, at its start: ${tests}`;
}

/** Such as `lab-123, as it is, run 1 of 2: done, $10.80, 41 minutes, tests passed, judged right`, with nothing of a judge when the suite has none, and why it failed when that was no step that said so. */
function trialShown({ task, side, n, ended, cost, seconds, testsPassed, correct, why }: TrialLine, runs: number): string {
  const took = seconds < 60 ? "under 1 minute" : count(Math.round(seconds / 60), "minute");
  const tests = testsPassed === null ? "tests not run" : testsPassed ? "tests passed" : "tests failed";
  const judged = correct === undefined ? "" : correct === null ? ", not judged" : `, judged ${correct}`;
  const shown = `${inOneLine(task)}, ${side === "as-is" ? "as it is" : side}, run ${n} of ${runs}: ${ended}, $${cost.toFixed(2)}, ${took}, ${tests}${judged}`;
  return why === undefined ? shown : `${shown}. ${why.trim().replace(/\s*\n\s*/g, " ")}`;
}
