// Prints what the Scaling trends tile of the layout hive-v3 draws, as JSON with a key
// for each part of the tile, so that one can fail without the others. So far that is
// only `chart`, the machines and the waiting runs of the last 7 days: as
// scaling-chart.js has it, or null when no line is kept of those days, or
// `{ problem }` with why the lines can't be read. They are the dispatcher's, which it
// keeps also while none runs. scaling-tile.js draws it.

import { plain } from "../../../src/plain.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { scalingChart } from "./scaling-chart.js";

function chartNow(): ReturnType<typeof scalingChart> | { problem: string } {
  try {
    return scalingChart(readLoads(), Date.now());
  } catch (error) {
    return { problem: plain((error as Error).message) };
  }
}

console.log(JSON.stringify({ chart: chartNow() }));
