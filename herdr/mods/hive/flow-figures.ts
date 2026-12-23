// What the tile Flow of the layout hive-v3 says of a range: how many cards merged in it,
// how long they took, how many were sent back or needed the human, and how long a card
// is in each step. It goes by the lines of the logs of the repos alone, and imports
// nothing of Herdr's, so that the tests can run it. flow-log.ts reads the logs, and
// flow-tile.js draws.

import { sendBacks } from "../../../src/card/log-summary.ts";
import type { Entry } from "../../../src/card/log.ts";
import { DAYS } from "./flow-ranges.js";
import { upFor } from "./readings.js";

export type Range = keyof typeof DAYS;

/** A line of a log that is of a card. */
export type CardEntry = Entry & { card: string };

/** The lines of a repo's log, in its order, and the names of its cards that are under way. */
export interface RepoLog {
  entries: CardEntry[];
  underWay: string[];
}

/** How long something usually took, and at most in 9 of 10 times, in words, and where these two are on the bar, in percent of its width. All are null when there is no time to count. */
export interface Times {
  median: string | null;
  most: string | null;
  medianAt: number | null;
  mostAt: number | null;
}

export interface Flow {
  merged: number;
  /** The median of the time from start to merge, in words, or null with no run. */
  took: string | null;
  /** The percentages of the runs that were sent back and that needed the human, or null with no run. */
  sentBack: number | null;
  neededYou: number | null;
  steps: ({ name: string } & Times)[];
  waits: Times;
}

const DAY = 24 * 60 * 60 * 1000;
/** How a step ended when its time counts. */
const COUNTED = new Set(["done", "needs-human", "failed"]);

/** The figures of the runs of all of `repos` that ended in the `range` up to `now`. */
export function flowOf(repos: RepoLog[], now: number, range: Range): Flow {
  const since = now - DAYS[range] * DAY;
  // The newest first, since that one says the order of the steps.
  const runs = repos.flatMap(endedRuns).filter((run) => endOf(run) > since && endOf(run) <= now).sort((a, b) => endOf(b) - endOf(a));
  const share = (is: (run: CardEntry[]) => boolean) => (runs.length === 0 ? null : Math.round((100 * runs.filter(is).length) / runs.length));

  const steps = new Map<string, number[]>();
  for (const { step, event, seconds } of runs.flat()) {
    const times = steps.get(step) ?? [];
    steps.set(step, times);
    if (COUNTED.has(event) && typeof seconds === "number") times.push(seconds);
  }
  const rows = [...steps].map(([name, times]) => ({ name, ...middleAndMost(times) }));
  const waits = middleAndMost(runs.flatMap(waitsIn));
  const longest = Math.max(0, ...[...rows, waits].map(({ most }) => most ?? 0));

  return {
    merged: runs.length,
    took: inWords(median(runs.map((run) => (endOf(run) - timeOf(run[0]!)) / 1000))),
    sentBack: share((run) => sendBacks(run).length > 0),
    neededYou: share((run) => run.some(({ event }) => event === "needs-human")),
    steps: rows.map(({ name, ...times }) => ({ name, ...drawn(times, longest) })),
    waits: drawn(waits, longest),
  };
}

const timeOf = ({ time }: Entry) => Date.parse(time);
const endOf = (run: CardEntry[]) => timeOf(run.at(-1)!);

/** The runs in a repo's log that have ended, each as its lines, without those on the tests of a step: the last line is done, and the card isn't under way. Of a card that is, only its newest run is, since an older one was of another card of the same name. */
function endedRuns({ entries, underWay }: RepoLog): CardEntry[][] {
  const cards = new Map<string, Map<string | undefined, CardEntry[]>>();
  for (const entry of entries) {
    if (entry.step.includes("/")) continue;
    const runs = cards.get(entry.card) ?? new Map<string | undefined, CardEntry[]>();
    cards.set(entry.card, runs);
    runs.set(entry.run, [...(runs.get(entry.run) ?? []), entry]);
  }
  return [...cards].flatMap(([card, runs]) => [...runs.values()].slice(0, underWay.includes(card) ? -1 : undefined)).filter((run) => run.at(-1)!.event === "done");
}

/** How long each question of a run waited until a step started again, in seconds. One with no such line isn't counted. */
function waitsIn(run: CardEntry[]): number[] {
  return run.flatMap((entry, i) => {
    if (entry.event !== "needs-human") return [];
    const next = run.slice(i + 1).find(({ event }) => event === "started");
    return next === undefined ? [] : [(timeOf(next) - timeOf(entry)) / 1000];
  });
}

/** The median of the times, which of an even number is the mean of the two in the middle, or null with none. */
function median(times: number[]): number | null {
  if (times.length === 0) return null;
  const sorted = times.toSorted((a, b) => a - b);
  const half = sorted.length / 2;
  return (sorted[Math.ceil(half) - 1]! + sorted[Math.floor(half)]!) / 2;
}

/** The median of the times and their 90th percentile, in seconds. */
function middleAndMost(times: number[]): { median: number | null; most: number | null } {
  return { median: median(times), most: times.toSorted((a, b) => a - b)[Math.ceil((9 * times.length) / 10) - 1] ?? null };
}

/** The same two in words, and where they are on a bar that is `longest` long. */
function drawn({ median, most }: { median: number | null; most: number | null }, longest: number): Times {
  const at = (seconds: number | null) => (seconds === null ? null : longest === 0 ? 0 : (100 * seconds) / longest);
  return { median: inWords(median), most: inWords(most), medianAt: at(median), mostAt: at(most) };
}

const inWords = (seconds: number | null): string | null => (seconds === null ? null : upFor(seconds));
