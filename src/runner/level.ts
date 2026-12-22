// The level at which the dispatcher rents machines at AWS by itself, as
// ~/.hive/dispatcher/rent-level has it, in one word. It is off until the user
// sets another. scaler.ts goes by it.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { mayHaveRented, rentedInstances } from "./instances.ts";
import { dispatcherFile } from "./reach.ts";
import type { RentingState } from "./reach.ts";
import { count } from "./runs.ts";
import { standsHere } from "./stands.ts";

const MINUTE = 60_000;

/** The levels: how many machines are rented at most, how many of them are spare while the rented ones are in use, and how long one has no run before it is given back, in milliseconds. docs/rented-machines.md has them too. */
export const LEVELS = {
  low: { most: 5, spares: 0, idle: 3 * MINUTE },
  moderate: { most: 8, spares: 0, idle: 10 * MINUTE },
  aggressive: { most: 10, spares: 1, idle: 10 * MINUTE },
  off: { most: 0, spares: 0, idle: 0 },
};

export type Level = keyof typeof LEVELS;

const isLevel = (word: string): word is Level => Object.hasOwn(LEVELS, word);

const WORDS = Object.keys(LEVELS);
const NAMED = `The levels are ${WORDS.slice(0, -1).join(", ")} and ${WORDS.at(-1)}.`;

/** The level as the file has it now, or off when there is none. It throws a HiveError when the file can't be read or has no level. */
export function levelNow(): Level {
  const file = dispatcherFile("rent-level");
  let word: string | undefined;
  try {
    word = read(file)?.trim();
  } catch (error) {
    throw new HiveError(`The level at which the dispatcher rents can't be read from ${file}: ${(error as Error).message}`);
  }
  if (word === undefined) return "off";
  if (!isLevel(word)) throw new HiveError(`${file} has no level that hive knows. ${NAMED} Set one with hive rent level <level>.`);
  return word;
}

/** Sets the level to the one that the user named, and says what it does. It throws a HiveError when there is none of that name, or the file can't be saved. */
export async function setLevel(word: string): Promise<string> {
  if (!isLevel(word)) throw new HiveError(`There is no level called ${word}. ${NAMED}`);
  const file = dispatcherFile("rent-level");
  try {
    hiveFolder("dispatcher");
    save(file, `${word}\n`);
  } catch (error) {
    throw new HiveError(`The level can't be saved to ${file}: ${(error as Error).message}`);
  }
  const { note } = await asked();
  return [described(word), ...note].join("\n");
}

/** What the level does, how many machines are rented, and why that can't be told or none can be rented now. It asks AWS itself when the dispatcher can't say, but not for a hive that has never rented and is at off. It throws a HiveError as levelNow does. */
export async function levelText(): Promise<string> {
  const level = levelNow();
  const { note, renting } = await asked();
  const { rented, why } = renting !== undefined && (renting.rented !== null || renting.why !== null) ? renting : await rentingNow(level);
  const many = rented === null ? "How many machines are rented can't be told." : rented === 0 ? "No machine is rented." : `${count(rented, "machine")} ${rented === 1 ? "is" : "are"} rented.`;
  return [described(level), many, ...(why === null ? [] : [why]), ...note].join("\n");
}

function described(level: Level): string {
  const { most, spares, idle } = LEVELS[level];
  if (level === "off") return "The level is off: the dispatcher rents no machines, and gives each one that is rented back as soon as it has no run.";
  const [beside, stays] = spares === 0 ? ["", ""] : [` and ${spares} spare`, " The spare stays while a run waits or a rented machine has one."];
  return `The level is ${level}: the dispatcher rents a machine for each run that waits${beside}, ${most} at most, and gives each back after ${idle / MINUTE} minutes with no run.${stays}`;
}

/** What the dispatcher says of how it rents, and what the user is to know when none goes by the level. */
async function asked(): Promise<{ note: string[]; renting?: RentingState }> {
  try {
    const stands = await standsHere();
    if (stands === null) return { note: ["No dispatcher is running, so this counts once one runs."] };
    if (stands.renting === undefined) return { note: ["The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again."] };
    return { note: [], renting: stands.renting };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return { note: [error.message] };
  }
}

/** How many machines are rented, by AWS itself. */
async function rentingNow(level: Level): Promise<RentingState> {
  if (level === "off" && !mayHaveRented()) return { rented: 0, why: null };
  try {
    return { rented: (await rentedInstances()).length, why: null };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return { rented: null, why: error.message };
  }
}

/** What to say of a machine that was just rented by hand, or nothing when the dispatcher keeps it for a while. */
export function rentedByHand(): string | null {
  try {
    return levelNow() === "off" ? "The level is off, so the dispatcher gives each machine back as soon as it has no run. To have it keep them for longer, set another with hive rent level." : null;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return `When the dispatcher gives it back can't be told. ${error.message}`;
  }
}
