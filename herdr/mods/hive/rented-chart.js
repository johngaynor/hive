// What the chart in the Rented tab shows of the last 24 hours: a bar for each 15
// minutes, of the human's own machines and the rented ones, with what pointing at
// it says of them and of the runs, a line over the bars for the runs, and the
// scale of both. It imports nothing of Herdr's, so that the tests can run it.
// rented.ts reads the lines that the dispatcher keeps, and rented.js draws.
import { timeOf } from "./chart.js";

/** How long a bar is, in milliseconds. */
const PERIOD = 15 * 60_000;
const BARS = 96;
/** The scale has this many steps above 0. */
const STEPS = 4;

/**
 * The chart of the 24 hours up to `now`, from the lines as src/runner/load.ts
 * reads them, or null when none of them is of that time. The bars go by the
 * clock's quarter hours, and the last one is the quarter hour that goes on. Each
 * has the most of its own machines and the most of its rented ones, in percent of
 * the chart's height, and `tip`, which says these figures and the most runs in one
 * line, where each shard that a machine has is a run, as load.ts says. It is null
 * when it has no line.
 *
 * `line` is for the most runs at once in each quarter hour, running and waiting
 * together. It has a stretch of points for each row of bars with no null between
 * them, so one of a single point for a bar alone. A point is over the middle of its
 * bar's place, in percent of the chart's width from the left and of its height
 * from the top, as a path takes it.
 *
 * @param {{ time: string, own: number, rented: number, running: number, waiting: number }[]} lines
 * @param {number} now
 * @returns {{ bars: ({ own: number, rented: number, tip: string } | null)[], line: [x: number, y: number][][], scale: number[] } | null}
 */
export function machinesChart(lines, now) {
  const first = Math.floor(now / PERIOD) - BARS + 1;
  /** @type {({ own: number, rented: number, runs: number, waiting: number } | null)[]} */
  const most = Array.from({ length: BARS }, () => null);
  for (const { time, own, rented, running, waiting } of lines) {
    const i = Math.floor(Date.parse(time) / PERIOD) - first;
    if (i < 0 || i >= BARS) continue; // A line can be of later when the clock was set back.
    const before = most[i] ?? { own: 0, rented: 0, runs: 0, waiting: 0 };
    const runs = running + waiting;
    // Both figures of the runs are of one line, since the most that waited may be of a minute with fewer runs.
    const busier = runs > before.runs || (runs === before.runs && waiting > before.waiting) ? { runs, waiting } : { runs: before.runs, waiting: before.waiting };
    most[i] = { own: Math.max(before.own, own), rented: Math.max(before.rented, rented), ...busier };
  }
  if (most.every((each) => each === null)) return null;
  const highest = Math.max(...most.map((each) => (each === null ? 0 : Math.max(each.own + each.rented, each.runs))));
  const step = Math.max(1, Math.ceil(highest / STEPS));
  const share = (/** @type {number} */ count) => (100 * count) / (STEPS * step);
  /** @type {[x: number, y: number][][]} */
  const line = [];
  most.forEach((each, i) => {
    if (each === null) return;
    if (i === 0 || most[i - 1] === null) line.push([]);
    line.at(-1)?.push([(100 * (i + 0.5)) / BARS, 100 - share(each.runs)]);
  });
  return {
    bars: most.map((each, i) => (each === null ? null : { own: share(each.own), rented: share(each.rented), tip: tipOf((first + i) * PERIOD, each) })),
    line,
    scale: Array.from({ length: STEPS + 1 }, (_, i) => i * step),
  };
}

/**
 * 14:15 to 14:30 · 4 own machines · 6 rented · 9 runs, 3 of them waiting.
 *
 * @param {number} from
 * @param {{ own: number, rented: number, runs: number, waiting: number }} most
 */
function tipOf(from, { own, rented, runs, waiting }) {
  return [
    `${timeOf(from)} to ${timeOf(from + PERIOD)}`,
    `${own} own ${own === 1 ? "machine" : "machines"}`,
    `${rented} rented`,
    `${runs} ${runs === 1 ? "run" : "runs"}, ${waiting} of them waiting`,
  ].join(" · ");
}
