// Prints the charts of the machines that were up lately, and the runs that waited, as
// JSON, for the Test balance tile of the layout hive-v3 to draw: one for each of the
// views that balance-chart.js has, by its name, which is null when no line is kept of
// that view's time. It prints null alone when none is kept of the 8 hours, which hold
// the time of every other view, or `{ problem }` with why the lines can't be read. They
// are the dispatcher's, which it keeps also while none runs. With the charts is the
// level at which hive rents machines, from the dispatcher's file alone, so that AWS
// isn't asked once a minute. balance.js draws the one that its switch picks.

import { plain } from "../../../src/plain.ts";
import { LEVELS } from "../../../src/runner/figures.ts";
import type { Level } from "../../../src/runner/figures.ts";
import { holdsAt, readLevels } from "../../../src/runner/level.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { VIEWS, balanceChart } from "./balance-chart.js";

/** The level that holds, how many machines it rents at most, and when it ends, in milliseconds since 1970, or null when it has no end. */
interface Holds {
  level: Level;
  most: number;
  ends: number | null;
}

type View = keyof typeof VIEWS;
type Charts = Record<View, ReturnType<typeof balanceChart>>;
type Balance = Charts & { level: Holds | null };

function balanceNow(): Balance | null | { problem: string } {
  try {
    const now = Date.now();
    const lines = readLoads();
    const charts = Object.fromEntries((Object.keys(VIEWS) as View[]).map((view) => [view, balanceChart(lines, now, view)])) as Charts;
    return charts["8h"] === null ? null : { ...charts, level: levelOf(now) }; // The 8 hours hold the time of every other view.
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
