// What the chart of the Scaling trends tile of the layout hive-v3 shows of the last 24
// hours, 7 days or 30 days: a bar for each 10 minutes, hour or 4 hours, up for the
// machines that were up, with the idle ones at the top, and down for the runs that
// waited, with what pointing at it says, the marks of both scales and those of the
// time. Beside it is the grid of when runs wait, a cell for each hour of the day on
// each of 7 days, or of each day of the week. And what the rented machines did then: how
// much of their time had a run, what the rest of it cost, and what they cost on each
// day. Also how long runs usually waited, how many machines were rented and how many
// rents were refused. It imports nothing of Herdr's, so that the tests can run it.
// scaling.ts reads the lines that hive keeps, and scaling-tile.js draws.
import { timeOf } from "./chart.js";

/** What stands for a figure with nothing to count from. */
export const DASH = "–";
const HOUR = 60 * 60_000;
/** The least that each scale goes to. */
const LEAST = 2;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** How opaque a cell of the grid is at least, when any run waited in it. */
const FAINTEST = 0.3;

/**
 * The ranges that the tile has a choice of, in its order, each by its words. `length` is
 * how long it is, `each` how long a bar is, in words, and `starts` gives when each bar
 * starts, up to the one that goes on at `now`. `mark` gives the moment of a mark under
 * the chart, by how many marks it is before the newest, and `nameOf` its name. `days` is
 * how many bars Cost a day has.
 *
 * @typedef {"24 hours" | "7 days" | "30 days"} Range
 * @type {Record<Range, { length: number, days: number, each: string, starts: (now: number) => number[], mark: (now: number, back: number) => number, nameOf: (at: number) => string }>}
 */
export const RANGES = {
  "24 hours": { length: 24 * HOUR, days: 7, each: "each 10 minutes", starts: (now) => evenStarts(now, 144, HOUR / 6), mark: (now, back) => now - intoHour(now) - back * 4 * HOUR, nameOf: timeOf },
  "7 days": { length: 7 * 24 * HOUR, days: 7, each: "each hour", starts: (now) => evenStarts(now, 168, HOUR), mark: midnight, nameOf: dayOf },
  "30 days": { length: 30 * 24 * HOUR, days: 30, each: "each 4 hours", starts: (now) => fourHourStarts(now, 180), mark: (now, back) => midnight(now, 5 * back), nameOf: dayOf },
};

/**
 * The chart of the `range` up to `now`, from the lines as src/runner/load.ts reads
 * them, or null when none of them is of that time. The bars go by the local clock, and
 * the last one is the one that goes on. Each goes by the means of its lines, and is
 * null when it has none. `running` is the part of the machines with a run, and `idle`
 * the rest of them, in percent of the scale above the middle. The mean of the runs can
 * be above that of the machines, as when a machine of a run was switched off meanwhile,
 * and then all the machines count as having one. `waiting` is the runs that waited, in
 * percent of the scale below the middle.
 *
 * `up` and `down` are the marks of the two scales, from the top down: each goes to
 * the largest of its bars, rounded up to an even number, and to LEAST at least.
 * `ticks` has the name of each mark of the time, and where the bar that starts then
 * is, in percent of the chart's width.
 *
 * @param {{ time: string, own: number, rented: number, running: number, waiting: number }[]} lines
 * @param {number} now
 * @param {Range} range
 * @returns {{ bars: ({ running: number, idle: number, waiting: number, tip: string } | null)[], up: number[], down: number[], ticks: { name: string, at: number }[] } | null}
 */
export function scalingChart(lines, now, range) {
  const { starts: startsAt, mark, nameOf } = RANGES[range];
  const starts = startsAt(now);
  const sums = starts.map(() => ({ lines: 0, machines: 0, running: 0, waiting: 0 }));
  for (const { time, own, rented, running, waiting } of lines) {
    const at = Date.parse(time);
    // A line can be of later than now when the clock was set back. One from before the first bar has none either.
    const sum = at > now ? undefined : sums[barOf(starts, at)];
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
  const ticks = [];
  for (let back = 0, at = mark(now, 0); barOf(starts, at) >= 0; at = mark(now, ++back)) {
    ticks.unshift({ name: nameOf(at), at: (100 * barOf(starts, at)) / starts.length });
  }
  return {
    bars: means.map((mean, i) => (mean === null ? null : {
      running: (100 * mean.running) / up,
      idle: (100 * (mean.machines - mean.running)) / up,
      waiting: (100 * mean.waiting) / down,
      tip: tipOf(/** @type {number} */ (starts[i]), mean),
    })),
    up: [up, up / 2, 0],
    down: [0, down / 2, down],
    ticks,
  };
}

/**
 * How long the runs of the `range` up to `now` usually waited for their machine, as the
 * median, such as 48s, or null when none of them says how long it waited. `uses` is the
 * runs as src/runner/compute.ts reads them.
 *
 * @param {{ time: string, waited?: number | undefined }[]} uses
 * @param {number} now
 * @param {Range} range
 * @returns {string | null}
 */
export function medianWait(uses, now, range) {
  const waits = uses.flatMap(({ time, waited }) => (waited !== undefined && isIn(range, now, time) ? [waited] : [])).sort((a, b) => a - b);
  if (waits.length === 0) return null;
  // Of an even number, there are two in the middle.
  const middle = waits.slice(Math.ceil(waits.length / 2) - 1, Math.floor(waits.length / 2) + 1);
  return lengthOf(Math.round(middle.reduce((sum, waited) => sum + waited, 0) / middle.length));
}

/**
 * How many machines were rented in the `range` up to `now`, and how many rents were
 * refused, or null when nothing at all was kept. `lines` is what the scaler did, as
 * src/runner/scaler-log.ts reads it, which checks no `machines`.
 *
 * @param {{ time: string, did: string, machines?: unknown }[]} lines
 * @param {number} now
 * @param {Range} range
 * @returns {{ rents: number, refused: number } | null}
 */
export function rentsOf(lines, now, range) {
  if (lines.length === 0) return null;
  const figures = { rents: 0, refused: 0 };
  for (const { time, did, machines } of lines) {
    if (!isIn(range, now, time)) continue;
    if (did === "rented" && Array.isArray(machines)) figures.rents += machines.length;
    if (did === "refused") figures.refused++;
  }
  return figures;
}

/**
 * Whether that time is in the range up to `now`, by its exact length, where the first bar of the chart starts by the clock.
 *
 * @param {Range} range
 * @param {number} now
 * @param {string} time
 */
function isIn(range, now, time) {
  const at = Date.parse(time);
  return at > now - RANGES[range].length && at <= now;
}

/**
 * 48s, 2m 05s or 1h 05m.
 *
 * @param {number} seconds
 */
function lengthOf(seconds) {
  const two = (/** @type {number} */ figure) => String(figure).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return `${seconds}s`;
  return minutes < 60 ? `${minutes}m ${two(seconds % 60)}s` : `${Math.floor(minutes / 60)}h ${two(minutes % 60)}m`;
}

/**
 * What the rented machines did in the `range` up to `now`, from the stretches that they
 * were up at one price, each with the seconds of it with a run, as src/runner/rented.ts
 * has them. `share` is how much of their time had a run, and `idle` what the rest of it
 * cost. Both are a dash with no such time in the range, and `bars` is then null.
 *
 * `left` has the stretches that don't say how long they had a run, which count in none of
 * these. `uncounted` is whether some of their time is in the range, so that it isn't
 * taken for one in which nothing was rented.
 *
 * `bars` has one for each of the last days by the local calendar, today included, which
 * at 24 hours are more than the range. `running` and `idle` are what the time with a run
 * and the rest of it cost, in percent of the dearest day, and `sum` both in dollars.
 *
 * @param {{ from: string, to: string, price: number, busy: number }[]} stretches
 * @param {number} now
 * @param {Range} range
 * @param {{ from: string, to: string }[]} left
 * @returns {{ share: string, idle: string, bars: { running: number, idle: number, sum: string, day: string, tip: string }[] | null, uncounted: boolean }}
 */
export function rentedCost(stretches, now, range, left = []) {
  const { length, days } = RANGES[range];
  const all = spentIn(stretches, now - length, now);
  const uncounted = left.some(({ from, to }) => Math.min(now, Date.parse(to)) > Math.max(now - length, Date.parse(from)));
  if (all.up === 0) return { share: DASH, idle: DASH, bars: null, uncounted };
  const spent = Array.from({ length: days }, (_, i) => {
    const from = midnight(now, days - 1 - i);
    return { from, ...spentIn(stretches, from, Math.min(now, midnight(now, days - 2 - i))) };
  });
  const dearest = Math.max(...spent.map(({ running, idle }) => running + idle));
  const share = (/** @type {number} */ cost) => (dearest === 0 ? 0 : (100 * cost) / dearest); // The range can start before the first of the days.
  return {
    share: `${Math.round((100 * all.busy) / all.up)}%`,
    idle: dollars(all.idle),
    bars: spent.map(({ from, running, idle }) => {
      const sum = dollars(running + idle);
      return { running: share(running), idle: share(idle), sum, day: weekdayOf(from), tip: `${dayOf(from)} · ${sum}` };
    }),
    uncounted,
  };
}

/**
 * For how long machines were up between two moments, how much of that had a run, both in milliseconds, and what each part of it cost. A stretch counts for its part, with its run spread evenly over it.
 *
 * @param {{ from: string, to: string, price: number, busy: number }[]} stretches
 * @param {number} start
 * @param {number} end
 */
function spentIn(stretches, start, end) {
  const spent = { up: 0, busy: 0, running: 0, idle: 0 };
  for (const { from, to, price, busy } of stretches) {
    const [began, ended] = [Date.parse(from), Date.parse(to)];
    const up = Math.max(0, Math.min(end, ended) - Math.max(start, began));
    const withRun = (up * busy * 1000) / (ended - began);
    spent.up += up;
    spent.busy += withRun;
    spent.running += (withRun / HOUR) * price;
    spent.idle += ((up - withRun) / HOUR) * price;
  }
  return spent;
}

const dollars = (/** @type {number} */ amount) => `$${amount.toFixed(2)}`;

/**
 * The grid of when runs wait, from the lines as `scalingChart` takes them, or null when
 * none of them is of the `range` up to `now`. It has a row for each of the last 7 days,
 * today the last, also at 24 hours. At 30 days it has one for each day of the week, from
 * Monday, by the lines of that range. A row has a cell for each hour of the day, by the
 * local clock, so an hour that the clock has twice is one cell. A cell goes by the mean
 * of the runs that waited, and is null when it has no line. `opacity` is 0 when none
 * waited, and else goes from FAINTEST to 1 by the mean's share of the largest one.
 *
 * @param {{ time: string, waiting: number }[]} lines
 * @param {number} now
 * @param {Range} range
 * @returns {{ name: string, cells: ({ opacity: number, tip: string } | null)[] }[] | null}
 */
export function waitsGrid(lines, now, range) {
  const from = now - RANGES[range].length;
  const byWeekday = range === "30 days";
  const first = byWeekday ? from : midnight(now, 6);
  const names = Array.from({ length: 7 }, (_, i) => (byWeekday ? /** @type {string} */ (WEEKDAYS[(i + 1) % 7]) : dayOf(midnight(now, 6 - i))));
  const rows = names.map((name) => ({ name, sums: Array.from({ length: 24 }, () => ({ lines: 0, waiting: 0 })) }));
  let isEmpty = true;
  for (const { time, waiting } of lines) {
    const at = Date.parse(time);
    if (at > now) continue; // As when the clock was set back.
    if (at >= from) isEmpty = false;
    if (at < first) continue;
    const clock = new Date(at);
    const sum = rows[names.indexOf(byWeekday ? /** @type {string} */ (WEEKDAYS[clock.getDay()]) : dayOf(at))]?.sums[clock.getHours()];
    if (sum === undefined) continue;
    sum.lines++;
    sum.waiting += waiting;
  }
  if (isEmpty) return null;
  const largest = Math.max(...rows.flatMap(({ sums }) => sums.map((sum) => (sum.lines === 0 ? 0 : sum.waiting / sum.lines))));
  return rows.map(({ name, sums }) => ({
    name,
    cells: sums.map((sum, hour) => {
      if (sum.lines === 0) return null;
      const mean = sum.waiting / sum.lines;
      return {
        opacity: mean === 0 ? 0 : FAINTEST + ((1 - FAINTEST) * mean) / largest,
        tip: `${name} ${String(hour).padStart(2, "0")}:00 · ${mean.toFixed(1)} runs waiting on average`,
      };
    }),
  }));
}

/** How long the clock's hour has gone on. It is taken off and the minutes aren't set to 0, which would go to the first of an hour that the clock has twice. */
function intoHour(/** @type {number} */ now) {
  const clock = new Date(now);
  return clock.getMinutes() * 60_000 + clock.getSeconds() * 1000 + clock.getMilliseconds();
}

/**
 * When each of `count` bars starts that are all `length` long, which an hour is a whole number of.
 *
 * @param {number} now
 * @param {number} count
 * @param {number} length
 */
function evenStarts(now, count, length) {
  const last = now - (intoHour(now) % length);
  return Array.from({ length: count }, (_, i) => last - (count - 1 - i) * length);
}

/**
 * When each of `count` bars of 4 hours starts: at 00:00, 04:00 and so on by the clock, also where it changes, which makes a bar an hour longer or shorter.
 *
 * @param {number} now
 * @param {number} count
 */
function fourHourStarts(now, count) {
  const clock = new Date(now);
  const last = 4 * Math.floor(clock.getHours() / 4);
  return Array.from({ length: count }, (_, i) => new Date(clock.getFullYear(), clock.getMonth(), clock.getDate(), last - 4 * (count - 1 - i)).getTime());
}

/**
 * The start of the day that is `days` before today, by the local time.
 *
 * @param {number} now
 * @param {number} days
 */
function midnight(now, days) {
  const clock = new Date(now);
  return new Date(clock.getFullYear(), clock.getMonth(), clock.getDate() - days).getTime();
}

/**
 * Which bar that moment is in, or -1 when it is before the first.
 *
 * @param {number[]} starts
 * @param {number} at
 */
function barOf(starts, at) {
  let [low, high] = [0, starts.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (/** @type {number} */ (starts[middle]) <= at) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** How far the scale of these figures goes. */
const scaleOf = (/** @type {number[]} */ figures) => Math.max(LEAST, 2 * Math.ceil(Math.max(...figures) / 2));

/** Wed, by the local time. */
const weekdayOf = (/** @type {number} */ at) => /** @type {string} */ (WEEKDAYS[new Date(at).getDay()]);

/**
 * Wed 16, by the local time.
 *
 * @param {number} at
 */
function dayOf(at) {
  return `${weekdayOf(at)} ${new Date(at).getDate()}`;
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
