// What the chart of the Scaling trends tile of the layout hive-v3 shows of the last
// 7 days: a bar for each hour, up for the machines that were up, with the idle ones
// at the top, and down for the runs that waited, with what pointing at it says, the
// marks of both scales and those of the days. It imports nothing of Herdr's, so that
// the tests can run it. scaling.ts reads the lines that the dispatcher keeps, and
// scaling-tile.js draws.
import { timeOf } from "./chart.js";

const HOUR = 60 * 60_000;
const BARS = 7 * 24;
/** The least that each scale goes to. */
const LEAST = 2;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * The chart of the 7 days up to `now`, from the lines as src/runner/load.ts reads
 * them, or null when none of them is of that time. The bars go by the local clock's
 * hours, and the last one is of the hour that goes on. Each goes by the means of its
 * lines, and is null when it has none. `running` is the part of the machines with a
 * run, and `idle` the rest of them, in percent of the scale above the middle. The
 * mean of the runs can be above that of the machines, as when a machine of a run was
 * switched off meanwhile, and then all the machines count as having one. `waiting`
 * is the runs that waited, in percent of the scale below the middle.
 *
 * `up` and `down` are the marks of the two scales, from the top down: each goes to
 * the largest of its bars, rounded up to an even number, and to LEAST at least.
 * `days` has the name of each day that starts at a bar, and where that bar starts, in
 * percent of the chart's width.
 *
 * @param {{ time: string, own: number, rented: number, running: number, waiting: number }[]} lines
 * @param {number} now
 * @returns {{ bars: ({ running: number, idle: number, waiting: number, tip: string } | null)[], up: number[], down: number[], days: { name: string, at: number }[] } | null}
 */
export function scalingChart(lines, now) {
  const clock = new Date(now);
  // Taken off and not set to 0, which would go to the first of an hour that the clock has twice.
  const last = now - (clock.getMinutes() * 60_000 + clock.getSeconds() * 1000 + clock.getMilliseconds());
  const first = last - (BARS - 1) * HOUR;
  const sums = Array.from({ length: BARS }, () => ({ lines: 0, machines: 0, running: 0, waiting: 0 }));
  for (const { time, own, rented, running, waiting } of lines) {
    const at = Date.parse(time);
    // A line can be of later than now when the clock was set back. One from before the first bar has none either.
    const sum = at > now ? undefined : sums[Math.floor((at - first) / HOUR)];
    if (sum === undefined) continue;
    sum.lines++;
    sum.machines += own + rented;
    sum.running += running;
    sum.waiting += waiting;
  }
  const means = sums.map((sum) => {
    if (sum.lines === 0) return null;
    const machines = sum.machines / sum.lines;
    return { machines, running: Math.min(machines, sum.running / sum.lines), waiting: sum.waiting / sum.lines };
  });
  const kept = means.filter((mean) => mean !== null);
  if (kept.length === 0) return null;
  const up = scaleOf(kept.map(({ machines }) => machines));
  const down = scaleOf(kept.map(({ waiting }) => waiting));
  const startOf = (/** @type {number} */ i) => first + i * HOUR;
  return {
    bars: means.map((mean, i) => (mean === null ? null : {
      running: (100 * mean.running) / up,
      idle: (100 * (mean.machines - mean.running)) / up,
      waiting: (100 * mean.waiting) / down,
      tip: tipOf(startOf(i), mean),
    })),
    up: [up, up / 2, 0],
    down: [0, down / 2, down],
    days: means.flatMap((_, i) => (dayOf(startOf(i)) === dayOf(startOf(i - 1)) ? [] : [{ name: dayOf(startOf(i)), at: (100 * i) / BARS }])),
  };
}

/** How far the scale of these figures goes. */
const scaleOf = (/** @type {number[]} */ figures) => Math.max(LEAST, 2 * Math.ceil(Math.max(...figures) / 2));

/**
 * Wed 16, by the local time.
 *
 * @param {number} at
 */
function dayOf(at) {
  const date = new Date(at);
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()}`;
}

/**
 * Thu 17 10:00 · 6.0 machines up, 4.5 with a run · 2.3 runs waiting.
 *
 * @param {number} from
 * @param {{ machines: number, running: number, waiting: number }} mean
 */
function tipOf(from, { machines, running, waiting }) {
  return `${dayOf(from)} ${timeOf(from)} · ${machines.toFixed(1)} machines up, ${running.toFixed(1)} with a run · ${waiting.toFixed(1)} runs waiting`;
}
