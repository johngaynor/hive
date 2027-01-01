// How much of their time the rented machines had a run, and what the time with
// none cost, in all and for each rent level, as hive rent usage prints it. The
// figures go only by the lines that the dispatcher adds to ~/.hive/rented.jsonl.
// Below them it says which time they leave out, for which it also reads the
// machines that were up when the dispatcher last saved ~/.hive/dispatcher/up. It
// asks neither the dispatcher nor AWS.

import { table } from "./compute.ts";
import { endedStretches, partSince, savedTimes, startOf } from "./rented.ts";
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
type Counted = Stretch & { busy: number; level: string };

const secondsOf = ({ from, to }: Stretch) => (Date.parse(to) - Date.parse(from)) / 1000;

/** Whether the line has what the dispatcher says of the runs. One from before hive kept that has none of it, and a damaged one can have a part. */
export function isCounted(stretch: Stretch): stretch is Counted {
  const { busy, runs, level } = stretch as unknown as Record<string, unknown>;
  return typeof busy === "number" && busy >= 0 && busy <= secondsOf(stretch) && Number.isInteger(runs) && (runs as number) >= 0 && typeof level === "string";
}

/** What the machines did in those stretches from `start` on. A stretch counts for its part. */
function sumsSince(start: number, counted: Counted[]): Sums {
  const sums: Sums = { up: 0, busy: 0, cost: 0, idle: 0 };
  for (const stretch of counted) {
    const [part, seconds] = [partSince(start, stretch), secondsOf(stretch)];
    sums.up += (part * seconds) / 3600;
    sums.busy += (part * stretch.busy) / 3600;
    sums.cost += part * stretch.cost;
    sums.idle += part * stretch.cost * (1 - stretch.busy / seconds);
  }
  return sums;
}

/** What the rented machines did by `now` in each period, or null when no line of the longest one says how long a machine had a run. */
export function usageAt(stretches: Stretch[], now: number): Sums[] | null {
  const counted = stretches.filter(isCounted);
  if (!counted.some((stretch) => partSince(startOf(LONGEST, now), stretch) > 0)) return null;
  return PERIODS.map(([, days]) => sumsSince(startOf(days, now), counted));
}

/** What the machines of each rent level did by `now` in the longest period, for the levels that have a line in it. The one with the most idle cost is first, and those with the same to the cent, as it is printed, go by name. */
export function levelsAt(stretches: Stretch[], now: number): [level: string, sums: Sums][] {
  const start = startOf(LONGEST, now);
  const levels = new Map<string, Counted[]>();
  for (const stretch of stretches.filter(isCounted)) {
    if (partSince(start, stretch) > 0) levels.set(stretch.level, [...(levels.get(stretch.level) ?? []), stretch]);
  }
  const cents = ({ idle }: Sums) => Number(idle.toFixed(2));
  return [...levels]
    .map(([level, counted]): [string, Sums] => [level, sumsSince(start, counted)])
    .sort(([a, its], [b, others]) => cents(others) - cents(its) || a.localeCompare(b, "en"));
}

/** How many stretches of the longest period by `now` are from before hive kept the runs, and what they cost within it, in dollars. */
export function beforeAt(stretches: Stretch[], now: number): { count: number; cost: number } {
  const start = startOf(LONGEST, now);
  const old = stretches.filter((stretch) => stretch.busy === undefined && partSince(start, stretch) > 0);
  return { count: old.length, cost: old.reduce((sum, stretch) => sum + partSince(start, stretch) * stretch.cost, 0) };
}

const hours = (count: number) => count.toFixed(2);
const dollars = (amount: number) => `$${amount.toFixed(2)}`;
const percent = ({ up, busy }: Sums) => (up === 0 ? "-" : `${Math.round((busy / up) * 100)}%`);

/** What hive rent usage prints: the figures, and which time they leave out. It throws a HiveError when the lines can't be read, or when there are figures and the file of the machines that were up can't be. */
export function usageText(): string {
  const now = Date.now();
  const stretches = endedStretches();
  const periods = usageAt(stretches, now);
  const { count, cost } = beforeAt(stretches, now);
  const notes: string[] = [];
  if (count === 1) notes.push(`1 stretch from before hive kept this isn't counted. It cost ${dollars(cost)}.`);
  if (count > 1) notes.push(`${count} stretches from before hive kept this aren't counted. They cost ${dollars(cost)}.`);
  if (periods !== null && savedTimes().some(({ price }) => price !== null)) notes.push("Machines that are still up count once they have left.");
  const figures = periods === null ? "No rented machine's time has been counted yet. From now on, each one's is once it has left." : figuresText(periods, levelsAt(stretches, now));
  return [figures, ...(notes.length === 0 ? [] : ["", ...notes])].join("\n");
}

/** The tables of what the rented machines did in each period and at each rent level, with their titles. */
function figuresText(periods: Sums[], levels: [level: string, sums: Sums][]): string {
  const row = (name: string, cell: (sums: Sums) => string) => [name, ...periods.map(cell)];
  const byPeriod = table([
    ["", ...PERIODS.map(([name]) => name)],
    row("Up (hours)", ({ up }) => hours(up)),
    row("With a run", ({ busy }) => hours(busy)),
    row("", percent),
    row("Cost", ({ cost }) => dollars(cost)),
    row("Idle cost", ({ idle }) => dollars(idle)),
  ]);
  const rows = levels.map(([level, sums]) => [level, hours(sums.up), percent(sums), dollars(sums.cost), dollars(sums.idle)]);
  const byLevel = table([["", "Up (hours)", "With a run", "Cost", "Idle cost"], ...rows], [13, 13, 9, 12]);
  return `What the rented machines did\n\n${byPeriod}\n\nBy level, in the last ${LONGEST} days\n\n${byLevel}`;
}
