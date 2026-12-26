// Rents machines at AWS while runs wait, for each run once it has waited as long as
// the level says, by hive's own figures or those that the user set, or at once when
// no busy machine could take it or when as many wait as the level says. Each shard
// is a run here, but the shards of one run are one towards that number, and wait
// from when they were handed in. Those of hive rent shards count one by one and
// have a machine at once. It gives each machine back once it is idle, but none
// while a run waits that it could take. At max, it rents them whether runs wait or
// not, and gives none back for being idle. For a spike that the user asked for, it
// rents once, up to the most of max. It rents nothing until it could read the
// figures. The dispatcher has it look every second, and says which runs wait and how
// the workers stand. It goes by the machines that AWS lists, so that a dispatcher
// that starts again knows those of the one before. It tells the dispatcher which
// those are, which then lists the others no more. What hive keeps for the name of a
// machine that has gone, such as its price, goes too.
//
// Nothing here holds up the dispatcher or ends it: what fails is said once, and
// tried again later. Neither is so for a launch at max that fails once the level
// has ended, or for what fails as the dispatcher stops. That AWS can't be reached
// while a run waits goes to the events file too, for the human's phone.

import { noteEvent } from "../card/events.ts";
import { AwsError, NoAws, UnreadableProfile, profileMark } from "./aws.ts";
import { LEVELS, readFigures } from "./figures.ts";
import type { Figures, Level, LevelFigures } from "./figures.ts";
import { NEVER_SET, levelAt, readLevels } from "./level.ts";
import { StillKept, SwitchedOn, forgetGone, giveBack, keptByName, keptFor, mayBeRented, mayBeRenting, mayHaveRented, rentUpTo, rentedInstances, rentedNamesOf, workerOn } from "./instances.ts";
import type { Instance } from "./instances.ts";
import { momentOf } from "./prices.ts";
import { bare } from "./reach.ts";
import type { RentingState } from "./reach.ts";
import type { GaveBack, Refused, Rented } from "./scaler-log.ts";
import { isTooOld, removeSpike, spikeAskedAt } from "./spike.ts";
import { isOf } from "./tiers.ts";

/** How often it looks, in milliseconds. docs/rented-machines.md names this time and the next three too. */
const EVERY = 15_000;

/** How long until it tries again what failed, in milliseconds. */
const AGAIN = 5 * 60_000;

/** How long until it tries again to rent a machine at a level that holds its machines, in milliseconds. */
const HOLD_AGAIN = 60_000;

/** How long a machine may be up with no worker connected, in milliseconds, and how long what is kept for a name stays with neither a machine nor a worker. */
const CONNECTS = 10 * 60_000;

/** How long a worker that is connected has to ask for a run, in milliseconds. It looks at its tools first, at its start and after each run. While a run waits, one that says that it can't run tests has as long, since it looks again every few seconds. docs/rented-machines.md names it too. */
export const ASKS = 60_000;

/** A run that the dispatcher has and that hasn't ended. */
export interface RunFact {
  /** What tells it from every other run. Each shard is a run of its own. */
  of: string;
  /** What it counts as towards the level's `burst`, where all that have the same are one. The shards of one run have it in common, and no other run has it. A shard that came of hive rent shards has one of its own, as a run that is no shard has. */
  countsAs: string;
  /** When it was handed in, in milliseconds since 1970, for a shard. The time that it waits counts from then, also once it has gone back in the queue. It is left out for a run that is no shard, whose time counts from when it last began to wait. */
  handedIn?: number;
  /** Whether a machine is rented for it however short it has waited, as for a shard that came of hive rent shards. It is left out for any other run. */
  skipsWait?: true;
  /** Whether a machine has it. */
  isTaken: boolean;
  /** Whether its hive test is connected. */
  isWanted: boolean;
  /** Whether a machine with no price is free to take it. */
  hasFree: boolean;
  /** Whether a machine that has a run now, rented or not, could take it after that, or one that has just ended a run and is about to ask for the next. */
  hasBusy: boolean;
  /** Whether the worker of that name isn't to get it, such as one that couldn't start it. */
  isRuledOut: (worker: string) => boolean;
}

/** A worker of another computer that is connected or has a run. */
export interface WorkerFact {
  name: string;
  /** `free` is one that asks for a run, `starting` one that is still to ask, `failing` one that says that it can't run tests, and `unable` one that gets none, since it is switched off or held. */
  stands: "busy" | "free" | "starting" | "failing" | "unable";
  /** Since when it has no run, in milliseconds since 1970. */
  since: number;
}

export interface Facts {
  runs: RunFact[];
  workers: WorkerFact[];
  /** Whether a worker on the machine of that name gets no runs once it connects. */
  getsNone: (name: string) => boolean;
}

/** A rented machine. */
export interface Machine {
  name: string;
  /** Since when it may have been without a worker, in milliseconds since 1970. */
  since: number;
  /** Whether it is being given back. */
  isLeaving: boolean;
}

/** How many machines to rent, and the names of those to give back: the ones that are idle, and the ones whose worker didn't connect in time. */
export interface Decision {
  rent: number;
  /** How many of the runs that a machine may be rented for by now have none free or on its way, also when the level's most lets fewer be rented. What is rented beyond them is spare, except at a level that holds its machines. */
  left: number;
  idle: string[];
  silent: string[];
}

/** The runs that wait for a machine. Each shard is one, also while a machine has another shard of its run. */
const waitingIn = (runs: RunFact[]) => runs.filter((run) => run.isWanted && !run.hasFree && !run.isTaken);

/** The workers that could take one of the runs that wait: those that ask for a run or are still to ask, and may get that one. */
function awaited({ runs, workers }: Facts): WorkerFact[] {
  const waiting = waitingIn(runs);
  return workers.filter(({ name, stands }) => (stands === "free" || stands === "starting") && waiting.some((run) => !run.isRuledOut(name)));
}

/** How many of the runs are left once each worker has one that may go to it, for as many of them as can. */
function leftOver(waiting: RunFact[], workers: string[]): number {
  const has = new Map<number, RunFact>();
  /** Finds a worker for the run, where one that has another run counts too when that finds a worker beside those that were `tried`. */
  const finds = (run: RunFact, tried: Set<number>): boolean =>
    workers.some((worker, i) => {
      if (tried.has(i) || run.isRuledOut(worker)) return false;
      tried.add(i);
      const other = has.get(i);
      if (other !== undefined && !finds(other, tried)) return false;
      has.set(i, run);
      return true;
    });
  return waiting.filter((run) => !finds(run, new Set())).length;
}

/** How the machine stands by its workers, of which two users on one machine have one each: the first that is there of a busy one, a free one and so on. */
function workerOf(workers: WorkerFact[], name: string): WorkerFact | undefined {
  const its = workers.filter((one) => isOf(one.name, name));
  return (["busy", "free", "starting", "failing", "unable"] as const).flatMap((stands) => its.find((one) => one.stands === stands) ?? [])[0];
}

/** Whether a run waits, or one of the rented machines of those names has one. */
const isInUse = ({ runs, workers }: Facts, names: string[]) => waitingIn(runs).length > 0 || names.some((name) => workerOf(workers, name)?.stands === "busy");

/** The machines of those names that a level with those figures keeps as spare while the rented ones are in use: those that have had no run for longest, so that one that has just ended a run doesn't take the place of another, which would then be given back. */
function sparesOf({ spares }: Figures, workers: WorkerFact[], names: string[]): string[] {
  return names
    .flatMap((name) => {
      const worker = workerOf(workers, name);
      return worker?.stands === "free" || worker?.stands === "starting" ? [{ name, since: worker.since }] : [];
    })
    .sort((a, b) => a.since - b.since)
    .slice(0, spares)
    .map(({ name }) => name);
}

/** What to do at `now` by the level, where `used` is when the rented machines were last in use before that, as isInUse says. The idle time of a spare counts from then. `awaitedAt` has when a run last waited that a worker on each machine could take, by the machine's name as bare() has it. No machine is given back while one does, and its idle time counts anew from then. `waitsSince` has since when each run waits, by its `of`. One that isn't there has just begun to. A shard goes by when it was handed in instead. `all` has the figures of every level. */
export function decide(level: Level, facts: Facts, machines: Machine[], now: number, used = 0, awaitedAt: ReadonlyMap<string, number> = new Map(), waitsSince: ReadonlyMap<string, number> = new Map(), all = LEVELS): Decision {
  const { runs, workers, getsNone } = facts;
  const figures = all[level];
  const { most, spares, idle, wait, burst, holds } = figures;
  const waiting = waitingIn(runs);
  /** The runs that a machine may be rented for: those that have waited for the level's time, those that have to wait for none, and those that no busy machine could take, since they gain nothing by it. Once as many wait as the level's `burst`, where the shards of one run are one as `countsAs` says, it is all of them, each shard too. Those that a rented machine is there for count towards that too, or renting would stop short once some are launched. */
  const isBurst = new Set(waiting.map(({ countsAs }) => countsAs)).size >= burst;
  const counting = waiting.filter(({ of, handedIn, skipsWait, hasBusy }) => isBurst || skipsWait || now - (handedIn ?? waitsSince.get(of) ?? now) >= wait || !hasBusy);
  const wanted = awaited(facts);
  const isKept = (name: string) => wanted.some((one) => isOf(one.name, name)) || now - (awaitedAt.get(bare(name)) ?? 0) < idle;
  const inUse = isInUse(facts, machines.map(({ name }) => name));
  const spareOnes = sparesOf(figures, workers, machines.flatMap(({ name, isLeaving }) => (isLeaving ? [] : [name])));
  const [idleOnes, silent] = [new Set<string>(), new Set<string>()];
  /** The workers that are free or on their way, and so take a run that waits. */
  const taking: string[] = [];
  for (const { name, since, isLeaving } of machines) {
    if (isLeaving) continue;
    const worker = workerOf(workers, name);
    if (worker === undefined) {
      if (now - since >= CONNECTS) silent.add(name);
      else if (!getsNone(name)) taking.push(workerOn(name));
    } else if (worker.stands !== "busy") {
      const idleSince = spareOnes.includes(name) ? Math.max(worker.since, inUse ? now : used) : worker.since;
      const hasAsks = worker.stands === "starting" || (worker.stands === "failing" && waiting.length > 0);
      if (now - idleSince >= (hasAsks ? Math.max(idle, ASKS) : idle)) {
        if (!isKept(name)) idleOnes.add(name); // One that is kept isn't counted on to take a run, since it had its time to.
      } else if (worker.stands === "free" || worker.stands === "starting") taking.push(worker.name);
    }
  }
  const left = leftOver(counting, taking);
  const beyond = taking.length - (counting.length - left); // Those that get none of the runs that count.
  const many = holds ? most : left + (inUse ? Math.max(0, spares - beyond) : 0);
  const rent = Math.max(0, Math.min(many, most - machines.length));
  return { rent, left, idle: [...idleOnes], silent: [...silent] };
}

/** What a look rents by: the level with its figures, how many runs are `left` as Decision has it, and how many machines were rented before. */
interface RentedBy {
  level: Level;
  figures: Figures;
  left: number;
  before: number;
}

/** A machine that was launched for sure, with when. */
interface Launch {
  name: string;
  at: number;
}

/** What is told beside a line on machines that were rented or given back, for what else says so, such as Herdr's Services tile. */
export interface Noted {
  /** How many other machines are rented: those that already were, or those that still are. */
  count: number;
  /** Why, without how many were rented. */
  reason: string;
}

/** A line with what is noted beside it, which one on a try to rent that failed has none of. */
type Kept = [line: Rented, noted: Noted] | [line: Refused];

/** The line on the machines that were launched, in that order, or none when there are none. */
const rentedLine = (its: Launch[], why: string, noted: Noted): Kept[] => (its.length === 0 ? [] : [[{ time: new Date(its.at(-1)!.at).toISOString(), did: "rented", machines: its.map(({ name }) => name), why }, noted]]);

/** The lines on the machines that a look launched by the level, in that order: one for each reason to rent. The first ones count for the runs that waited, and the others are the spares. */
function rentedLines({ level, figures: { most, holds }, left, before }: RentedBy, launches: Launch[]): Kept[] {
  if (holds) {
    const reason = `the level ${level} holds ${most}`;
    return rentedLine(launches, reason, { count: before, reason });
  }
  const [forRuns, spares] = [launches.slice(0, left), launches.slice(left)];
  const lineOf = (its: Launch[], count: number, reason: string) => rentedLine(its, `${reason}, with ${before} of ${most} rented`, { count, reason });
  return [...lineOf(forRuns, before, `${left} ${left === 1 ? "run" : "runs"} waited`), ...lineOf(spares, before + forRuns.length, spares.length === 1 ? "a spare" : `${spares.length} spares`)];
}

/** Why a machine that is idle is given back at the level, with the idle time that holds there. That of off is 0, so there the reason is the level itself. */
const idleReason = (level: Level, idle: number) => (level === "off" ? "the level went to off, and it had no run" : `idle for ${idle / 60_000} min, with no run waiting`);

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The line on a try to rent that has just failed, for the machine of that name, or for none that had one yet. */
const refusedLine = (name: string | null, error: unknown): Refused => ({ time: new Date().toISOString(), did: "refused", machines: name === null ? [] : [name], why: textOf(error) });

/** Why a machine couldn't be launched, without what differs from one launch to the next: its name, and the message that AWS encodes anew each time. The dispatcher goes by it too for what it notes for Herdr. */
export const reasonOf = (why: string) => why.replace(/\brent-[1-9][0-9]*\b/g, "").replace(/(Encoded authorization failure message: )\S+/g, "$1");

interface Scaler {
  /** Notes which workers are connected, and looks whether to rent or give back when it is time to and the last look is done. It doesn't wait for that. */
  look: () => void;
  /** Notes which runs wait now, for whoever has just handed one in, given one out or put one back. A run that was taken and is back by the next look() would otherwise pass for one that waited all along. */
  noteWaits: () => void;
  /** This computer slept, so when each worker was last connected isn't known any more. */
  slept: () => void;
  /** How it rents, for whoever asks the dispatcher. `hasConnected` says whether a worker on the machine of that name has connected since the dispatcher started, by which a machine is starting or not. `isLeftFree` says whether one there has `isKept` in its WorkerState, and a spare that has isn't counted, since hive test leaves it out already. */
  state: (hasConnected: (name: string) => boolean, isLeftFree: (name: string) => boolean) => RentingState;
  /** Why it rents no machine for a run that waits, whatever the level, or null when nothing but the level keeps it from that. */
  cantRent: () => string | null;
  /** How many more machines a run could get at the level, as `mayCome` of State has it, or 0 for none. The level is given, since the one that was read at the last look may be another by now. `hasConnected` is as for `state`. */
  mayCome: (level: Level, hasConnected: (name: string) => boolean) => number;
  /** Ends all that goes on, and waits until it has. A machine that is being given back and still has its instance is kept. */
  stop: () => Promise<void>;
}

/** Rents and gives back by what `facts` says, which is null while the dispatcher can't tell yet which runs wait. `listed` is told at each look that AWS answers, and at no other, with the names of the machines that AWS lists, and gives back the names of those that the dispatcher lists no more since then. `keep` is told what a look rented and why, and each try to rent that failed, in the order of their times, once its renting has ended, and of each machine that was given back and why, once it has gone. For a line on what was rented or given back, it is told what is `noted` beside it too. `looked` is told once each look is done, with the names of the machines that are being given back by then, and of all that are rented, also one that was launched and that AWS doesn't list yet, or null when AWS couldn't say. */
export function openScaler(facts: () => Facts | null, says: (text: string) => void, listed: (names: string[]) => string[], keep: (line: Rented | Refused | GaveBack, noted?: Noted) => void, looked: (leaving: string[], rented: string[] | null) => void): Scaler {
  /** Since when it has noted which workers are connected, with no sleep between. */
  let began = Date.now();
  const stopping = new AbortController();
  const { signal } = stopping;
  /** The levels as it last read them. A level that was set for a while ends by the clock, also when the file can't be read by then. */
  let levels = NEVER_SET;
  try {
    levels = readLevels(); // Which machines are spare is asked for before the first look too.
  } catch {
    // The first look says why.
  }
  /** What each level does, as it last read it, or null when it never could. Then it rents nothing, since the figures that the user set aren't known, and goes by the defaults for all else. It is read apart from the levels, so that one file that can't be read doesn't keep the other from counting. An idle time that can't be told is the one that it last had, and at first the default. */
  let figures: LevelFigures | null = null;
  /** Why it couldn't read them as it last tried to. It counts only while `figures` is null. */
  let noFigures: string | null = null;
  try {
    figures = readFigures().figures;
  } catch (error) {
    noFigures = textOf(error); // The first look says it.
  }
  const figuresAt = (level: Level): Figures => (figures ?? LEVELS)[level];
  let last = began;
  let looking: Promise<void> | null = null;
  /** The names of the machines that were rented when AWS last could say, with those that were launched since and without those given back. */
  let rented: string[] = [];
  /** Whether AWS could say at the last look. It is false before the first one. */
  let isListed = false;
  /** The names of the machines that are rented, as far as is known. While AWS can't say, those that have a price count too, since the dispatcher may have just started, or one may have been rented by hand. When the prices can't be read either, those with a worker count that have such a name. */
  const known = (now: Facts | null) => (isListed ? rented : [...new Set([...rented, ...(mayBeRented() ?? rentedNamesOf(now?.workers.map(({ name }) => name) ?? []))])]);
  /** When the rented machines were last in use, as isInUse says. It is noted each second, as `seen` is. */
  let used = 0;
  /** When a run last waited that a worker on each machine could take, by the machine's name as bare() has it. It is noted each second too, and not as a run is handed in, since one that is taken at once doesn't count. */
  const awaitedAt = new Map<string, number>();
  /** Since when each run waits, by its `of`. */
  const waitsSince = new Map<string, number>();
  /** When each machine was launched that no look has seen AWS list yet, by its name. */
  const launched = new Map<string, number>();
  /** When a worker was last connected on each machine, by its name as bare() has it. It is noted each second, also while AWS can't say which machines there are. */
  const seen = new Map<string, number>();
  const leaving = new Map<string, Promise<void>>();
  /** What hive keeps for each name with neither a machine nor a worker by it, as keptByName has it, and since when it has been so at each look. */
  const missing = new Map<string, { kept: string; since: number }>();
  /** The names of machines that have gone for which taking away what hive keeps failed, so that it is tried again without waiting for CONNECTS, each with what was kept for it right after that, as keptFor has it. */
  const stuck = new Map<string, string>();
  /** What failed last, by what was tried, with when it may be tried again. `reason` is what tells whether it was said: `why`, or what reasonOf makes of it for a launch. */
  const failed = new Map<string, { why: string; reason: string; until: number }>();
  /** The names whose machine couldn't be launched, or for which that can't be told, or whose machine is no longer there, while the level holds its machines, with when another may be rented in its place. `refused` is null for one that is no longer there. Otherwise it is why the machine couldn't be launched, or why that can't be told. One whose time is over stays until another launch was tried in its place. */
  const again = new Map<string, { until: number; refused: string | null }>();
  /** Each reason that was said for a launch that failed while the level holds its machines, as reasonOf has it. They are kept until no name is left in `again`, and not by name, since the launch in place of one that failed can fail for another reason. */
  const saidReasons = new Set<string>();
  /** What was said of launch templates that aren't there while the level holds its machines. */
  const skipped = new Set<string>();

  /** Notes why it failed, and says so unless that was said and is still so. A launch that fails for the same `reason` as one under another name is the same. */
  const fails = (what: string, error: unknown, pause = AGAIN) => {
    if (signal.aborted) return;
    const why = textOf(error);
    const reason = what === "rent" || what === "hold" ? reasonOf(why) : why;
    const isSaid = [...failed.values()].some((one) => one.reason === reason);
    failed.set(what, { why, reason, until: Date.now() + pause });
    if (!isSaid) says(why);
  };
  const isPaused = (what: string) => Date.now() < (failed.get(what)?.until ?? 0);
  /** Why AWS couldn't say which machines are rented, or why one couldn't be rented, or null when nothing failed. */
  const whyNot = () => (failed.get("list") ?? failed.get("rent") ?? failed.get("hold"))?.why ?? [...again.values()].flatMap((one) => one.refused ?? [])[0] ?? null;

  /** The profile with which a look last asked AWS for the machines, as profileMark has it. Once another holds, a look doesn't wait for AGAIN after that failed. */
  let askedWith: string | null = null;
  /** Why AWS can't be reached, or the profile to ask it with can't be read, and whether the events file has it, or null once AWS has answered a look. At off, where AWS may not be asked, it stays as it was. */
  let outage: { why: string; isTold: boolean } | null = null;
  /** Writes to the events file that no machine can be rented, once for each outage, at the first look at which a run waits and the level isn't off. */
  const tellOutage = () => {
    if (outage === null || outage.isTold || signal.aborted || levelAt(levels, Date.now()) === "off") return;
    const waiting = waitingIn(facts()?.runs ?? []).length;
    if (waiting === 0) return;
    outage.isTold = true;
    const summary = `${outage.why} ${waiting === 1 ? "1 run waits." : `${waiting} runs wait.`}`;
    noteEvent("cant-rent", () => ({ summary }));
  };

  const readAgain = () => {
    try {
      levels = readLevels();
      failed.delete("level");
    } catch (error) {
      fails("level", error); // The levels stay as they were.
    }
    try {
      const { figures: now, noIdle } = readFigures();
      failed.delete("figures");
      for (const level of Object.keys(noIdle) as Level[]) now[level].idle = figuresAt(level).idle; // It stays as it was.
      figures = now;
      const [why] = Object.values(noIdle);
      if (why === undefined) failed.delete("idle");
      else fails("idle", why);
    } catch (error) {
      noFigures = textOf(error);
      fails("figures", error); // The figures stay as they were.
    }
  };
  const holdsNow = () => figuresAt(levelAt(levels, Date.now())).holds;

  /** What to do now by the level, as decide says, with nothing to rent while the figures of the levels never could be read. */
  const decideNow = (level: Level, now: Facts, machines: Machine[]): Decision => {
    const decision = decide(level, now, machines, Date.now(), used, awaitedAt, waitsSince, figures ?? LEVELS);
    return figures === null ? { ...decision, rent: 0 } : decision;
  };

  /** Whether no machine is to be rented yet in place of the one of that name. */
  const isLater = (name: string) => Date.now() < (again.get(name)?.until ?? 0);

  /** Takes out the first of the names in whose place a machine may be rented by now, if there is one. */
  const takeOutOne = () => {
    const name = [...again.keys()].find((one) => !isLater(one));
    if (name !== undefined) again.delete(name);
  };

  /** How rentUpTo rents at a level that holds its machines. */
  const holding = {
    goesOn: () => {
      readAgain();
      return holdsNow();
    },
    onMissing: (line: string) => {
      if (!skipped.has(line)) says(line);
      skipped.add(line);
    },
  };

  /** Notes that the machine of that name couldn't be launched at a level that holds its machines, and says why unless that was said. */
  const failsToHold = (name: string, error: unknown) => {
    const why = textOf(error);
    const reason = reasonOf(why);
    takeOutOne();
    again.set(name, { until: Date.now() + HOLD_AGAIN, refused: why });
    if (!saidReasons.has(reason)) says(why);
    saidReasons.add(reason);
  };

  /** How many machines to rent now, of `all` that are to be rented beside `its`: without the ones that are to wait, at a level that `holds` its machines. */
  const nowOf = (all: number, its: Machine[], holds: boolean) => (holds ? all - [...again.keys()].filter((name) => isLater(name) && !its.some((one) => one.name === name)).length : all);

  /** Whether the level would rent a machine now, while AWS can't say which there are. Each that `known` names and that has no worker counts as on its way, however long it has had none, so one that has gone still does. */
  const wouldRent = () => {
    const now = facts();
    if (now === null || signal.aborted) return false;
    const level = levelAt(levels, Date.now());
    const { holds } = figuresAt(level);
    if (isPaused(holds ? "hold" : "rent")) return false;
    const machines = known(now).map((name) => ({ name, since: Date.now(), isLeaving: leaving.has(name) }));
    return nowOf(decideNow(level, now, machines).rent, machines, holds) > 0;
  };

  const noteSeen = ({ workers }: Facts) => {
    const now = Date.now();
    for (const { name } of workers) seen.set(bare(name), now);
    for (const [name, at] of [...seen]) if (now - at >= CONNECTS) seen.delete(name); // It changes nothing any more.
  };
  const noteAwaited = (now: Facts) => {
    const there = new Set(now.workers.map(({ name }) => bare(name)));
    for (const name of [...awaitedAt.keys()]) if (!there.has(name)) awaitedAt.delete(name); // One that connects anew begins anew.
    for (const { name } of awaited(now)) awaitedAt.set(bare(name), Date.now());
  };
  const noteWaits = ({ runs }: Facts) => {
    const waiting = new Set(waitingIn(runs).map(({ of }) => of));
    for (const of of [...waitsSince.keys()]) if (!waiting.has(of)) waitsSince.delete(of); // One that waits again begins anew.
    for (const of of waiting) if (!waitsSince.has(of)) waitsSince.set(of, Date.now());
  };
  const machinesIn = (instances: Instance[]): Machine[] => {
    const now = Date.now();
    for (const { name } of instances) launched.delete(name);
    for (const [name, at] of [...launched]) if (now - at >= CONNECTS) launched.delete(name); // It never was, or has ended.
    return [
      ...instances.map(({ name, since }) => ({ name, since: Math.max(since, began, seen.get(bare(name)) ?? 0) })),
      ...[...launched].map(([name, since]) => ({ name, since })),
    ].map((one) => ({ ...one, isLeaving: leaving.has(one.name) }));
  };

  /** Takes away what hive keeps for the names of machines that have gone: at once for those that were `dropped` from the dispatcher's list, and for any other once it was missing for CONNECTS with the same kept for it, since a price that was just set is for a machine that is still to be launched. What couldn't be taken away is tried again after AGAIN. Nothing goes while another hive rents, or when one `wasRenting` as AWS was asked, since it gives a machine its price before the launch. A later look takes it away then. */
  const forgetMissing = (instances: Instance[], { workers }: Facts, dropped: string[], wasRenting: boolean) => {
    const now = Date.now();
    const isThere = (name: string) => instances.some((one) => one.name === name) || workers.some((one) => isOf(one.name, name)) || launched.has(name) || leaving.has(name);
    noteChanged(); // It may have changed while AWS answered.
    const keptNow = keptByName();
    for (const name of [...missing.keys()]) if (!keptNow.has(name) || isThere(name)) missing.delete(name);
    for (const [name, kept] of keptNow) if (!isThere(name) && missing.get(name)?.kept !== kept) missing.set(name, { kept, since: now });
    for (const name of [...stuck.keys()]) if (isThere(name)) isDone(name);
    const old = [...missing].filter(([name, { since }]) => now - Math.max(since, began, seen.get(bare(name)) ?? 0) >= CONNECTS).map(([name]) => name);
    const due = [...new Set([...stuck.keys(), ...dropped.filter((name) => !isThere(name)), ...old])].filter((name) => !isPaused(`forget ${name}`)); // The first two count also when the file that has the name can't be read.
    if (due.length === 0 || wasRenting) return;
    const onDone = (name: string, error: unknown) => {
      if (error === null) return isDone(name);
      isStuck(name);
      fails(`forget ${name}`, error);
    };
    try {
      forgetGone(due, onDone);
    } catch (error) {
      for (const name of due) onDone(name, error);
    }
  };
  /** Notes that what is kept for the name now couldn't be taken away. */
  const isStuck = (name: string) => void stuck.set(name, keptFor(name));
  /** Notes that nothing is to be tried again for the name any more. */
  const isDone = (name: string) => {
    stuck.delete(name);
    failed.delete(`forget ${name}`);
  };
  /** Ends that a name is stuck, so that one of the form that rented machines have waits for CONNECTS anew and any other keeps what it has, once something else is kept for it, or nothing, since what is set for it from then on is for a machine that is still to be launched. That a file with its name can be read again counts too, since whether its line is an old one can't be told. It is looked at each second, also while AWS can't be reached, so that the same price that is taken away and set again is seen to be a new one. */
  const noteChanged = () => {
    for (const [name, kept] of [...stuck]) {
      if (keptFor(name) === kept) continue;
      isDone(name);
      missing.delete(name);
    }
  };

  /** Starts to give the machine back, for the reason `why` that the look had, since the level may be another once it has gone. */
  const startGivingBack = (name: string, why: string, isSilent: boolean) => {
    const what = `give back ${name}`;
    if (isPaused(what)) return;
    /** Notes that the machine has gone. One that is leaving still counts as rented, also when AWS lists it no more. */
    const keepGone = () => {
      rented = rented.filter((one) => one !== name);
      const others = new Set([...rented, ...leaving.keys()]);
      others.delete(name);
      keep({ time: new Date().toISOString(), did: "gave-back", machines: [name], why }, { count: others.size, reason: why });
    };
    const done = async () => {
      try {
        await giveBack(name, { say: says, stop: signal, breaks: signal });
        keepGone();
        failed.delete(what);
        if (isSilent) says(`No worker on ${name} was connected for ${CONNECTS / 60_000} minutes, so its machine was terminated.`);
      } catch (error) {
        if (error instanceof SwitchedOn) says(error.message); // The next look goes by how the machine stands then.
        else {
          if (error instanceof StillKept) {
            keepGone();
            isStuck(name);
            failed.set(`forget ${name}`, { why: error.why, reason: error.why, until: Date.now() + AGAIN }); // It is said with the rest of the error.
          }
          fails(what, error);
        }
      } finally {
        leaving.delete(name);
      }
    };
    leaving.set(name, done());
  };

  /** Notes that the machine of that name was launched, or for false may have been. */
  const noteLaunch = (name: string, isSure: boolean, launches: Launch[]) => {
    launched.set(name, Date.now());
    rented.push(name);
    if (isSure) launches.push({ name, at: Date.now() });
  };

  /** Keeps the lines of a look, in the order of their times. */
  const keepAll = (lines: Kept[]) => {
    for (const [line, noted] of lines.sort(([a], [b]) => Date.parse(a.time) - Date.parse(b.time))) keep(line, noted);
  };

  /** Takes the spike that was asked for away, so that no look takes it again, and gives back whether that worked. Why it didn't is said once. */
  const dropSpike = () => {
    try {
      removeSpike();
      failed.delete("spike");
      return true;
    } catch (error) {
      fails("spike", error);
      return false;
    }
  };

  /** Whether a spike was asked for that this look is to take. One that is too old is dropped, and that is said, and so is one at a level that has no use for it, with nothing said. While the figures of the levels never could be read, any other is left for a later look. */
  const hasSpike = () => {
    let asked: number | null;
    try {
      asked = spikeAskedAt();
    } catch (error) {
      fails("spike", error);
      return false;
    }
    if (asked === null) {
      failed.delete("spike");
      return false;
    }
    if (!takesSpikes()) {
      dropSpike();
      return false;
    }
    if (!isTooOld(asked, Date.now())) return figures !== null;
    if (dropSpike()) says(`A spike that was asked for at ${momentOf(asked)} was too old, so nothing was rented.`);
    return false;
  };
  const takesSpikes = () => levelAt(levels, Date.now()) !== "off" && !holdsNow();

  /** Rents for the spike that was asked for, on spot only, until as many machines are rented as max holds, by its figure as the spike is taken. Each that can't be launched has its line and isn't tried again, and the level doesn't wait after it. While another hive rents, the spike is left for the next look. */
  const rentSpiked = async () => {
    /** How many machines were rented before, and how many are to be in all, once the spike is taken. */
    let by = null as { before: number; most: number } | null;
    let isDropped = false;
    let hasBegun = false;
    const launches: Launch[] = [];
    const refusals: Refused[] = [];
    const said = new Set<string>();
    const sayOnce = (why: string) => {
      const reason = reasonOf(why);
      if (!said.has(reason)) says(why);
      said.add(reason);
    };
    const many = (there: Instance[]) => {
      isDropped = dropSpike(); // Before the first launch, so that a dispatcher that starts again doesn't rent for it too.
      readAgain();
      if (!isDropped || !takesSpikes()) return 0;
      by = { before: machinesIn(there).length, most: figuresAt("max").most };
      return Math.max(0, by.most - by.before);
    };
    const holds = {
      goesOn: () => {
        readAgain();
        return levelAt(levels, Date.now()) !== "off"; // Which would give each back at once.
      },
      onMissing: sayOnce,
    };
    const onRefused = (name: string, error: unknown) => {
      hasBegun = true;
      if (signal.aborted || !holds.goesOn()) return; // The launch was held back, or what came of it isn't said, as at max.
      refusals.push(refusedLine(name, error));
      sayOnce(textOf(error));
    };
    const onLaunch = (name: string, isSure: boolean) => {
      hasBegun = true;
      noteLaunch(name, isSure, launches);
    };
    try {
      await rentUpTo(many, { says, onLaunch, onRefused, stop: signal, holds });
    } catch (error) {
      if (!signal.aborted) {
        if (!hasBegun && (isDropped || dropSpike())) refusals.push(refusedLine(null, error));
        sayOnce(textOf(error));
      }
    }
    const reason = "you spiked";
    keepAll([...(by === null ? [] : rentedLine(launches, `${reason}, with ${by.before} of ${by.most} rented`, { count: by.before, reason })), ...refusals.map((line): Kept => [line])]);
  };

  const lookNow = async () => {
    readAgain();
    const isSpiked = hasSpike();
    if (holdsNow()) failed.delete("rent"); // What failed at another level doesn't hold this one up.
    else {
      failed.delete("hold");
      again.clear();
      saidReasons.clear();
      skipped.clear();
    }
    if (levelAt(levels, Date.now()) === "off" && !mayHaveRented()) {
      failed.delete("list");
      failed.delete("rent");
      [rented, isListed] = [[], true];
      missing.clear(); // Or a price that is set later would go by when the last machine of its name went.
      for (const name of [...stuck.keys()]) isDone(name);
      return;
    }
    const profile = profileMark(); // Read before AWS is asked, so that one that is set while aws runs counts as another.
    if (isPaused("list") && profile === askedWith && !isSpiked) return tellOutage();
    askedWith = profile;
    const wasRenting = mayBeRenting();
    let instances: Instance[];
    try {
      instances = await rentedInstances(undefined, signal);
      failed.delete("list");
      outage = null;
    } catch (error) {
      isListed = false;
      missing.clear(); // Whether a machine by one of the names was there meanwhile can't be told.
      const isDropped = isSpiked && !signal.aborted && dropSpike();
      if (isDropped || wouldRent()) keep(refusedLine(null, error));
      fails("list", error);
      outage = error instanceof AwsError || error instanceof NoAws || error instanceof UnreadableProfile ? { why: error.message, isTold: outage?.isTold ?? false } : null; // Any other error is of what AWS answered.
      return tellOutage();
    }
    const now = facts();
    if (now === null || signal.aborted) return;
    const dropped = listed(instances.map(({ name }) => name));
    const machines = machinesIn(instances);
    forgetMissing(instances, now, dropped, wasRenting);
    const before = rented;
    [rented, isListed] = [machines.map(({ name }) => name), true];
    for (const name of [...failed.keys()]) if (name.startsWith("give back ") && !rented.includes(name.slice("give back ".length))) failed.delete(name);
    const level = levelAt(levels, Date.now()); // It may have ended while AWS answered.
    const { holds, most } = figuresAt(level);
    for (const name of rented) again.delete(name);
    if (rented.length >= most) again.clear(); // None is missing any more, such as when the last ones were rented by hand.
    if (again.size === 0) saidReasons.clear();
    if (holds) for (const name of before) if (!rented.includes(name) && !leaving.has(name) && !again.has(name)) again.set(name, { until: Date.now() + HOLD_AGAIN, refused: null }); // Such as one that AWS took back, or that someone gave back by hand.
    const { rent, idle, silent } = decideNow(level, now, machines);
    for (const name of idle) startGivingBack(name, idleReason(level, figuresAt(level).idle), false);
    for (const name of silent) startGivingBack(name, `no worker was connected for ${CONNECTS / 60_000} min`, true);
    if (isSpiked) return rentSpiked(); // The level goes on renting at the next look.
    const what = holds ? "hold" : "rent";
    if (isPaused(what) && level !== "off") return;
    if (nowOf(rent, machines, holds) <= 0) {
      failed.delete(what); // None is to be rented now.
      return;
    }
    let by = null as RentedBy | null;
    const launches: Launch[] = [];
    /** Asked anew once no other hive rents, since one may have just then. A level that rents in the other way may hold by then, and the next look goes by that one. */
    const many = (there: Instance[]) => {
      const then = facts();
      if (then === null || holdsNow() !== holds) return 0;
      const its = machinesIn(there);
      const levelThen = levelAt(levels, Date.now());
      const { rent: all, left } = decideNow(levelThen, then, its);
      by = { level: levelThen, figures: figuresAt(levelThen), left, before: its.length };
      return Math.max(0, nowOf(all, its, holds));
    };
    const refusals: Refused[] = [];
    /** Whether the launch of a machine was begun, so that a failure is that machine's, if any's. */
    let hasBegun = false;
    const onRefused = (name: string, error: unknown) => {
      hasBegun = true;
      if (signal.aborted || (holds && !holding.goesOn())) return; // The launch was held back, or what came of it isn't said, since no other is tried in its place.
      refusals.push(refusedLine(name, error));
      if (holds) failsToHold(name, error); // At another level, it is thrown.
    };
    const onLaunch = (name: string, isSure: boolean) => {
      hasBegun = true;
      noteLaunch(name, isSure, launches);
      if (isSure) takeOutOne(); // For one that may not be there, failsToHold does.
    };
    try {
      await rentUpTo(many, { says, onLaunch, onRefused, stop: signal, ...(holds ? { holds: holding } : {}) });
      failed.delete(what);
    } catch (error) {
      if (!hasBegun && !signal.aborted) refusals.push(refusedLine(null, error));
      fails(what, error, holds ? HOLD_AGAIN : AGAIN);
    }
    keepAll([...(by === null ? [] : rentedLines(by, launches)), ...refusals.map((line): Kept => [line])]); // Those on what was rented too when a later launch failed.
  };

  /** The names of the rented machines that are starting, as `starting` of RentingState counts them, or none while AWS can't say which there are. */
  const startingNow = (hasConnected: (name: string) => boolean) => (isListed ? rented.filter((name) => !leaving.has(name) && !hasConnected(name)) : []);
  const cantRent = () => (figures === null ? noFigures : whyNot());

  return {
    look: () => {
      const now = signal.aborted ? null : facts();
      if (now === null) return;
      noteSeen(now);
      noteAwaited(now);
      noteWaits(now);
      noteChanged();
      if (isInUse(now, known(now))) used = Date.now();
      if (looking !== null || Date.now() - last < EVERY) return;
      last = Date.now();
      looking = lookNow()
        .then(() => void failed.delete("look"), (error: unknown) => fails("look", error))
        .finally(() => {
          looking = null;
          looked([...leaving.keys()], isListed ? rented : null);
        });
    },
    noteWaits: () => {
      const now = facts();
      if (now !== null) noteWaits(now);
    },
    slept: () => void (began = Date.now()),
    state: (hasConnected, isLeftFree) => {
      const now = facts();
      const names = known(now);
      const spare = now !== null && isInUse(now, names) ? sparesOf(figuresAt(levelAt(levels, Date.now())), now.workers, names.filter((name) => !leaving.has(name))).filter((name) => !isLeftFree(name)).length : 0;
      const starting = startingNow(hasConnected).length;
      const givenBack = isListed ? leaving.size : 0;
      return { rented: isListed ? rented.length : null, why: whyNot(), ...(spare === 0 ? {} : { spare }), ...(starting === 0 ? {} : { starting }), ...(givenBack === 0 ? {} : { leaving: givenBack }) };
    },
    cantRent,
    mayCome: (level, hasConnected) => {
      if (level === "off" || cantRent() !== null) return 0;
      const now = facts();
      return startingNow(hasConnected).filter((name) => now?.getsNone(name) !== true).length + Math.max(0, figuresAt(level).most - known(now).length);
    },
    stop: async () => {
      stopping.abort();
      await Promise.allSettled([looking, ...leaving.values()]);
    },
  };
}
