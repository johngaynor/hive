// Prints what the Scaling trends tile of the layout hive-v3 draws, as JSON with a key
// for each file that it reads, so that one can fail without the others:
//
// - `chart`, the machines and the waiting runs, from the lines that the dispatcher
//   keeps, also while none runs. It is null when no line is kept of that time.
// - `waits`, how long the runs of all repos usually waited, such as `48s`, from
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
import { RANGES, medianWait, rentsOf, scalingChart } from "./scaling-chart.js";

type Range = keyof typeof RANGES;

/** What `of` makes of the lines that `read` gives, for each range up to now, or why they can't be read. */
function eachRange<Line, Made>(read: () => Line[], of: (lines: Line[], now: number, range: Range) => Made): Record<string, Made> | { problem: string } {
  try {
    const lines = read();
    const now = Date.now();
    return Object.fromEntries((Object.keys(RANGES) as Range[]).map((range) => [range, of(lines, now, range)]));
  } catch (error) {
    return { problem: plain((error as Error).message) };
  }
}

console.log(JSON.stringify({ chart: eachRange(readLoads, scalingChart), waits: eachRange(readUses, medianWait), scaled: eachRange(readScaled, rentsOf) }));
