// Prints how the runs of the tests stand, as JSON, for the panel to draw: what
// each machine does, how far its run is, how many runs wait, and the checkout of
// each run that goes on or waits. While a
// dispatcher runs on this computer, that says so. Without one, there is only this
// computer, by its note of the run that it is in use by. It always says the name
// that the user gave this computer, or null for none. All of it is on this
// computer, so the panel can run this often. It asks no other machine anything.

import path from "node:path";
import { headOf } from "../../../src/card/card.ts";
import { HiveError } from "../../../src/error.ts";
import { factoryFor } from "../../../src/card/run-factory.ts";
import { plain } from "../../../src/plain.ts";
import { useNow } from "../../../src/runner/in-use.ts";
import { pricesIn, pricesText } from "../../../src/runner/prices.ts";
import { countOf } from "../../../src/runner/progress.ts";
import { ownName, ownNameOrOwn } from "../../../src/runner/reach.ts";
import type { Tally } from "../../../src/runner/reach.ts";
import { position } from "../../../src/card/position.ts";
import { standsHere } from "../../../src/runner/stands.ts";
import type { Stand, WaitingFor } from "../../../src/runner/stands.ts";
import { routineIn } from "../../../src/routine/routine-note.ts";
import { isLocked, readRun } from "../../../src/card/run-file.ts";

export interface Row {
  name: string;
  /** `off` is one that is switched off for test runs and has no run. */
  state: "busy" | "idle" | "unreachable" | "off";
  /** What it does, such as `a-card · build`. */
  text: string;
  /** More on that, such as with the checkout whose tests it runs, or why it can't run any. */
  more: string | null;
  /** Since when, in milliseconds since 1970, or null when no one knows. */
  since: number | null;
  /** How many of its tests have ended and failed, and how many there are, or null when that isn't known. */
  tests: { ended: number; failed: number; all: number | null } | null;
  /** Whether `all` of its tests is an estimate, by how many the last run that passed had. Left out when it isn't, or isn't known. */
  about?: true;
  /** The checkout whose tests it runs, by which the list Agents finds the rows of a card. Left out when it has no run, or one that left no checkout. */
  checkout?: string;
  /** The areas of the tests that its run is of, or none when it is of them all. Left out when nothing is known of its run: by a dispatcher of an older hive, and on this computer's row when no dispatcher runs. */
  areas?: string[];
  /** The shard of `areas`, or of all the tests with none, that its run is, such as 2/4, or "" when it is no shard. Left out as `areas` is. */
  shard?: string;
  /** The number of its run, by which hive dispatcher cancel cancels it. Left out when the dispatcher gives none: one of an older hive, and on this computer's row for tests that run without the dispatcher. */
  run?: number;
  /** The ID of the card whose tests it runs, such as LAB-718. Left out when there is none: the card didn't come from an issue, or it is a run by hand. */
  id?: string;
  /** Whether it is switched off for test runs, also while it still has a run. Only a row of the dispatcher's has it. */
  isOff?: boolean;
  /** Its tier, from 1 up. Only a row of the dispatcher's has it, as with `isOff`. */
  tier?: number;
  /** What a rented machine costs for an hour in dollars, since when it is up and what it has cost since then, to the cent. Those two are null when the dispatcher doesn't say them, as for one that isn't connected. Left out for a machine of the user's own. */
  rented?: { price: number; since: number | null; cost: number | null };
  /** Whether it is rented and connected, by the dispatcher alone. So it is false for one that is lost, which can still have `rented`. Left out when a dispatcher of an older hive doesn't say which are rented. */
  isRented?: boolean;
}

export interface Line {
  waiting: number;
  /** The checkout of each run that the dispatcher has, which goes on or waits, and of the run that this computer is noted as in use by, which is the only one with no dispatcher, by which the tile Needs you finds the cards whose tests run. Each is there once, and they are sorted, so that a queue that only changes its order doesn't have all of Herdr drawn again. */
  testing: string[];
  /** How many of those wait for each machine that they are pinned to, by the name on its row, or the one in hive.yaml when it has none. Left out when none is pinned, and with a dispatcher of an older hive. */
  waitingFor?: WaitingFor[];
  /** How many rented machines are starting and how many are being given back, which are left out as in RentingState. */
  starting?: number;
  leaving?: number;
  rows: Row[];
  /** Whether a dispatcher runs, so that the rows are its machines. */
  dispatcher: boolean;
}

/** How many runs wait, and a row for this computer and for each of the dispatcher's others. With no dispatcher, none waits and there are no others. It throws a HiveError when the dispatcher can't say. */
export async function lineNow(): Promise<Line> {
  const stands = await standsHere();
  if (stands === null) {
    const rows = [{ ...rowHere(), isRented: false }];
    return { waiting: 0, testing: checkoutsOf(rows), rows, dispatcher: false };
  }
  const priceOf = pricesNow();
  const saysRented = stands.rentedCost !== undefined;
  const rows = stands.machines.map((stand) => {
    const rented = rentedOf(stand, priceOf);
    return { ...rowIn(stand), ...(rented === undefined ? {} : { rented }), ...(saysRented ? { isRented: stand.rented !== undefined } : {}) };
  });
  const { starting, leaving } = stands.renting ?? {};
  return { waiting: stands.waiting, testing: checkoutsOf(rows, [...stands.running, ...stands.queued]), ...(stands.waitingFor === undefined ? {} : { waitingFor: stands.waitingFor }), ...(starting === undefined ? {} : { starting }), ...(leaving === undefined ? {} : { leaving }), rows, dispatcher: true };
}

/** The checkouts that the dispatcher `says` and those of the `rows`, as `testing` of Line has them. Only a row has that of a run on this computer that goes on without the dispatcher. */
function checkoutsOf(rows: Row[], says: string[] = []): string[] {
  return [...new Set([...says, ...rows.flatMap(({ checkout }) => checkout ?? [])])].sort();
}

/** The price of each machine in hive's file, by its name, or null for one with none. While the file can't be read, none has one, so that the machines still show. */
export function pricesNow(): (worker: string) => number | null {
  try {
    return pricesIn(pricesText());
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return () => null;
  }
}

/** What a rented machine costs, or undefined for one of the user's own. The dispatcher says it of one that is connected. Any other is rented when it has a price by `priceOf`, and no one knows since when it was up. The cost is to the cent, since each change of it has all of Herdr drawn again. */
export function rentedOf({ name, rented }: Stand, priceOf: (worker: string) => number | null): Row["rented"] {
  if (rented !== undefined) return { ...rented, cost: Math.round(rented.cost * 100) / 100 };
  const price = priceOf(name);
  return price === null ? undefined : { price, since: null, cost: null };
}

/** The row of a machine that the dispatcher has, with whether it is switched off and its tier. A dispatcher of an older hive says neither, and has every machine in tier 1. */
function rowIn(stand: Stand): Row {
  return { ...stateIn(stand), isOff: stand.isOff === true, tier: stand.tier ?? 1 };
}

/** What a machine that the dispatcher has does. */
function stateIn({ name, state, why, since, checkout, tests, isOwn, areas, shard, run }: Stand): Row {
  if (checkout !== null) return { name, state, since, ...(run === undefined ? {} : { run }), ...runIn(checkout, isOwn, tests, areas === undefined || shard === undefined ? undefined : { areas, shard }) };
  if (state === "unreachable") return { name, state, text: "unreachable", more: `can't run the tests: ${why}`, since, tests: null };
  if (state === "off") return { name, state, text: "off", more: "switched off for test runs", since, tests: null };
  // The tests of a routine that began before the dispatcher did run here without it.
  const here = isOwn ? rowHere(name) : null;
  return here?.state === "busy" ? here : { name, state, text: "idle", more: null, since, tests: null };
}

/** The row of this computer, by its own note. */
function rowHere(name = ownNameOrOwn()): Row {
  const { taken, since: used, checkout } = useNow();
  const since = used?.getTime() ?? null;
  if (!taken) return { name, state: "idle", text: "idle", more: null, since, tests: null };
  return { name, state: "busy", since, ...(checkout === null ? { text: "running tests", more: null, tests: null } : runIn(checkout)) };
}

/** The areas and the shard of a run, as the dispatcher says them. */
type Of = Required<Pick<Row, "areas" | "shard">>;

/** Which of the tests a run is of, for the tooltip, with every area, or nothing when that isn't known. */
function ofWhich(of?: Of): string {
  if (of === undefined) return "";
  const tests = of.areas.length > 0 ? `the areas ${of.areas.join(" ")}` : "all the tests";
  return of.shard === "" ? `, ${tests}` : `, shard ${of.shard.replace("/", " of ")} of ${tests}`;
}

/** What the run of the tests of `checkout` is for, and how far it is. A run by hand has no step. `isOwn` is false for a run of a worker that was started with hive worker. `tally` is what the dispatcher says of its tests, and `of` its areas and shard, which one of an older hive doesn't. */
function runIn(checkout: string, isOwn = true, tally?: Tally, of?: Of): Pick<Row, "text" | "more" | "tests" | "about" | "checkout" | "id" | "areas" | "shard"> {
  const name = path.basename(checkout);
  const doing = (text: string, tests: Pick<Row, "tests" | "about">, id: string | null = null) => ({ text, more: `${text}${ofWhich(of)}, in ${checkout}`, ...tests, checkout, ...(id === null ? {} : { id }), ...of });
  try {
    const run = readRun(checkout);
    const { ended, failed, all, about } = countOf(checkout, tally);
    // A routine's runs share their checkout, and the count in it is only of the one on this computer's own worker. So without the dispatcher's, any other has none.
    const isKnown = tally !== undefined || isOwn || routineIn(checkout) === null;
    const tests = isKnown ? { tests: { ended, failed, all }, ...(about && all !== null ? { about } : {}) } : { tests: null };
    const inStep = run !== null && isLocked(checkout);
    return doing(inStep ? `${name} · ${position(factoryFor(run, { fetch: false }), run).next}` : name, tests, inStep ? headOf(run.card).id : null); // A run by hand in a card's worktree is no step's.
  } catch {
    return doing(name, { tests: null }); // Such as a checkout that is being removed.
  }
}

if (import.meta.main) {
  try {
    const line = await lineNow().catch((error: unknown) => {
      if (error instanceof HiveError) return { problem: error.message };
      throw error;
    });
    // The panel names this computer also where it has no rows. It draws each text as it is, and some come from other machines.
    console.log(JSON.stringify({ name: ownName(), ...line }, (_, value: unknown) => (typeof value === "string" ? plain(value) : value)));
  } catch (error) {
    console.error(plain((error as Error).stack ?? String(error))); // The panel shows its line with the error, which may quote the dispatcher.
    process.exitCode = 1;
  }
}
