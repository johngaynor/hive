// Prints what the Scaling trends tile of the layout hive-v3 draws, as JSON with a key
// for each part of the tile, so that one can fail without the others. So far these are
// `chart`, the machines and the waiting runs, and `waits`, the grid of when runs wait.
// Each has, for each range of scaling-chart.js, by its words such as `7 days`, what that
// works out, or null when no line is kept of that time. Both come from one read of the
// same lines, so both are `{ problem }` with why when these can't be read. All the
// ranges are printed, so that a click on one in the tile needs no read. The lines are
// the dispatcher's, which it keeps also while none runs. scaling-tile.js draws it.

import { plain } from "../../../src/plain.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { RANGES, scalingChart, waitsGrid } from "./scaling-chart.js";

type Range = keyof typeof RANGES;
type Part<T> = Record<string, T> | { problem: string };

function partsNow(): { chart: Part<ReturnType<typeof scalingChart>>; waits: Part<ReturnType<typeof waitsGrid>> } {
  try {
    const lines = readLoads();
    const now = Date.now();
    const each = <T>(work: (range: Range) => T) => Object.fromEntries((Object.keys(RANGES) as Range[]).map((range) => [range, work(range)]));
    return { chart: each((range) => scalingChart(lines, now, range)), waits: each((range) => waitsGrid(lines, now, range)) };
  } catch (error) {
    const problem = plain((error as Error).message);
    return { chart: { problem }, waits: { problem } };
  }
}

console.log(JSON.stringify(partsNow()));
