// Prints what the Scaling trends tile of the layout hive-v3 draws, as JSON with a key
// for each part of the tile, so that one can fail without the others. Each has, for each
// range of scaling-chart.js, by its words such as `7 days`, what that works out, or is
// `{ problem }` with why when what it goes by can't be read. All the ranges are printed,
// so that a click on one in the tile needs no read. scaling-tile.js draws it.
//
// - `chart`, the machines and the waiting runs, is what scalingChart has, or null when no
//   line is kept of that time. The lines are the dispatcher's, which it keeps also while
//   none runs.
// - `cost` is how much the rented machines were used and what their idle time cost, as
//   rentedCost has it. It goes by the machines that have left and by those that are still
//   up, but not by the time from before hive kept how long they had a run, as hive rent
//   usage doesn't either. Its problem says itself what can't be read, and shows in the
//   red line under the tile's title.
// - `median` is how long the runs of all repos usually waited, such as `48s`, from
//   compute.jsonl, or null when no run of that time says how long it waited.
// - `scaled` is the `rents` and the `refused` ones, from scaler.jsonl, or null when that
//   has no line at all.

import { plain } from "../../../src/plain.ts";
import { readUses } from "../../../src/runner/compute.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { isCounted } from "../../../src/runner/rent-usage.ts";
import { savedAt, stretchOf } from "../../../src/runner/rented.ts";
import { readScaled } from "../../../src/runner/scaler-log.ts";
import { RANGES, medianWait, rentedCost, rentsOf, scalingChart } from "./scaling-chart.js";

type Range = keyof typeof RANGES;
type Part<T> = Record<string, T> | { problem: string };

/** What `of` makes of the lines that `read` gives, for each range. */
function linesPart<Line, Made>(now: number, read: () => Line[], of: (lines: Line[], now: number, range: Range) => Made): Part<Made> {
  try {
    const lines = read();
    return Object.fromEntries((Object.keys(RANGES) as Range[]).map((range) => [range, of(lines, now, range)]));
  } catch (error) {
    return { problem: plain((error as Error).message) };
  }
}

/** The times that the rented machines were up, of those that say how long they had a run. */
function readRented(now: number) {
  const { times, ended } = savedAt(now, () => undefined); // No price is looked up, so each machine keeps the one it has.
  return [...ended, ...times.flatMap(stretchOf)].filter(isCounted);
}

const now = Date.now();
console.log(JSON.stringify({ chart: linesPart(now, readLoads, scalingChart), cost: linesPart(now, () => readRented(now), rentedCost), median: linesPart(now, readUses, medianWait), scaled: linesPart(now, readScaled, rentsOf) }));
