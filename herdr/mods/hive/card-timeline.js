// The rows of the table in the tile Card timeline of the layout hive-v3, the five figures
// over it and the places of what is in its chart: what a card did, step by step, by the
// lines that the log has of its newest run. It imports nothing of Herdr's, so that the
// tests can run it. card-timeline-log.ts reads the lines, and card-timeline-tile.js draws
// the three.
import { timeOf } from "./chart.js";
import { upFor } from "./readings.js";
import { DASH } from "./scaling-chart.js";

const MINUTE = 60_000;
/** The height of the words of now over the lanes, and of a lane, which is lower when there are more than fit in `all`, down to `least`. */
const TOP = 12;
const LANE = { high: 20, all: 120, least: 12 };
/** The least that a bar is wide, and from which width on a step's has its time in it. */
const LEAST_BAR = 2;
const TIMED = 36;
/** The most gaps between the times below the chart, and the least width of one, in which a time fits. */
const GAPS = 8;
const LEAST_GAP = 40;
/** About how wide a character of the words in a wait is, and the room beside them. Nothing here can measure text. */
const CHARACTER = 5.8;
const BESIDE = 10;

/**
 * @typedef {{ time: string, step: string, event: string, seconds?: number, cost?: number, next?: string, why?: string, sentBack?: true }} Line
 * @typedef {{ at: string, step: string, took: string, cost: string, ended: string, then: string }} Row
 * @typedef {{ inAll: string, waited: string, sentBack: string, cost: string, onNow: string }} Figures
 * @typedef {{ line: Line, isWait: boolean, end: Line | null, runs: boolean }} Stretch
 * @typedef {{ lane: number, left: number, width: number, words: string }} Bar
 */

/**
 * What the lines tell of, in their order: each time that a step started, with the line of
 * its `end`, and each wait after a step asked something, whose `end` is the next start.
 * `lines` are in the log's order. A step that was stopped has no line for its end, so one
 * without that `runs` only when it is the last that started and a hive ran the card, whose
 * process is `pid`, when the lines were read. The tests of a step have a / in theirs, and
 * are left out.
 * @param {{ pid: number | null }} read
 * @param {Line[]} lines
 * @returns {Stretch[]}
 */
function stretchesOf({ pid }, lines) {
  const steps = stepLines(lines);
  return steps.flatMap((line, i) => {
    if (isStart(line)) {
      const next = steps[i + 1];
      const end = next !== undefined && !isStart(next) && next.step === line.step ? next : null;
      return [{ line, isWait: false, end, runs: next === undefined && pid !== null }];
    }
    if (line.event !== "needs-human") return [];
    return [{ line, isWait: true, end: steps.slice(i + 1).find(isStart) ?? null, runs: false }];
  });
}

/**
 * The lines without those on the tests of a step, which have a / in theirs.
 * @param {Line[]} lines
 */
const stepLines = (lines) => lines.filter(({ step }) => !step.includes("/"));

const isStart = (/** @type {Line} */ { event }) => event === "started";

/**
 * The rows, the newest first: one for each time that a step started, and one for each
 * wait after a step asked something, up to the next start or to `now`. A step that was
 * stopped, as stretchesOf tells it, has no time.
 * @param {{ pid: number | null }} read
 * @param {Line[]} lines
 * @param {number} now
 * @returns {Row[]}
 */
export function rowsOf(read, lines, now) {
  return stretchesOf(read, lines).map(({ line, isWait, end, runs }) => {
    const at = timeOf(Date.parse(line.time));
    if (isWait) return { at, step: DASH, took: upFor(waitOf(line, end, now)), cost: DASH, ended: "waited for you", then: "" };
    if (end !== null) return { at, step: line.step, ...endOf(end) };
    return { at, step: line.step, took: runs ? upFor(between(line, now)) : DASH, cost: DASH, ended: runs ? "running" : "stopped", then: "" };
  }).reverse();
}

/**
 * The figures of the card's run up to `now`, or null when it has no line: how long it is
 * since the first line, how long it waited for you in all its waits, those of the rows, how
 * often it was sent back, what it cost, and the model and the step that the card is on, or
 * only the step without a model. A cost that isn't known is a dash, and so is the step of a
 * card that is on none of its `steps`, as when it is past them all or cards.ts gives none.
 * @param {{ model: string, cost: number | null, steps: string[], at: number }} card
 * @param {Line[]} lines
 * @param {number} now
 * @returns {Figures | null}
 */
export function figuresOf({ model, cost, steps, at }, lines, now) {
  const first = lines[0];
  if (first === undefined) return null;
  const waits = stretchesOf({ pid: null }, lines).filter(({ isWait }) => isWait); // A wait is the same whether or not a hive runs the card.
  const step = steps[at];
  return {
    inAll: upFor(between(first, now)),
    waited: upFor(waits.reduce((sum, { line, end }) => sum + waitOf(line, end, now), 0)),
    sentBack: String(lines.filter(({ sentBack }) => sentBack).length),
    cost: dollars(cost),
    onNow: step === undefined ? DASH : model ? `${model} · ${step}` : step,
  };
}

/**
 * What is in the chart, which is `width` wide and goes from the first line at its left to
 * `now` at its right, or null when no step started in the lines, or there is no room or no
 * known width. All places are in pixels. `height` is without the times below.
 *
 * - `lanes` has one for each of the card's `steps`, and then for each other step in the lines. One `isReached` when the lines have its step.
 * - `bars` are the steps, each in the lane with that number, with its time as `words` when it is wide enough. The one that `runs` goes to now.
 * - `waits` are the times that the card waited for the human, in the lane of the step that asked, with those words that fit.
 * - `stops` are where the steps began that were stopped. Nobody knows when those ended, so they have no bar.
 * - `joins` are the lines from the end of each bar or wait to the start of the next, through their `points`. One `isBack` where the card was sent back.
 * - `marks` are the times below, evenly apart. The last is now, and its words end at its `left`. Any other has its middle there.
 *
 * A line can be of later than now, or of before the first one, when the clock was set back.
 * It then counts as one of now, or of the first.
 * @param {{ pid: number | null }} read
 * @param {string[]} steps
 * @param {Line[]} lines
 * @param {number} now
 * @param {number} width
 */
export function chartOf(read, steps, lines, now, width) {
  const stretches = stretchesOf(read, lines);
  if (stretches.length === 0 || !Number.isFinite(width) || width < LEAST_GAP) return null;
  const start = Math.min(Date.parse(lines[0].time), now);
  const span = now - start;
  const x = (/** @type {number} */ time) => (span === 0 ? width : (Math.min(Math.max(time - start, 0), span) * width) / span);

  const reached = new Set(stepLines(lines).map(({ step }) => step));
  const names = [...new Set([...steps, ...reached])];
  const high = Math.max(LANE.least, Math.min(LANE.high, LANE.all / names.length));
  const lanes = names.map((step, i) => ({ step, isReached: reached.has(step), top: TOP + i * high, high }));

  /** @type {(Bar & { runs: boolean })[]} */
  const bars = [];
  /** @type {Bar[]} */
  const waits = [];
  /** @type {{ lane: number, left: number }[]} */
  const stops = [];
  /** @type {{ points: number[][], isBack: boolean }[]} */
  const joins = [];
  /** @type {(Bar & { isBack: boolean }) | null} */
  let last = null;
  for (const { line, isWait, end, runs } of stretches) {
    const lane = names.indexOf(line.step);
    const left = Math.min(x(Date.parse(line.time)), width - LEAST_BAR);
    if (!isWait && end === null && !runs) {
      stops.push({ lane, left });
      continue;
    }
    const wide = Math.max(LEAST_BAR, x(end === null ? now : Date.parse(end.time)) - left);
    const bar = { lane, left, width: wide, words: isWait ? wordsOfWait(upFor(waitOf(line, end, now)), wide) : wide < TIMED ? "" : wordsOfStep(line, end, now) };
    if (isWait) waits.push(bar);
    else bars.push({ ...bar, runs });
    if (last !== null) {
      const points = pathOf(last, bar, (i) => lanes[i].top + high / 2);
      if (points.length > 1) joins.push({ points, isBack: last.isBack });
    }
    last = { ...bar, isBack: !isWait && end?.sentBack === true };
  }

  const gaps = Math.min(GAPS, Math.floor(span / MINUTE), Math.floor(width / LEAST_GAP));
  const marks = Array.from({ length: gaps + 1 }, (_, i) => (i === gaps ? { left: width, words: timeOf(now) } : { left: (width * i) / gaps, words: timeOf(start + (span * i) / gaps) }));
  return { width, height: TOP + names.length * high, lanes, bars, waits, stops, joins, marks, now: timeOf(now) };
}

/**
 * From the end of `from` down or up to the lane of `to`, and along that to its start. It has
 * one point alone when they touch in one lane.
 * @param {Bar} from
 * @param {Bar} to
 * @param {(lane: number) => number} middle
 */
function pathOf(from, to, middle) {
  const end = from.left + from.width;
  const points = [[end, middle(from.lane)]];
  if (to.lane !== from.lane) points.push([end, middle(to.lane)]);
  if (to.left > end) points.push([to.left, middle(to.lane)]);
  return points;
}

/**
 * How long a step took, as its row says it, or nothing when the log doesn't, or how long it has run.
 * @param {Line} line
 * @param {Line | null} end
 * @param {number} now
 */
function wordsOfStep(line, end, now) {
  if (end === null) return `${upFor(between(line, now))} · now`;
  const { took } = endOf(end);
  return took === DASH ? "" : took;
}

/**
 * All the words of a wait of that time, or only the time, or nothing, by what fits in a bar this wide.
 * @param {string} time
 * @param {number} width
 */
const wordsOfWait = (time, width) => [`waits for you · ${time}`, time].find((words) => words.length * CHARACTER + BESIDE <= width) ?? "";

const dollars = (/** @type {unknown} */ cost) => (typeof cost === "number" ? `$${cost.toFixed(2)}` : DASH);

/**
 * What a row says of the line that ended its step.
 * @param {Line} line
 */
function endOf({ event, seconds, cost, next, why, sentBack }) {
  const words = event === "needs-human" ? "asked you" : sentBack ? "sent back" : event;
  return {
    took: typeof seconds === "number" ? upFor(seconds) : DASH,
    cost: dollars(cost),
    ended: words,
    then: event === "done" && next ? `to ${next}` : event === "crashed" ? why ?? "" : "",
  };
}

/**
 * How many seconds the wait after the line was, up to the start that ended it or to `now`.
 * @param {Line} line
 * @param {Line | null} end
 * @param {number} now
 */
const waitOf = (line, end, now) => between(line, end === null ? now : Date.parse(end.time));

/**
 * How many seconds it is from the line to `end`, which can be before it when the clock was set back.
 * @param {Line} line
 * @param {number} end
 */
const between = ({ time }, end) => Math.max(0, end - Date.parse(time)) / 1000;
