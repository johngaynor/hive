// What a chart in the Tests view shows of when each machine ran tests: its bars
// with what pointing at one says, its scale, the times or days below it, and
// since when runs are counted. It imports nothing of Herdr's, so that the tests
// can run it. runs.ts reads the runs, runs.js draws.
import { dayOf } from "./used.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** The scale has this many steps above 0. Below a chart that doesn't go by days, as many periods are named. */
const STEPS = 4;
/** What a step of the scale can be, in minutes. Above the last it is whole hours. */
const SIZES = [5, 10, 15, 20, 30, 45, 60, 90, 120];
/** About how wide a letter of the note is, in pixels. */
const LETTER = 6;

/**
 * The chart of the `hours` up to `now`, in so many `bars`. `ran` and `since` are
 * as runs.ts prints them, `machines` as machinesOf in used.js gives them, and
 * `width` is how wide the bars are together, in pixels. Runs that ended before
 * the chart starts are left out, and those that went on at once on one machine
 * add up. A bar's parts are from the bottom up, and the note's share is how much
 * of the width is empty before the first run, in percent.
 *
 * With `byDay`, for `hours` that are whole days, each day is named below the
 * chart, and a bar says which day it starts on. A day is 24 hours and each bar is
 * as long as the others, also when the clocks change.
 *
 * @param {{ on: string | null, ended: string, seconds: number }[]} ran
 * @param {{ on: string | null, name: string, color: string }[]} machines
 * @param {{ since: string | null, now: number, hours: number, bars: number, width: number, byDay?: boolean }} about
 * @returns {{ bars: { parts: { on: string | null, color: string, percent: number }[], tip: string | null }[], scale: number[], labels: { ago: string, at: string }[], note: { text: string, share: number } | null }}
 */
export function chartOf(ran, machines, { since, now, hours, bars, width, byDay = false }) {
  const start = now - hours * HOUR;
  const size = (hours * HOUR) / bars;
  const periods = byDay ? hours / 24 : STEPS;
  const runs = ran.map(({ on, ended, seconds }) => ({ on, from: Date.parse(ended) - seconds * 1000, to: Date.parse(ended) }));
  // How long each machine ran tests in each bar. It goes over the runs once, since a busy day has many and this is worked out at each draw.
  const times = Array.from({ length: bars }, () => new Map());
  for (const { on, from, to } of runs) {
    for (let i = Math.max(0, Math.floor((from - start) / size)); i < bars && start + i * size < to; i++) {
      const time = Math.min(to, start + (i + 1) * size) - Math.max(from, start + i * size);
      times[i].set(on, (times[i].get(on) ?? 0) + time);
    }
  }
  const slots = times.map((its, i) => {
    const parts = machines.map(({ on, name, color }) => ({ on, name, color, time: its.get(on) ?? 0 })).filter(({ time }) => time >= 500); // Less would say 0s.
    return { from: start + i * size, to: start + (i + 1) * size, parts, total: parts.reduce((sum, { time }) => sum + time, 0) };
  });
  const step = stepFor(Math.max(...slots.map(({ total }) => total)) / MINUTE);
  return {
    bars: slots.map(({ from, to, parts, total }, i) => ({
      parts: parts.map(({ on, color, time }) => ({ on, color, percent: (100 * time) / (STEPS * step * MINUTE) })),
      tip: parts.length === 0 ? null : [`${byDay ? `${weekdayOf(from)} ` : ""}${timeOf(from)} to ${i === bars - 1 ? "now" : timeOf(to)}`, lasted(total), ...parts.map(({ name, time }) => `${name} ${lasted(time)}`)].join(" · "),
    })),
    scale: Array.from({ length: STEPS + 1 }, (_, i) => i * step),
    labels: Array.from({ length: periods + 1 }, (_, i) => {
      const ago = hours - (i * hours) / periods;
      const at = now - ago * HOUR;
      return { ago: ago === 0 ? "now" : byDay ? `${ago / 24}d ago` : `${ago}h ago`, at: byDay ? weekdayOf(at) : timeOf(at) };
    }),
    note: noteOf(since, Math.floor((Math.min(...runs.map(({ from }) => from)) - start) / size) / bars, start, width),
  };
}

/** What the empty part says, when the first run ever counted is in the chart and there is room. `empty` is the share of the chart before the first run in it. */
function noteOf(since, empty, start, width) {
  if (since === null || Date.parse(since) <= start) return null;
  const text = `nothing counted before ${dayOf(new Date(since))}`;
  return empty > 0 && empty * width >= text.length * LETTER ? { text, share: 100 * empty } : null;
}

function stepFor(minutes) {
  return SIZES.find((size) => STEPS * size >= minutes) ?? 60 * Math.ceil(minutes / (STEPS * 60));
}

/**
 * 09:07, by the local time.
 *
 * @param {number} at
 */
export function timeOf(at) {
  const date = new Date(at);
  return [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
}

/** Thu. */
const weekdayOf = (at) => WEEKDAYS[new Date(at).getDay()];

/** 45s, 37m or 1h 8m. */
function lasted(time) {
  const seconds = Math.round(time / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
