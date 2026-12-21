// What the Machines section shows, worked out from how the machines stand and
// the readings of each: the cells, their colours, tooltips and heading, and how
// high the section is. It imports nothing of Herdr's, so that the tests can
// run it. machines.js draws what this gives.

/** The name of this computer's row, as tests.ts has it, while the user has given it none. */
export const HERE = "this Mac";
/** How many readings are kept of each machine, which is more than a cell has room for at its widest. */
export const KEPT = 80;
/** From how much in use a figure or a bar is in each colour, in percent. */
const WARNING = 75;
const CRITICAL = 90;

/** What the section is made of, in pixels. The layout has its height for one row of cells at the sidebar's width of 320. */
export const SIDE = 16;
export const GAP = 6;
export const HEAD = 24;
export const PAD = 8;
/** How high a machine is in the narrow form. */
export const NARROW_ROW = 28;

/** How high a figure is, as a word for its colour: `off` is a machine with no reading to show. */
export function levelOf(percent) {
  return percent >= CRITICAL ? "critical" : percent >= WARNING ? "warning" : "normal";
}

/** How a memory reading is. A Mac says it itself, by the pressure on its memory. Another machine has only how much is in use. */
export function memoryLevel({ memory, pressure }) {
  return pressure ?? levelOf(memory);
}

/** Without the account that you@mini.local starts with. */
export const short = (name) => name.split("@").at(-1);

/** How long ago, such as 30s, 4m, 2h or 3d, and nothing when no one knows since when. */
export function age(since, now = Date.now()) {
  if (since === null || since === undefined) return "";
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return seconds < 86_400 ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(seconds / 86_400)}d`;
}

/**
 * What is kept of the readings of the other machines, given what was kept
 * before and what `macs` now say. A machine that gave none keeps its chart, and
 * has no reading now. One that is no longer there is gone.
 */
export function keepReadings(before, macs) {
  return Object.fromEntries(macs.map(({ name, reading = null }) => {
    const history = before[name]?.history ?? [];
    return [name, { history: reading === null ? history : [...history, reading].slice(-KEPT), now: reading }];
  }));
}

/**
 * A cell for each machine, this one first. `rows` are the machines as the Tests
 * section has them, and none says that how they stand isn't known, so there is
 * this one, by the `name` it was given, if any. `gauges` have the readings of each, by name: the history, and the
 * reading now, which is null when it couldn't be read. `agents` is how many
 * cards work on this computer, and `problem` why it couldn't be read.
 *
 * @typedef {{ name: string, unreachable: boolean, light: string, cpu: string, cpuLevel: string, bars: { percent: number, level: string }[], memory: string, memoryShare: number, memoryLevel: string, tip: string }} Cell
 * @param {any[]} rows
 * @param {Record<string, any>} gauges
 * @param {number} [agents]
 * @param {string | null} [problem]
 * @param {number} [now]
 * @param {string | null} [name]
 * @returns {Cell[]}
 */
export function cellsOf(rows, gauges, agents = 0, problem = null, now = Date.now(), name = null) {
  const named = rows.length === 0 ? [{ name: name ?? HERE, state: "idle", text: "idle", since: null }] : rows;
  return named.map((row, i) => cellOf(row, gauges[row.name], i === 0 ? agents : 0, i === 0 ? problem : null, now));
}

function cellOf(row, gauge, agents, problem, now) {
  const history = gauge?.history ?? [];
  const unreachable = row.state === "unreachable";
  const reading = unreachable ? null : (gauge?.now ?? null);
  // What it last gave is still its memory, dimmed, while it can't be reached.
  const memory = unreachable ? (history.at(-1) ?? null) : reading;
  const lit = row.state === "busy" || agents > 0;
  const percent = (value) => (value === null ? "–" : `${Math.round(value)}%`);
  return {
    name: short(row.name),
    unreachable,
    light: unreachable ? "unreachable" : lit ? "busy" : "idle",
    cpu: percent(reading === null ? null : reading.cpu),
    cpuLevel: reading === null ? "off" : levelOf(reading.cpu),
    bars: history.map(({ cpu }) => ({ percent: cpu, level: unreachable ? "off" : levelOf(cpu) })),
    memory: percent(memory === null ? null : memory.memory),
    memoryShare: memory === null ? 0 : memory.memory,
    memoryLevel: unreachable || memory === null ? "off" : memoryLevel(memory),
    tip: [tipOf(row, agents, now), problem].filter((part) => part !== null).join(". "),
  };
}

/** What the machine does: the card whose tests it runs and for how long, or that it is idle, or switched off for test runs, or that agents work on it, or that it can't be reached, with why. */
function tipOf(row, agents, now) {
  const since = age(row.since, now);
  const and = (what) => (since === "" ? what : `${what} · ${since}`);
  if (row.state === "unreachable") return `${and("unreachable")}. ${row.more}`;
  if (row.state === "busy") return and(row.id ?? row.text);
  if (agents > 0) return `${agents} ${agents === 1 ? "agent" : "agents"}`;
  return and(row.state === "off" ? "off" : "idle");
}

/** What is at the right of the heading: how many machines can't be reached, and nothing when all answer. */
export function headingOf(cells) {
  const down = cells.filter(({ unreachable }) => unreachable).length;
  return down === 0 ? "" : `${down} unreachable`;
}

/** How wide a cell is, and how high, as the sidebar is `width` wide: half of what its sides and the gap between the two leave. */
export function cellSide(width) {
  return Math.floor((width - 2 * SIDE - GAP) / 2);
}

/** How many cells the wide grid shows at a time: two rows of two. */
export const PAGE = 4;

/**
 * The cells of the wide grid's `page`, counted from 0, with that page and how
 * many there are. A page that is no longer there, as machines went away, is the last.
 *
 * @param {Cell[]} cells
 * @param {number} page
 * @returns {{ cells: Cell[], page: number, pages: number }}
 */
export function pageOf(cells, page) {
  const pages = Math.max(1, Math.ceil(cells.length / PAGE));
  const shown = Math.min(Math.max(0, page), pages - 1);
  return { cells: cells.slice(shown * PAGE, (shown + 1) * PAGE), page: shown, pages };
}

/** How high the section is for `count` cells, which follows how many rows they make: no more than two in the wide grid, which has pages of four, so that it is as high on each. Null while the width isn't known. */
export function heightOf(count, width, narrow) {
  if (!Number.isFinite(width)) return null;
  if (narrow) return 2 * PAD + count * NARROW_ROW;
  const rows = Math.min(Math.ceil(count / 2), PAGE / 2);
  return 1 + HEAD + 2 * PAD + rows * cellSide(width) + (rows - 1) * GAP; // 1 for the line above it.
}
