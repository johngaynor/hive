// Since when each worker of the dispatcher is up, and what it has cost since
// then, which the dispatcher keeps in ~/.hive/dispatcher/up. It has every worker
// but this computer's own, also one with no price, so that a price set later can
// count from when the worker connected. It decides nothing about runs.

import { HiveError } from "../error.ts";
import { read, save } from "../files.ts";
import { dispatcherFile, isName } from "./reach.ts";

/** How long a worker can be gone and still have been up all along, in milliseconds. docs/tests.md names it too. */
export const GONE = 5 * 60_000;

/** How far off the file can be from when a worker was last heard from, in milliseconds, for a dispatcher that is killed. */
const SAVE = 10_000;

const HOUR = 60 * 60_000;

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
}

/** The price of a worker for an hour, null when it has none, or undefined when no one can tell, which leaves the one that it had. */
export type PriceOf = (worker: string) => number | null | undefined;

/** What the worker has cost so far, in dollars. */
export function costOf({ heard, price, from, before }: UpTime): number {
  return before + (price === null || from === null ? 0 : (Math.max(0, heard - from) / HOUR) * price);
}

/** The time with that price from when the worker was last heard from, up to which the one before it counts. The first price counts from when it connected. */
function withPrice(time: UpTime, price: number | null | undefined): UpTime {
  if (price === undefined || price === time.price) return time;
  if (time.price === null) return { ...time, price, from: time.from ?? time.heard };
  return { ...time, price, from: price === null ? null : time.heard, before: costOf(time) };
}

/**
 * What the times are at `now`, when the workers in `there` are connected. A worker that was last heard from GONE ago or
 * more left at that moment, so its time has ended and is dropped, and one that is there is up since now. That holds for
 * one that left, for a dispatcher that was down and for a computer that slept. A new price is put in before a worker is
 * heard from now, since it may have changed while the worker was gone. For one that was there all along, that is the
 * look before this one, a second ago at most.
 */
export function timesAt(times: UpTime[], now: number, there: string[], priceOf: PriceOf): UpTime[] {
  const going = times.filter(({ heard }) => now - heard < GONE);
  const come = there.filter((name) => !going.some((time) => time.name === name));
  return [
    ...going.map((time) => ({ ...withPrice(time, priceOf(time.name)), ...(there.includes(time.name) ? { heard: now } : {}) })),
    ...come.map((name): UpTime => ({ name, since: now, heard: now, price: priceOf(name) ?? null, from: now, before: 0 })),
  ];
}

/** Whether what the file has is a time, with all of its parts. */
function isTime(one: unknown): one is UpTime {
  if (typeof one !== "object" || one === null) return false;
  const { name, since, heard, price, from, before } = one as Record<keyof UpTime, unknown>;
  return typeof name === "string" && isName(name) && [since, heard, before].every(Number.isFinite) && [price, from].every((part) => part === null || Number.isFinite(part));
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

/** The times, as the dispatcher keeps them while it runs. */
export interface Times {
  /** Brings them to `now`, as timesAt does, and saves them when more has changed than the clock, or SAVE has passed. */
  look: (now: number, there: string[], priceOf: PriceOf) => void;
  /** The worker has gone, and was last heard from at `heard`, or before that when its time says so, as after the computer slept. */
  left: (name: string, heard: number) => void;
  of: (name: string) => UpTime | undefined;
  /** Saves them as they are. When that fails, the next look tries again. */
  keep: () => void;
}

/** Goes on from the times that an earlier dispatcher saved, or from none when they can't be read. */
export function openTimes(): Times {
  let times: UpTime[] = [];
  /** The times that are in the file, or null when it may have others. */
  let saved: UpTime[] | null = null;
  try {
    times = saved = savedTimes();
  } catch {
    // The next look writes the file anew.
  }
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
      const { name, since, heard, price, from } = times[i]!;
      return was.name === name && was.since === since && was.price === price && was.from === from && Math.abs(heard - was.heard) < SAVE;
    });
  return {
    look: (now, there, priceOf) => {
      times = timesAt(times, now, there, priceOf);
      if (!isSaved()) keep();
    },
    left: (name, heard) => {
      times = times.map((time) => (time.name === name ? { ...time, heard: Math.max(time.from ?? time.since, Math.min(time.heard, heard)) } : time));
      keep();
    },
    of: (name) => times.find((time) => time.name === name),
    keep,
  };
}
