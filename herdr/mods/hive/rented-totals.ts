// Prints how many machines are rented, what they cost together for an hour and what
// all rented machines cost today, as JSON, or null when no dispatcher runs on this
// computer or it can't say. head-rented.js reads it for the head row of the layout
// hive-v3. It goes by the dispatcher and hive's file with the prices alone, and
// never asks AWS.

import { HiveError } from "../../../src/error.ts";
import { standsHere } from "../../../src/runner/stands.ts";
import type { Stands } from "../../../src/runner/stands.ts";
import { pricesNow, rentedOf } from "./tests.ts";

/** The sums are in dollars. A lost machine counts too when the file has a price for it, as in the Fleet tile, but not while the file can't be read. `today` is to the cent, since each change of it has all of Herdr drawn again, or null from a dispatcher of an older hive, which doesn't say it. */
interface Totals {
  count: number;
  hour: number;
  today: number | null;
}

function totalsOf({ machines, rentedCost }: Stands): Totals {
  const priceOf = pricesNow();
  const prices = machines.flatMap((stand) => rentedOf(stand, priceOf)?.price ?? []);
  return { count: prices.length, hour: prices.reduce((sum, price) => sum + price, 0), today: rentedCost === undefined ? null : Math.round(rentedCost.today * 100) / 100 };
}

async function totalsNow(): Promise<Totals | null> {
  try {
    const stands = await standsHere();
    return stands === null ? null : totalsOf(stands);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return null;
  }
}

if (import.meta.main) console.log(JSON.stringify(await totalsNow()));
