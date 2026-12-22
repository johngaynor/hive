// Rents machines at AWS while runs wait, and gives each back once it is idle, by
// the level that the user set. The dispatcher has it look every second, and says
// which runs wait and how the workers stand. It goes by the machines that AWS
// lists, so that a dispatcher that starts again knows those of the one before.
//
// Nothing here holds up the dispatcher or ends it: what fails is said once, and
// tried again later.

import { LEVELS, levelNow } from "./level.ts";
import type { Level } from "./level.ts";
import { giveBack, mayHaveRented, rentUpTo, rentedInstances } from "./instances.ts";
import type { Instance } from "./instances.ts";
import type { RentingState } from "./reach.ts";
import { isOf } from "./tiers.ts";

/** How often it looks, in milliseconds. docs/rented-machines.md names this time and the next two too. */
const EVERY = 15_000;

/** How long until it tries again what failed, in milliseconds. */
const AGAIN = 5 * 60_000;

/** How long a machine may be up with no worker connected, in milliseconds. */
const CONNECTS = 10 * 60_000;

/** How long a worker that is connected has to ask for a run, in milliseconds. It looks at its tools first, at its start and after each run. */
const ASKS = 60_000;

/** A run that the dispatcher has and that hasn't ended. */
export interface RunFact {
  /** What the shards of one run have in common, and no other run has. */
  of: string;
  /** Whether a machine has it. */
  isTaken: boolean;
  /** Whether its hive test is connected. */
  isWanted: boolean;
  /** Whether a machine with no price is free to take it. */
  hasFree: boolean;
}

/** A worker of another computer that is connected or has a run. */
export interface WorkerFact {
  name: string;
  /** `free` is one that asks for a run, `starting` one that is still to ask, and `unable` one that gets none, since it is switched off, held or can't run tests. */
  stands: "busy" | "free" | "starting" | "unable";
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
  idle: string[];
  silent: string[];
}

/** How many runs wait for a machine, where the shards of one run are one, which waits only while no machine has any of them. */
function waitingIn(runs: RunFact[]): number {
  const taken = new Set(runs.filter(({ isTaken }) => isTaken).map((run) => run.of));
  return new Set(runs.filter((run) => run.isWanted && !run.hasFree && !taken.has(run.of)).map((run) => run.of)).size;
}

/** How the machine stands by its workers, of which two users on one machine have one each: the first that is there of a busy one, a free one and so on. */
function workerOf(workers: WorkerFact[], name: string): WorkerFact | undefined {
  const its = workers.filter((one) => isOf(one.name, name));
  return (["busy", "free", "starting", "unable"] as const).flatMap((stands) => its.find((one) => one.stands === stands) ?? [])[0];
}

/** What to do at `now` by the level. */
export function decide(level: Level, { runs, workers, getsNone }: Facts, machines: Machine[], now: number): Decision {
  const { most, idle } = LEVELS[level];
  const [idleOnes, silent] = [new Set<string>(), new Set<string>()];
  let taking = 0;
  for (const { name, since, isLeaving } of machines) {
    if (isLeaving) continue;
    const worker = workerOf(workers, name);
    if (worker === undefined) {
      if (now - since >= CONNECTS) silent.add(name);
      else if (!getsNone(name)) taking++;
    } else if (worker.stands !== "busy") {
      if (now - worker.since >= (worker.stands === "starting" ? Math.max(idle, ASKS) : idle)) idleOnes.add(name);
      else if (worker.stands !== "unable") taking++;
    }
  }
  const rent = Math.max(0, Math.min(waitingIn(runs) - taking, most - machines.length));
  return { rent, idle: [...idleOnes], silent: [...silent] };
}

export interface Scaler {
  /** Looks whether to rent or give back, when it is time to and the last look is done. It doesn't wait for that. */
  look: () => void;
  /** How it rents, for whoever asks the dispatcher. */
  state: () => RentingState;
  /** Ends all that goes on, and waits until it has. A machine that is being given back and still has its instance is kept. */
  stop: () => Promise<void>;
}

/** Rents and gives back by what `facts` says, which is null while the dispatcher can't tell yet which runs wait. */
export function openScaler(facts: () => Facts | null, says: (text: string) => void): Scaler {
  const began = Date.now();
  const stopping = new AbortController();
  const { signal } = stopping;
  let level: Level = "off";
  let last = began;
  let looking: Promise<void> | null = null;
  /** The machines that are rented, as far as is known, or null when AWS couldn't say. */
  let rented: string[] | null = null;
  /** When each machine was launched that AWS doesn't list yet, by its name. */
  const launched = new Map<string, number>();
  /** When a worker was last connected on each instance, by its ID. */
  const seen = new Map<string, number>();
  const leaving = new Map<string, Promise<void>>();
  /** What failed last, by what was tried, with when it may be tried again. */
  const failed = new Map<string, { why: string; until: number }>();

  /** Notes why it failed, and says so unless that was said and is still so. */
  const fails = (what: string, error: unknown) => {
    if (signal.aborted) return;
    const why = error instanceof Error ? error.message : String(error);
    const isSaid = [...failed.values()].some((one) => one.why === why);
    failed.set(what, { why, until: Date.now() + AGAIN });
    if (!isSaid) says(why);
  };
  const isPaused = (what: string) => Date.now() < (failed.get(what)?.until ?? 0);

  const machinesIn = (instances: Instance[], { workers }: Facts): Machine[] => {
    const now = Date.now();
    for (const { id, name } of instances) {
      launched.delete(name);
      if (workerOf(workers, name) !== undefined) seen.set(id, now);
    }
    for (const id of [...seen.keys()]) if (!instances.some((one) => one.id === id)) seen.delete(id);
    for (const [name, at] of [...launched]) if (now - at >= CONNECTS) launched.delete(name); // It never was, or has ended.
    return [
      ...instances.map(({ id, name, since }) => ({ name, since: Math.max(since, began, seen.get(id) ?? 0) })),
      ...[...launched].map(([name, since]) => ({ name, since })),
    ].map((one) => ({ ...one, isLeaving: leaving.has(one.name) }));
  };

  const startGivingBack = (name: string, isSilent: boolean) => {
    const what = `give back ${name}`;
    if (isPaused(what)) return;
    const done = async () => {
      try {
        await giveBack(name, { say: says, stop: signal, breaks: signal });
        failed.delete(what);
        rented = rented?.filter((one) => one !== name) ?? null;
        if (isSilent) says(`No worker on ${name} was connected for ${CONNECTS / 60_000} minutes, so its machine was terminated.`);
      } catch (error) {
        fails(what, error);
      } finally {
        leaving.delete(name);
      }
    };
    leaving.set(name, done());
  };

  const lookNow = async () => {
    try {
      level = levelNow();
      failed.delete("level");
    } catch (error) {
      fails("level", error); // The level stays as it was.
    }
    if (level === "off" && !mayHaveRented()) {
      failed.delete("list");
      failed.delete("rent");
      rented = [];
      return;
    }
    if (isPaused("list")) return;
    let instances: Instance[];
    try {
      instances = await rentedInstances(undefined, signal);
      failed.delete("list");
    } catch (error) {
      rented = null;
      return fails("list", error);
    }
    const now = facts();
    if (now === null || signal.aborted) return;
    const machines = machinesIn(instances, now);
    rented = machines.map(({ name }) => name);
    for (const name of [...failed.keys()]) if (name.startsWith("give back ") && !rented.includes(name.slice("give back ".length))) failed.delete(name);
    const { rent, idle, silent } = decide(level, now, machines, Date.now());
    for (const name of idle) startGivingBack(name, false);
    for (const name of silent) startGivingBack(name, true);
    if (isPaused("rent") && level !== "off") return;
    if (rent === 0) {
      failed.delete("rent"); // Nothing waits for it any more.
      return;
    }
    /** Asked anew once no other hive rents, since one may have just then. */
    const many = (there: Instance[]) => {
      const then = facts();
      return then === null ? 0 : decide(level, then, machinesIn(there, then), Date.now()).rent;
    };
    const onLaunch = (name: string) => {
      launched.set(name, Date.now());
      rented?.push(name);
    };
    try {
      await rentUpTo(many, { says, taken: () => [...launched.keys()], onLaunch, stop: signal });
      failed.delete("rent");
    } catch (error) {
      fails("rent", error);
    }
  };

  return {
    look: () => {
      if (signal.aborted || looking !== null || Date.now() - last < EVERY || facts() === null) return;
      last = Date.now();
      looking = lookNow()
        .then(() => void failed.delete("look"), (error: unknown) => fails("look", error))
        .finally(() => (looking = null));
    },
    state: () => ({ rented: rented?.length ?? null, why: failed.get("list")?.why ?? failed.get("rent")?.why ?? null }),
    stop: async () => {
      stopping.abort();
      await Promise.allSettled([looking, ...leaving.values()]);
    },
  };
}
