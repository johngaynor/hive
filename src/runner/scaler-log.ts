// What the dispatcher did by itself to have the machines that the level asks for,
// and why, a line for each time, in ~/.hive/dispatcher/scaler.jsonl, such as
// {"time":"2026-12-22T14:21:02.000Z","did":"rented","machines":["rent-15","rent-16"],"why":"2 runs waited, with 6 of 8 rented"}.
// A try to rent that failed has a line too, with why it did.
// Only the dispatcher writes the file, and it keeps the last 30 days of it.

import { linesIn } from "../card/log.ts";
import { read, writeOwn } from "../files.ts";
import { openDrop } from "./old-lines.ts";
import { dispatcherFile } from "./reach.ts";

/** How many days a line is kept. */
const KEPT = 30;

export interface ScalerLine {
  /** When it was done, in UTC. */
  time: string;
  /** What was done, such as `rented`. */
  did: string;
}

/** The machines that one look rented for the same reason. */
export interface Rented extends ScalerLine {
  did: "rented";
  machines: string[];
  why: string;
}

/** A try to rent that failed. */
export interface Refused extends ScalerLine {
  did: "refused";
  /** The machine that wasn't launched, or for which that can't be told, or none when the try failed before one had a name. */
  machines: string[];
  /** What the dispatcher says of it, also when it says it no more since it said the same before. */
  why: string;
}

const isLine = (line: Partial<ScalerLine> | null): line is ScalerLine => typeof line?.time === "string" && !Number.isNaN(Date.parse(line.time)) && typeof line.did === "string";

/** The lines of the file, without the damaged ones, or none when there is no file. It throws when the file can't be read. */
export function readScaled(): ScalerLine[] {
  return linesIn<Partial<ScalerLine> | null>(read(dispatcherFile("scaler.jsonl")) ?? "").filter(isLine);
}

export interface ScalerLog {
  /** Adds the line. One that can't be written is left out, and why is said once, until one could be written or the reason is another. */
  keep: (line: Rented | Refused) => void;
  /** Drops the old lines once the clock is on another day, as openDrop has it. */
  dropDaily: (now: number) => void;
}

/** Drops the old lines, and gives what adds one and what drops them once a day. */
export function openScalerLog(says: (text: string) => void): ScalerLog {
  let unkept: string | null = null;
  return {
    keep: (line) => {
      const file = dispatcherFile("scaler.jsonl");
      try {
        writeOwn(file, `${JSON.stringify(line)}\n`, "a");
        unkept = null;
      } catch (error) { // Such as with a full disk.
        const why = (error as Error).message;
        if (why !== unkept) says(`What the dispatcher rented can't be kept in ${file}: ${why}. Until it can, the file has gaps.`);
        unkept = why;
      }
    },
    dropDaily: openDrop("scaler.jsonl", KEPT, readScaled, says),
  };
}
