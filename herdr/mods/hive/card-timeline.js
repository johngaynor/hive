// The rows of the table in the tile Card timeline of the layout hive-v3: what a card did,
// step by step, by the lines that the log has of its newest run. It imports nothing of
// Herdr's, so that the tests can run it. card-timeline-log.ts reads the lines, and
// card-timeline-tile.js draws the rows.
import { timeOf } from "./chart.js";
import { upFor } from "./readings.js";
import { DASH } from "./scaling-chart.js";

/**
 * @typedef {{ time: string, step: string, event: string, seconds?: number, cost?: number, next?: string, why?: string, sentBack?: true }} Line
 * @typedef {{ at: string, step: string, took: string, cost: string, ended: string, then: string }} Row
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
  const steps = lines.filter(({ step }) => !step.includes("/"));
  const isStart = (/** @type {Line} */ { event }) => event === "started";
  const rows = steps.flatMap((line, i) => {
    const at = timeOf(Date.parse(line.time));
    if (isStart(line)) {
      const next = steps[i + 1];
      if (next !== undefined && !isStart(next) && next.step === line.step) return [{ at, step: line.step, ...endOf(next) }];
      const runs = next === undefined && pid !== null;
      return [{ at, step: line.step, took: runs ? between(line, now) : DASH, cost: DASH, ended: runs ? "running" : "stopped", then: "" }];
    }
    if (line.event !== "needs-human") return [];
    const next = steps.slice(i + 1).find(isStart);
    return [{ at, step: DASH, took: between(line, next === undefined ? now : Date.parse(next.time)), cost: DASH, ended: "waited for you", then: "" }];
  });
  return rows.reverse();
}

/**
 * What a row says of the line that ended its step.
 * @param {Line} line
 */
function endOf({ event, seconds, cost, next, why, sentBack }) {
  const words = event === "needs-human" ? "asked you" : sentBack ? "sent back" : event;
  return {
    took: typeof seconds === "number" ? upFor(seconds) : DASH,
    cost: typeof cost === "number" ? `$${cost.toFixed(2)}` : DASH,
    ended: words,
    then: event === "done" && next ? `to ${next}` : event === "crashed" ? why ?? "" : "",
  };
}

/**
 * How long it is from the line to `end`, which can be before it when the clock was set back.
 * @param {Line} line
 * @param {number} end
 */
const between = ({ time }, end) => upFor(Math.max(0, end - Date.parse(time)) / 1000);
