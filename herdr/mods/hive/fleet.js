// What the tile Fleet of the layout hive-v3 shows, worked out from how the machines
// stand and how busy they are: the figures of its head row, how many machines each
// filter keeps, and a row for each machine that the picked one keeps, in a section for
// the user's own and one for the rented ones. It imports nothing of Herdr's, so that
// the tests can run it. fleet-tile.js draws what this gives.
import { age, short, shortName } from "./cells.js";
import { levelOf, upFor } from "./readings.js";

/** What stands where there is nothing to say. */
const NONE = "–";
/** The word for each state of a machine. */
const WORDS = { busy: "Running", idle: "Idle", unreachable: "Lost", off: "Off" };

/** The filters of the list, by key: the word for each, and which rows of tests.js it keeps. One whose state is `off`, which is switched off and has no run, is only in All and in Yours or Rented. */
export const FILTERS = {
  all: { word: "All", keeps: () => true },
  running: { word: "Running", keeps: ({ state }) => state === "busy" },
  idle: { word: "Idle", keeps: ({ state }) => state === "idle" },
  trouble: { word: "In trouble", keeps: ({ state }) => state === "unreachable" },
  yours: { word: "Yours", keeps: ({ rented }) => rented === undefined },
  rented: { word: "Rented", keeps: ({ rented }) => rented !== undefined },
};

/** An amount in dollars, to the cent. */
export const dollars = (amount) => `$${amount.toFixed(2)}`;

/** A price for an hour, to the cent, or in full when it has more places than that, such as $0.357. */
const priceOf = (price) => ((String(price).split(".")[1] ?? "").length > 2 ? `$${price}` : dollars(price));

/**
 * The figures and the sections, from `rows` as tests.js shares the machines, this
 * computer first. `own` is the name that the user gave it, or null. A machine
 * is rented when its row has `rented`. In `counts`, one whose state is `off` is among
 * `machines`, and `rented` when it is one, but not `running`, `idle` or `trouble`.
 * `filters` has how many machines each of FILTERS keeps. The sections have only the
 * rows that `filter`, a key of FILTERS, keeps, and one with none isn't there.
 *
 * `readings` has how busy each machine is now, as fleet-reads.js reads it: this
 * computer as `here`, and the `others` by name, each null when it gave none.
 *
 * @typedef {{ cpu: number, memory: number }} Reading
 * @typedef {{ text: string, share: number, level: string }} Load
 * @typedef {{ name: string, full: string, state: string, word: string, cpu: Load, memory: Load, runs: string, shard: string, tip: string, up: string, price: string, canGiveBack: boolean }} FleetRow
 * @param {any[]} rows
 * @param {string | null} own
 * @param {number} now
 * @param {string} filter
 * @param {{ here: Reading | null, others: Record<string, Reading | null> }} [readings]
 * @returns {{ counts: { machines: number, running: number, idle: number, trouble: number, rented: number, hour: string }, filters: Record<string, number>, sections: { key: string, title: string, note: string, rows: FleetRow[] }[] }}
 */
export function fleetOf(rows, own, now, filter = "all", readings = { here: null, others: {} }) {
  const filters = Object.fromEntries(Object.entries(FILTERS).map(([key, { keeps }]) => [key, rows.filter(keeps).length]));
  // Another machine that is lost can't be read, so what it gave before that is old. This computer is read also while it can't run the tests.
  const readingOf = (row, i) => (i === 0 ? readings.here : row.state === "unreachable" ? null : (readings.others[row.name] ?? null));
  // Named and given its reading before any is left out, since this computer is known by being the first.
  const named = rows.map((row, i) => ({ row, name: i === 0 ? (own ?? "Mac") : shortName(row.name, own), reading: readingOf(row, i) })).filter(({ row }) => FILTERS[filter].keeps(row));
  const yours = named.filter(({ row }) => FILTERS.yours.keeps(row));
  const rented = named.filter(({ row }) => FILTERS.rented.keeps(row)).sort((a, b) => short(a.row.name).localeCompare(short(b.row.name), "en", { numeric: true }));
  const section = (key, title, note, its) => (its.length === 0 ? [] : [{ key, title: `${title} · ${its.length}`, note, rows: its.map(({ row, name, reading }) => rowOf(row, name, reading, now)) }]);
  return {
    counts: {
      machines: filters.all, running: filters.running, idle: filters.idle, trouble: filters.trouble,
      rented: filters.rented, hour: dollars(rows.reduce((sum, { rented }) => sum + (rented?.price ?? 0), 0)),
    },
    filters,
    sections: [...section("yours", "Yours", "no cost", yours), ...section("rented", "Rented", "", rented)],
  };
}

/** How much is in use, in percent, as it shows and as a share of a bar, with its level: `ok`, `warning`, `critical`, or `none` with no reading. */
const loadOf = (share) => (share === undefined ? { text: NONE, share: 0, level: "none" } : { text: `${Math.round(share)}%`, share, level: levelOf(share) });

/** How long a machine's readings are kept. */
const KEPT_MS = 30 * 60_000;

/**
 * The readings of one machine, the oldest first, each with its time, with `reading`
 * added, or nothing when it is null, and without those of over 30 minutes ago.
 *
 * @param {{ time: number, cpu: number, memory: number }[]} history
 * @param {Reading | null} reading
 * @param {number} now
 */
export function withReading(history, reading, now) {
  const kept = history.filter(({ time }) => now - time <= KEPT_MS);
  return reading === null ? kept : [...kept, { time: now, cpu: reading.cpu, memory: reading.memory }];
}

/** A machine's row: its short name and that in full, its state and the word for it, how much of its CPU and memory is in use, what it runs, with the shard of that or "", more on that for a tooltip, how long a rented one is up and its price for an hour, or a dash, and whether it can be given back, which is a rented one that is idle. */
function rowOf({ name: full, state, text, more, since, shard = "", rented }, name, reading, now) {
  const runs = { busy: text, idle: ["idle", age(since, now)].filter(Boolean).join(" "), unreachable: more ?? text, off: NONE }[state];
  return {
    name, full, state, word: WORDS[state], cpu: loadOf(reading?.cpu), memory: loadOf(reading?.memory), runs, shard,
    tip: state === "off" ? (more ?? text) : runs,
    // No one knows since when one that isn't connected was up. One that is connected but can't run the tests is Lost too, and has it.
    up: typeof rented?.since === "number" ? upFor(Math.max(0, (now - rented.since) / 1000)) : NONE,
    price: rented === undefined ? NONE : priceOf(rented.price),
    canGiveBack: rented !== undefined && state === "idle",
  };
}
