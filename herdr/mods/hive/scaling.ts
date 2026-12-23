// Prints what the Scaling trends tile of the layout hive-v3 draws, as JSON with a key
// for each part of the tile, so that one can fail without the others. Each part has a
// key for each range of scaling-chart.js, by its words such as `7 days`, or is
// `{ problem }` with why when what it goes by can't be read. All the ranges are
// printed, so that a click on one in the tile needs no read. scaling-tile.js draws it.
//
// - `chart` is the machines and the waiting runs, as scalingChart has them, or null
//   when no line is kept of that time. The lines are the dispatcher's, which it keeps
//   also while none runs.
// - `cost` is how much the rented machines were used and what they cost, as rentedCost
//   has it. It goes by the machines that have left and by those that are still up, but
//   not by the time from before hive kept how long they had a run, as hive rent usage
//   doesn't either. It only says whether there is such time.

import { plain } from "../../../src/plain.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { isCounted } from "../../../src/runner/rent-usage.ts";
import { savedAt, stretchOf } from "../../../src/runner/rented.ts";
import { RANGES, rentedCost, scalingChart } from "./scaling-chart.js";

type Range = keyof typeof RANGES;

/** A part of the tile: what the function that `read` gives says of each range, or why `read` failed. */
function ofEach<Part>(read: () => (range: Range) => Part): Record<string, Part> | { problem: string } {
  try {
    const partOf = read();
    return Object.fromEntries((Object.keys(RANGES) as Range[]).map((range) => [range, partOf(range)]));
  } catch (error) {
    return { problem: plain((error as Error).message) };
  }
}

const now = Date.now();
const chart = ofEach(() => {
  const lines = readLoads();
  return (range) => scalingChart(lines, now, range);
});
const cost = ofEach(() => {
  const { times, ended } = savedAt(now, () => undefined); // No price is looked up, so each machine keeps the one it has.
  const stretches = [...ended, ...times.flatMap(stretchOf)];
  const [counted, left] = [stretches.filter(isCounted), stretches.filter((stretch) => !isCounted(stretch))];
  return (range) => rentedCost(counted, now, range, left);
});
console.log(JSON.stringify({ chart, cost }));
