// Prints what the Scaling trends tile of the layout hive-v3 draws, as JSON with a key
// for each part of the tile, so that one can fail without the others. So far that is
// only `chart`, the machines and the waiting runs: for each range of scaling-chart.js,
// by its words such as `7 days`, the chart as that has it, or null when no line is
// kept of that time. It is `{ problem }` with why when the lines can't be read. All
// the ranges are printed, so that a click on one in the tile needs no read. The lines
// are the dispatcher's, which it keeps also while none runs. scaling-tile.js draws it.

import { plain } from "../../../src/plain.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { RANGES, scalingChart } from "./scaling-chart.js";

type Range = keyof typeof RANGES;

function chartsNow(): Record<string, ReturnType<typeof scalingChart>> | { problem: string } {
  try {
    const lines = readLoads();
    const now = Date.now();
    return Object.fromEntries((Object.keys(RANGES) as Range[]).map((range) => [range, scalingChart(lines, now, range)]));
  } catch (error) {
    return { problem: plain((error as Error).message) };
  }
}

console.log(JSON.stringify({ chart: chartsNow() }));
