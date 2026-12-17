// What the dispatcher keeps of a run on disk, so that another dispatcher can go on
// with it: its checkout, and a log of all that its hive test is told, as lines
// that only ever are added. It has a folder of its own, which goes once the run has
// ended and hive test has read all of it. The queue has the rest.

import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
import { markReader } from "./marks.ts";
import type { MarkReader } from "./marks.ts";
import { asText, dispatcherFile } from "./reach.ts";
import type { Line, Tally } from "./reach.ts";

/** How much of a log is read at a time, in bytes. */
const PART = 1024 * 1024;

/** How a line of output starts in the log, and the one that says that a worker has the run, as asText writes them. */
const PRINTED = ['{"out":', '{"err":'];
const STARTED = '{"running":';

export interface Kept {
  /** The checkout as it stood, as a gzipped tar. */
  files: () => Buffer;
  /** Adds a line to the log. It throws when that can't be, such as with a full disk, and then the log is as it was. */
  add: (line: Line) => void;
  /** Adds the last line. When the disk doesn't take it, it is only in memory. */
  finish: (line: Line) => void;
  /** Some of the log from that byte on, which is nothing at its end. */
  read: (from: number) => Buffer;
  /** How long the log is, in bytes. */
  size: () => number;
  /** How many lines of output the log has from the worker that has the run now, or had it last. */
  printed: () => number;
  /** How far the tests are that this worker has run, by the marks in that output. */
  tests: () => Tally;
  /** How the run ended, as the log has it, or null when it hasn't. */
  ended: () => Line | null;
  remove: () => void;
}

/** Keeps a run that is handed in, with nothing in its log. */
export function keep(id: number, files: Buffer): Kept {
  const folder = folderOf(id);
  rmSync(folder, { recursive: true, force: true }); // Of an earlier table, when someone removed that.
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(folder, "checkout.tgz"), files, { mode: 0o600 });
    writeFileSync(path.join(folder, "log"), "", { mode: 0o600 });
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
  return open(folder, { size: 0, printed: 0, last: null, counter: newCounter() });
}

/** What an earlier dispatcher kept of the run, or null when it kept nothing. */
export function keptOf(id: number): Kept | null {
  const folder = folderOf(id);
  const log = path.join(folder, "log");
  const whole = statSync(log, { throwIfNoEntry: false })?.size;
  if (whole === undefined) return null;
  const found = look(log);
  if (found.size < whole) truncateSync(log, found.size); // A line that the dispatcher was killed partway through. Whoever sent it sends it again.
  return open(folder, found);
}

/** The runs that something is kept of, by their ids. */
export function allKept(): number[] {
  try {
    return readdirSync(dispatcherFile("runs")).map(Number).filter(Number.isInteger);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return [];
  }
}

/** Removes what is kept of a run. */
export function forget(id: number): void {
  rmSync(folderOf(id), { recursive: true, force: true });
}

const folderOf = (id: number) => path.join(dispatcherFile("runs"), String(id));

interface Log {
  size: number;
  printed: number;
  last: Line | null;
  counter: Counter;
}

/** Counts the tests of a run by the lines of its log. */
interface Counter {
  hear: (line: Line) => void;
  tests: () => Tally;
}

function newCounter(): Counter {
  let tests: Tally;
  let reader: MarkReader;
  /** For each start of the tests. A mark of the one before may have come only in part. */
  const begin = () => {
    tests = { ended: 0, failed: 0, total: null };
    reader = markReader({ count: ({ passed, failed, total }) => (tests = { ended: passed + failed, failed, total: total || null }) });
  };
  begin();
  return {
    hear: (line) => {
      if ("running" in line) begin();
      else if ("out" in line) reader.read(Buffer.from(line.out, "base64"));
    },
    tests: () => tests,
  };
}

function open(folder: string, { size, printed, last, counter }: Log): Kept {
  const log = path.join(folder, "log");
  /** The last line, when the disk didn't take it. */
  let more = Buffer.alloc(0);
  const add = (line: Line) => {
    const text = asText(line);
    try {
      appendFileSync(log, text);
    } catch (error) {
      try {
        truncateSync(log, size);
      } catch {
        // Then what is there of the line stays, and no more is added but in memory.
      }
      throw error;
    }
    size += Buffer.byteLength(text);
    last = line;
    if ("running" in line) printed = 0;
    else if ("out" in line || "err" in line) printed++;
    counter.hear(line);
  };
  return {
    files: () => readFileSync(path.join(folder, "checkout.tgz")),
    add,
    finish: (line) => {
      try {
        add(line);
      } catch {
        more = Buffer.from(asText(line));
        last = line;
      }
    },
    read: (from) => (from < size ? readPart(log, from, Math.min(PART, size - from)) : more.subarray(from - size)),
    size: () => size + more.length,
    printed: () => printed,
    tests: counter.tests,
    ended: () => (last !== null && ("code" in last || "failed" in last) ? last : null),
    remove: () => rmSync(folder, { recursive: true, force: true }),
  };
}

function readPart(file: string, from: number, most: number): Buffer {
  const opened = openSync(file, "r");
  try {
    const part = Buffer.alloc(most);
    return part.subarray(0, readSync(opened, part, 0, most, from));
  } finally {
    closeSync(opened);
  }
}

/** Goes through a log, up to the end of its last whole line. */
function look(file: string): Log {
  const found: Log = { size: 0, printed: 0, last: null, counter: newCounter() };
  const lineIn = (text: string) => JSON.parse(Buffer.from(text, "latin1").toString()) as Line;
  let last = "";
  let begun = "";
  for (let at = 0; ; ) {
    const part = readPart(file, at, PART);
    if (part.length === 0) break;
    at += part.length;
    const lines = (begun + part.toString("latin1")).split("\n"); // Each byte is a character of its own.
    begun = lines.pop()!;
    for (const line of lines) {
      found.size += line.length + 1;
      const isStart = line.startsWith(STARTED);
      const isPrinted = PRINTED.some((start) => line.startsWith(start));
      if (isStart) found.printed = 0;
      else if (isPrinted) found.printed++;
      if (isStart || isPrinted) found.counter.hear(lineIn(line));
      last = line;
    }
  }
  if (last !== "") found.last = lineIn(last);
  return found;
}
