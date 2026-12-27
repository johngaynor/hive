// What hive rent shards says of what is set, also for a pick in Herdr, which
// herdr/mods/hive/rent-shards.ts saves with setRentShards. rent-shards.ts has the
// setting itself.

import { endOf } from "./level.ts";
import { momentOf } from "./prices.ts";
import { readAllShards, saveRentShards, shardsAt, shardsGiven } from "./rent-shards.ts";
import type { RentShards, Setting } from "./rent-shards.ts";
import { asked } from "./stands.ts";

/** Sets the number of shards to the one that the user gave, for that `time` or from now on, or sets it to auto or off, which take no time, and says what holds now. It throws a HiveError as shardsGiven, endOf and saveRentShards do, in that order. */
export async function setRentShards(word: string, time?: string): Promise<string> {
  const shards = shardsGiven(word);
  const now = Date.now();
  const ends = time === undefined ? undefined : endOf(time, now, "hive rent shards");
  return described(saveRentShards(shards, ends), now);
}

/** What hive rent shards alone says of what holds. It throws a HiveError as readAllShards does. */
export const rentShardsText = async (): Promise<string> => described(readAllShards(), Date.now());

/** What a run does while that is set. */
function does(set: Setting): string {
  if (set === "off") return "no run is split into shards.";
  return `a run goes as ${set === "auto" ? "shards" : `at most ${set} shards,`} by how long its tests took and how many machines could take it.`;
}

/** What a run does with what holds at that moment, with until when it holds and what does then, if it was set for a while, and what there is to say of the dispatcher. */
async function described(all: RentShards, at: number): Promise<string> {
  const { set, ends } = shardsAt(all, at);
  const { note } = await asked();
  const until = ends === null ? "" : ` This holds until ${momentOf(ends)}, and then it is ${shardsAt(all, ends).set} again.`;
  return [`hive rent shards is ${set}, so ${does(set)}${until}`, ...note].join("\n");
}
