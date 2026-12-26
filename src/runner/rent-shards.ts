// Into how many shards a long run of all the tests goes, or one that hive has counted
// no passing run of, each of which rents a machine when none is there for it, as the
// user sets it with hive rent shards. It is off until they do. rent-shards-text.ts has
// what that command says of it, and level.ts names these shards in what a level does.
//
// ~/.hive/dispatcher/rent-shards has it on its last line, as `8` or `off`. Above that
// is a line for each number that was set for a while, the newest at the top, with the
// moment at which it ends, as in `16 until 2026-12-22T16:02:00.000Z`. Whoever reads
// the file works out from the clock which one holds, so nothing has to run at the
// moment itself.
//
// hive test reads it as it splits a run, as tests.ts says, and marks each shard that
// comes of it. The dispatcher goes by that mark alone, so a run that was handed in
// keeps its shards whatever is set later, also once the number's time is over.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { MOST } from "./instances.ts";
import { dispatcherFile } from "./reach.ts";

/** How many seconds the tests of a run have to have taken before, and more, for it to go by this. One that hive has counted no passing run of goes by it too. docs/rented-machines.md and docs/tests.md name it too. */
export const OVER = 5 * 60;

/** The fewest shards that can be set, since one is no split. */
const FEWEST = 2;

/** What the file has: the numbers that were set for a while, the newest first, and then what has no end, with null for off. */
export interface RentShards {
  /** Each with when it ends, in milliseconds since 1970. */
  forAWhile: { shards: number; ends: number }[];
  last: number | null;
}

/** What a word stands for, both as the command takes it and as the file has it: a number of shards, null for off, or undefined for any other. */
function shardsIn(word: string): number | null | undefined {
  if (word === "off") return null;
  const n = /^[1-9][0-9]*$/.test(word) ? Number(word) : 0;
  return n >= FEWEST && n <= MOST ? n : undefined;
}

/** The number of shards that the user gave, or null for off. It throws a HiveError when it is neither. */
export function shardsGiven(word: string): number | null {
  const shards = shardsIn(word);
  if (shards === undefined) throw new HiveError(`hive rent shards takes a whole number from ${FEWEST} to ${MOST}, or off, as in hive rent shards 8.`);
  return shards;
}

/** What the text of the file has, or null when a line can't be understood, or the last one has an end or another one has none. */
function allIn(text: string): RentShards | null {
  const lines = text.trim().split("\n");
  const last = shardsIn(lines.pop()!);
  const forAWhile: RentShards["forAWhile"] = [];
  for (const line of lines) {
    const [word, until, moment, ...more] = line.trim().split(" ");
    const shards = shardsIn(word!);
    const ends = Date.parse(moment ?? "");
    if (typeof shards !== "number" || until !== "until" || Number.isNaN(ends) || new Date(ends).toISOString() !== moment || more.length > 0) return null;
    forAWhile.push({ shards, ends });
  }
  return last === undefined ? null : { forAWhile, last };
}

const asLines = ({ forAWhile, last }: RentShards) => [...forAWhile.map(({ shards, ends }) => `${shards} until ${new Date(ends).toISOString()}\n`), `${last ?? "off"}\n`].join("");

/** What the file has now, which is off with no file. It throws a HiveError when the file can't be read or understood. */
export function readAllShards(): RentShards {
  const file = dispatcherFile("rent-shards");
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`What hive rent shards is set to can't be read from ${file}: ${(error as Error).message}`);
  }
  if (text === null) return { forAWhile: [], last: null };
  const all = allIn(text);
  if (all === null) throw new HiveError(`${file} can't be understood, since it isn't as hive rent shards saves it. Set a number with hive rent shards 8, or turn it off with hive rent shards off.`);
  return all;
}

/** The number that holds at that moment, or null for off, with when it ends, or null when it has no end. At the moment itself, it is over. */
export function shardsAt({ forAWhile, last }: RentShards, at: number): { shards: number | null; ends: number | null } {
  return forAWhile.find(({ ends }) => ends > at) ?? { shards: last, ends: null };
}

/** Into how many shards a long run of all the tests, or one that hive has counted no passing run of, is to go now, or null when that is off. It throws a HiveError as readAllShards does. */
export const readRentShards = (): number | null => shardsAt(readAllShards(), Date.now()).shards;

/** Whether a number is set, so that long runs, and those that hive has counted no passing run of, come as shards for which a machine is rented however short they have waited. It is false when that can't be told, since hive test then goes as if it were off. */
export function hasRentShards(): boolean {
  try {
    return readRentShards() !== null;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return false;
  }
}

/** Sets the number of shards until that moment, after which what the file had holds again, or with no `ends` from now on, whatever the file had. It gives back what the file has then. Off, which is null, only ever holds from now on, so `ends` is for a number. It throws a HiveError, having saved nothing, when the file can't be saved. For a number with an end, it also does when the file can't be read or understood, since what holds after it isn't known then. */
export function saveRentShards(shards: number | null, ends?: number): RentShards {
  let all: RentShards = { forAWhile: [], last: shards };
  if (shards !== null && ends !== undefined) {
    const before = readAllShards();
    all = { forAWhile: [{ shards, ends }, ...before.forAWhile.filter((one) => one.ends > ends)], last: before.last }; // The others never hold again.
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
