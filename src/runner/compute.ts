// Counts the processor time that each run of the tests took, whatever repo it
// was of and whichever machine it ran on, in one file for this computer. Sums
// it up too, with what as much would cost on rented machines.

import { readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import path from "node:path";
import { appendLine, linesIn, readLines } from "../card/log.ts";
import { trialRepoOf } from "../card/run-file.ts";
import { OWN, bare, isOwnName, ownName } from "./reach.ts";
import { hiveFolder } from "../files.ts";
import { worktreesOf } from "../git/worktree.ts";
import { inOneLine } from "../plain.ts";

/** One run of the tests that ended by itself. */
export interface Use {
  /** When it ended, in UTC. */
  time: string;
  /** The name of the repo's main folder. For a benchmark's trial, that is the real repo's. */
  repo: string;
  /** Whether it ran in a benchmark's trial. Any other run has none. */
  trial?: boolean | undefined;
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
  /** Which shard it was, such as 2/4, of a run of `areas`, or of all the tests with none. A run that went as one has none, nor has a shard from before hive kept this. */
  shard?: string | undefined;
  /** The id of the split run that it was a shard of. The shards of one run have the same, and those of two runs never do. A run that was no shard has none, nor has a shard from before hive kept this, which counts as part of no run. */
  split?: string | undefined;
  /** The areas that its tests left out, since each is pinned to a machine and was handed in as a run of its own. A run that left none out has none. */
  without?: string[] | undefined;
}

/** What AWS asks for an hour of one vCPU, in US dollars: c8g on demand, with Linux, in US East, in December 2026. */
const RENT = 0.04;

const HOUR = 3600;

/** The columns, each with how many days it goes back, today included. */
const PERIODS: [name: string, days: number][] = [["today", 1], ["7 days", 7], ["30 days", 30]];

/** Counts a run of the tests of `checkout`. */
export function countUse(checkout: string, run: Omit<Use, "time" | "repo" | "trial">): void {
  const use: Use = { time: new Date().toISOString(), ...whoseTests(checkout), ...run };
  try {
    hiveFolder();
  } catch {
    // As when the line can't be added, the run counts for more.
  }
  appendLine(file(), use);
}

/** The vCPU-hours that the tests used, by machine and by repo, and what they would cost to rent. A line that isn't a run is left out. */
export function compute(now = new Date()): string {
  const uses = readLines<unknown>(file()).filter(isUse);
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
    return names.map((name) => hoursOf(inOneLine(name), (use) => nameOf(use) === name)); // A folder can have a line break in its name.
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

/** The runs of the tests of the repo whose main folder is called `repo` that ended in the last `days` × 24 hours, the oldest first, each without its card, with the machine as in Use. Those in a benchmark's trial are left out, since they are of an older commit, and so is a line that isn't a run. It throws when they can't be read, so that this isn't taken for no runs. */
export function usesOf(repo: string, days: number): Omit<Use, "card">[] {
  const now = Date.now();
  const name = ownName();
  return readUses()
    .filter((use) => use.repo === repo && use.trial !== true && now - Date.parse(use.time) < days * 24 * HOUR * 1000)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .map(({ card: _card, ...use }) => ({ ...use, on: otherThan(name, use.on) }));
}

/** The last runs of the tests that ended on the machine called `machine`, `most` at most, the newest first. This computer is OWN, the name that the user gave it, or its hostname, which a worker that was started on it with hive worker has, and which is no other machine, as standsIn has it. As with usesOf, a line that isn't a run is left out, and it throws when they can't be read. */
export function usesOn(machine: string, most: number): Use[] {
  const own = ownName();
  const host = bare(hostname());
  const isHere = (name = OWN) => name === OWN || isOwnName(name, own) || bare(name) === host;
  const isIts = isHere(machine) ? ({ on }: Use) => isHere(on) : ({ on }: Use) => on !== undefined && !isHere(on) && bare(on) === bare(machine);
  return readUses()
    .filter(isIts)
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
    .slice(0, most);
}

/** How many of the newest runs secondsBefore goes by. docs/tests.md names it too. */
const NEWEST = 5;

/**
 * How many seconds a run of `areas`, or of all the tests with none, that leaves out
 * the areas `without` took before as one, in the repo that `checkout` is of: the
 * median of the newest runs that count, as runsBefore has them, or null when none
 * does. One run alone would swing it, since machines differ in speed. A split run
 * took the sum of what its shards took. It throws when the runs can't be read.
 */
export function secondsBefore(checkout: string, areas: string[], without: string[] = []): number | null {
  const took = runsBefore(checkout, areas, without)
    .slice(0, NEWEST)
    .map((run) => run.reduce((sum, { seconds }) => sum + seconds, 0))
    .sort((a, b) => a - b);
  if (took.length === 0) return null;
  const half = took.length / 2;
  return (took[Math.ceil(half) - 1]! + took[Math.floor(half)]!) / 2; // The same one twice, when their number is odd.
}

/**
 * The runs of `areas`, or of all the tests with none, that passed and left out the
 * areas `without`, in the repo that `checkout` is of, the newest first. Both can be
 * in any order. Each run is its lines: one, or one for each shard of a split run,
 * which ended when the last of them did. One with a shard that failed or has no line
 * didn't pass, and a shard with no id is part of no run. A run of the areas that
 * left out none of those, or others, is another run. A benchmark's trial starts from
 * an older commit, whose tests can take much longer or shorter than those of now. So
 * the runs in the repo's trials count only for a trial, and the others only for a
 * checkout that is none, unless there are only runs of the other kind. It throws when
 * the runs can't be read.
 */
function runsBefore(checkout: string, areas: string[], without: string[]): Use[][] {
  const { repo, trial = false } = whoseTests(checkout);
  const [asked, leftOut] = [setOf(areas), setOf(without)];
  const lines = readUses().filter((use) => use.repo === repo && setOf(use.areas) === asked && setOf(use.without) === leftOut);
  const same = passedIn(lines.filter((use) => (use.trial ?? false) === trial));
  return same.length > 0 ? same : passedIn(lines);
}

/** The runs in `lines` that passed, as runsBefore gives them. */
function passedIn(lines: Use[]): Use[][] {
  const asOne = lines.filter(({ shard }) => shard === undefined).map((use) => [use]);
  const split = Map.groupBy(lines.filter((use) => use.shard !== undefined && use.split !== undefined), (use) => use.split);
  const ended = (run: Use[]) => Math.max(...run.map(({ time }) => Date.parse(time)));
  return [...asOne, ...[...split.values()].filter(hasEachShard)]
    .filter((run) => run.every(({ passed }) => passed === true))
    .sort((a, b) => ended(b) - ended(a));
}

/** The slowest shard of a split run, such as 1 of 8, how many seconds it took, and how many the others took on average. */
export interface Uneven {
  shard: number;
  of: number;
  seconds: number;
  others: number;
}

/**
 * The slowest shard of the newest split run of runsBefore, when it took more than
 * twice as long as the others on average, or else null, also when there is no such
 * run. Of two that are the slowest, it is the one with the lower number. It throws
 * when the runs can't be read.
 */
export function unevenBefore(checkout: string, areas: string[], without: string[] = []): Uneven | null {
  const run = runsBefore(checkout, areas, without).find(([use]) => use!.shard !== undefined);
  if (run === undefined) return null;
  const shards = run.map(({ shard, seconds }) => ({ shard: Number.parseInt(shard!, 10), seconds })).sort((a, b) => b.seconds - a.seconds || a.shard - b.shard);
  const [slowest, ...rest] = shards;
  const others = rest.reduce((sum, { seconds }) => sum + seconds, 0) / rest.length;
  return slowest!.seconds > 2 * others ? { ...slowest!, of: run.length, others } : null;
}

/** Whether the lines of a split run are all of its shards, from 1/n to n/n, each once. */
function hasEachShard(run: Use[]): boolean {
  const shards = new Set(run.map(({ shard }) => shard));
  return run.every((_, i) => shards.has(`${i + 1}/${run.length}`));
}

/** The areas as one text, which is the same for the same ones in any order, and also with a / at the end of one. */
function setOf(areas: string[] = []): string {
  return [...new Set(areas.map((area) => area.replace(/\/+$/, "")))].sort().join(" ");
}

/** The repo that `checkout` is of, and whether it is a benchmark's trial, both as in Use. A trial is in a repo of its own, whose main folder is called the same in every trial, so it goes by the real repo that hive's record of the trial names. While hive can't read that record, the trial counts as any other checkout of its own repo. */
function whoseTests(checkout: string): Pick<Use, "repo" | "trial"> {
  const real = trialRepoOf(checkout);
  return real === null ? { repo: path.basename(worktreesOf(checkout).repo) } : { repo: path.basename(real), trial: true };
}

/** The machine that a run was on, as in Use, or nothing when that is this computer, also when the run is stored under the name that it has now, which is `own`. */
function otherThan(own: string | null, on: string | undefined): string | undefined {
  return on === undefined || isOwnName(on, own) ? undefined : on;
}

/** The runs of the tests of all repos, in the order of the file, or none when there is no file. A line that isn't a run is left out. It throws when they can't be read. */
export function readUses(): Use[] {
  let text: string;
  try {
    text = readFileSync(file(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; // No run has been counted yet.
    throw error;
  }
  return linesIn<unknown>(text).filter(isUse);
}

/** Whether a line has all that a run has, each of the right kind. A damaged one can still be JSON. */
function isUse(line: unknown): line is Use {
  const { time, repo, trial, on, waited, seconds, cpu, passed, tests, card, areas, shard, split, without } = (line ?? {}) as Partial<Record<keyof Use, unknown>>;
  return typeof time === "string" && !Number.isNaN(Date.parse(time)) && typeof repo === "string" && (on === undefined || typeof on === "string") && Number.isFinite(seconds) && Number.isFinite(cpu)
    && (waited === undefined || Number.isFinite(waited)) && [trial, passed].every((is) => is === undefined || typeof is === "boolean") && (tests === undefined || Number.isFinite(tests)) && (card === undefined || isCard(card))
    && [areas, without].every((names) => names === undefined || (Array.isArray(names) && names.every((area) => typeof area === "string"))) && [shard, split].every((text) => text === undefined || typeof text === "string");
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
