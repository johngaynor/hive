// Prints the level at which the dispatcher rents machines by itself, with until
// when it holds, and whether this computer's dispatcher runs, with what the rented
// machines cost together for an hour, how many runs wait, how many rented machines
// have a run and are idle, and why a rent was refused, as JSON. autoscaler-tile.js
// draws it. It goes by the level's file and the dispatcher alone, and never asks AWS.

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

/** How things stand at a dispatcher that runs. `hour`, `busy` and `idle` are null from one of an older hive, which doesn't say which machines are rented. */
interface Running {
  state: "running";
  /** What all rented machines cost for an hour, in dollars. */
  hour: number | null;
  /** How many runs wait. */
  waiting: number;
  /** How many of the rented machines have a run, and how many are idle. One that can't be reached or is switched off is in neither. */
  busy: number | null;
  idle: number | null;
  /** Why a machine couldn't be rented, or why AWS couldn't be asked, or null when nothing failed. */
  why: string | null;
}

/** Whether a dispatcher runs, and how things stand there. */
type Dispatcher = { state: "off" } | Running;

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
  const rented = stands.rentedCost === undefined ? null : stands.machines.filter((machine) => machine.rented !== undefined);
  const count = (state: "busy" | "idle") => rented?.filter((machine) => machine.state === state).length ?? null;
  return {
    state: "running",
    hour: rented?.reduce((sum, machine) => sum + (machine.rented?.price ?? 0), 0) ?? null,
    waiting: stands.waiting,
    busy: count("busy"),
    idle: count("idle"),
    why: stands.renting?.why ?? null,
  };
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
