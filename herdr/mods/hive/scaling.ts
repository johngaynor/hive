// Prints what the Scaling trends tile of the layout hive-v3 draws, as JSON with a key
// for each part of the tile, so that one can fail without the others:
//
// - `chart`, the machines and the waiting runs, and `waits`, the grid of when runs wait,
//   from one read of the lines that the dispatcher keeps, also while none runs. Each is
//   null when no line is kept of that time.
// - `median`, how long the runs of all repos usually waited, such as `48s`, from
//   compute.jsonl, or null when no run of that time says how long it waited.
// - `scaled`, the `rents` and the `refused` ones, from scaler.jsonl, or null when that
//   has no line at all.
//
// Each has that for each range of scaling-chart.js, by its words such as `7 days`, or
// is `{ problem }` with why when its file can't be read. All the ranges are printed, so
// that a click on one in the tile needs no read. scaling-tile.js draws it.

import { plain } from "../../../src/plain.ts";
import { readUses } from "../../../src/runner/compute.ts";
import { readLoads } from "../../../src/runner/load.ts";
import { readScaled } from "../../../src/runner/scaler-log.ts";
import { RANGES, medianWait, rentsOf, scalingChart, waitsGrid } from "./scaling-chart.js";

type Range = keyof typeof RANGES;
type Part = Record<string, unknown> | { problem: string };

/** Each of these parts, by its key: what it makes of the lines that `read` gives, for each range up to now, or why they can't be read. */
function partsOf<Line>(read: () => Line[], parts: Record<string, (lines: Line[], now: number, range: Range) => unknown>): Record<string, Part> {
  const each = (part: (make: (typeof parts)[string]) => Part) => Object.fromEntries(Object.entries(parts).map(([key, make]) => [key, part(make)]));
  try {
    const lines = read();
    const now = Date.now();
    return each((make) => Object.fromEntries((Object.keys(RANGES) as Range[]).map((range) => [range, make(lines, now, range)])));
  } catch (error) {
    const problem = plain((error as Error).message);
    return each(() => ({ problem }));
  }
}

console.log(JSON.stringify({
  ...partsOf(readLoads, { chart: scalingChart, waits: waitsGrid }),
  ...partsOf(readUses, { median: medianWait }),
  ...partsOf(readScaled, { scaled: rentsOf }),
}));
