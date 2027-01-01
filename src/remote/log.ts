// What the tool get_card_log of hive remote gives: the last lines of the log on one
// card's current run. Each field is picked by itself here too, since a line also has
// sessions, commits and the name of the machine.

import { linesOf, logOf, readLogOrThrow } from "../card/log.ts";
import type { Entry } from "../card/log.ts";
import { readRun } from "../card/run-file.ts";
import { saidBy } from "../error.ts";
import { findCard } from "./card.ts";
import { readCards } from "./cards.ts";
import { ToolFailed, reason, shown } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** A line of the log, as the tool gives it. A field that the log's line doesn't have is left out. */
interface GivenLine extends Pick<Entry, "time" | "step" | "event" | "next" | "seconds" | "cost" | "tests" | "why" | "label" | "score"> {
  /** By name alone. */
  failedTests?: string[] | undefined;
}

/** The last `count` lines on the current run of the card that `asked` names, the oldest first. A card whose start was cut off has no run, and so no lines. Throws a ToolFailed as findCard and readCards do, and when the run or the log can't be read. */
export function getCardLog(asked: string, count = 20): { lines: GivenLine[] } {
  const read = readCards();
  const { hidden } = read;
  const { folder } = findCard(asked, read).card;
  const run = readOrFail("run", () => readRun(folder), hidden);
  if (run === null) return { lines: [] };
  const lines = readOrFail("log", () => linesOf(run, readLogOrThrow(logOf(folder))), hidden);
  return { lines: lines.slice(-count).map((line) => asGiven(line, hidden)) };
}

/** What `read` gives of the card. Throws a ToolFailed that says why when it can't. */
export function readOrFail<T>(what: "run" | "log", read: () => T, hidden: Hidden): T {
  try {
    return read();
  } catch (error) {
    throw new ToolFailed(`hive can't read the card's ${what}: ${reason(saidBy(error), hidden)}`); // Any error, as one from git, which isn't a HiveError.
  }
}

function asGiven({ time, step, event, next, seconds, cost, tests, failedTests, why, label, score }: Entry, hidden: Hidden): GivenLine {
  const given: GivenLine = { time, step: shown(step, hidden), event, seconds, cost, tests, score };
  if (next !== undefined) given.next = shown(next, hidden);
  if (failedTests !== undefined) given.failedTests = failedTests.map(({ name }) => shown(name, hidden));
  if (why !== undefined) given.why = reason(why, hidden); // What follows its first sentence may name a command to run on this computer.
  if (label !== undefined) given.label = shown(label, hidden);
  return given;
}
