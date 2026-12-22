// Prints the rented machines that are connected and what all rented machines
// cost, as JSON, as this computer's dispatcher says it, for the Rented tab to
// draw. rented.js draws it.

import type { RentedCost } from "../../../src/runner/reach.ts";
import { standsHere } from "../../../src/runner/stands.ts";

export interface Rented {
  /** Each rented machine that is connected, by name, with its price for an hour in dollars, since when it is up and what it has cost since then. */
  machines: { name: string; price: number; since: number; cost: number }[];
  /** What all rented machines cost, or null with no dispatcher or one of an older hive, which doesn't say. */
  cost: RentedCost | null;
}

/** What the dispatcher says of the rented machines. It throws a HiveError when the dispatcher can't say how its machines stand. */
export async function rentedNow(): Promise<Rented> {
  const stands = await standsHere();
  const machines = (stands?.machines ?? []).flatMap(({ name, rented }) => (rented === undefined ? [] : [{ name, ...rented }]));
  return { machines, cost: stands?.rentedCost ?? null };
}

if (import.meta.main) console.log(JSON.stringify(await rentedNow()));
