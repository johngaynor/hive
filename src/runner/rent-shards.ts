// Whether hive test splits a run into shards, as the user sets it with hive rent shards:
// auto, which is by how long its tests took and how many machines could take it, off,
// which is never, or a number. That is into how many shards a long run of all the tests
// goes, or one that hive has counted no passing run of, each of which rents a machine
// when none is there for it. Which run is long is set with the number, and any other run
// goes as at auto. It is auto until the user sets another. rent-shards-text.ts has what
// that command says of it, and level.ts names the shards of a number in what a level does.
//
// ~/.hive/dispatcher/rent-shards has it on its last line, as `8`, `auto` or `off`. Above that
// is a line for each number that was set for a while, the newest at the top, with the
// moment at which it ends, as in `16 until 2026-12-22T16:02:00.000Z`. When a run is
// long only over another time than 5 minutes, the number has that right after it, as
// in `8 over 10m` or `16 over 10m until 2026-12-22T16:02:00.000Z`. Whoever reads the
// file works out from the clock which line holds, so nothing has to run at the moment
// itself.
//
// hive test reads it as it splits a run, as tests.ts says, and marks each shard that
// comes of a number. The dispatcher goes by that mark alone, so a run that was handed in
// keeps its shards whatever is set later, also once the number's time is over.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { MOST } from "./instances.ts";
import { dispatcherFile } from "./reach.ts";

/** How many seconds the tests of a run have to have taken before, and more, for it to go by this, as long as no other time is set. One that hive has counted no passing run of goes by it whatever time is set. docs/rented-machines.md and docs/tests.md name it too. */
const OVER = 5 * 60;

/** The most minutes that can be set in its place. The fewest are 1. */
const MOST_OVER = 60;

/** The fewest shards that can be set, since one is no split. */
const FEWEST = 2;

/** What is set in place of a number. */
export type Word = "auto" | "off";

/** What is set when it is a number. */
export interface Setting {
  /** Into how many shards a long run goes, or one that hive has counted no passing run of. */
  shards: number;
  /** A run is long when its tests took more than so many seconds before. One that hive has counted no passing run of goes as `shards` whatever this is. */
  over: number;
}

/** What the file has: what was set for a while, the newest first, and then what has no end. */
export interface RentShards {
  /** Each with when it ends, in milliseconds since 1970. */
  forAWhile: { set: Setting; ends: number }[];
  last: Setting | Word;
}

/** What a word stands for, both as the command takes it and as the file has it: a number of shards, auto or off, or undefined for any other. */
function shardsIn(word: string): number | Word | undefined {
  if (word === "auto" || word === "off") return word;
  const n = /^[1-9][0-9]*$/.test(word) ? Number(word) : 0;
  return n >= FEWEST && n <= MOST ? n : undefined;
}

/** The number of shards that the user gave, or auto or off. It throws a HiveError when it is none of these. */
export function shardsGiven(word: string): number | Word {
  const shards = shardsIn(word);
  if (shards === undefined) throw new HiveError(`hive rent shards takes a whole number from ${FEWEST} to ${MOST}, auto or off, as in hive rent shards 8.`);
  return shards;
}

/** How many seconds a time such as 10m stands for, both as the command takes it with --over and as the file has it, or undefined for any other word. */
function overIn(word: string): number | undefined {
  const minutes = /^[1-9][0-9]*m$/.test(word) ? Number(word.slice(0, -1)) : 0;
  return minutes >= 1 && minutes <= MOST_OVER ? minutes * 60 : undefined;
}

/** How many seconds the tests of a run have to have taken before, and more, by the time that the user gave with --over, or by default when they gave none. It throws a HiveError when it is no such time. */
export function overGiven(word: string | undefined): number {
  const over = word === undefined ? OVER : overIn(word);
  if (over === undefined) throw new HiveError(`hive rent shards --over takes a whole number of minutes from 1 to ${MOST_OVER} with m, as in 10m.`);
  return over;
}

/** What is set by those words of a line, which are all of it but its end, or undefined when they can't be understood. */
function settingIn([word = "", ...rest]: string[]): Setting | Word | undefined {
  const shards = shardsIn(word);
  if (rest.length === 0) return typeof shards === "number" ? { shards, over: OVER } : shards;
  const over = rest.length === 2 && rest[0] === "over" ? overIn(rest[1]!) : undefined;
  return typeof shards === "number" && over !== undefined ? { shards, over } : undefined;
}

/** What the text of the file has, or null when a line can't be understood, or the last one has an end or another one has none. */
function allIn(text: string): RentShards | null {
  const lines = text.trim().split("\n").map((line) => line.trim().split(" "));
  const last = settingIn(lines.pop()!);
  const forAWhile: RentShards["forAWhile"] = [];
  for (const words of lines) {
    const [until, moment] = words.splice(-2); // The others are what is set.
    const set = settingIn(words);
    const ends = Date.parse(moment ?? "");
    if (typeof set !== "object" || until !== "until" || Number.isNaN(ends) || new Date(ends).toISOString() !== moment) return null; // Auto and off have no end, so they aren't allowed here either.
    forAWhile.push({ set, ends });
  }
  return last === undefined ? null : { forAWhile, last };
}

/** What a line has for what is set, with no time where that is the default. */
const asWords = (set: Setting | Word) => (typeof set === "string" ? set : `${set.shards}${set.over === OVER ? "" : ` over ${set.over / 60}m`}`);

const asLines = ({ forAWhile, last }: RentShards) => [...forAWhile.map(({ set, ends }) => `${asWords(set)} until ${new Date(ends).toISOString()}\n`), `${asWords(last)}\n`].join("");

/** What the file has now, which is auto with no file. It throws a HiveError when the file can't be read or understood. */
export function readAllShards(): RentShards {
  const file = dispatcherFile("rent-shards");
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`What hive rent shards is set to can't be read from ${file}: ${(error as Error).message}`);
  }
  if (text === null) return { forAWhile: [], last: "auto" };
  const all = allIn(text);
  if (all === null) throw new HiveError(`${file} can't be understood, since it isn't as hive rent shards saves it. Set it again with hive rent shards auto, off or a number.`);
  return all;
}

/** What is set at that moment, with when it ends, or null when it has no end. At the moment itself, it is over. */
export function shardsAt({ forAWhile, last }: RentShards, at: number): { set: Setting | Word; ends: number | null } {
  return forAWhile.find(({ ends }) => ends > at) ?? { set: last, ends: null };
}

/** What is set now. It throws a HiveError as readAllShards does. */
export const readRentShards = (): Setting | Word => shardsAt(readAllShards(), Date.now()).set;

/** Whether a number is set, so that long runs, and those that hive has counted no passing run of, come as shards for which a machine is rented however short they have waited. It is false when that can't be told, since hive test then goes as if it were auto. */
export function hasRentShards(): boolean {
  try {
    return typeof readRentShards() === "object";
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return false;
  }
}

/** Sets the number of shards, with which run is long, or auto or off, until that moment, after which what the file had holds again, or with no `ends` from now on, whatever the file had. It gives back what the file has then. Auto and off only ever hold from now on, so `ends` is for a number. It throws a HiveError, having saved nothing, when the file can't be saved. For a number with an end, it also does when the file can't be read or understood, since what holds after it isn't known then. */
export function saveRentShards(set: Setting | Word, ends?: number): RentShards {
  let all: RentShards = { forAWhile: [], last: set };
  if (typeof set === "object" && ends !== undefined) {
    const before = readAllShards();
    all = { forAWhile: [{ set, ends }, ...before.forAWhile.filter((one) => one.ends > ends)], last: before.last }; // The others never hold again.
  }
  const file = dispatcherFile("rent-shards");
  try {
    hiveFolder("dispatcher");
    save(file, asLines(all));
  } catch (error) {
    throw new HiveError(`What hive rent shards is to be set to can't be saved to ${file}: ${(error as Error).message}`);
  }
  return all;
}
