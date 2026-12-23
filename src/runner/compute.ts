// Counts the processor time that each run of the tests took, whatever repo it
// was of and whichever machine it ran on, in one file for this computer. Sums
// it up too, with what as much would cost on rented machines.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { appendLine, linesIn, readLines } from "../card/log.ts";
import { isOwnName, ownName } from "./reach.ts";
import { hiveFolder } from "../files.ts";
import { worktreesOf } from "../git/worktree.ts";

/** One run of the tests that ended by itself. */
export interface Use {
  /** When it ended, in UTC. */
  time: string;
  /** The name of the repo's main folder. */
  repo: string;
  /** The other machine that it ran on. With none, it ran here. */
  on?: string | undefined;
  /** How long it took, without its wait in line. */
  seconds: number;
  /** The processor time that it took, with all that it started, in seconds. A run that keeps four processors busy takes four for each second. */
  cpu: number;
  /** How long it waited for its machine, as in Tested. A line from before hive kept this has none. */
  waited?: number | undefined;
  /** Whether the tests passed. A line from before hive kept this has none, nor the two below. */
  passed?: boolean | undefined;
  /** How many tests ended, when they report it. */
  tests?: number | undefined;
  /** The card that a step ran them for, as headOf gives it. A run by hand has none. */
  card?: { id: string | null; title: string } | undefined;
  /** The areas of the tests that ran, when that wasn't all of them. */
  areas?: string[] | undefined;
  /** Which shard of a run of all the tests it was, such as 2/4. A run that went as one has none, nor has a shard from before hive kept this. */
  shard?: string | undefined;
}

/** What AWS asks for an hour of one vCPU, in US dollars: c8g on demand, with Linux, in US East, in December 2026. */
const RENT = 0.04;

const HOUR = 3600;

/** The columns, each with how many days it goes back, today included. */
const PERIODS: [name: string, days: number][] = [["today", 1], ["7 days", 7], ["30 days", 30]];

/** How many of the last runs the Tests view in Herdr lists. */
const LAST = 15;

/** From how many seconds a run counts as having waited for a machine. A shorter time is what it takes to hand the run in and have a free machine take it. */
const LONG_WAIT = 3;

/** Counts a run of the tests of `checkout`. */
export function countUse(checkout: string, run: Omit<Use, "time" | "repo">): void {
  const use: Use = { time: new Date().toISOString(), repo: path.basename(worktreesOf(checkout).repo), ...run };
  try {
    hiveFolder();
  } catch {
    // As when the line can't be added, the run counts for more.
  }
  appendLine(file(), use);
}

/** The vCPU-hours that the tests used, by machine and by repo, and what they would cost to rent. */
export function compute(now = new Date()): string {
  const uses = readLines<Use>(file());
  if (uses.length === 0) return "No run of the tests has been counted yet. From now on, each hive test is.";
  const periods = PERIODS.map(([, days]) => {
    const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1);
    return uses.filter(({ time }) => new Date(time) >= since);
  });
  const longest = periods.at(-1)!;
  const own = ownName();

  const row = (name: string, cell: (period: Use[]) => string) => [name, ...periods.map(cell)];
  const hoursOf = (name: string, isIts: (use: Use) => boolean) => row(name, (period) => hours(period.filter(isIts)).toFixed(2));
  /** A row for each name that `nameOf` gives, those that used most first. */
  const by = (nameOf: (use: Use) => string) => {
    const used = (name: string) => hours(longest.filter((use) => nameOf(use) === name));
    const names = [...new Set(longest.map(nameOf))].sort((a, b) => used(b) - used(a));
    return names.map((name) => hoursOf(name, (use) => nameOf(use) === name));
  };
  const rows = [
    ["", ...PERIODS.map(([name]) => name)],
    ...by(({ on }) => otherThan(own, on) ?? own ?? "here"),
    [],
    ...by(({ repo }) => repo),
    [],
    hoursOf("All", () => true),
    row("Runs", (period) => String(period.length)),
    row("Rent", (period) => dollars(hours(period) * RENT)),
  ];
  return `vCPU-hours that the tests used

${table(rows)}

Rent is what Linux VMs on AWS would cost, at $${RENT} for each vCPU-hour. That is the least it
could be, since you also pay for a VM while it starts and while its tests wait.`;
}

/** What the tests used since the first run that was counted, for the Tests view in Herdr. */
export interface Usage {
  /** When that run ended, in UTC, or null when none has been counted. */
  since: string | null;
  /** In vCPU-hours. */
  hours: number;
  runs: number;
  /** How many of those runs waited long for a machine, as LONG_WAIT has it. */
  waited: number;
  /** What as much would cost to rent, in US dollars. */
  rent: number;
  /** The name that the user gave this computer, or null when it has none. */
  name: string | null;
  /** Those that have run tests, in the order of their first run. */
  machines: MachineUsage[];
  /** The runs that ended last, the newest first. */
  last: LastRun[];
  /** The runs that ended in the last 5 days, in the order that they did. */
  ran: Ran[];
}

export interface LastRun extends Omit<Use, "on" | "waited" | "passed" | "tests" | "card" | "areas" | "shard"> {
  /** The machine's name, or null for this one. */
  on: string | null;
  /** Whether it is one of those that waited long. */
  waitedLong: boolean;
  /** These are as in Use, or null where the line has none. */
  waited: number | null;
  passed: boolean | null;
  tests: number | null;
  card: { id: string | null; title: string } | null;
}

/** A run of the tests, for the charts of when each machine ran them. */
export interface Ran {
  /** As in MachineUsage. */
  on: string | null;
  /** When it ended, in UTC. */
  ended: string;
  /** How long it took, which says when it began. */
  seconds: number;
}

export interface MachineUsage {
  /** Its name, or null for this one. */
  on: string | null;
  /** In vCPU-hours, and those of the last 24 hours. */
  hours: number;
  day: number;
  runs: number;
  /** The processor time of a run, on average, in seconds. */
  cpu: number;
}

/** Sums up every run that was counted, by machine, and gives the last ones. It throws when they can't be read, so that this isn't taken for no runs. */
export function usage(now = new Date()): Usage {
  const name = ownName();
  const uses = readUses().map((use) => ({ ...use, on: otherThan(name, use.on) })).sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const inLast = (days: number) => uses.filter(({ time }) => now.getTime() - Date.parse(time) < days * 24 * HOUR * 1000);
  const day = inLast(1);
  const machines = [...new Set(uses.map(({ on }) => on ?? null))].map((on) => {
    const isIts = (use: Use) => (use.on ?? null) === on;
    const its = uses.filter(isIts);
    return { on, hours: hours(its), day: hours(day.filter(isIts)), runs: its.length, cpu: (hours(its) * HOUR) / its.length };
  });
  const last = uses.slice(-LAST).reverse().map((use) => {
    const { time, repo, on = null, waited = null, seconds, cpu, passed = null, tests = null, card = null } = use;
    return { time, repo, on, waited, waitedLong: waitedLong(use), seconds, cpu, passed, tests, card };
  });
  const ran = inLast(5).map(({ on = null, time, seconds }) => ({ on, ended: time, seconds }));
  return { since: uses[0]?.time ?? null, hours: hours(uses), runs: uses.length, waited: uses.filter(waitedLong).length, rent: hours(uses) * RENT, name, machines, last, ran };
}

/** The runs of the tests of the repo whose main folder is called `repo` that ended in the last `days` × 24 hours, the oldest first, each without its card, with the machine as in Use. A line that isn't a run is left out. It throws when they can't be read, so that this isn't taken for no runs. */
export function usesOf(repo: string, days: number, now = new Date()): Omit<Use, "card">[] {
  const name = ownName();
  return readUses()
    .filter((use) => use.repo === repo && now.getTime() - Date.parse(use.time) < days * 24 * HOUR * 1000)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .map(({ card: _card, ...use }) => ({ ...use, on: otherThan(name, use.on) }));
}

/** The machine that a run was on, as in Use, or nothing when that is this computer, also when the run is stored under the name that it has now, which is `own`. */
function otherThan(own: string | null, on: string | undefined): string | undefined {
  return on === undefined || isOwnName(on, own) ? undefined : on;
}

function waitedLong({ waited = 0 }: Use): boolean {
  return waited >= LONG_WAIT;
}

function readUses(): Use[] {
  let text: string;
  try {
    text = readFileSync(file(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; // No run has been counted yet.
    throw error;
  }
  return linesIn<unknown>(text).filter(isUse);
}

/** Whether a line has all that a run has, for the sums, the chart and the list. A damaged one can still be JSON. */
function isUse(line: unknown): line is Use {
  const { time, repo, on, waited, seconds, cpu, passed, tests, card, areas, shard } = (line ?? {}) as Partial<Record<keyof Use, unknown>>;
  return typeof time === "string" && !Number.isNaN(Date.parse(time)) && typeof repo === "string" && (on === undefined || typeof on === "string") && Number.isFinite(seconds) && Number.isFinite(cpu)
    && (waited === undefined || Number.isFinite(waited)) && (passed === undefined || typeof passed === "boolean") && (tests === undefined || Number.isFinite(tests)) && (card === undefined || isCard(card))
    && (areas === undefined || (Array.isArray(areas) && areas.every((area) => typeof area === "string"))) && (shard === undefined || typeof shard === "string");
}

function isCard(card: unknown): card is Use["card"] {
  const { id, title } = (card ?? {}) as { id?: unknown; title?: unknown };
  return (id === null || typeof id === "string") && typeof title === "string";
}

function file(): string {
  return path.join(homedir(), ".hive/compute.jsonl");
}

function hours(uses: Use[]): number {
  return uses.reduce((sum, { cpu }) => sum + cpu, 0) / HOUR;
}

function dollars(amount: number): string {
  return amount > 0 && amount < 0.01 ? "<$0.01" : `$${amount.toFixed(2)}`;
}

/** Lines the names up on the left, and the numbers on the right, in columns as wide as `widths` says, or 10 for one that it doesn't have. */
export function table(rows: string[][], widths: number[] = []): string {
  const widest = Math.max(...rows.map(([name = ""]) => name.length));
  return rows.map(([name = "", ...cells]) => (name.padEnd(widest) + cells.map((cell, i) => cell.padStart(widths[i] ?? 10)).join("")).trimEnd()).join("\n");
}
