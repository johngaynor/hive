// Prints the charts of the machines that were up lately, and the runs that waited, as
// JSON, for the Test balance tile of the layout hive-v3 to draw: one for each of the
// views that balance-chart.js has, by its name, which is null when no line is kept of
// that view's time. It prints null alone when none is kept of the 8 hours, which hold
// the time of every other view, or `{ problem }` with why the lines can't be read. They
// are the dispatcher's, which it keeps also while none runs. With the charts is the
// level at which hive rents machines, with three of its figures in words, from the
// dispatcher's files alone, so that AWS isn't asked once a minute. balance.js draws the
// chart that its switch picks.

import { plain } from "../../../src/plain.ts";
import { figuresNow } from "../../../src/runner/figures.ts";
import type { Level, Shards } from "../../../src/runner/figures.ts";
import { holdsAt, readLevels } from "../../../src/runner/level.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { levelRows } from "./autoscaler.ts";
import { VIEWS, balanceChart } from "./balance-chart.js";

/** The level that holds, and when it ends, in milliseconds since 1970, or null when it has no end. The others are figures of it in words, each a dash when it can't be told: how many machines it rents at most and how long one has no run before it is given back, as the Autoscaler tile has them, and as how many shards a run goes at most. */
interface Holds {
  level: Level;
  ends: number | null;
  most: string;
  idle: string;
  shards: string;
}

type View = keyof typeof VIEWS;
type Charts = Record<View, ReturnType<typeof balanceChart>>;
type Balance = Charts & { level: Holds | null };

function balanceNow(): Balance | null | { problem: string } {
  try {
    const now = Date.now();
    const lines = readLoads();
    const charts = Object.fromEntries((Object.keys(VIEWS) as View[]).map((view) => [view, balanceChart(lines, now, view)])) as Charts;
    if (charts["8h"] === null) return null; // The 8 hours hold the time of every other view.
    return { ...charts, level: levelOf(now) };
  } catch (error) {
    return { problem: plain((error as Error).message) };
  }
}

/** The level that holds at that moment, or null when it can't be read, for whatever reason, since that must not hide the chart. */
function levelOf(now: number): Holds | null {
  try {
    const { level, ends } = holdsAt(readLevels(), now);
    const told = figuresNow();
    const rows = told.figures === null ? levelRows(null) : levelRows(told.figures, told.noIdle);
    const { most, idle } = rows.find((row) => row.level === level)!;
    const shards = told.figures === null || level in told.noShards ? "–" : inWords(told.figures[level].shards);
    return { level, ends, most, idle, shards };
  } catch {
    return null;
  }
}

const inWords = (shards: Shards) => (shards === "auto" ? "Auto" : shards === "off" ? "Off" : String(shards));

console.log(JSON.stringify(balanceNow()));
