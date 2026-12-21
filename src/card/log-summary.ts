// Sums up the log of a repo's cards for hive log: how often each step ran, how
// long it took and what it cost, as the jq line in the README did, and how
// often review sent a card back to build, a step asked the human and a run of
// the tests failed. It reads the log and changes nothing.

import { readFileSync } from "node:fs";
import type { Entry } from "./log.ts";
import { logOf } from "./log.ts";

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
 * cents. A step with lines that say how long the tests waited for a machine
 * also has how many of its minutes that was. Then the times that review sent a card back to build, that a step
 * asked the human and that a run of the tests failed, each with how many cards
 * that was on, a card being its name and when its run began. A line that is no
 * such entry is left out, and a note says how many were.
 */
export function summary(text: string): string {
  const entries: Entry[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const entry = entryIn(line);
    if (entry === null) skipped++;
    else entries.push(entry);
  }
  const note = skipped === 0 ? [] : ["", `${skipped} ${skipped === 1 ? "line" : "lines"} of the log couldn't be read, and ${skipped === 1 ? "was" : "were"} skipped.`];
  if (entries.length === 0) return [NOTHING_LOGGED, ...note].join("\n");
  const sentBack = entries.filter(({ step, event, next }) => step === "review" && event === "done" && next === "build");
  const asked = entries.filter(({ step, event }) => !step.includes("/") && event === "needs-human");
  const failedTests = entries.filter(({ step, event }) => step.endsWith("/tests") && event === "failed");
  return [
    ...stepLines(entries),
    "",
    `Sent back from review to build: ${times(sentBack.length)}, on ${cards(sentBack)}`,
    `Asked the human: ${times(asked.length)}, on ${cards(asked)}`,
    `Test runs that failed: ${failedTests.length}, on ${cards(failedTests)}`,
    ...note,
  ].join("\n");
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

/** How many of the minutes of `ran` were spent waiting for a machine, as a part of its line, from the lines that say so. With none that says so, it is nothing. */
function waiting(ran: Entry[]): string {
  const waits = ran.flatMap(({ waited }) => (typeof waited === "number" ? [waited] : []));
  return waits.length === 0 ? "" : ` ${Math.round(waits.reduce((sum, waited) => sum + waited, 0) / 60)} of them waiting,`;
}

function times(n: number): string {
  return `${n} ${n === 1 ? "time" : "times"}`;
}

/** How many cards `entries` are of. A line with no card, as a routine's, is of none. */
function cards(entries: Entry[]): string {
  const n = new Set(entries.flatMap(({ card, run }) => (typeof card === "string" ? [`${card}\n${run}`] : []))).size;
  return `${n} ${n === 1 ? "card" : "cards"}`;
}

/** The entry on `line`, or null when it is no JSON object with a step and an event. */
function entryIn(line: string): Entry | null {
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
