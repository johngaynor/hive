// Into how many shards a long run of all the tests goes, or one that hive has counted
// no passing run of, each of which rents a machine when none is there for it, as the
// user sets it with hive rent shards. It is off until they do. rent-shards-text.ts has
// what that command says of it, and level.ts names these shards in what a level does.
//
// ~/.hive/dispatcher/rent-shards has it on one line, as `8` or `off`. hive test
// reads it as it splits a run, as tests.ts says, and marks each shard that comes of
// it. The dispatcher goes by that mark alone, so a run that was handed in keeps its
// shards whatever is set later.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { MOST } from "./instances.ts";
import { dispatcherFile } from "./reach.ts";

/** How many seconds the tests of a run have to have taken before, and more, for it to go by this. One that hive has counted no passing run of goes by it too. docs/rented-machines.md and docs/tests.md name it too. */
export const OVER = 5 * 60;

/** The fewest shards that can be set, since one is no split. */
const FEWEST = 2;

/** What a word stands for, both as the command takes it and as the file has it: a number of shards, null for off, or undefined for any other. */
function shardsIn(word: string): number | null | undefined {
  if (word === "off") return null;
  const n = /^[1-9][0-9]*$/.test(word) ? Number(word) : 0;
  return n >= FEWEST && n <= MOST ? n : undefined;
}

/** Into how many shards a long run of all the tests is to go, or one that hive has counted no passing run of, or null when that is off, as it is with no file. It throws a HiveError when the file can't be read or understood. */
export function readRentShards(): number | null {
  const file = dispatcherFile("rent-shards");
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`What hive rent shards is set to can't be read from ${file}: ${(error as Error).message}`);
  }
  if (text === null) return null;
  const shards = shardsIn(text.trim());
  if (shards === undefined) throw new HiveError(`${file} has no number of shards that hive knows. Set one with hive rent shards 8, or turn it off with hive rent shards off.`);
  return shards;
}

/** Whether a number is set, so that long runs, and those that hive has counted no passing run of, come as shards for which a machine is rented however short they have waited. It is false when that can't be told, since hive test then goes as if it were off. */
export function hasRentShards(): boolean {
  try {
    return readRentShards() !== null;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return false;
  }
}

/** Sets the number of shards to the one that the user gave, or to off, whatever the file had, and gives it back, with null for off. It throws a HiveError, having saved nothing, when it is neither, or when the file can't be saved. */
export function saveRentShards(word: string): number | null {
  const shards = shardsIn(word);
  if (shards === undefined) throw new HiveError(`hive rent shards takes a whole number from ${FEWEST} to ${MOST}, or off, as in hive rent shards 8.`);
  const file = dispatcherFile("rent-shards");
  try {
    hiveFolder("dispatcher");
    save(file, `${word}\n`);
  } catch (error) {
    throw new HiveError(`What hive rent shards is to be set to can't be saved to ${file}: ${(error as Error).message}`);
  }
  return shards;
}
