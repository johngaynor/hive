// Sums up the log of a repo's cards for hive log: how often each step ran, how
// long it took and what it cost, as the jq line in the README did, and how
// often cards were sent back from each step to an earlier one, whatever the
// steps are called, how many findings the steps logged and of which kinds, who
// found them first, how many scores of each scorer passed, how often a step
// asked the human and a run of the tests failed, and how many runs of the tests
// were flaky. It reads the log and changes nothing.

import { readFileSync } from "node:fs";
import { inOneLine } from "../plain.ts";
import type { Entry } from "./log.ts";
import { logOf } from "./log.ts";
import type { Finding } from "./run-types.ts";

/** What hive log says when the log has no line yet. */
export const NOTHING_LOGGED = "Nothing is logged yet. Each step of a card adds to the log as it starts and ends.";

/** The summary of the log of the repo that `checkout` is of, as summary gives it. With no log yet, it is that of an empty one. */
export function logSummary(checkout: string): string {
  let text = "";
  try {
    text = readFileSync(logOf(checkout), "utf8");
  } catch {
    // No step has logged anything yet, or the log can't be read. Either way there is nothing to sum up.
  }
  return summary(text);
}

/**
 * The summary of a log whose text is `text`. A line for each step, sorted by
 * its name, with how many lines of it have seconds, the minutes and the
 * dollars, as the README's jq line gave them, but with the dollars always in
 * cents. A step with lines that say how long the tests waited for a machine,
 * or for their turn on this computer with no dispatcher, also has how many of its minutes that was. Then the times that cards were
 * sent back to an earlier step, as sentBackLines gives them, the findings that
 * any step logged with their kinds and who found them first, as findingLines
 * gives them, how many scores of each scorer passed, as scoreLines gives them,
 * the times that a step asked the human and that a run of the tests failed,
 * each with how many cards that was on, a card being its name and when its run
 * began, and the flaky runs, as flaky finds them, with how many cards they were
 * on when there are any. A line that is no such entry is left out, and a note
 * says how many were.
 */
export function summary(text: string): string {
  const { entries, note } = entriesOf(text);
  if (entries.length === 0) return [NOTHING_LOGGED, ...note].join("\n");
  const asked = asksIn(entries);
  const failedTests = entries.filter(({ step, event }) => step.endsWith("/tests") && event === "failed");
  return [
    ...stepLines(entries),
    "",
    ...sentBackLines(entries),
    ...findingLines(entries),
    ...scoreLines(entries),
    `Asked the human: ${times(asked.length)}, on ${cards(asked)}`,
    `Test runs that failed: ${failedTests.length}, on ${cards(failedTests)}`,
    flakyLine(flaky(entries)),
    ...note,
  ].join("\n");
}

/** The entries of a log whose text is `text`, in its order, and the lines of the note that ends what hive says of them: how many lines are no such entry and were left out, after an empty line, or nothing when there are none. */
export function entriesOf(text: string): { entries: Entry[]; note: string[] } {
  const entries: Entry[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const entry = entryIn(line);
    if (entry === null) skipped++;
    else entries.push(entry);
  }
  const note = skipped === 0 ? [] : ["", `${skipped} ${skipped === 1 ? "line" : "lines"} of the log couldn't be read, and ${skipped === 1 ? "was" : "were"} skipped.`];
  return { entries, note };
}

/** The lines of `entries` with which a step stopped to ask the human, in the log's order. */
export function asksIn(entries: Entry[]): Entry[] {
  return entries.filter(({ step, event }) => !step.includes("/") && event === "needs-human");
}

/**
 * A line for each pair of steps where a card was sent back from the one to the
 * other, with how often and on how many cards, or one line that says 0 when
 * none was. They go by count, largest first, and then by the names of the two
 * steps.
 */
function sentBackLines(entries: Entry[]): string[] {
  const pairs = new Map<string, { from: string; to: string; on: Entry[] }>();
  for (const { entry, to } of sendBacks(entries)) {
    const from = entry.step;
    const pair = pairs.get(`${from}\n${to}`);
    if (pair === undefined) pairs.set(`${from}\n${to}`, { from, to, on: [entry] });
    else pair.on.push(entry);
  }
  if (pairs.size === 0) return [`Sent back to an earlier step: ${times(0)}, on ${cards([])}`];
  return [...pairs.values()]
    .sort((a, b) => b.on.length - a.on.length || order(a.from, b.from) || order(a.to, b.to))
    .map(({ from, to, on }) => `Sent back from ${from} to ${to}: ${times(on.length)}, on ${cards(on)}`);
}

/**
 * The lines of `entries` that sent a card back to an earlier step, each with
 * that step, in the log's order. A done line is a send-back when the same card,
 * by its name and when its run began, first finished the step it goes to before
 * it first finished the step it leaves. Going by the first finishes leaves out
 * the way forward again after a send-back. It names no step: it reads only what
 * the lines have. The tile Flow in Herdr goes by it too.
 */
export function sendBacks(entries: Entry[]): { entry: Entry; to: string }[] {
  /** Where in `done` each step of each card was first done, by the card, its run and the step. */
  const firstDone = new Map<string, number>();
  const found: { entry: Entry; to: string }[] = [];
  const done = entries.filter(({ card, event }) => typeof card === "string" && event === "done");
  for (const [i, entry] of done.entries()) {
    const { card, run, step: from, next: to } = entry;
    const of = (step: string) => `${card}\n${run}\n${step}`;
    if (!firstDone.has(of(from))) firstDone.set(of(from), i);
    if (typeof to !== "string") continue;
    const reached = firstDone.get(of(to));
    if (reached !== undefined && reached < firstDone.get(of(from))!) found.push({ entry, to });
  }
  return found;
}

/** The most kinds of finding that findingLines shows. */
const KINDS_SHOWN = 10;

/**
 * How many findings the lines of `entries` have, and on how many cards, then a
 * line for each kind, at most KINDS_SHOWN of them, and how many more there
 * are. A kind is a grade with a class, compared with no regard to case, and
 * shown as it was first logged. Kinds go by count, largest first, and then by
 * grade and class, lowercased. A line with no findings, as an older hive's,
 * has none, and so does one whose findings are no array, and an item that is
 * no object with a string grade and class is left out. Last comes a line for
 * each finder and grade, compared and shown as kinds are, and sorted by finder
 * and then grade: how many findings it was first to find, and on how many
 * cards. A finding whose by is missing, blank or no text is in no such line. It
 * names no step, grade, class or finder: it reads only what the lines have.
 */
function findingLines(entries: Entry[]): string[] {
  const kinds = new Map<string, { grade: string; class: string; count: number }>();
  /** The findings of each finder and grade, by the line of the log that each is on. */
  const firsts = new Map<string, { by: string; grade: string; on: Entry[] }>();
  const on: Entry[] = [];
  let n = 0;
  for (const entry of entries) {
    const findings = validFindings(entry.findings);
    if (findings.length === 0) continue;
    on.push(entry);
    n += findings.length;
    for (const finding of findings) {
      const key = `${finding.grade.toLowerCase()}\n${finding.class.toLowerCase()}`;
      const kind = kinds.get(key);
      if (kind === undefined) kinds.set(key, { grade: finding.grade, class: finding.class, count: 1 });
      else kind.count++;
      const by: unknown = finding.by;
      if (typeof by !== "string" || by.trim() === "") continue;
      const finder = `${by.toLowerCase()}\n${finding.grade.toLowerCase()}`;
      const first = firsts.get(finder);
      if (first === undefined) firsts.set(finder, { by, grade: finding.grade, on: [entry] });
      else first.on.push(entry);
    }
  }
  if (n === 0) return ["Findings: 0"];
  const sorted = [...kinds.values()].sort(
    (a, b) => b.count - a.count || order(a.grade.toLowerCase(), b.grade.toLowerCase()) || order(a.class.toLowerCase(), b.class.toLowerCase()),
  );
  const finders = [...firsts.values()].sort((a, b) => order(a.by.toLowerCase(), b.by.toLowerCase()) || order(a.grade.toLowerCase(), b.grade.toLowerCase()));
  const more = sorted.length - KINDS_SHOWN;
  return [
    `Findings: ${n}, on ${cards(on)}`,
    ...sorted.slice(0, KINDS_SHOWN).map(({ grade, class: kind, count }) => `  ${count} ${grade}: ${kind}`),
    ...(more > 0 ? [`  and ${more} more ${more === 1 ? "kind" : "kinds"}`] : []),
    ...finders.map(({ by, grade, on }) => `  Found first by ${by}: ${on.length} ${grade}, on ${cards(on)}`),
  ];
}

/** The items of `findings`, as a line of the log has it, that are objects with a string grade and class. Anything else is none. */
function validFindings(findings: unknown): Finding[] {
  if (!Array.isArray(findings)) return [];
  return findings.filter(
    (item): item is Finding => typeof item === "object" && item !== null && !Array.isArray(item) && typeof item.grade === "string" && typeof item.class === "string",
  );
}

/** A score that a judge gave, as a scored line of the log has it. */
type Score = Entry & { scorer: string; passed: boolean };

/**
 * How many scores the judges in `entries` gave, and on how many cards, then a
 * line for each scorer, sorted by its name: how many of its scores passed, and
 * how many of those of round 1. Names that differ only in case are two scorers,
 * as in a factory. Under each is a line for each commit that an import file
 * named, sorted by that file's name and then by which commit the log has a score
 * of the scorer under first. That is usually the older version, but not when a
 * card that started later, under the newer one, was scored sooner. Last comes
 * how many judges crashed, when any did, which are in no other line. With no
 * score there is no line at all. A scored line with no scorer or that doesn't
 * say whether it passed is left out.
 */
function scoreLines(entries: Entry[]): string[] {
  const judged = entries.filter(({ step }) => step.endsWith("/score"));
  const scores = judged.filter((entry): entry is Score => entry.event === "scored" && typeof entry.scorer === "string" && typeof entry.passed === "boolean");
  if (scores.length === 0) return [];
  const crashed = judged.filter(({ event }) => event === "crashed");
  const scorers = [...Map.groupBy(scores, ({ scorer }) => scorer)].sort(([a], [b]) => order(a, b));
  return [
    `Scores: ${scores.length}, on ${cards(scores)}`,
    ...scorers.flatMap(([scorer, of]) => {
      const percent = Math.round((100 * of.filter(({ passed }) => passed).length) / of.length);
      // The name can be from a shared repo.
      return [`  ${inOneLine(scorer)}: ${passes(of)} passed, ${percent}%, ${passes(of.filter(({ round }) => round === 1))} in round 1`, ...importLines(of)];
    }),
    ...(crashed.length > 0 ? [`  Judges that crashed: ${crashed.length}, on ${cards(crashed)}`] : []),
  ];
}

/** The lines of scoreLines for the import commits that `scores`, which are of one scorer, were under. */
function importLines(scores: Score[]): string[] {
  const commits = new Map<string, { alias: string; sha: string; under: Score[] }>();
  for (const score of scores) {
    const imports: unknown = score.imports;
    if (typeof imports !== "object" || imports === null || Array.isArray(imports)) continue;
    for (const [alias, sha] of Object.entries(imports)) {
      if (typeof sha !== "string") continue;
      const commit = commits.get(`${alias}\n${sha}`);
      if (commit === undefined) commits.set(`${alias}\n${sha}`, { alias, sha, under: [score] });
      else commit.under.push(score);
    }
  }
  return [...commits.values()].sort((a, b) => order(a.alias, b.alias)).map(({ alias, sha, under }) => `    under ${alias} ${sha.slice(0, 7)}: ${passes(under)} passed`);
}

/** How many of `scores` passed, as in `3 of 4`. */
function passes(scores: Score[]): string {
  return `${scores.filter(({ passed }) => passed).length} of ${scores.length}`;
}

function flakyLine(runs: Entry[]): string {
  return runs.length === 0 ? "Flaky runs: 0" : `Flaky runs: ${runs.length}, on ${cards(runs)}`;
}

/**
 * The failed lines of `entries` that are of flaky runs: runs of all the tests
 * that failed, and that a run of all of them that passed on the same tree
 * followed, of the same card's run, or of the same routine. A run of some areas
 * doesn't count, nor one that was stopped, which has no line of how it ended,
 * nor a line with no tree, as those from before hive kept it.
 */
function flaky(entries: Entry[]): Entry[] {
  return flakyPairs(entries).flatMap(({ failed }) => failed);
}

/** A flaky run: a passed line, and the failed lines of the runs before it that it makes flaky, as flaky finds them. */
interface FlakyPair {
  passed: Entry;
  failed: Entry[];
}

/** Each passed line of `entries` that makes a run before it flaky, as flaky says, with the failed lines that it does, in the log's order. */
export function flakyPairs(entries: Entry[]): FlakyPair[] {
  const full = (entry: Entry) => entry.step.endsWith("/tests") && entry.areas === undefined && typeof entry.tree === "string";
  /** What a run is of: a card's run, or a routine by its name. */
  const of = ({ card, run, step }: Entry) => (typeof card === "string" ? `card ${card}\n${run}` : `routine ${step}`);
  /** The failed runs not yet followed by a pass, by what they are of and their tree. */
  const waiting = new Map<string, Entry[]>();
  const found: FlakyPair[] = [];
  for (const entry of entries) {
    if (!full(entry)) continue;
    const key = `${of(entry)}\n${entry.tree}`;
    if (entry.event === "failed") waiting.set(key, [...(waiting.get(key) ?? []), entry]);
    else if (entry.event === "passed") {
      const failed = waiting.get(key) ?? [];
      if (failed.length > 0) found.push({ passed: entry, failed });
      waiting.delete(key);
    }
  }
  return found;
}

/** A line for each step that has lines with seconds, as the jq line gave them. */
function stepLines(entries: Entry[]): string[] {
  const steps = new Map<string, Entry[]>();
  for (const entry of entries) {
    if (typeof entry.seconds !== "number") continue;
    steps.set(entry.step, [...(steps.get(entry.step) ?? []), entry]);
  }
  return [...steps.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((step) => {
    const ran = steps.get(step)!;
    const minutes = Math.round(ran.reduce((sum, { seconds }) => sum + seconds!, 0) / 60);
    const cost = Math.round(ran.reduce((sum, { cost }) => sum + (typeof cost === "number" ? cost : 0), 0) * 100) / 100;
    return `${step}: ${ran.length} runs, ${minutes} minutes,${waiting(ran)} $${cost.toFixed(2)}`;
  });
}

/** How many of the minutes of `ran` were spent waiting, for a machine or for their turn here, as a part of its line, from the lines that say so. With none that says so, it is nothing. */
function waiting(ran: Entry[]): string {
  const waits = ran.flatMap(({ waited, turn }) => [waited, turn].filter((wait) => typeof wait === "number"));
  return waits.length === 0 ? "" : ` ${Math.round(waits.reduce((sum, wait) => sum + wait, 0) / 60)} of them waiting,`;
}

/** Which of two texts sorts first, as a sort wants it. */
export function order(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function times(n: number): string {
  return `${n} ${n === 1 ? "time" : "times"}`;
}

/** How many cards `entries` are of. A line with no card, as a routine's, is of none. */
export function cards(entries: Entry[]): string {
  const n = new Set(entries.flatMap(({ card, run }) => (typeof card === "string" ? [`${card}\n${run}`] : []))).size;
  return `${n} ${n === 1 ? "card" : "cards"}`;
}

/** The entry on `line`, or null when it is no JSON object with a step and an event. */
export function entryIn(line: string): Entry | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const { step, event } = parsed as Partial<Entry>;
  return typeof step === "string" && typeof event === "string" ? (parsed as Entry) : null;
}
