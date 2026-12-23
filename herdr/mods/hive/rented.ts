// Prints the level at which the dispatcher rents machines by itself, as hive rent
// level says it, the rented machines that are connected, with what each does and
// costs, and what all rented machines cost, as JSON, as this computer's dispatcher
// says it, for the Rented tab to draw. With it is the chart of the machines and the
// runs of the last 24 hours, from the lines that the dispatcher keeps, also while
// none runs. rented.js draws it.

import { HiveError } from "../../../src/error.ts";
import { plain } from "../../../src/plain.ts";
import { levelSaid } from "../../../src/runner/level.ts";
import type { LevelSaid } from "../../../src/runner/level.ts";
import { readLoads } from "../../../src/runner/load.ts";
import type { RentedCost, WorkerState } from "../../../src/runner/reach.ts";
import { standsHere } from "../../../src/runner/stands.ts";
import { short } from "./readings.js";
import { machinesChart } from "./rented-chart.js";
import { rowIn } from "./tests.ts";
import type { Row } from "./tests.ts";

/** A rented machine as the Tests section has it, whose own `since` is since when it is idle or busy. `rented` has its price for an hour in dollars, since when it is up and what it has cost since then. */
export type RentedRow = Row & { rented: NonNullable<WorkerState["rented"]> };

export interface Rented {
  /** Each rented machine that is connected, by its name as the tab shows it, with rent-2 before rent-11. */
  machines: RentedRow[];
  /** What all rented machines cost, or null with no dispatcher or one of an older hive, which doesn't say. */
  cost: RentedCost | null;
}

/** What the Rented tab draws: the level, or null with why it can't be read as the text, beside the machines, or beside why the dispatcher can't say how they stand, and the chart. */
export type RentedTab = { level: LevelSaid | { level: null; text: string }; chart: Chart } & (Rented | { problem: string });

/** The machines and the runs of the last 24 hours as rented-chart.js has them, or null when nothing is kept of those, or why what is kept can't be read. */
type Chart = ReturnType<typeof machinesChart> | { problem: string };

function chartNow(): Chart {
  try {
    return machinesChart(readLoads(), Date.now());
  } catch (error) {
    return { problem: (error as Error).message };
  }
}

/** What the dispatcher says of the rented machines. It throws a HiveError when the dispatcher can't say how its machines stand. */
export async function rentedNow(): Promise<Rented> {
  const stands = await standsHere();
  const machines = (stands?.machines ?? [])
    .flatMap((stand) => (stand.rented === undefined ? [] : [{ ...rowIn(stand), rented: stand.rented }]))
    .sort((a, b) => short(a.name).localeCompare(short(b.name), "en", { numeric: true }));
  return { machines, cost: stands?.rentedCost ?? null };
}

/** What `asked` gives, or what `orElse` makes of why hive can't say it. */
async function unless<Said, Else>(asked: Promise<Said>, orElse: (why: string) => Else): Promise<Said | Else> {
  try {
    return await asked;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return orElse(error.message);
  }
}

/** The level and the machines, read at the same time, so that one that can't be read doesn't hide the other, and then the chart, which goes up to now. */
export async function rentedTab(): Promise<RentedTab> {
  const [level, rented] = await Promise.all([unless(levelSaid(), (text) => ({ level: null, text })), unless(rentedNow(), (problem) => ({ problem }))]);
  return { level, ...rented, chart: chartNow() };
}

// Each text shows control characters as signs, as all that hive prints in a terminal does, since it may hold what others wrote, such as aws.
if (import.meta.main) console.log(JSON.stringify(await rentedTab(), (_, value: unknown) => (typeof value === "string" ? plain(value) : value)));
