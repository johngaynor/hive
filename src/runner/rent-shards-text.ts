// What hive rent shards says of the number that is set, and of what keeps it from
// counting now. rent-shards.ts has the number itself.

import { HiveError } from "../error.ts";
import { levelNow } from "./level.ts";
import { OVER, readRentShards, saveRentShards } from "./rent-shards.ts";
import { count } from "./runs.ts";
import { asked } from "./stands.ts";

/** Sets the number of shards to the one that the user gave, or to off, and says what holds now. It throws a HiveError as saveRentShards does. */
export const setRentShards = async (word: string): Promise<string> => described(saveRentShards(word));

/** What hive rent shards alone says of what holds. It throws a HiveError as readRentShards does. */
export const rentShardsText = async (): Promise<string> => described(readRentShards());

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

/** That the dispatcher rents for none of the shards, and why, by the `cantRent` that it says, or nothing when nothing keeps it from that. */
function ofDispatcher(cantRent: string | null | undefined): string[] {
  if (cantRent === undefined) return ["The dispatcher is of an older hive, so it rents for no shard by itself, and the tests go as if this were off. Stop it, then start it again."];
  return cantRent === null ? [] : [`The dispatcher can't rent now, so the tests go as if this were off until it can:\n${cantRent}`];
}
