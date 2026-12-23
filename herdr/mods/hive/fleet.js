// What the tile Fleet of the layout hive-v3 shows, worked out from how the machines
// stand: the figures of its head row, a row for each machine, in a section for
// the user's own and one for the rented ones, and what the pane says of the picked
// one. It imports nothing of Herdr's, so that the tests can run it. fleet-tile.js
// draws what this gives.
import { age, short, shortName } from "./cells.js";
import { upFor } from "./readings.js";

/** What stands where there is nothing to say. */
const NONE = "–";
/** The word for each state of a machine. */
const WORDS = { busy: "Running", idle: "Idle", unreachable: "Lost", off: "Off" };

/** An amount in dollars, to the cent. */
const dollars = (amount) => `$${amount.toFixed(2)}`;

/** A price for an hour, to the cent, or in full when it has more places than that, such as $0.357. */
const priceOf = (price) => ((String(price).split(".")[1] ?? "").length > 2 ? `$${price}` : dollars(price));

/**
 * The figures and the sections, from `rows` as tests.js shares the machines, this
 * computer first. `own` is the name that the user gave it, or null. A machine
 * is rented when its row has `rented`. One that is switched off counts among the
 * machines only. A section with no machine isn't there.
 *
 * @typedef {{ name: string, full: string, state: string, word: string, runs: string, shard: string, tip: string, up: string, price: string }} FleetRow
 * @param {any[]} rows
 * @param {string | null} own
 * @param {number} now
 * @returns {{ counts: { machines: number, running: number, idle: number, trouble: number, rented: number, hour: string }, sections: { key: string, title: string, note: string, rows: FleetRow[] }[] }}
 */
export function fleetOf(rows, own, now) {
  const count = (state) => rows.filter((row) => row.state === state).length;
  const named = namedOf(rows, own);
  const yours = named.filter(({ row }) => row.rented === undefined);
  const rented = named.filter(({ row }) => row.rented !== undefined).sort((a, b) => short(a.row.name).localeCompare(short(b.row.name), "en", { numeric: true }));
  const section = (key, title, note, its) => (its.length === 0 ? [] : [{ key, title: `${title} · ${its.length}`, note, rows: its.map(({ row, name }) => rowOf(row, name, now)) }]);
  return {
    counts: {
      machines: rows.length, running: count("busy"), idle: count("idle"), trouble: count("unreachable"),
      rented: rented.length, hour: dollars(rented.reduce((sum, { row }) => sum + row.rented.price, 0)),
    },
    sections: [...section("yours", "Yours", "no cost", yours), ...section("rented", "Rented", "", rented)],
  };
}

/**
 * The machine whose full name is `picked`, as the pane beside the list has it, or
 * null when none is picked or it is gone: its name, state and kind, and its lines.
 * How far its run is shows only while it runs, and what it costs only when it is rented.
 *
 * @param {any[]} rows
 * @param {string | null} picked
 * @param {string | null} own
 * @param {number} now
 * @returns {{ name: string, full: string, state: string, word: string, isRented: boolean, lines: [label: string, text: string][] } | null}
 */
export function pickedOf(rows, picked, own, now) {
  const its = namedOf(rows, own).find(({ row }) => row.name === picked);
  if (its === undefined) return null;
  const { row } = its;
  const { name, full, state, word, runs, up, price } = rowOf(row, its.name, now);
  const isRented = row.rented !== undefined;
  /** @type {[label: string, text: string][]} */
  const lines = [["Kind", isRented ? "rented" : "yours"]];
  if (state === "busy") lines.unshift(["Running", [runs, countOf(row.tests)].filter(Boolean).join(" · ")]);
  // No one knows the time and the cost of one that isn't connected, so it has its price alone.
  if (isRented) lines.push(["Up", up === NONE ? `${price} an hour` : `${up} · ${dollars(row.rented.cost)} so far at ${price} an hour`]);
  return { name, full, state, word, isRented, lines };
}

/** How many of a run's tests have ended, and of how many when that is known, or "" when there is nothing to say of it. */
function countOf(tests) {
  if (!tests || (tests.all === null && tests.ended === 0)) return "";
  return tests.all === null ? `${tests.ended} ${tests.ended === 1 ? "test" : "tests"} so far` : `${tests.ended} of ${tests.all} tests`;
}

/** Each row with the machine's short name, this computer first. */
const namedOf = (rows, own) => rows.map((row, i) => ({ row, name: i === 0 ? (own ?? "Mac") : shortName(row.name, own) }));

/** A machine's row: its short name and that in full, its state and the word for it, what it runs, with the shard of that or "", more on that for a tooltip, and how long a rented one is up and its price for an hour, or a dash. */
function rowOf({ name: full, state, text, more, since, shard = "", rented }, name, now) {
  const runs = { busy: text, idle: ["idle", age(since, now)].filter(Boolean).join(" "), unreachable: more ?? text, off: NONE }[state];
  return {
    name, full, state, word: WORDS[state], runs, shard,
    tip: state === "off" ? (more ?? text) : runs,
    // No one knows since when one that isn't connected was up. One that is connected but can't run the tests is Lost too, and has it.
    up: typeof rented?.since === "number" ? upFor(Math.max(0, (now - rented.since) / 1000)) : NONE,
    price: rented === undefined ? NONE : priceOf(rented.price),
  };
}
