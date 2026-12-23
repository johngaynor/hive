// How many machines and runs the dispatcher has, a line for each minute that it
// runs, in ~/.hive/dispatcher/load.jsonl, such as
// {"time":"2026-12-22T14:15:00.000Z","own":4,"rented":6,"running":6,"waiting":3}.
// Only the dispatcher writes the file, and it keeps the last 30 days of it. The
// Rented tab in Herdr draws its chart from it.

import { linesIn } from "../card/log.ts";
import { read, save, writeOwn } from "../files.ts";
import { dispatcherFile } from "./reach.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How long a line is kept. */
const KEPT = 30 * DAY;

export interface Counts {
  /** The machines that aren't rented, are connected and aren't switched off, with the dispatcher's own computer. */
  own: number;
  /** The rented machines that are connected, also one that is switched off. */
  rented: number;
  /** The runs that a machine has. Each shard is one. */
  running: number;
  /** The runs that wait. One in shards counts once, and only while no machine has any of its shards. */
  waiting: number;
}

export interface Load extends Counts {
  /** When it was so, in UTC. */
  time: string;
}

const FIGURES = ["own", "rented", "running", "waiting"] as const;

function isLoad(line: Partial<Load> | null): line is Load {
  return typeof line?.time === "string" && !Number.isNaN(Date.parse(line.time)) && FIGURES.every((figure) => Number.isInteger(line[figure]) && line[figure]! >= 0);
}

const minuteOf = (time: number) => Math.floor(time / MINUTE);

/** The lines of the file, without the damaged ones, or none when there is no file. It throws when the file can't be read. */
export function readLoads(): Load[] {
  return linesIn<Partial<Load> | null>(read(dispatcherFile("load.jsonl")) ?? "").filter(isLoad);
}

/** The minutes that have a line, or none when the file can't be read. */
function minutesKept(): number[] {
  try {
    return readLoads().map(({ time }) => minuteOf(Date.parse(time)));
  } catch {
    return [];
  }
}

/** Drops the lines that are older than KEPT, and the damaged ones with them. With no old one, it leaves the file alone. It throws when the file can't be read or written, which is then as it was. */
function dropOld(now: number): void {
  const loads = readLoads();
  const left = loads.filter(({ time }) => Date.parse(time) >= now - KEPT);
  if (left.length < loads.length) save(dispatcherFile("load.jsonl"), left.map((load) => `${JSON.stringify(load)}\n`).join(""));
}

/**
 * Drops the old lines, and gives what the dispatcher calls each second, with the
 * time and what counts the machines and runs. It adds a line once the clock is in
 * another minute than at the last call, or than now at first. A minute never gets a
 * second line, also when the clock was set back. A line that can't be written is
 * left out, and `says` is told why once, until one could be written or the reason
 * is another. It drops the old lines again once the clock is on another day, in
 * UTC, and `says` is told in the same way why they can't be dropped.
 */
export function openLoads(says: (text: string) => void): (now: number, count: () => Counts) => void {
  /** The day of the last try to drop the old lines, also of one that failed. */
  let tried: number | null = null;
  let undropped: string | null = null;
  const dropDaily = (now: number) => {
    const day = Math.floor(now / DAY);
    if (day === tried) return;
    tried = day;
    try {
      dropOld(now);
      undropped = null;
    } catch (error) {
      const why = (error as Error).message;
      if (why !== undropped) says(`The lines of ${dispatcherFile("load.jsonl")} that are older than 30 days can't be dropped: ${why}. The dispatcher tries again once a day, and the file grows until it can.`);
      undropped = why;
    }
  };
  dropDaily(Date.now());
  let last = minuteOf(Date.now());
  /** The newest minute that has a line. Only up to this one can the file have a line for the minute already. */
  let newest = minutesKept().reduce((one, other) => Math.max(one, other), -Infinity);
  let unkept: string | null = null;
  return (now, count) => {
    const minute = minuteOf(now);
    if (minute === last) return;
    last = minute;
    dropDaily(now);
    if (minute <= newest && minutesKept().includes(minute)) return;
    const file = dispatcherFile("load.jsonl");
    const { own, rented, running, waiting } = count();
    const line: Load = { time: new Date(now).toISOString(), own, rented, running, waiting };
    try {
      writeOwn(file, `${JSON.stringify(line)}\n`, "a");
      newest = Math.max(newest, minute);
      unkept = null;
    } catch (error) { // Such as with a full disk.
      const why = (error as Error).message;
      if (why !== unkept) says(`How many machines and runs there are can't be kept in ${file}: ${why}. Until it can, the chart in the Rented tab has gaps.`);
      unkept = why;
    }
  };
}
