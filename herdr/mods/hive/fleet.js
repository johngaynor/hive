// What the tile Fleet of the layout hive-v3 shows, worked out from how the machines
// stand: the figures of its head row, and a row for each machine, in a section for
// the user's own and one for the rented ones. It imports nothing of Herdr's, so that
// the tests can run it. fleet-tile.js draws what this gives.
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
 * @typedef {{ name: string, full: string, state: string, word: string, runs: string, shard: string, tip: string, up: string, price: string, canGiveBack: boolean }} FleetRow
 * @param {any[]} rows
 * @param {string | null} own
 * @param {number} now
 * @returns {{ counts: { machines: number, running: number, idle: number, trouble: number, rented: number, hour: string }, sections: { key: string, title: string, note: string, rows: FleetRow[] }[] }}
 */
export function fleetOf(rows, own, now) {
  const count = (state) => rows.filter((row) => row.state === state).length;
  const named = rows.map((row, i) => ({ row, name: i === 0 ? (own ?? "Mac") : shortName(row.name, own) }));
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

/** A machine's row: its short name and that in full, its state and the word for it, what it runs, with the shard of that or "", more on that for a tooltip, how long a rented one is up and its price for an hour, or a dash, and whether it can be given back, which is a rented one that is idle. */
function rowOf({ name: full, state, text, more, since, shard = "", rented }, name, now) {
  const runs = { busy: text, idle: ["idle", age(since, now)].filter(Boolean).join(" "), unreachable: more ?? text, off: NONE }[state];
  return {
    name, full, state, word: WORDS[state], runs, shard,
    tip: state === "off" ? (more ?? text) : runs,
    // No one knows since when one that isn't connected was up. One that is connected but can't run the tests is Lost too, and has it.
    up: typeof rented?.since === "number" ? upFor(Math.max(0, (now - rented.since) / 1000)) : NONE,
    price: rented === undefined ? NONE : priceOf(rented.price),
    canGiveBack: rented !== undefined && state === "idle",
  };
}
