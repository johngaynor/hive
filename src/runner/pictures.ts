// The pictures that the tests make: collects what worker.sh sends of them, for a
// run through the dispatcher, or reads them from their folder, for one in the
// checkout, and puts them in .hive-screens/ of the checkout, with run.json, which
// says what they are of. The tests can print what worker.sh does, so all that it
// has checked is checked here again. docs/tests.md says what counts as a picture.

import { execFileSync } from "node:child_process";
import { chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Stats } from "node:fs";
import path from "node:path";
import { HiveError, saidBy } from "../error.ts";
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
const canBeNamed = (name: string) => NAME.test(name) && name.length <= LONGEST_NAME;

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
  marks: Required<Pick<Marks, "piece" | "leftOut" | "leftOutMore" | "noPictures">> & {
    /** As in Marks. Gives back whether the picture is taken, so that its pieces count. */
    picture: (name: string, size: number) => boolean;
  };
  all: () => Pictures;
}

/** Counts pictures one after another against the limits. Gives back the word for why there can be no picture with that name and size beside those that it has counted, or null when there can, and only then counts it. */
function counter(): (name: string, size: number) => string | null {
  const names = new Set<string>();
  let sum = 0;
  return (name, size) => {
    if (!canBeNamed(name)) return "name";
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
        if (reason !== null) {
          leave(name, reason);
          return false;
        }
        coming.push(current!);
        return true;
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

/**
 * Reads the pictures that the tests of a run in the checkout made in `folder`, as
 * send_pictures of worker.sh does elsewhere. Why none could be read is in `failed`.
 */
export function readPictures(folder: string): Pictures {
  const { marks, all } = collector();
  try {
    within(folder, "the tests replaced their folder", () => {
      for (const name of readdirSync(".", { encoding: "buffer" }).sort(Buffer.compare)) readPicture(name, marks);
    });
  } catch (error) {
    marks.noPictures(saidBy(error));
  }
  return all();
}

/**
 * Does `act` in `folder`, and goes back. What the tests left running can still
 * change the folder, and this process may read and write where they can't. So `act`
 * names each file in it by its name alone: a link that is put in the place of the
 * folder, or of one above it, then leads it nowhere. Throws `replaced` when the
 * folder isn't there, or is a link.
 */
function within(folder: string, replaced: string, act: () => void): void {
  const goBack = wayBack(path.dirname(folder));
  try {
    enter(folder, replaced);
    act();
  } finally {
    goBack();
  }
}

/** Gives what takes this process back to the folder that it is in now, or to `otherwise` when that one is gone, as when the tests removed the folder that hive was started in, or that was the .hive-screens/ of the run before. */
function wayBack(otherwise: string): () => void {
  let from = otherwise;
  try {
    from = process.cwd();
  } catch {
    // It is gone already.
  }
  return () => {
    try {
      process.chdir(from);
    } catch {
      process.chdir(otherwise);
    }
  };
}

/** Goes into the folder. Throws `replaced` when that is no folder, a link, or another one than was there right before, and this process may then be in that other one. */
function enter(folder: string, replaced: string): void {
  const before = lstatSync(folder, { throwIfNoEntry: false });
  if (before?.isDirectory() !== true) throw new HiveError(replaced);
  process.chdir(folder);
  if (!isHere(before)) throw new HiveError(replaced);
}

/** Whether this process is in the folder that `stat` is of. */
function isHere(stat: Stats | undefined): boolean {
  const here = statSync(".");
  return here.dev === stat?.dev && here.ino === stat.ino;
}

/** Hands the file called `name` in the folder that this process is in to `marks`, or the word for the first reason that holds against it, in the order of worker.sh. */
function readPicture(name: Buffer, marks: Collector["marks"]): void {
  const shown = name.toString();
  const leave = (reason: string) => marks.leftOut(shown, reason);
  const isPlain = (stat: Stats | undefined) => stat?.isFile() === true && stat.nlink === 1;
  const before = lstatSync(name, { throwIfNoEntry: false });
  if (before?.isDirectory()) return leave("folder");
  if (!isPlain(before)) return leave("link");
  if (!canBeNamed(shown)) return leave("name");
  if (before!.size > LARGEST) return leave("size");
  let file: number;
  try {
    file = openSync(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); // It can be a link or a pipe by now.
  } catch {
    return leave("type");
  }
  try {
    const stat = fstatSync(file);
    if (!isPlain(stat)) return leave("link");
    if (!startOf(file, SIGNATURE.length).equals(SIGNATURE)) return leave("type");
    if (marks.picture(shown, stat.size)) marks.piece(shown, startOf(file, stat.size));
  } finally {
    closeSync(file);
  }
}

/** The first `most` bytes of an open file, or all when it has fewer, wherever a process that writes it has left off. */
export function startOf(file: number, most: number): Buffer {
  const bytes = Buffer.alloc(most);
  let at = 0;
  for (let read = 1; read > 0 && at < most; at += read) read = readSync(file, bytes, at, most - at, at);
  return bytes.subarray(0, at);
}

/** Removes the tests' folder for pictures with all in it, also what the tests have closed, or the link that they put in its place. It never throws, since a run ends as its tests did. */
export function removePictures(folder: string): void {
  const remove = () => rmSync(folder, { recursive: true, force: true });
  try {
    remove();
  } catch {
    try {
      open(folder);
      within(folder, "", openFolders);
      remove();
    } catch {
      // It is in the system's temporary folder, which the system clears.
    }
  }
}

/** Opens each folder in the one that this process is in, and those in them, as open says. It goes into each by its name alone, as within says why, and throws when it comes back to another folder than it left, as when that one was moved. */
function openFolders(): void {
  const here = statSync(".");
  for (const name of readdirSync(".")) {
    const folder = `./${name}`; // Or chmod could take it for an option.
    if (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) continue;
    open(folder);
    enter(folder, "");
    openFolders();
    process.chdir("..");
    if (!isHere(here)) throw new HiveError("");
  }
}

/** Lets only this user read, write and enter the folder, when they can't. What the tests left running can put a link in its place meanwhile. On a Mac, whose sandbox keeps them from other folders, `chmod -h` then changes only the link. Node has nothing that does that for a folder. Elsewhere they have no sandbox, and can change themselves what this would. */
function open(folder: string): void {
  if ((lstatSync(folder).mode & 0o700) === 0o700) return;
  if (process.platform === "darwin") execFileSync("/bin/chmod", ["-h", "700", folder], { stdio: "ignore" });
  else chmodSync(folder, 0o700);
}

/** The code that a run was handed in with, or that its tests started on in the checkout, or why git couldn't say. */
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

/** Saves them, and gives back null, or why it couldn't. What is there goes first, and then also what was saved only in part. A link there is removed and not followed, also one that what the tests left running puts there meanwhile. */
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
    const replaced = `something replaced ${SCREENS} meanwhile`;
    within(folder, replaced, () => {
      for (const { name, bytes } of taken) {
        const file = openOwn(name, "wx");
        try {
          writeFileSync(file, bytes);
        } finally {
          closeSync(file);
        }
      }
      writeOwn("run.json", `${JSON.stringify(run, null, 2)}\n`, "wx");
      if (!isHere(lstatSync(folder, { throwIfNoEntry: false }))) throw new HiveError(replaced); // They are in a folder that was moved away.
    });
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
