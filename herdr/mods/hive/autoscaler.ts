// Prints the level at which the dispatcher rents machines by itself, with until
// when it holds, and whether this computer's dispatcher runs, with what the rented
// machines cost together for an hour, as JSON. autoscaler-tile.js draws it. It goes
// by the level's file and the dispatcher alone, and never asks AWS.

import { HiveError } from "../../../src/error.ts";
import { plain } from "../../../src/plain.ts";
import { holdsAt, readLevels } from "../../../src/runner/level.ts";
import type { Level } from "../../../src/runner/level.ts";
import { momentOf } from "../../../src/runner/prices.ts";
import { standsHere } from "../../../src/runner/stands.ts";

/** The level that holds, with the moment at which it ends, such as 22 Dec 16:02, or null for no end. */
interface Holds {
  level: Level;
  until: string | null;
}

/** Whether a dispatcher runs. `hour` is what all rented machines cost for an hour, in dollars, or null from a dispatcher of an older hive, which doesn't say. */
type Dispatcher = { state: "off" } | { state: "running"; hour: number | null };

/** What the Autoscaler tile draws: the level, or why it can't be read, and the dispatcher, or why it can't answer. */
export interface Autoscaler {
  level: Holds | { level: null; problem: string };
  dispatcher: Dispatcher | { state: "unknown"; problem: string };
}

async function levelHere(): Promise<Holds> {
  const { level, ends } = holdsAt(readLevels(), Date.now());
  return { level, until: ends === null ? null : momentOf(ends) };
}

async function dispatcherHere(): Promise<Dispatcher> {
  const stands = await standsHere();
  if (stands === null) return { state: "off" };
  return { state: "running", hour: stands.rentedCost === undefined ? null : stands.machines.reduce((sum, { rented }) => sum + (rented?.price ?? 0), 0) };
}

/** What `asked` gives, or what `orElse` makes of why hive can't say it. */
async function unless<Said, Else>(asked: Promise<Said>, orElse: (problem: string) => Else): Promise<Said | Else> {
  try {
    return await asked;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return orElse(error.message);
  }
}

/** The level and the dispatcher, each read by itself, so that one that can't be read doesn't hide the other. */
async function autoscaler(): Promise<Autoscaler> {
  const [level, dispatcher] = await Promise.all([
    unless(levelHere(), (problem) => ({ level: null, problem })),
    unless(dispatcherHere(), (problem) => ({ state: "unknown" as const, problem })),
  ]);
  return { level, dispatcher };
}

// Each text shows control characters as signs, as all that hive prints in a terminal does.
if (import.meta.main) console.log(JSON.stringify(await autoscaler(), (_, value: unknown) => (typeof value === "string" ? plain(value) : value)));
