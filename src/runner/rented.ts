// Since when each worker of the dispatcher is up, and what it has cost since
// then, which the dispatcher keeps in ~/.hive/dispatcher/up. It has every worker
// but this computer's own, also one with no price, so that a price set later can
// count from when the worker connected. What a rented one cost is kept in
// ~/.hive/rented.jsonl from then on, also once it has left, and is summed up by
// the day. It decides nothing about runs.

import { homedir } from "node:os";
import path from "node:path";
import { appendLine, linesIn } from "../card/log.ts";
import { HiveError } from "../error.ts";
import { read, save } from "../files.ts";
import { dispatcherFile, isName } from "./reach.ts";
import type { RentedCost } from "./reach.ts";

/** How long a worker can be gone and still have been up all along, in milliseconds. docs/tests.md names it too. */
export const GONE = 5 * 60_000;

/** How far off the file can be from when a worker was last heard from, in milliseconds, for a dispatcher that is killed. */
const SAVE = 10_000;

const HOUR = 60 * 60_000;

/** How many days the longer sum goes back, today included. */
const WEEK = 7;

/** The time that a worker is up, which isn't ended yet. The moments are in milliseconds since 1970. */
export interface UpTime {
  /** The dispatcher's name for the worker. */
  name: string;
  since: number;
  /** When it was last heard from, which goes along with the clock while it is connected. */
  heard: number;
  /** What it costs for an hour, in dollars, or null when it isn't rented. */
  price: number | null;
  /** From when the price counts, or the next one when it has none. It is null once a price was taken away, since the next one then counts from when it is set. */
  from: number | null;
  /** What it cost before that, at earlier prices, in dollars. */
  before: number;
  /** For how long it had a run since `from`, in milliseconds, without its last run. A time from before hive kept this has none, nor the three below. */
  busy?: number | undefined;
  /** How many runs it was given since `from`. */
  runs?: number | undefined;
  /** The level at which the dispatcher rented when it connected. */
  level?: string | undefined;
  /** The last run that it had, with when that was gone, or null for one that goes on. It is kept by its moments, since `heard` can go back to before its end. */
  run?: { from: number; to: number | null } | null | undefined;
}

/** A stretch that a rented machine was up at one price and that has ended, as a line of ~/.hive/rented.jsonl. A machine whose price changed has one for each price. */
export interface Stretch {
  /** The dispatcher's name for the worker. */
  name: string;
  /** From when to when, in UTC. */
  from: string;
  to: string;
  /** What it cost for an hour, in dollars. */
  price: number;
  /** What the stretch cost, in dollars, which is its hours times the price. */
  cost: number;
  /** For how many seconds of it the machine had a run. A line from before hive kept this has none, nor the two below. */
  busy?: number | undefined;
  /** How many runs the machine was given in it. */
  runs?: number | undefined;
  /** The level at which the dispatcher rented when the machine connected. */
  level?: string | undefined;
}

/** The times that go on, and the stretches that have ended. */
export interface Rented {
  times: UpTime[];
  ended: Stretch[];
}

/** The price of a worker for an hour, null when it has none, or undefined when no one can tell, which leaves the one that it had. */
export type PriceOf = (worker: string) => number | null | undefined;

/** What the worker has cost so far, in dollars. */
export function costOf({ heard, price, from, before }: UpTime): number {
  return before + (price === null || from === null ? 0 : (Math.max(0, heard - from) / HOUR) * price);
}

/** For how long the worker had a run since `from`, up to when it was last heard from, in milliseconds. */
function busyOf({ from, heard, busy = 0, run }: UpTime): number {
  if (from === null) return 0;
  const last = run == null ? 0 : Math.min(run.to ?? heard, heard) - Math.max(run.from, from);
  return Math.min(busy + Math.max(0, last), Math.max(0, heard - from));
}

/** The last run of the time as one that was gone at `now`, or before that when it had ended or the worker was last heard from. */
function endedRun({ run, heard }: UpTime, now = heard): UpTime["run"] {
  return run == null ? null : { from: run.from, to: Math.min(run.to ?? now, now, heard) };
}

/** The time with that price from when the worker was last heard from, up to which the one before it counts. The first price counts from when it connected, and so do its runs. After that, they count anew from when the price does. */
function withPrice(time: UpTime, price: number | null | undefined): UpTime {
  if (price === undefined || price === time.price) return time;
  if (time.price === null) return time.from === null ? { ...time, price, from: time.heard, busy: 0, runs: 0 } : { ...time, price };
  const runs = stretchOf(time).length === 0 ? time.runs : 0; // A run counts in the next line when this price gets none.
  return { ...time, price, from: price === null ? null : time.heard, before: costOf(time), busy: 0, runs };
}

/** The stretch of the time at the price that it has, up to when the worker was last heard from, or none when it has no price or no length. */
function stretchOf(time: UpTime): Stretch[] {
  const { name, from, heard, price, runs = 0, level } = time;
  if (price === null || from === null || heard <= from) return [];
  return [{ name, from: new Date(from).toISOString(), to: new Date(heard).toISOString(), price, cost: costOf({ ...time, before: 0 }), busy: busyOf(time) / 1000, runs, level }];
}

/**
 * What the times are at `now`, when the workers in `there` are connected, and the stretches that ended since `times`. A
 * worker that was last heard from GONE ago or more left at that moment, so its time has ended and is dropped, and one
 * that is there is up since now. That holds for one that left, for a dispatcher that was down and for a computer that
 * slept. A new price is put in before a worker is heard from now, since it may have changed while the worker was gone,
 * and ends the stretch at the one before it. For one that was there all along, that is the look before this one, a
 * second ago at most. A worker that is up since now has the level `level`, and one in `running` has a run from now on
 * that it was given before, as after a sleep.
 */
export function timesAt(times: UpTime[], now: number, there: string[], priceOf: PriceOf, { level, running }: { level?: string; running?: Set<string> } = {}): Rented {
  const isGoing = ({ heard }: UpTime) => now - heard < GONE;
  const going = times.filter(isGoing).map((was) => ({ was, time: withPrice(was, priceOf(was.name)) }));
  const come = there.filter((name) => !going.some(({ time }) => time.name === name));
  const over = [...times.filter((time) => !isGoing(time)), ...going.flatMap(({ was, time }) => (time.price === was.price ? [] : [was]))];
  return {
    times: [
      ...going.map(({ time }) => ({ ...time, ...(there.includes(time.name) ? { heard: now } : {}) })),
      ...come.map((name): UpTime => ({ name, since: now, heard: now, price: priceOf(name) ?? null, from: now, before: 0, busy: 0, runs: 0, level, run: running?.has(name) ? { from: now, to: null } : null })),
    ],
    ended: over.flatMap(stretchOf),
  };
}

/** The local midnight at which the last `days` days began, today included, in milliseconds since 1970. */
export function startOf(days: number, now: number): number {
  const today = new Date(now);
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + 1).getTime();
}

/** How much of the stretch came after `start`, from 0 to 1. */
export function partSince(start: number, { from, to }: Stretch): number {
  const [began, end] = [Date.parse(from), Date.parse(to)];
  return Math.max(0, end - Math.max(began, start)) / (end - began);
}

/** What the rented machines cost by `now`: the stretches that ended, and the times that go on. A stretch counts on each day for its part. */
export function costAt({ times, ended }: Rented, now: number): RentedCost {
  const stretches = [...ended, ...times.flatMap(stretchOf)];
  const inLast = (days: number) => {
    const start = startOf(days, now);
    return stretches.reduce((sum, stretch) => sum + stretch.cost * partSince(start, stretch), 0);
  };
  return { today: inLast(1), week: inLast(WEEK) };
}

/** Whether what the file has is a time, with all of its parts. One from before hive kept the runs has none of those. */
function isTime(one: unknown): one is UpTime {
  if (typeof one !== "object" || one === null) return false;
  const { name, since, heard, price, from, before, busy = 0, runs = 0, level = "", run = null } = one as Record<keyof UpTime, unknown>;
  return typeof name === "string" && isName(name) && [since, heard, before, busy, runs].every(Number.isFinite) && [price, from].every((part) => part === null || Number.isFinite(part))
    && typeof level === "string" && (run === null || isRun(run));
}

function isRun(run: unknown): run is NonNullable<UpTime["run"]> {
  const { from, to } = run as { from?: unknown; to?: unknown };
  return Number.isFinite(from) && (to === null || Number.isFinite(to));
}

/** The times as the dispatcher last saved them. It throws a HiveError when they can't be read. */
export function savedTimes(): UpTime[] {
  const file = dispatcherFile("up");
  try {
    const times = JSON.parse(read(file) ?? "[]") as unknown;
    if (!Array.isArray(times) || !times.every(isTime)) throw new Error("it isn't a list of times");
    return times;
  } catch (error) {
    throw new HiveError(`Since when the rented machines are up can't be read from ${file}: ${(error as Error).message}`);
  }
}

const endedFile = () => path.join(homedir(), ".hive/rented.jsonl");

/** Whether a line has all that a stretch has. A damaged one can still be JSON. */
function isStretch(line: unknown): line is Stretch {
  const { name, from, to, price, cost } = (line ?? {}) as Partial<Record<keyof Stretch, unknown>>;
  return typeof name === "string" && isName(name) && typeof from === "string" && typeof to === "string" && Date.parse(from) < Date.parse(to) && Number.isFinite(price) && Number.isFinite(cost);
}

/** Every stretch that ended, as the file has them, without the damaged lines. It throws a HiveError when they can't be read, so that this isn't taken for none. */
export function endedStretches(): Stretch[] {
  const file = endedFile();
  try {
    return linesIn<unknown>(read(file) ?? "").filter(isStretch);
  } catch (error) {
    throw new HiveError(`What the rented machines cost can't be read from ${file}: ${(error as Error).message}`);
  }
}

/**
 * The time without the stretch that has its line in the file already, as after a dispatcher that was killed before it
 * saved the time anew. It goes on from the end of that line, so nothing gets a second line or counts twice.
 */
function afterEnded(time: UpTime, ended: Stretch[]): UpTime {
  const line = ended.find(({ name, from }) => name === time.name && Date.parse(from) === time.from);
  if (line === undefined) return time;
  const to = Date.parse(line.to);
  return afterEnded({ ...time, from: to, heard: Math.max(time.heard, to), before: time.before + line.cost, busy: 0, runs: 0 }, ended); // Another line may start there.
}

/** What the files have at `now` for a computer whose dispatcher doesn't run: the times that may still go on, and every stretch that ended, also one that the next dispatcher is to add. It throws a HiveError when a file can't be read. */
export function savedAt(now: number, priceOf: PriceOf): Rented {
  const lines = endedStretches();
  const { times, ended } = timesAt(savedTimes().map((time) => afterEnded(time, lines)), now, [], priceOf);
  return { times, ended: [...lines, ...ended] };
}

/** The times, as the dispatcher keeps them while it runs. */
export interface Times {
  /** Brings them to `now`, as timesAt does, adds a line for each stretch that ended, and saves them when more has changed than the clock, or SAVE has passed. */
  look: (now: number, there: string[], priceOf: PriceOf) => void;
  /** The worker has gone, and was last heard from at `heard`, or before that when its time says so, as after the computer slept. */
  left: (name: string, heard: number) => void;
  /** The worker has a run from `now` on. Look at `now` first, so that the run counts at the price of then. */
  given: (name: string, now: number) => void;
  /** The worker goes on from `now` with a run that an earlier dispatcher gave it, so it isn't given that anew. */
  goesOn: (name: string, now: number) => void;
  /** The run that the worker had is gone at `now`, or when the worker was last heard from. Look at `now` first. */
  ran: (name: string, now: number) => void;
  of: (name: string) => UpTime | undefined;
  /** What all rented machines cost by `now`, as of the last look. */
  cost: (now: number) => RentedCost;
  /** Saves them as they are. When that fails, the next look tries again. */
  keep: () => void;
}

/** Goes on from the times that an earlier dispatcher saved, or from none when they can't be read. `levelNow` gives the level that holds, for a worker that connects. */
export function openTimes(levelNow: () => string): Times {
  let times: UpTime[] = [];
  /** The times that are in the file, or null when it may have others. */
  let saved: UpTime[] | null = null;
  /** The stretches that ended in the last 7 days, so that the file isn't read each time that someone asks. */
  let ended: Stretch[] = [];
  try {
    ended = endedStretches();
  } catch {
    // Those that end from now on count.
  }
  try {
    saved = savedTimes();
    const level = levelNow();
    times = saved.map((time) => afterEnded({ busy: 0, runs: 0, level, ...time, run: endedRun(time) }, ended));
  } catch {
    // The next look writes the file anew.
  }
  /** The workers that have a run now, also those that aren't connected. */
  const running = new Set<string>();
  const change = (name: string, to: (time: UpTime) => UpTime) => {
    times = times.map((time) => (time.name === name ? to(time) : time));
  };
  const begins = (name: string, now: number, given: number) => {
    running.add(name);
    change(name, (time) => ({ ...time, busy: busyOf(time), runs: (time.runs ?? 0) + given, run: { from: now, to: null } }));
  };
  const keep = () => {
    try {
      save(dispatcherFile("up"), `${JSON.stringify(times)}\n`);
      saved = times;
    } catch {
      saved = null; // Such as when the disk is full, which is no reason to end the dispatcher.
    }
  };
  /** Whether the file is as it should be, but for when the workers were last heard from, which can be less than SAVE off. */
  const isSaved = () =>
    saved !== null &&
    saved.length === times.length &&
    saved.every((was, i) => {
      const { name, since, heard, price, from, level, run } = times[i]!; // `runs` changes only with `from` or as `given` saves it, and `busy` can be told from `run` and `heard`.
      return was.name === name && was.since === since && was.price === price && was.from === from && was.level === level && was.run?.to === run?.to && Math.abs(heard - was.heard) < SAVE;
    });
  return {
    look: (now, there, priceOf) => {
      const at = timesAt(times, now, there, priceOf, { level: levelNow(), running });
      for (const stretch of at.ended) appendLine(endedFile(), stretch); // Before the times are saved without it, so that it isn't lost in between.
      times = at.times;
      const start = startOf(WEEK, now);
      ended = [...ended, ...at.ended].filter(({ to }) => Date.parse(to) > start);
      if (!isSaved()) keep();
    },
    cost: (now) => costAt({ times, ended }, now),
    left: (name, heard) => {
      change(name, (time) => {
        const its = { ...time, heard: Math.max(time.from ?? time.since, Math.min(time.heard, heard)) };
        return its.run?.to == null ? its : { ...its, run: endedRun(its) }; // Or the time after `heard` would count once it is back.
      });
      keep();
    },
    given: (name, now) => {
      begins(name, now, 1);
      keep(); // Or a dispatcher that is killed now has the run, but not that it was given.
    },
    goesOn: (name, now) => begins(name, now, 0),
    ran: (name, now) => {
      running.delete(name);
      change(name, (time) => ({ ...time, run: endedRun(time, now) }));
    },
    of: (name) => times.find((time) => time.name === name),
    keep,
  };
}
