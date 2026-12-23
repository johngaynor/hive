// How many machines and runs the dispatcher has, a line for each minute that it
// runs, in ~/.hive/dispatcher/load.jsonl, such as
// {"time":"2026-12-22T14:15:00.000Z","own":4,"rented":6,"running":6,"shards":2,"waiting":3}.
// A line from before hive counted the shards has no `shards`.
// Only the dispatcher writes the file, and it keeps the last 30 days of it.
// The tiles Test balance and Scaling trends of hive-v3 in Herdr draw their charts
// from it.

import { linesIn } from "../card/log.ts";
import { read, writeOwn } from "../files.ts";
import { openDrop } from "./old-lines.ts";
import { dispatcherFile } from "./reach.ts";

const MINUTE = 60_000;
/** How many days a line is kept. */
const KEPT = 30;

export interface Counts {
  /** The machines that aren't rented, are connected and aren't switched off, with the dispatcher's own computer. */
  own: number;
  /** The rented machines that are connected, also one that is switched off. */
  rented: number;
  /** The runs that a machine has. Each shard is one. */
  running: number;
  /** How many of those runs are a shard, of all the tests or of some areas. */
  shards: number;
  /** The runs that wait. One in shards counts once, and only while no machine has any of its shards. */
  waiting: number;
}

export interface Load extends Omit<Counts, "shards"> {
  /** When it was so, in UTC. */
  time: string;
  /** As in Counts. A line from before hive counted the shards lacks it. */
  shards?: number;
}

/** The figures that every line has. */
const FIGURES = ["own", "rented", "running", "waiting"] as const;

const isCount = (figure: unknown) => Number.isInteger(figure) && (figure as number) >= 0;

function isLoad(line: Partial<Load> | null): line is Load {
  return typeof line?.time === "string" && !Number.isNaN(Date.parse(line.time)) && FIGURES.every((figure) => isCount(line[figure])) && (line.shards === undefined || isCount(line.shards));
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
  const dropDaily = openDrop("load.jsonl", KEPT, readLoads, says);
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
    const { own, rented, running, shards, waiting } = count();
    const line: Load = { time: new Date(now).toISOString(), own, rented, running, shards, waiting };
    try {
      writeOwn(file, `${JSON.stringify(line)}\n`, "a");
      newest = Math.max(newest, minute);
      unkept = null;
    } catch (error) { // Such as with a full disk.
      const why = (error as Error).message;
      if (why !== unkept) says(`How many machines and runs there are can't be kept in ${file}: ${why}. Until it can, the file has gaps.`);
      unkept = why;
    }
  };
}
