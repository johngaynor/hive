// Prints the charts of the machines that were up lately, and the runs that waited, as
// JSON, for the Test balance tile of the layout hive-v3 to draw: one for each of the
// views that balance-chart.js has, by its name, which is null when no line is kept of
// that view's time. It prints null alone when none is kept of the 8 hours, which hold
// the time of every other view, or `{ problem }` with why the lines can't be read. They
// are the dispatcher's, which it keeps also while none runs. With the charts are the
// level at which hive rents machines, how many are rented at most at max, and what
// hive rent shards is set to, from the dispatcher's files alone, so that AWS isn't
// asked once a minute. balance.js draws the chart that its switch picks.

import { plain } from "../../../src/plain.ts";
import { LEVELS, figuresNow } from "../../../src/runner/figures.ts";
import type { Level, LevelFigures } from "../../../src/runner/figures.ts";
import { holdsAt, readLevels } from "../../../src/runner/level.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { readAllShards, shardsAt } from "../../../src/runner/rent-shards.ts";
import type { Word } from "../../../src/runner/rent-shards.ts";
import { VIEWS, balanceChart } from "./balance-chart.js";

/** The level that holds, how many machines it rents at most, or null when that can't be told, and when it ends, in milliseconds since 1970, or null when it has no end. */
interface Holds {
  level: Level;
  most: number | null;
  ends: number | null;
}

/** Into how many shards hive rent shards has a long run of all the tests go, or auto or off, and when that ends, in milliseconds since 1970, or null when it has no end. */
interface Shards {
  number: number | Word;
  ends: number | null;
}

type View = keyof typeof VIEWS;
type Charts = Record<View, ReturnType<typeof balanceChart>>;
/** `max` is how many machines are rented at most at max and by a spike, or null when that can't be told, and `shards` what hive rent shards is set to, or why that can't be told. */
type Balance = Charts & { level: Holds | null; max: number | null; shards: Shards | { problem: string } };

function balanceNow(): Balance | null | { problem: string } {
  try {
    const now = Date.now();
    const lines = readLoads();
    const charts = Object.fromEntries((Object.keys(VIEWS) as View[]).map((view) => [view, balanceChart(lines, now, view)])) as Charts;
    if (charts["8h"] === null) return null; // The 8 hours hold the time of every other view.
    const { figures } = figuresNow();
    return { ...charts, level: levelOf(now, figures), max: mostOf("max", figures), shards: shardsOf(now) };
  } catch (error) {
    return { problem: plain((error as Error).message) };
  }
}

/** The level that holds at that moment, or null when it can't be read, for whatever reason, since that must not hide the chart. */
function levelOf(now: number, figures: LevelFigures | null): Holds | null {
  try {
    const { level, ends } = holdsAt(readLevels(), now);
    return { level, most: mostOf(level, figures), ends };
  } catch {
    return null;
  }
}

/** What hive rent shards is set to at that moment, or why that can't be told, as the command says it, since that must hide neither the chart nor the level. */
function shardsOf(now: number): Shards | { problem: string } {
  try {
    const { set, ends } = shardsAt(readAllShards(), now);
    return { number: typeof set === "string" ? set : set.shards, ends };
  } catch (error) {
    return { problem: plain((error as Error).message) };
  }
}

/** How many machines the level rents at most, or null when the figures that the user set can't be told, but not at off, which has none that can be set. */
const mostOf = (level: Level, figures: LevelFigures | null) => (level === "off" ? LEVELS.off.most : figures?.[level].most ?? null);

console.log(JSON.stringify(balanceNow()));
