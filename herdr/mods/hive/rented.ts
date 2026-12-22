// Prints the rented machines that are connected, with what each does and costs,
// and what all rented machines cost, as JSON, as this computer's dispatcher says
// it, for the Rented tab to draw. rented.js draws it.

import type { RentedCost, WorkerState } from "../../../src/runner/reach.ts";
import { standsHere } from "../../../src/runner/stands.ts";
import { short } from "./readings.js";
import { rowIn } from "./tests.ts";
import type { Row } from "./tests.ts";

/** A rented machine as the Tests section has it, whose own `since` is since when it is idle or busy. `rented` has its price for an hour in dollars, since when it is up and what it has cost since then. */
export type RentedRow = Row & { rented: NonNullable<WorkerState["rented"]> };

export interface Rented {
  /** Each rented machine that is connected, by its name as the tab shows it, with rent-2 before rent-11. */
  machines: RentedRow[];
  /** What all rented machines cost, or null with no dispatcher or one of an older hive, which doesn't say. */
  cost: RentedCost | null;
}

/** What the dispatcher says of the rented machines. It throws a HiveError when the dispatcher can't say how its machines stand. */
export async function rentedNow(): Promise<Rented> {
  const stands = await standsHere();
  const machines = (stands?.machines ?? [])
    .flatMap((stand) => (stand.rented === undefined ? [] : [{ ...rowIn(stand), rented: stand.rented }]))
    .sort((a, b) => short(a.name).localeCompare(short(b.name), "en", { numeric: true }));
  return { machines, cost: stands?.rentedCost ?? null };
}

if (import.meta.main) console.log(JSON.stringify(await rentedNow()));
