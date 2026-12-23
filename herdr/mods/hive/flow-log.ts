// Prints what the tile Flow of the layout hive-v3 draws, as JSON: as `flows`, for each
// range of flow-ranges.js what flowOf of flow-figures.ts has of the runs of all the
// repos, so that a click on one in the tile needs no read, and as `unread` the repos
// whose log can't be read, each with why. The figures are then those of the others.
//
// It is given the repos as JSON, each with its name, its main folder and the names of
// its cards that are under way, which main.js has read. It changes nothing.

import { saidBy } from "../../../src/error.ts";
import { linesIn, logOf } from "../../../src/card/log.ts";
import { read } from "../../../src/files.ts";
import { plain } from "../../../src/plain.ts";
import { flowOf } from "./flow-figures.ts";
import type { CardEntry, Flow, Range, RepoLog } from "./flow-figures.ts";
import { DAYS } from "./flow-ranges.js";

/** How old a line may be, which is as long as the longest range. */
const KEPT_MS = Math.max(...Object.values(DAYS)) * 24 * 60 * 60 * 1000;

/** A repo as the tile gives it. */
export interface FlowRepo {
  name: string;
  folder: string;
  underWay: string[];
}

/** The lines on cards of the last 30 days up to `now` in the log of each repo, without those that can't be read, and the repos whose log can't be read, each with why. One with no log yet has no lines. */
export function readLogs(repos: FlowRepo[], now: number): { logs: RepoLog[]; unread: { name: string; why: string }[] } {
  const logs: RepoLog[] = [];
  const unread: { name: string; why: string }[] = [];
  for (const { name, folder, underWay } of repos) {
    try {
      const entries = linesIn<unknown>(read(logOf(folder)) ?? "").filter(isOfCard).filter(({ time }) => Date.parse(time) > now - KEPT_MS);
      logs.push({ entries, underWay });
    } catch (error) {
      unread.push({ name, why: saidBy(error) }); // Any error, as one from git, which isn't a HiveError.
    }
  }
  return { logs, unread };
}

/** Whether `line` is one on a card with all that the figures go by. A routine's has no card. */
function isOfCard(line: unknown): line is CardEntry {
  if (typeof line !== "object" || line === null) return false;
  const { time, card, step, event } = line as Partial<CardEntry>;
  return typeof time === "string" && !Number.isNaN(Date.parse(time)) && typeof card === "string" && typeof step === "string" && typeof event === "string";
}

if (import.meta.main) {
  const now = Date.now();
  const { logs, unread } = readLogs(JSON.parse(process.argv[2]!) as FlowRepo[], now);
  const flows = Object.fromEntries((Object.keys(DAYS) as Range[]).map((range): [Range, Flow] => [range, flowOf(logs, now, range)]));
  console.log(JSON.stringify({ flows, unread }, (_key, value: unknown) => (typeof value === "string" ? plain(value) : value)));
}
