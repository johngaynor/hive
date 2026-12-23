// Prints the chart of the machines that were up in the last 8 hours, and the runs
// beyond them, as JSON, for the Test balance tile of the layout hive-v3 to draw: as
// balance-chart.js has it, or null when no line is kept of those hours, or
// `{ problem }` with why the lines can't be read. They are the dispatcher's, which it
// keeps also while none runs. With the chart is the level at which hive rents
// machines, from the dispatcher's file alone, so that AWS isn't asked once a minute.
// balance.js draws it.

import { plain } from "../../../src/plain.ts";
import { LEVELS, holdsAt, readLevels } from "../../../src/runner/level.ts";
import type { Level } from "../../../src/runner/level.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { balanceChart } from "./balance-chart.js";

/** The level that holds, how many machines it rents at most, and when it ends, in milliseconds since 1970, or null when it has no end. */
interface Holds {
  level: Level;
  most: number;
  ends: number | null;
}

type Balance = NonNullable<ReturnType<typeof balanceChart>> & { level: Holds | null };

function balanceNow(): Balance | null | { problem: string } {
  try {
    const now = Date.now();
    const chart = balanceChart(readLoads(), now);
    return chart === null ? null : { ...chart, level: levelOf(now) };
  } catch (error) {
    return { problem: plain((error as Error).message) };
  }
}

/** The level that holds at that moment, or null when it can't be read, for whatever reason, since that must not hide the chart. */
function levelOf(now: number): Holds | null {
  try {
    const { level, ends } = holdsAt(readLevels(), now);
    return { level, most: LEVELS[level].most, ends };
  } catch {
    return null;
  }
}

console.log(JSON.stringify(balanceNow()));
