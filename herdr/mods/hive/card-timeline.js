// The rows of the table in the tile Card timeline of the layout hive-v3: what a card did,
// step by step, by the lines that the log has of its newest run, and the five figures over
// the table that sum that run up. It imports nothing of Herdr's, so that the tests can run
// it. card-timeline-log.ts reads the lines, and card-timeline-tile.js draws the two.
import { timeOf } from "./chart.js";
import { upFor } from "./readings.js";
import { DASH } from "./scaling-chart.js";

/**
 * @typedef {{ time: string, step: string, event: string, seconds?: number, cost?: number, next?: string, why?: string, sentBack?: true }} Line
 * @typedef {{ at: string, step: string, took: string, cost: string, ended: string, then: string }} Row
 * @typedef {{ inAll: string, waited: string, sentBack: string, cost: string, onNow: string }} Figures
 */

/**
 * The rows, the newest first: one for each time that a step started, and one for each
 * wait after a step asked something, up to the next start or to `now`. `lines` are in the
 * log's order. A step that was stopped has no line for its end, so one without that runs
 * only when it is the last that started and a hive ran the card, whose process is `pid`,
 * when the lines were read. The tests of a step have a / in theirs, and get no row.
 * @param {{ pid: number | null }} read
 * @param {Line[]} lines
 * @param {number} now
 * @returns {Row[]}
 */
export function rowsOf({ pid }, lines, now) {
  const steps = stepLines(lines);
  const rows = steps.flatMap((line, i) => {
    const at = timeOf(Date.parse(line.time));
    if (isStart(line)) {
      const next = steps[i + 1];
      if (next !== undefined && !isStart(next) && next.step === line.step) return [{ at, step: line.step, ...endOf(next) }];
      const runs = next === undefined && pid !== null;
      return [{ at, step: line.step, took: runs ? upFor(between(line, now)) : DASH, cost: DASH, ended: runs ? "running" : "stopped", then: "" }];
    }
    if (line.event !== "needs-human") return [];
    return [{ at, step: DASH, took: upFor(waitAt(steps, i, now)), cost: DASH, ended: "waited for you", then: "" }];
  });
  return rows.reverse();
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
  const waits = stepLines(lines).map((line, i, all) => (line.event === "needs-human" ? waitAt(all, i, now) : 0));
  const step = steps[at];
  return {
    inAll: upFor(between(first, now)),
    waited: upFor(waits.reduce((sum, wait) => sum + wait, 0)),
    sentBack: String(lines.filter(({ sentBack }) => sentBack).length),
    cost: dollars(cost),
    onNow: step === undefined ? DASH : model ? `${model} · ${step}` : step,
  };
}

/**
 * The lines without those on the tests of a step, which have a / in theirs.
 * @param {Line[]} lines
 */
const stepLines = (lines) => lines.filter(({ step }) => !step.includes("/"));

const isStart = (/** @type {Line} */ { event }) => event === "started";

/**
 * How many seconds the question at `i` of `steps` waited, up to the next start or to `now`.
 * @param {Line[]} steps
 * @param {number} i
 * @param {number} now
 */
function waitAt(steps, i, now) {
  const next = steps.slice(i + 1).find(isStart);
  return between(/** @type {Line} */ (steps[i]), next === undefined ? now : Date.parse(next.time));
}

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
 * How many seconds it is from the line to `end`, which can be before it when the clock was set back.
 * @param {Line} line
 * @param {number} end
 */
const between = ({ time }, end) => Math.max(0, end - Date.parse(time)) / 1000;
