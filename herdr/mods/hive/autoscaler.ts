// Prints the level at which the dispatcher rents machines by itself, with until
// when it holds, whether this computer's dispatcher runs, with what the rented
// machines cost together for an hour, how many runs wait, how many rented machines
// have a run and are idle, and why a rent was refused, what each level does, with
// each of its figures that can be set, and what the scaler did, with why, as JSON.
// autoscaler-tile.js draws it. It goes by the files of the level and of what the
// user set of the levels' figures, the dispatcher, scaler.jsonl and LEVELS alone,
// and never asks AWS.

import { HiveError, saidBy } from "../../../src/error.ts";
import { plain } from "../../../src/plain.ts";
import { LEVELS, figuresNow, listFigures } from "../../../src/runner/figures.ts";
import type { Figures, Level, LevelFigures, ListedFigure, Shards } from "../../../src/runner/figures.ts";
import { holdsAt, readLevels } from "../../../src/runner/level.ts";
import { momentOf } from "../../../src/runner/prices.ts";
import { readScaled } from "../../../src/runner/scaler-log.ts";
import type { GaveBack, LevelChange, Refused, Rented, ScalerLine } from "../../../src/runner/scaler-log.ts";
import { rentsForShards, standsHere } from "../../../src/runner/stands.ts";
import type { Stands } from "../../../src/runner/stands.ts";

/** How many lines of what the scaler did are given at most. */
const MOST = 200;

/** The level that holds, with the moment at which it ends, such as 22 Dec 16:02, or null for no end. */
interface Holds {
  level: Level;
  until: string | null;
}

/** How things stand at a dispatcher that runs. `hour`, `busy` and `idle` are null from one of an older hive, which doesn't say which machines are rented. */
interface Running {
  state: "running";
  /** What all rented machines cost for an hour, in dollars. */
  hour: number | null;
  /** How many runs wait. */
  waiting: number;
  /** How many of the rented machines have a run, and how many are idle. One that can't be reached or is switched off is in neither. */
  busy: number | null;
  idle: number | null;
  /** Why a machine couldn't be rented, or why AWS couldn't be asked, or null when nothing failed. */
  why: string | null;
}

/** Whether a dispatcher runs, and how things stand there. */
type Dispatcher = { state: "off" } | Running;

/** What a level does, in words: what a machine is rented for, how many are at most, how long one has no run before it is given back, and as how many shards a run goes at most, with a dash for each of the four when it can't be told. One that `needsTime` can't be set from now on. */
interface LevelRow {
  level: string;
  rents: string;
  most: string;
  idle: string;
  shards: string;
  needsTime: boolean;
}

/** That with each figure that can be set at the level, as hive rent set lists it, or null when hive can't list them. */
interface SetLevelRow extends LevelRow {
  figures: Omit<ListedFigure, "level">[] | null;
}

type Known = Rented | GaveBack | Refused | LevelChange;

/** One thing that the scaler did. `what` is the machines, such as rent-15, rent-16, or none for a refusal that names none, or the change of the level, such as low → moderate. */
interface Did {
  time: string;
  did: Known["did"];
  what: string;
  why: string;
}

/** What the Autoscaler tile draws: what each level does, the level that holds, or why it can't be read, the dispatcher, or why it can't answer, and the newest lines of what the scaler did, the newest first, with why when they can't be read. */
export interface Autoscaler {
  levels: SetLevelRow[];
  level: Holds | { level: null; problem: string };
  dispatcher: Dispatcher | { state: "unknown"; problem: string };
  did: { lines: Did[]; problem?: string };
}

/** What each level does, in words, with off first and the others in the order that they are given in. `levels` is null when the figures that the user set can't be told. Then the rows are those of the defaults, with a dash for what a machine is rented for and for the idle time at each level where one is for the runs that wait, for how many are at most at each level that rents any, and for the shards at every level. `noIdle` has each level whose idle time alone can't be told, which gets a dash for it, and `noShards` the same for the shards. `eachShard` is whether a machine is rented for each shard that waits, as rentsForShards says, so that the words name shards beside runs. */
export function levelRows(levels: LevelFigures | null, noIdle: Partial<Record<Level, string>> = {}, eachShard = true, noShards: Partial<Record<Level, string>> = {}): LevelRow[] {
  const { off, ...others } = levels ?? LEVELS;
  return Object.entries({ off, ...others }).map(([level, figures]) => {
    const isUnknown = levels === null && rentsByRuns(figures);
    return { level, rents: isUnknown ? "–" : rentsFor(figures, eachShard), most: levels === null && figures.most > 0 ? "–" : String(figures.most), idle: isUnknown || level in noIdle ? "–" : idleFor(figures.idle), shards: levels === null || level in noShards ? "–" : shardsAt(figures.shards), needsTime: figures.holds };
  });
}

const shardsAt = (shards: Shards) => (shards === "auto" ? "Auto" : shards === "off" ? "Off" : String(shards));

/** Those rows, each with the level's figures that can be set. hive lists none when any of its files of them can't be used, also the older two alone. */
function withFigures(rows: LevelRow[]): SetLevelRow[] {
  let listed: ListedFigure[] | null = null;
  try {
    listed = listFigures();
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
  }
  return rows.map((row) => ({ ...row, figures: listed?.filter(({ level }) => level === row.level).map(({ level: _, ...figure }) => figure) ?? null }));
}

/** Whether machines are rented for the runs that wait at a level with those figures. These are the levels at which the time that a run waits and the idle time can be set. */
const rentsByRuns = ({ most, holds }: Figures) => most > 0 && !holds;

const minutes = (ms: number) => `${ms / 60_000} min`;

function rentsFor({ most, spares, wait, burst, holds }: Figures, eachShard: boolean): string {
  if (most === 0) return "nothing";
  if (holds) return "nothing: all at once, for a set time";
  const one = eachShard ? "run or shard" : "run";
  const runs = wait === 0 ? `each waiting ${one}` : `each ${one} that waits ${minutes(wait)}${burst === Infinity ? "" : `, or at once when ${burst} runs wait`}`;
  return spares === 0 ? runs : `${runs}, plus ${spares} ${spares === 1 ? "spare" : "spares"}`;
}

function idleFor(idle: number): string {
  if (idle === 0) return "at once";
  return idle === Infinity ? "never" : minutes(idle);
}

async function levelHere(): Promise<Holds> {
  const { level, ends } = holdsAt(readLevels(), Date.now());
  return { level, until: ends === null ? null : momentOf(ends) };
}

/** The dispatcher from what standsHere gives, or from why it can't answer. */
function dispatcherIn(stands: Stands | HiveError | null): Autoscaler["dispatcher"] {
  if (stands === null) return { state: "off" };
  if (stands instanceof HiveError) return { state: "unknown", problem: stands.message };
  const rented = stands.rentedCost === undefined ? null : stands.machines.filter((machine) => machine.rented !== undefined);
  const count = (state: "busy" | "idle") => rented?.filter((machine) => machine.state === state).length ?? null;
  return {
    state: "running",
    hour: rented?.reduce((sum, machine) => sum + (machine.rented?.price ?? 0), 0) ?? null,
    waiting: stands.waiting,
    busy: count("busy"),
    idle: count("idle"),
    why: stands.renting?.why ?? null,
  };
}

const isKnown = (line: ScalerLine): line is Known => ["rented", "gave-back", "refused", "level"].includes(line.did);

/** What the scaler did. The file isn't always in the order of its times, and of two lines with the same time, the later one in the file is the newer. */
function didHere(): Autoscaler["did"] {
  try {
    const newest = readScaled().filter(isKnown).reverse().sort((a, b) => Date.parse(b.time) - Date.parse(a.time)).slice(0, MOST);
    return { lines: newest.map((line) => ({ time: line.time, did: line.did, what: line.did === "level" ? `${line.from} → ${line.to}` : line.machines.join(", "), why: line.why })) };
  } catch (error) {
    return { lines: [], problem: saidBy(error) }; // Any error, as one from reading the file, which isn't a HiveError.
  }
}

/** What `asked` gives, or what `orElse` makes of why hive can't say it. */
async function unless<Said, Else>(asked: Promise<Said>, orElse: (error: HiveError) => Else): Promise<Said | Else> {
  try {
    return await asked;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return orElse(error);
  }
}

/** The level, the dispatcher and what the scaler did, each read by itself, so that one that can't be read doesn't hide the others. The levels name shards as hive rent level does: only those for which the dispatcher rents, since one of an older hive doesn't for all. */
async function autoscaler(): Promise<Autoscaler> {
  const [level, stands] = await Promise.all([
    unless(levelHere(), ({ message }) => ({ level: null, problem: message })),
    unless(standsHere(), (error) => error),
  ]);
  const now = figuresNow();
  const rows = now.figures === null ? levelRows(null) : levelRows(now.figures, now.noIdle, rentsForShards(stands), now.noShards);
  return { levels: withFigures(rows), level, dispatcher: dispatcherIn(stands), did: didHere() };
}

// Each text shows control characters as signs, as all that hive prints in a terminal does.
if (import.meta.main) console.log(JSON.stringify(await autoscaler(), (_, value: unknown) => (typeof value === "string" ? plain(value) : value)));
