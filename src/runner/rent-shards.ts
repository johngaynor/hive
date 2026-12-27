// Whether hive test splits a run into shards, and into how many at most, as the user
// sets it with hive rent shards: auto, which is by how long its tests took and how many
// machines could take it, off, which is never, or a number, which is as at auto, but
// into no more than that many. It is auto until the user sets another.
// rent-shards-text.ts has what that command says of it.
//
// ~/.hive/dispatcher/rent-shards has it on its last line, as `8`, `auto` or `off`. Above that
// is a line for each number that was set for a while, the newest at the top, with the
// moment at which it ends, as in `16 until 2026-12-22T16:02:00.000Z`. Whoever reads the
// file works out from the clock which line holds, so nothing has to run at the moment
// itself. An older hive could save a number for long runs alone, with a time right after
// it, as in `8 over 10m` or `16 over 10m until 2026-12-22T16:02:00.000Z`. That time is
// passed over, and is gone once the file is saved again.
//
// hive test reads it as it splits a run, as tests.ts says. The dispatcher doesn't, and
// takes the shards that come of it as those of any other run. So a run that was handed
// in keeps its shards whatever is set later, also once the number's time is over.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { MOST } from "./instances.ts";
import { dispatcherFile } from "./reach.ts";

/** The most minutes that an older hive took for the time after a number. The fewest were 1. */
const MOST_OVER = 60;

/** The fewest shards that can be set, since one is no split. */
const FEWEST = 2;

/** What is set in place of a number. */
export type Word = "auto" | "off";

/** What is set: the most shards that a run goes as, or a word. */
export type Setting = number | Word;

/** What the file has: what was set for a while, the newest first, and then what has no end. */
export interface RentShards {
  /** Each with when it ends, in milliseconds since 1970. */
  forAWhile: { set: number; ends: number }[];
  last: Setting;
}

/** What a word stands for, both as the command takes it and as the file has it: a number of shards, auto or off, or undefined for any other. */
function shardsIn(word: string): Setting | undefined {
  if (word === "auto" || word === "off") return word;
  const n = /^[1-9][0-9]*$/.test(word) ? Number(word) : 0;
  return n >= FEWEST && n <= MOST ? n : undefined;
}

/** The number of shards that the user gave, or auto or off. It throws a HiveError when it is none of these. */
export function shardsGiven(word: string): Setting {
  const shards = shardsIn(word);
  if (shards === undefined) throw new HiveError(`hive rent shards takes a whole number from ${FEWEST} to ${MOST}, auto or off, as in hive rent shards 8.`);
  return shards;
}

/** Whether those words are the time that an older hive saved after a number, such as `over 10m`. */
function isOver([over, time = "", ...rest]: string[]): boolean {
  const minutes = /^[1-9][0-9]*m$/.test(time) ? Number(time.slice(0, -1)) : 0;
  return over === "over" && minutes >= 1 && minutes <= MOST_OVER && rest.length === 0;
}

/** What is set by those words of a line, which are all of it but its end, or undefined when they can't be understood. */
function settingIn([word = "", ...rest]: string[]): Setting | undefined {
  const shards = shardsIn(word);
  return rest.length === 0 || (typeof shards === "number" && isOver(rest)) ? shards : undefined;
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
    if (typeof set !== "number" || until !== "until" || Number.isNaN(ends) || new Date(ends).toISOString() !== moment) return null; // Auto and off have no end, so they aren't allowed here either.
    forAWhile.push({ set, ends });
  }
  return last === undefined ? null : { forAWhile, last };
}

const asLines = ({ forAWhile, last }: RentShards) => [...forAWhile.map(({ set, ends }) => `${set} until ${new Date(ends).toISOString()}\n`), `${last}\n`].join("");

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
export function shardsAt({ forAWhile, last }: RentShards, at: number): { set: Setting; ends: number | null } {
  return forAWhile.find(({ ends }) => ends > at) ?? { set: last, ends: null };
}

/** What is set now. It throws a HiveError as readAllShards does. */
export const readRentShards = (): Setting => shardsAt(readAllShards(), Date.now()).set;

/** Sets the number of shards, or auto or off, until that moment, after which what the file had holds again, or with no `ends` from now on, whatever the file had. It gives back what the file has then. Auto and off only ever hold from now on, so `ends` is for a number. It throws a HiveError, having saved nothing, when the file can't be saved. For a number with an end, it also does when the file can't be read or understood, since what holds after it isn't known then. */
export function saveRentShards(set: Setting, ends?: number): RentShards {
  let all: RentShards = { forAWhile: [], last: set };
  if (typeof set === "number" && ends !== undefined) {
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
