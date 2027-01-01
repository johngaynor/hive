// The pictures that the tests of a run through the dispatcher make: collects what
// worker.sh sends of them, and puts them in .hive-screens/ of the checkout, with
// run.json, which says what they are of. The tests can print what worker.sh
// does, so all that it has checked is checked here again. docs/tests.md says what
// counts as a picture.

import { closeSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { saidBy } from "../error.ts";
import { openOwn, writeOwn } from "../files.ts";
import { git, ignoreFolder } from "../git/git.ts";
import { inOneLine, plain } from "../plain.ts";
import type { Marks } from "./marks.ts";

/** The folder at the top of the checkout. */
const SCREENS = ".hive-screens";

/** The limits, which worker.sh and docs/tests.md name too: how many pictures a run has, and all the runs of one hive test together, and how big each and all of them are at most, in bytes. */
const MOST = 50;
const LARGEST = 5 * 1024 * 1024;
const LARGEST_IN_ALL = 20 * 1024 * 1024;

/** What the name of a picture can be, with LONGEST_NAME characters at most. It has nothing in it that leads to another folder. */
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.png$/i;
const LONGEST_NAME = 100;

/** What each PNG starts with. */
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Why a file is left out, by the word that worker.sh has for it, but for the last one, which only hive test can tell. */
const REASONS = new Map([
  ["folder", "it is a folder"],
  ["link", "it is a link or no regular file"],
  ["name", "its name can't be one of a picture"],
  ["size", "it is over 5 MB"],
  ["type", "it isn't a PNG"],
  ["same", "another picture has the same name"],
  ["count", "there are 50 pictures already"],
  ["total", "all pictures together would be over 20 MB"],
  ["part", "it didn't come back whole"],
]);

/** How many files that were left out hive test names, as worker.sh does, and how many characters of each name. */
const NAMED = 10;
const SHOWN = 100;

/** How many characters hive test says at most of why no picture could be kept. */
const LONGEST_WHY = 300;

/** How many characters hive test shows at most of the name of a run in a line on its pictures. With the other limits, all these lines have fewer than 3,000, which an agent gets that much less of a run that failed. */
const LONGEST_RUN = 60;

/** How many files that were left out are kept to be named. worker.sh sends 10 at most, but tests could print marks without end. */
const MOST_KEPT = 1000;

/** What came back of the pictures of one start of the tests. */
export interface Pictures {
  taken: { name: string; bytes: Buffer }[];
  /** The files that were left out, each with why, in the order of the bytes of their names, and how many more there are. */
  leftOut: { name: string; why: string }[];
  more: number;
  /** Why the worker couldn't send them, or null when it could. */
  failed: string | null;
}

/** Gathers the pictures of one start of the tests. */
export interface Collector {
  marks: Required<Pick<Marks, "picture" | "piece" | "leftOut" | "leftOutMore" | "noPictures">>;
  all: () => Pictures;
}

/** Counts pictures one after another against the limits. Gives back the word for why there can be no picture with that name and size beside those that it has counted, or null when there can, and only then counts it. */
function counter(): (name: string, size: number) => string | null {
  const names = new Set<string>();
  let sum = 0;
  return (name, size) => {
    if (!NAME.test(name) || name.length > LONGEST_NAME) return "name";
    if (size > LARGEST) return "size";
    if (names.has(name.toLowerCase())) return "same";
    if (names.size >= MOST) return "count";
    if (sum + size > LARGEST_IN_ALL) return "total";
    names.add(name.toLowerCase());
    sum += size;
    return null;
  };
}

/** Has the files that were left out in the order of the bytes of their names. */
const sorted = (files: Pictures["leftOut"]) => files.toSorted((one, other) => Buffer.compare(Buffer.from(one.name), Buffer.from(other.name)));

/** It keeps no more than the limits let it, whatever the output says. */
export function collector(): Collector {
  const coming: { name: string; size: number; pieces: Buffer[]; got: number }[] = [];
  const against = counter();
  /** The picture that the next pieces are of, or null when that is left out. */
  let current: (typeof coming)[number] | null = null;
  const leftOut: Pictures["leftOut"] = [];
  let more = 0;
  let failed: string | null = null;
  const leave = (name: string, reason: string) => {
    const why = REASONS.get(reason);
    if (why !== undefined && leftOut.length < MOST_KEPT) leftOut.push({ name, why });
    else more++;
  };
  return {
    marks: {
      picture: (name, size) => {
        const reason = against(name, size);
        current = reason === null ? { name, size, pieces: [], got: 0 } : null;
        if (reason !== null) return leave(name, reason);
        coming.push(current!);
      },
      piece: (name, bytes) => {
        if (current?.name !== name) return;
        current.got += bytes.length; // Also of a piece that is too much, or the picture would pass for whole.
        if (current.got <= current.size) current.pieces.push(bytes);
      },
      leftOut: leave,
      leftOutMore: (count) => void (more += count),
      noPictures: (why) => void (failed = why),
    },
    all: () => {
      const taken: Pictures["taken"] = [];
      const late = [...leftOut];
      for (const { name, size, pieces, got } of coming) {
        const bytes = Buffer.concat(pieces);
        if (got !== size) late.push({ name, why: REASONS.get("part")! });
        else if (!bytes.subarray(0, SIGNATURE.length).equals(SIGNATURE)) late.push({ name, why: REASONS.get("type")! });
        else taken.push({ name, bytes });
      }
      return { taken, leftOut: sorted(late), more, failed };
    },
  };
}

/** The code that a run was handed in with, or why git couldn't say. */
export type Of = { commit: string | null; uncommitted: boolean } | { why: string };

/** Which code `checkout` has now: its commit, or null when it has none yet, and whether git shows changes, with files that it doesn't follow. */
export function codeOf(checkout: string): Of {
  try {
    const uncommitted = git(checkout, "--no-optional-locks", "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=dirty") !== "";
    return { commit: commitOf(checkout), uncommitted };
  } catch (error) {
    return { why: saidBy(error) };
  }
}

function commitOf(checkout: string): string | null {
  try {
    return git(checkout, "rev-parse", "--verify", "--quiet", "HEAD");
  } catch (error) {
    if ((error as { status?: unknown }).status === 1) return null; // With --quiet, git exits with 1 when there is no such commit, and otherwise with another.
    throw error;
  }
}

/** One of the runs that a hive test went as, with what came back of its pictures. */
export interface RunCame {
  /** What hive test calls the run, or null when all the tests went as one. */
  run: string | null;
  came: Pictures;
}

/** Has the pictures of several runs as those of one, in the order of the runs, with the limits for all of them together. Of two with the same name, the first is taken. Each file that was left out has the name of its run. */
function joined(runs: RunCame[]): { taken: Pictures["taken"]; leftOut: { run: string | null; name: string; why: string }[]; more: number } {
  const against = counter();
  const taken: Pictures["taken"] = [];
  const leftOut = runs.flatMap(({ run, came }) => {
    const late = [...came.leftOut];
    for (const picture of came.failed === null ? came.taken : []) {
      const reason = against(picture.name, picture.bytes.length);
      if (reason === null) taken.push(picture);
      else late.push({ name: picture.name, why: REASONS.get(reason)! });
    }
    return sorted(late).map((file) => ({ run, ...file }));
  });
  return { taken, leftOut, more: runs.reduce((all, { came }) => all + came.more, 0) };
}

/** Puts the pictures of the runs that a hive test went as, which all ended by themselves, in the checkout, in place of those of the hive test before, when they brought any. `machines` has the machine of each run. Gives back the lines for hive test to say of them, or none. It never throws, since a run ends as its tests did whatever happens to its pictures. */
export function keepPictures(checkout: string, runs: RunCame[], of: Of, machines: string[]): string[] {
  const { taken, leftOut, more } = joined(runs);
  const unsaved = taken.length === 0 ? null : "why" in of ? of.why : whyNotSaved(checkout, taken, { ...of, machines: [...new Set(machines)], made: new Date().toISOString() });
  const failed = unsaved === null ? runs.flatMap(({ run, came }) => (came.failed === null ? [] : [{ run, why: came.failed }])) : [{ run: null, why: unsaved }];
  const unnamed = more + Math.max(0, leftOut.length - NAMED);
  const named = (run: string) => cut(run, LONGEST_RUN);
  return [
    ...(unsaved === null && taken.length > 0 ? [`The tests made ${taken.length === 1 ? "1 picture, which is" : `${taken.length} pictures, which are`} in ${SCREENS}/.`] : []),
    ...failed.slice(0, 1).map(({ run, why }) => `The pictures of ${run === null ? "the tests" : named(run)} couldn't be kept: ${ended(why)}`),
    ...(failed.length > 1 ? [`Nor could those of ${failed.length - 1} more ${failed.length === 2 ? "run" : "runs"}.`] : []),
    ...leftOut.slice(0, NAMED).map(({ run, name, why }) => `Left out of the pictures${run === null ? "" : ` of ${named(run)}`}: ${cut(name, SHOWN)}, since ${why}`),
    ...(unnamed > 0 ? [`And ${unnamed} more ${unnamed === 1 ? "file" : "files"}.`] : []),
  ];
}

/** Saves them, and gives back null, or why it couldn't. What is there goes first, and then also what was saved only in part. A link there is removed and not followed. */
function whyNotSaved(checkout: string, taken: Pictures["taken"], run: object): string | null {
  const folder = path.join(checkout, SCREENS);
  const clear = () => rmSync(folder, { recursive: true, force: true });
  try {
    ignoreFolder(checkout, SCREENS);
    clear();
    mkdirSync(folder, { mode: 0o700 });
  } catch (error) {
    return saidBy(error);
  }
  try {
    for (const { name, bytes } of taken) {
      const file = openOwn(path.join(folder, name), "wx");
      try {
        writeFileSync(file, bytes);
      } finally {
        closeSync(file);
      }
    }
    writeOwn(path.join(folder, "run.json"), `${JSON.stringify(run, null, 2)}\n`, "wx");
    return null;
  } catch (error) {
    try {
      clear();
    } catch {
      // The first error says more.
    }
    return saidBy(error);
  }
}

/** The first line of it, with a full stop at its end. */
function ended(why: string): string {
  const line = cut(why.trim().split("\n")[0]!.trim(), LONGEST_WHY);
  return line.endsWith(".") ? line : `${line}.`;
}

/** The text safe to print in a line, cut to `most` characters. An agent gets that much less of a run that failed, so each has a limit. */
function cut(text: string, most: number): string {
  const safe = plain(inOneLine(text));
  return safe.length <= most ? safe : `${safe.slice(0, most - 1)}…`;
}
