// What the Test balance tile of the layout hive-v3 shows in each of its views: the last
// 30 minutes, the last hour and the last 2 hours with a bar for each minute, and the
// last 8 hours with one for each 5 minutes. A bar goes up for the machines that were up,
// with the idle ones at the top, and down for the runs beyond the machines, with what
// pointing at it says. With them are the marks of the scale, the times below, and the
// figures over the chart. While runs wait, a bar can go up and down at once. It imports
// nothing of Herdr's, so that the tests can run it. balance.ts reads the lines that the
// dispatcher keeps, and balance.js draws.
import { timeOf } from "./chart.js";

const MINUTE = 60_000;
/**
 * The views, in the order of the tile's switch: what that calls each, its time in the
 * words that go after "the last", how long a bar is, in milliseconds, how many bars
 * there are, and how many of them from one of the times below the chart to the next.
 */
export const VIEWS = {
  "30m": { word: "30 m", span: "30 minutes", period: MINUTE, count: 30, apart: 10 },
  "1h": { word: "1 h", span: "hour", period: MINUTE, count: 60, apart: 15 },
  "2h": { word: "2 h", span: "2 hours", period: MINUTE, count: 120, apart: 30 },
  "8h": { word: "8 h", span: "8 hours", period: 5 * MINUTE, count: 96, apart: 24 },
};
/** The least that the scale goes to, above and below the middle. */
const LEAST = 4;

/**
 * The chart of the view's time up to `now`, from the lines as src/runner/load.ts
 * reads them, or null when none of them is of that time. The bars go by the clock,
 * and the last one is of the minute, or the 5 minutes, that go on. Each goes by its
 * last line, and is null when it has none. Its parts are in percent of the scale,
 * which is half of the chart's height. Up from the middle go, in this order, your own
 * machines with a run and idle, as `ownBusy` and `ownIdle`, and the rented ones with a
 * run and idle, as `rentedBusy` and `rentedIdle`, which together are all that were up.
 * `waiting` goes down from it. All are 0 only when no machine was up and no run waited.
 *
 * The lines don't say which machines were idle, so the rented ones count as the
 * first of them. That is mostly so where the rented ones are in a higher tier than
 * your own, and get only the runs that those have no room for. So your own are never
 * idle beside a rented one with a run, and the idle ones are together at the top.
 * With a run are all that don't count as idle, which can be more than had one, or
 * fewer: `balanceOf` has when.
 *
 * The scale is the same up and down. It goes to the most machines that were up in a
 * bar, or to the most runs beyond the machines when those are more, rounded up to an
 * even number, and to LEAST at least.
 *
 * `marks` are those of the scale, from the top down, and `times` go from the first bar's
 * on, as far apart as the view's `apart` has it, and end with now. `rented` is how many
 * rented machines the newest line has, `mean` the mean of all the lines of the view's
 * time, and `waited` for how many minutes runs waited in it, added up over the runs, as
 * each line counts for one minute. A run in shards is one there, and only while no
 * machine has any of its shards. `inShards` is how many percent of the runs on machines
 * were shards, over all the lines of the view's time that have `shards`, which older
 * ones lack. It is a whole number, or null when none of those lines has a run.
 *
 * @param {{ time: string, own: number, rented: number, running: number, shards?: number, waiting: number }[]} lines
 * @param {number} now
 * @param {keyof typeof VIEWS} view
 * @returns {{ bars: ({ ownBusy: number, ownIdle: number, rentedBusy: number, rentedIdle: number, waiting: number, tip: string } | null)[], marks: string[], times: string[], rented: number, mean: string, waited: number, inShards: number | null } | null}
 */
export function balanceChart(lines, now, view) {
  const { period, count, apart } = VIEWS[view];
  const first = Math.floor(now / period) - count + 1;
  // A line can be of later than now when the clock was set back, and then the list isn't in order either.
  const its = lines.map((line) => ({ ...line, at: Date.parse(line.time) }))
    .filter(({ at }) => at >= first * period && at <= now)
    .sort((a, b) => a.at - b.at);
  const newest = its.at(-1);
  if (newest === undefined) return null;
  /** @type {(typeof newest | null)[]} */
  const last = Array.from({ length: count }, () => null);
  for (const line of its) last[Math.floor(line.at / period) - first] = line;
  const largest = Math.max(...last.map((line) => (line === null ? 0 : Math.max(line.own + line.rented, -balanceOf(line)))));
  const scale = Math.max(LEAST, 2 * Math.ceil(largest / 2));
  const share = (/** @type {number} */ many) => (100 * many) / scale;
  /** @param {(line: typeof newest) => number} figure */
  const sum = (figure) => its.reduce((total, line) => total + figure(line), 0);
  /** The runs of the lines that say how many of them were shards. */
  const runs = sum(({ running, shards }) => (shards === undefined ? 0 : running));
  return {
    bars: last.map((line, i) => {
      if (line === null) return null;
      const idle = Math.max(0, balanceOf(line));
      const rentedIdle = Math.min(line.rented, idle);
      const ownIdle = idle - rentedIdle;
      return {
        ownBusy: share(line.own - ownIdle),
        ownIdle: share(ownIdle),
        rentedBusy: share(line.rented - rentedIdle),
        rentedIdle: share(rentedIdle),
        waiting: share(Math.max(0, -balanceOf(line))),
        tip: tipOf((first + i) * period, line),
      };
    }),
    marks: [`+${scale}`, `+${scale / 2}`, "0", `−${scale / 2}`, `−${scale}`],
    times: Array.from({ length: count / apart + 1 }, (_, i) => (i * apart === count ? "now" : timeOf((first + i * apart) * period))),
    rented: newest.rented,
    mean: (sum(({ rented }) => rented) / its.length).toFixed(1),
    waited: sum(({ waiting }) => waiting),
    inShards: runs === 0 ? null : Math.round((100 * sum(({ shards = 0 }) => shards)) / runs),
  };
}

/**
 * How many machines the line has beyond its runs, or below zero, how many runs beyond
 * its machines. The tile calls the first idle and the second waiting, which isn't
 * always so, since the line doesn't say which machines can take a run. One that is
 * held or can't run the tests, or a rented one that is switched off, is in it and gets
 * no run, so it counts as idle, or makes up for a run that waits, and then counts as
 * one with a run. And a run can be on a machine that isn't in it, as when one of your
 * own is switched off meanwhile, or when the dispatcher has started again and hasn't
 * heard from the machine yet. That run then makes an idle machine count as one with a
 * run, or counts as one that waits when none is idle.
 *
 * @param {{ own: number, rented: number, running: number, waiting: number }} line
 */
const balanceOf = ({ own, rented, running, waiting }) => own + rented - running - waiting;

/**
 * 06:05 · 1 running, 0 in the queue · 3 machines up (0 rented) · 2 idle.
 *
 * @param {number} from
 * @param {{ own: number, rented: number, running: number, waiting: number }} line
 */
function tipOf(from, line) {
  const { own, rented, running, waiting } = line;
  const up = own + rented;
  const balance = balanceOf(line);
  return [
    timeOf(from),
    `${running} running, ${waiting} in the queue`,
    `${up} ${up === 1 ? "machine" : "machines"} up (${rented} rented)`,
    ...(balance === 0 ? [] : [balance > 0 ? `${balance} idle` : `${-balance} waiting`]),
  ].join(" · ");
}
