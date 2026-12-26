// Counts, for hive log --missed, how often a card's run of some areas of the
// tests failed only in tests that a run of the changed files' own tests would
// have missed. It goes by the log, and by what git still has of the commit and
// the tree of each run that failed. It reads both and changes nothing, but for
// the newest commit of origin's default branch, which it brings in.

import { HiveError, saidBy } from "../error.ts";
import { read } from "../files.ts";
import { git, gitRaw, neverStarted, worksOnceStarted } from "../git/git.ts";
import { latestOf } from "../git/origin.ts";
import { inOneLine } from "../plain.ts";
import { changesFrom, ownArea } from "../runner/changed.ts";
import type { Change, Paths } from "../runner/changed.ts";
import { inArea } from "../runner/times.ts";
import { NOTHING_LOGGED, cards, entriesOf, order } from "./log-summary.ts";
import { logOf } from "./log.ts";
import type { Entry } from "./log.ts";

/** How a failed run is judged: missed, with the files of its failed tests, or not to be judged, with why, or null when a run of the changed files' own tests would have failed too. */
type Judged = { missed: string[] } | { why: string } | null;

/** Origin's default branch: its newest commit, and those on its first-parent line, which are the ones that it was at itself. */
interface Main {
  newest: string;
  line: Set<string>;
}

/** Takes each path as there, since the tree of a run can have had others than the checkout has today. */
const EACH_THERE: Paths = { isFolder: () => true, isFile: () => true };

/**
 * What hive log --missed says of the log of the repo that `checkout` is of: how
 * many runs of some areas of the tests cards made, how many failed, how many of
 * those failed only outside the own tests of the files that the run had
 * changed, and how many can't be judged. Then each of the last two kinds, a
 * line for each run, in the log's order. Origin is asked only when a failed run
 * needs it, and then once. With `first`, only the runs that ended on that day or
 * later count, and with `last` too, only those up to that day, both included.
 * Each is a day in UTC, such as 2026-12-21, and one that isn't is refused.
 */
export function missedRuns(checkout: string, first?: string, last?: string): string {
  checkDays(first, last);
  const { entries, note } = entriesOf(logText(checkout));
  if (entries.length === 0) return [NOTHING_LOGGED, ...note].join("\n");
  const runs = entries.filter(({ time, card, step, areas, event }) => typeof card === "string" && step.endsWith("/tests") && Array.isArray(areas) && areas.length > 0 && (event === "passed" || event === "failed") && isWithin(time, first, last));
  const failed = runs.filter(({ event }) => event === "failed");
  let main: Main | undefined;
  const missed: [run: Entry, files: string[]][] = [];
  const unjudged: [run: Entry, why: string][] = [];
  for (const run of failed) {
    const judged = judge(checkout, run, () => (main ??= mainOf(checkout)));
    if (judged === null) continue;
    if ("why" in judged) unjudged.push([run, judged.why]);
    else missed.push([run, judged.missed]);
  }
  const counted = (some: Entry[]) => `${some.length}, on ${cards(some)}`;
  const listed = (heading: string, lines: string[]) => (lines.length === 0 ? [] : ["", `${heading}:`, ...lines]);
  const [outside, unknown] = ["Failed only outside the changed files' own tests", "Can't be judged"];
  const days = first === undefined ? "" : last === undefined ? `, since ${first}` : `, from ${first} to ${last}`;
  return [
    `Runs of some areas of the tests, by cards${days}: ${runs.length}`,
    `  Failed: ${counted(failed)}`,
    `  ${outside}: ${counted(missed.map(([run]) => run))}`,
    `  ${unknown}: ${counted(unjudged.map(([run]) => run))}`,
    ...listed(outside, missed.map(([run, files]) => `  ${named(run)}: ${files.map(inOneLine).join(", ")}`)),
    ...listed(unknown, unjudged.map(([run, why]) => `  ${named(run)}: ${why}`)),
    ...note,
  ].join("\n");
}

/** Refuses the first of the days given that isn't one, and a last day before the first. */
function checkDays(first?: string, last?: string): void {
  for (const day of [first, last]) if (day !== undefined && !isDay(day)) throw new HiveError(`${inOneLine(day)} is no day. Write one as in 2026-12-21.`);
  if (first !== undefined && last !== undefined && last < first) throw new HiveError(`The last day, ${last}, is before the first, ${first}. Give the first day first.`);
}

/** Whether `text` is a real date written like 2026-12-21. JavaScript can take 2026-02-30 for a day in March, so the date has to come back as it was written. */
function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** Whether the day that `time` starts with is from `first` to `last`, both included. With no `first`, every time is, and otherwise one that starts with no day isn't. */
function isWithin(time: unknown, first?: string, last?: string): boolean {
  if (first === undefined) return true;
  if (typeof time !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(time)) return false; // As text, a word such as soon would come after every day.
  const day = time.slice(0, 10);
  return day >= first && (last === undefined || day <= last);
}

/** What the log holds, or nothing when there is none yet. */
function logText(checkout: string): string {
  const file = logOf(checkout);
  try {
    return read(file) ?? "";
  } catch (error) {
    throw new HiveError(`The log can't be read: ${(error as Error).message}`);
  }
}

/** The card of a run and the start of its commit, as the lists have them. */
function named({ card, commit }: Entry): string {
  return `${inOneLine(card!)}, ${typeof commit === "string" && commit !== "" ? inOneLine(commit.slice(0, 7)) : "no commit"}`;
}

/** Judges a run that failed. `mainOf` is asked only once the run's line and git have all that it takes. The first reason that holds is given. */
function judge(checkout: string, { commit, tree, failedTests }: Entry, mainOf: () => Main): Judged {
  if (typeof tree !== "string") return { why: "its line has no tree" };
  if (!Array.isArray(failedTests) || failedTests.length === 0) return { why: "its line names no failed test" };
  if (!isIn(checkout, commit)) return { why: "its commit is gone from git" };
  if (!isIn(checkout, tree)) return { why: "its tree is gone from git" };
  const { newest, line } = mainOf();
  let changes: Change[];
  try {
    const base = baseOf(checkout, commit, newest);
    if (base === null) return { why: "git can't compare its tree: it finds no commit that the run's commit and the default branch have in common" };
    // What the card had committed is on both sides then, so it wouldn't count as changed. On the first-parent line, the card is taken to have committed nothing yet.
    if (base === commit && !line.has(commit)) return { why: "its commit was merged as it is into the default branch" };
    changes = changesFrom(checkout, base, tree);
  } catch (error) {
    if (gaveNoAnswer(error)) throw error;
    return { why: `git can't compare its tree: ${inOneLine(saidBy(error))}` };
  }
  const own = changes.map((change) => ownArea(EACH_THERE, change)).filter((area) => typeof area === "string");
  const files = failedTests.map((test) => test?.file).filter((file) => typeof file === "string");
  if (files.some((file) => own.some((area) => inArea(file, area)))) return null;
  if (files.length < failedTests.length) return { why: "a test that failed has no file in the log" };
  return { missed: [...new Set(files)].sort(order) };
}

/** The merge base of two commits, or null when git finds none, as when the history of the default branch was replaced, or in a shallow clone that was cut off too late. git merge-base exits with 1 then and says nothing. An older git also exits with 1 when it can't read an older commit, but says so, which is a failure. */
function baseOf(checkout: string, commit: string, newest: string): string | null {
  try {
    return git(checkout, "merge-base", commit, newest);
  } catch (error) {
    const { status, stderr } = error as { status?: number | null; stderr?: string };
    if (status === 1 && stderr?.trim() === "") return null;
    throw error;
  }
}

/** Whether git still has the commit or the tree with this hash. Anything but a full hash is none that it has. It doesn't ask for its kind, as with ^{tree}, since git would have to read it then, and one that is damaged would count as gone. A git that gives no answer is an error. */
function isIn(checkout: string, hash: string | undefined): hash is string {
  return typeof hash === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(hash) && worksOnceStarted(checkout, "cat-file", "-e", hash);
}

/** Whether `error`, from a git of hive's, says nothing of what git was asked: hive didn't start that git, it couldn't be started, or a signal ended it. */
function gaveNoAnswer(error: unknown): boolean {
  return error instanceof HiveError || neverStarted(error) || Boolean((error as { signal?: string | null }).signal);
}

/** Asks origin for its default branch. It doesn't ask hasOrigin whether there is one, which takes a git that couldn't be started for a no. */
function mainOf(checkout: string): Main {
  if (!worksOnceStarted(checkout, "remote", "get-url", "origin")) throw new HiveError("This repo has no origin to tell what each run had changed against.");
  const newest = latestOf(checkout).commit;
  return { newest, line: new Set(gitRaw(checkout, { maxBuffer: Infinity }, "rev-list", "--first-parent", newest).split("\n")) };
}
