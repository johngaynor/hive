// Into how many shards a long run of all the tests goes, each of which rents a
// machine when none is there for it, as the user sets it with hive rent shards. It is
// off until they do.
//
// ~/.hive/dispatcher/rent-shards has it on one line, as `8` or `off`. hive test
// reads it as it splits a run, as tests.ts says, and marks each shard that comes of
// it. The dispatcher goes by that mark alone, so a run that was handed in keeps its
// shards whatever is set later.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { MOST } from "./instances.ts";
import { levelNow } from "./level.ts";
import { dispatcherFile } from "./reach.ts";
import { count } from "./runs.ts";
import { asked } from "./stands.ts";

/** How many seconds the tests of a run have to have taken before, and more, for it to go by this. docs/rented-machines.md and docs/tests.md name it too. */
export const OVER = 5 * 60;

/** The fewest shards that can be set, since one is no split. */
const FEWEST = 2;

/** What a word stands for, both as the command takes it and as the file has it: a number of shards, null for off, or undefined for any other. */
function shardsIn(word: string): number | null | undefined {
  if (word === "off") return null;
  const n = /^[1-9][0-9]*$/.test(word) ? Number(word) : 0;
  return n >= FEWEST && n <= MOST ? n : undefined;
}

/** Into how many shards a long run of all the tests is to go, or null when that is off, as it is with no file. It throws a HiveError when the file can't be read or understood. */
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

/** Sets the number of shards to the one that the user gave, or to off, whatever the file had, and says what holds now. It throws a HiveError, having saved nothing, when it is neither, or when the file can't be saved. */
export async function setRentShards(word: string): Promise<string> {
  const shards = shardsIn(word);
  if (shards === undefined) throw new HiveError(`hive rent shards takes a whole number from ${FEWEST} to ${MOST}, or off, as in hive rent shards 8.`);
  const file = dispatcherFile("rent-shards");
  try {
    hiveFolder("dispatcher");
    save(file, `${word}\n`);
  } catch (error) {
    throw new HiveError(`What hive rent shards is to be set to can't be saved to ${file}: ${(error as Error).message}`);
  }
  return described(shards);
}

/** What hive rent shards alone says of what holds. It throws a HiveError as readRentShards does. */
export const rentShardsText = (): Promise<string> => described(readRentShards());

/** What a run does with so many shards set, or null for off, with what keeps that number from counting now, and what there is to say of the dispatcher. */
async function described(shards: number | null): Promise<string> {
  const { note, renting, cantRent } = await asked();
  if (shards === null) return ["hive rent shards is off, so a run goes as shards by how long its tests took and how many machines are free.", ...note].join("\n");
  const says = [`A run of all the tests goes as ${shards} shards when it took longer than ${count(OVER / 60, "minute")} before, and the dispatcher rents a machine for each shard that has none, up to the level's most.`];
  let isOff = false;
  try {
    isOff = levelNow() === "off";
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    says.push(error.message);
  }
  if (isOff) says.push("The level is off, so nothing is rented and the tests go as if this were off, until you set another with hive rent level.");
  else if (renting !== undefined) says.push(...ofDispatcher(cantRent)); // Else `note` says why it can't be told.
  return [...says, ...note].join("\n");
}

/** That the dispatcher rents for none of the shards, and why, by the `cantRent` that it says, or nothing when it does rent. */
function ofDispatcher(cantRent: string | null | undefined): string[] {
  if (cantRent === undefined) return ["The dispatcher is of an older hive, so it rents for no shard by itself, and the tests go as if this were off. Stop it, then start it again."];
  return cantRent === null ? [] : [`The dispatcher can't rent now, so the tests go as if this were off until it can:\n${cantRent}`];
}
