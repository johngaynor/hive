// What hive rent shards says of the number that is set, of which runs it is for, and
// of what keeps it from counting now, also for a pick in Herdr, which pickRentShards
// saves. rent-shards.ts has the setting itself.

import { HiveError } from "../error.ts";
import { endOf, levelNow } from "./level.ts";
import { momentOf } from "./prices.ts";
import { overGiven, readAllShards, saveRentShards, shardsAt, shardsGiven } from "./rent-shards.ts";
import type { RentShards, Setting } from "./rent-shards.ts";
import { count } from "./runs.ts";
import { asked } from "./stands.ts";

/** Sets the number of shards to the one that the user gave, for that `time` or from now on, and for runs that took longer than `over`, such as 10m, or than the default, or that hive has counted no passing run of, or sets it to off, which takes neither, and says what holds now. It throws a HiveError as shardsGiven, overGiven, endOf and saveRentShards do, in that order. */
export async function setRentShards(word: string, time?: string, over?: string): Promise<string> {
  const shards = shardsGiven(word);
  const seconds = overGiven(over);
  const now = Date.now();
  const ends = time === undefined ? undefined : endOf(time, now, "hive rent shards");
  return described(saveRentShards(shards === null ? null : { shards, over: seconds }, ends), now);
}

/** Sets the number of shards from now on to the one that was picked in Herdr, for the runs that what holds now is for, or sets it to off, and says what holds then. It throws a HiveError as shardsGiven and saveRentShards do. */
export async function pickRentShards(word: string): Promise<string> {
  const shards = shardsGiven(word);
  const now = Date.now();
  return described(saveRentShards(shards === null ? null : { shards, over: overAt(now) }), now);
}

/** From how many seconds on a run is long by what holds at that moment, or by default at off, which has no such time, and when the setting can't be read or understood, since a new one then takes its place. */
function overAt(at: number): number {
  let set: Setting | null = null;
  try {
    set = shardsAt(readAllShards(), at).set;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
  }
  return set?.over ?? overGiven(undefined);
}

/** What hive rent shards alone says of what holds. It throws a HiveError as readAllShards does. */
export const rentShardsText = async (): Promise<string> => described(readAllShards(), Date.now());

/** Which of the runs whose time hive knows it is for, in words that go after those runs. It is always for those that hive has counted no passing run of too, so whatever says this names them beside it. */
const tookLonger = ({ over }: Setting) => `took longer than ${count(over / 60, "minute")}`;

/** What holds once the time of `set` is over, which is for other runs than those of `set` only when it says so. */
function nextShown(next: Setting | null, set: Setting): string {
  if (next === null) return "off again";
  return `${next.shards} again${next.over === set.over ? "" : `, for runs that ${tookLonger(next)} or that hive has counted no passing run of`}`;
}

/** What a run does with the number that holds at that moment, or with off, with until when it holds and what does then, if it was set for a while, what keeps that number from counting now, and what there is to say of the dispatcher. */
async function described(all: RentShards, at: number): Promise<string> {
  const { set, ends } = shardsAt(all, at);
  const { note, cantRent, forShards } = await asked();
  if (set === null) return ["hive rent shards is off, so a run goes as shards by how long its tests took and how many machines could take it.", ...note].join("\n");
  const until = ends === null ? "" : ` This holds until ${momentOf(ends)}, and then it is ${nextShown(shardsAt(all, ends).set, set)}.`;
  const says = [`A run of all the tests goes as ${set.shards} shards when it ${tookLonger(set)} before or hive has counted no run of it that passed, and the dispatcher rents a machine for each shard that has none, up to the level's most.${until}`];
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
  if (!forShards.set) return [...says, "The dispatcher is of an older hive, so it rents for no shard by itself, and the tests go as if this were off. Stop it, then start it again."].join("\n");
  return [...says, ...note].join("\n");
}
