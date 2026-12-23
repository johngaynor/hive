// How many machines are rented and what they cost, for the counts in the head row
// of the layout hive-v3, which views.js draws. The block at the left of that row
// reads this with rented-totals.ts, whichever view shows, and shares it.
import { appHome, exec, setShared, shared } from "herdr";
import { Reads } from "./reads.js";

/** How often it is read. */
export const RENTED_MS = 15_000;

const TOTALS = "hive-rented-totals";

/** What rented-totals.ts last said, as `{ count, hour, today }`, or null before the first read and when it can't be said. */
export function rentedTotals() {
  return shared(TOTALS) ?? null;
}

export function tellRentedTotals(totals) {
  if (JSON.stringify(totals) !== JSON.stringify(rentedTotals())) setShared(TOTALS, totals); // It has every part of Herdr drawn again.
}

export class RentedReads extends Reads {
  async take() {
    let totals = null; // Old figures would pass for the ones now.
    try {
      const { code, stdout } = await exec("node", [`${appHome()}/mods/hive/rented-totals.ts`]);
      if (code === 0) totals = JSON.parse(stdout);
    } catch {
      // It couldn't be run, or was cut off.
    }
    tellRentedTotals(totals);
  }
}
