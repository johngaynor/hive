// What the dispatcher did by itself to have the machines that the level asks for,
// and why, a line for each time, in ~/.hive/dispatcher/scaler.jsonl, such as
// {"time":"2026-12-22T14:21:02.000Z","did":"rented","machines":["rent-15","rent-16"],"why":"2 runs waited, with 6 of 8 rented"}.
// A machine that it gave back has a line too, and so has a try to rent that failed,
// each with why. It also has a line for each change of the level, which level.ts
// writes, in the dispatcher or in the process that sets the level. The dispatcher
// keeps the last 30 days of the file. It rewrites the file to drop the older
// lines, once a day, so a line that another process adds in just that moment can
// be lost.

import { linesIn } from "../card/log.ts";
import { read, writeOwn } from "../files.ts";
import { openDrop } from "./old-lines.ts";
import { dispatcherFile } from "./reach.ts";

/** How many days a line is kept. */
export const KEPT = 30;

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

/** The machine that was given back, alone in `machines`. */
export interface GaveBack extends ScalerLine {
  did: "gave-back";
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

/** A change of the level at which the dispatcher rents, from the one that held to the one that holds from then on. */
export interface LevelChange extends ScalerLine {
  did: "level";
  from: string;
  to: string;
  why: string;
}

const isLine = (line: Partial<ScalerLine> | null): line is ScalerLine => typeof line?.time === "string" && !Number.isNaN(Date.parse(line.time)) && typeof line.did === "string";

/** The lines of the file, without the damaged ones, or none when there is no file. It throws when the file can't be read. */
export function readScaled(): ScalerLine[] {
  return linesIn<Partial<ScalerLine> | null>(read(dispatcherFile("scaler.jsonl")) ?? "").filter(isLine);
}

/** Adds the line to the file. It throws when it can't be written. */
export function addLine(line: Rented | Refused | GaveBack | LevelChange): void {
  writeOwn(dispatcherFile("scaler.jsonl"), `${JSON.stringify(line)}\n`, "a");
}

export interface ScalerLog {
  /** Runs what adds lines with the `add` that it is given, or adds none. When it throws, the lines that weren't added are left out, and why is said once, until one could be written or the reason is another. */
  tries: (adds: (add: typeof addLine) => void) => void;
  /** Adds the line, as `tries` has it. */
  keep: (line: Rented | Refused | GaveBack) => void;
  /** Drops the old lines once the clock is on another day, as openDrop has it. */
  dropDaily: (now: number) => void;
}

/** Drops the old lines, and gives what adds one and what drops them once a day. */
export function openScalerLog(says: (text: string) => void): ScalerLog {
  let unkept: string | null = null;
  const add = (line: Rented | Refused | GaveBack | LevelChange) => {
    addLine(line);
    unkept = null;
  };
  const tries = (adds: (add: typeof addLine) => void) => {
    try {
      adds(add);
    } catch (error) { // Such as with a full disk.
      const why = (error as Error).message;
      if (why !== unkept) says(`What the dispatcher did can't be kept in ${dispatcherFile("scaler.jsonl")}: ${why}. Until it can, the file has gaps.`);
      unkept = why;
    }
  };
  return {
    tries,
    keep: (line) => tries(() => add(line)),
    dropDaily: openDrop("scaler.jsonl", KEPT, readScaled, says),
  };
}
