// Prints what the tile Card timeline of the layout hive-v3 goes by, as JSON: as `lines`,
// those that the log has of the newest run of one card, or as `problem` why the log can't
// be read. card-timeline.js makes the rows of the table from the lines.
//
// It is given the main folder of the card's repo and the card's name. It changes nothing.

import { saidBy } from "../../../src/error.ts";
import { linesIn, logOf } from "../../../src/card/log.ts";
import type { Entry } from "../../../src/card/log.ts";
import { sendBacks } from "../../../src/card/log-summary.ts";
import { read } from "../../../src/files.ts";

/** What the tile needs of a line of the log, and whether that line sent the card back to an earlier step. */
export type TimelineLine = { [key in "time" | "step" | "event" | "seconds" | "cost" | "next" | "why"]: Entry[key] } & { sentBack: true | undefined };

/** The lines of the newest run of the card called `card`, in the log's order, without those that can't be read, or why the log can't be. With no log yet there are none. */
export function readTimeline(folder: string, card: string): { lines: TimelineLine[] } | { problem: string } {
  try {
    const its = linesIn<unknown>(read(logOf(folder)) ?? "").filter(isWhole).filter((line) => line.card === card);
    const newest = its.reduce((last, { run }) => (run > last ? run : last), ""); // They are times in UTC, so they sort as text.
    const lines = its.filter(({ run }) => run === newest);
    const back = new Set(sendBacks(lines).map(({ entry }) => entry));
    return {
      lines: lines.map((line) => {
        const { time, step, event, seconds, cost, next, why } = line;
        return { time, step, event, seconds, cost, next, why, sentBack: back.has(line) || undefined };
      }),
    };
  } catch (error) {
    return { problem: saidBy(error) }; // Any error, as one from git, which isn't a HiveError.
  }
}

/** Whether `line` is one on a card's run with all that the rows go by. A routine's has no card. */
function isWhole(line: unknown): line is Entry & { card: string; run: string } {
  if (typeof line !== "object" || line === null) return false;
  const { time, card, run, step, event } = line as Partial<Entry>;
  return typeof time === "string" && !Number.isNaN(Date.parse(time)) && [card, run, step, event].every((one) => typeof one === "string");
}

if (import.meta.main) console.log(JSON.stringify(readTimeline(process.argv[2]!, process.argv[3]!)));
