// Prints how the line of test runs stands, as JSON, for the panel to draw: what
// each machine does, how far its run is, and how many runs wait. It is given
// what macs.ts printed, which takes a while to ask. All else is on this
// computer, so the panel can run this often. It asks no machine anything.

import path from "node:path";
import { headOf } from "../../../src/card.ts";
import { readFactory } from "../../../src/factory.ts";
import { useOf, waiting } from "../../../src/line.ts";
import { countOf } from "../../../src/progress.ts";
import { position } from "../../../src/run.ts";
import { isLocked, readRun } from "../../../src/store.ts";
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
}

/** How many runs wait, and a row for this computer, which runs go to first, and for each of the others. */
export function lineOf(macs: SeenMac[], now = Date.now()): { waiting: number; rows: Row[] } {
  return { waiting: waiting(), rows: [rowOf(null, now), ...macs.map((mac) => rowOf(mac, now))] };
}

function rowOf(mac: SeenMac | null, now: number): Row {
  const name = mac === null ? "this Mac" : mac.name;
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

/** What the run of the tests of `checkout` is for, and how far it is. A run by hand has no step. */
function runIn(checkout: string): Pick<Row, "text" | "more" | "tests" | "id"> {
  const name = path.basename(checkout);
  const doing = (text: string, tests: Row["tests"], id: string | null = null) => ({ text, more: `${text}, in ${checkout}`, tests, ...(id === null ? {} : { id }) });
  try {
    const run = readRun(checkout);
    const { ended, failed, all } = countOf(checkout);
    const inStep = run !== null && isLocked(checkout);
    return doing(inStep ? `${name} · ${position(readFactory(run.factory), run).next}` : name, { ended, failed, all }, inStep ? headOf(run.card).id : null); // A run by hand in a card's worktree is no step's.
  } catch {
    return doing(name, null); // Such as a checkout that is being removed.
  }
}

if (import.meta.main) console.log(JSON.stringify(lineOf(JSON.parse(process.argv[2]!) as SeenMac[])));
