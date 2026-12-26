// What hive rent shards says of the number that is set, and of what keeps it from
// counting now. rent-shards.ts has the number itself.

import { HiveError } from "../error.ts";
import { endOf, levelNow } from "./level.ts";
import { momentOf } from "./prices.ts";
import { OVER, readAllShards, saveRentShards, shardsAt, shardsGiven } from "./rent-shards.ts";
import type { RentShards } from "./rent-shards.ts";
import { count } from "./runs.ts";
import { asked } from "./stands.ts";

/** Sets the number of shards to the one that the user gave, for that `time` or from now on, or to off, which takes no time, and says what holds now. It throws a HiveError as shardsGiven, endOf and saveRentShards do, in that order. */
export async function setRentShards(word: string, time?: string): Promise<string> {
  const shards = shardsGiven(word);
  const now = Date.now();
  return described(saveRentShards(shards, time === undefined ? undefined : endOf(time, now, "hive rent shards")), now);
}

/** What hive rent shards alone says of what holds. It throws a HiveError as readAllShards does. */
export const rentShardsText = async (): Promise<string> => described(readAllShards(), Date.now());

/** What a run does with the number that holds at that moment, or with off, with until when it holds and what does then, if it was set for a while, what keeps that number from counting now, and what there is to say of the dispatcher. */
async function described(all: RentShards, at: number): Promise<string> {
  const { shards, ends } = shardsAt(all, at);
  const { note, cantRent, forShards } = await asked();
  if (shards === null) return ["hive rent shards is off, so a run goes as shards by how long its tests took and how many machines are free.", ...note].join("\n");
  const until = ends === null ? "" : ` This holds until ${momentOf(ends)}, and then it is ${shardsAt(all, ends).shards ?? "off"} again.`;
  const says = [`A run of all the tests goes as ${shards} shards when it took longer than ${count(OVER / 60, "minute")} before or hive has counted no run of it that passed, and the dispatcher rents a machine for each shard that has none, up to the level's most.${until}`];
  let isOff = false;
  try {
    isOff = levelNow() === "off";
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    says.push(error.message);
  }
  if (isOff) says.push("The level is off, so nothing is rented and the tests go as if this were off, until you set another with hive rent level.");
  else if (typeof cantRent === "string") says.push(`The dispatcher can't rent now, so the tests go as if this were off until it can:\n${cantRent}`);
  // In place of what `note` says of an older hive, which has nothing of the shards.
  if (!forShards) return [...says, "The dispatcher is of an older hive, so it rents for no shard by itself, and the tests go as if this were off. Stop it, then start it again."].join("\n");
  return [...says, ...note].join("\n");
}
