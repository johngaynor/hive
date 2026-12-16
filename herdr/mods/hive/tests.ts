// Prints how the runs of the tests stand, as JSON, for the panel to draw: what
// each machine does, how far its run is, and how many runs wait. While a
// dispatcher runs on this computer, that says so. Without one, it goes by the line
// of test runs, and is given what macs.ts printed, which takes a while to ask. All
// else is on this computer, so the panel can run this often. It asks no machine
// anything.

import path from "node:path";
import { headOf } from "../../../src/card.ts";
import { HiveError } from "../../../src/error.ts";
import { readFactory } from "../../../src/factory.ts";
import { useOf, waiting } from "../../../src/line.ts";
import { countOf } from "../../../src/progress.ts";
import { OWN } from "../../../src/reach.ts";
import { position } from "../../../src/run.ts";
import { standsHere } from "../../../src/stands.ts";
import type { Stand } from "../../../src/stands.ts";
import { isLocked, readRun, routineIn } from "../../../src/store.ts";
import type { Mac } from "./macs.ts";

/** How long after a run of ours a machine's own answer may still be about that run, in milliseconds. */
const SETTLES = 15_000;

/** A machine as macs.ts found it, and since when it has been so, in milliseconds since 1970, as far as the panel has seen. */
export type SeenMac = Mac & { since: number };

export interface Row {
  name: string;
  state: "busy" | "idle" | "unreachable";
  /** What it does, such as `a-card · build`. */
  text: string;
  /** More on that, such as with the checkout whose tests it runs, or why it can't run any. */
  more: string | null;
  /** Since when, in milliseconds since 1970, or null when no one knows. */
  since: number | null;
  /** How many of its tests have ended and failed, and how many there are, or null when that isn't known. */
  tests: { ended: number; failed: number; all: number | null } | null;
  /** The ID of the card whose tests it runs, such as LAB-718. Left out when there is none: the card didn't come from an issue, or it is a run by hand. */
  id?: string;
  /** Whether a dispatcher says so. Left out when none runs. */
  worker?: true;
}

export interface Line {
  waiting: number;
  rows: Row[];
  /** Whether a dispatcher runs, so that the rows are its machines. */
  dispatcher: boolean;
}

/** How many runs wait, and a row for this computer and for each of the others: those of the dispatcher, or `macs` when none runs. It throws a HiveError when the dispatcher can't say. */
export async function lineNow(macs: SeenMac[], now = Date.now()): Promise<Line> {
  const stands = await standsHere();
  if (stands === null) return { ...lineOf(macs, now), dispatcher: false };
  return { waiting: stands.waiting, rows: stands.machines.map((stand) => ({ ...rowIn(stand, now), worker: true })), dispatcher: true };
}

/** The row of a machine that the dispatcher has. */
function rowIn({ name, state, why, since, checkout, isOwn }: Stand, now: number): Row {
  if (checkout !== null) return { name, state, since, ...runIn(checkout, isOwn) };
  if (state === "unreachable") return { name, state, text: "unreachable", more: `can't run the tests: ${why}`, since, tests: null };
  // The tests of a routine that began before the dispatcher did run here without it.
  const here = name === OWN ? rowOf(null, now) : null;
  return here?.state === "busy" ? here : { name, state, text: "idle", more: null, since, tests: null };
}

/** How many runs wait with no dispatcher, and a row for this computer, which runs go to first, and for each of the others. */
export function lineOf(macs: SeenMac[], now = Date.now()): { waiting: number; rows: Row[] } {
  return { waiting: waiting(), rows: [rowOf(null, now), ...macs.map((mac) => rowOf(mac, now))] };
}

function rowOf(mac: SeenMac | null, now: number): Row {
  const name = mac === null ? OWN : mac.name;
  const { taken, since: used, checkout } = useOf(mac === null ? null : mac.name);
  const since = used?.getTime() ?? null;
  // Our own runs count for more than what the machine said, which may have been before they began or ended.
  if (taken) return { name, state: "busy", since, ...(checkout === null ? UNNAMED : runIn(checkout)) };
  const idle: Row = { name, state: "idle", text: "idle", more: null, since, tests: null };
  if (mac === null || (mac.state === "running" && since !== null && now - since < SETTLES)) return idle;
  if (mac.state === "unreachable") return { ...idle, state: "unreachable", text: "unreachable", more: mac.text, since: mac.since };
  if (mac.state === "running") return { name, state: "busy", since: mac.since, ...UNNAMED, more: "a run that hive didn't start on this computer" };
  // Such a run may have ended after the last of ours.
  return since !== null && mac.since - since < SETTLES ? idle : { ...idle, since: mac.since };
}

const UNNAMED = { text: "running tests", more: null, tests: null };

/** What the run of the tests of `checkout` is for, and how far it is. A run by hand has no step. `isOwn` is false for a run of a worker that was started with hive worker. */
function runIn(checkout: string, isOwn = true): Pick<Row, "text" | "more" | "tests" | "id"> {
  const name = path.basename(checkout);
  const doing = (text: string, tests: Row["tests"], id: string | null = null) => ({ text, more: `${text}, in ${checkout}`, tests, ...(id === null ? {} : { id }) });
  try {
    const run = readRun(checkout);
    const { ended, failed, all } = countOf(checkout);
    // A routine's runs share their checkout, and the count in it is only of the one that isn't a worker's.
    const tests = isOwn || routineIn(checkout) === null ? { ended, failed, all } : null;
    const inStep = run !== null && isLocked(checkout);
    return doing(inStep ? `${name} · ${position(readFactory(run.factory), run).next}` : name, tests, inStep ? headOf(run.card).id : null); // A run by hand in a card's worktree is no step's.
  } catch {
    return doing(name, null); // Such as a checkout that is being removed.
  }
}

if (import.meta.main) {
  const line = await lineNow(JSON.parse(process.argv[2]!) as SeenMac[]).catch((error: unknown) => {
    if (error instanceof HiveError) return { problem: error.message };
    throw error;
  });
  console.log(JSON.stringify(line));
}
