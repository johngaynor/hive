// How much of their time the rented machines had a run, and what the time with
// none cost, as hive rent usage prints it. It goes only by the lines that the
// dispatcher adds to ~/.hive/rented.jsonl, so it needs neither that nor AWS.

import { table } from "./compute.ts";
import { endedStretches, partSince, startOf } from "./rented.ts";
import type { Stretch } from "./rented.ts";

/** The columns, each with how many days it goes back, today included. */
const PERIODS: [name: string, days: number][] = [["today", 1], ["7 days", 7], ["30 days", 30]];

/** How many days the longest of them goes back. */
const LONGEST = 30;

/** What the rented machines did in a period. */
export interface Sums {
  /** The hours that they were up, and those of them with a run. */
  up: number;
  busy: number;
  /** What they cost, and how much of that was for the time with no run, in dollars. */
  cost: number;
  idle: number;
}

/** A line that says how long the machine had a run. */
type Counted = Stretch & { busy: number };

const secondsOf = ({ from, to }: Stretch) => (Date.parse(to) - Date.parse(from)) / 1000;

/** Whether the line has what the dispatcher says of the runs. One from before hive kept that has none of it, and a damaged one can have a part. */
function isCounted(stretch: Stretch): stretch is Counted {
  const { busy, runs, level } = stretch as unknown as Record<string, unknown>;
  return typeof busy === "number" && busy >= 0 && busy <= secondsOf(stretch) && Number.isInteger(runs) && (runs as number) >= 0 && typeof level === "string";
}

/** What the rented machines did by `now` in each period, or null when no line of the longest one says how long a machine had a run. A stretch counts in each period for its part. */
export function usageAt(stretches: Stretch[], now: number): Sums[] | null {
  const counted = stretches.filter(isCounted);
  if (!counted.some((stretch) => partSince(startOf(LONGEST, now), stretch) > 0)) return null;
  return PERIODS.map(([, days]) => {
    const start = startOf(days, now);
    const sums: Sums = { up: 0, busy: 0, cost: 0, idle: 0 };
    for (const stretch of counted) {
      const [part, seconds] = [partSince(start, stretch), secondsOf(stretch)];
      sums.up += (part * seconds) / 3600;
      sums.busy += (part * stretch.busy) / 3600;
      sums.cost += part * stretch.cost;
      sums.idle += part * stretch.cost * (1 - stretch.busy / seconds);
    }
    return sums;
  });
}

/** What hive rent usage prints. It throws a HiveError when the lines can't be read. */
export function usageText(now = Date.now()): string {
  const periods = usageAt(endedStretches(), now);
  if (periods === null) return "No rented machine's time has been counted yet. From now on, each one's is once it has left.";
  const row = (name: string, cell: (sums: Sums) => string) => [name, ...periods.map(cell)];
  const dollars = (amount: number) => `$${amount.toFixed(2)}`;
  const rows = [
    ["", ...PERIODS.map(([name]) => name)],
    row("Up (hours)", ({ up }) => up.toFixed(2)),
    row("With a run", ({ busy }) => busy.toFixed(2)),
    row("", ({ up, busy }) => (up === 0 ? "-" : `${Math.round((busy / up) * 100)}%`)),
    row("Cost", ({ cost }) => dollars(cost)),
    row("Idle cost", ({ idle }) => dollars(idle)),
  ];
  return `What the rented machines did\n\n${table(rows)}`;
}
