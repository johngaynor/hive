// The machines that are rented at AWS now, as AWS itself has them: each instance
// with the tag hive-rent=yes that is pending or running. So one whose worker
// never connected is among them. What rented machines cost, by when their workers
// were connected, is in rented.ts. It also rents such machines, from the launch
// templates that the user made at AWS, and gives them back.

import { randomInt } from "node:crypto";
import { statSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { HiveError } from "../error.ts";
import { hiveFolder } from "../files.ts";
import { isHeld, lock } from "../lock.ts";
import { AwsError, LIMIT, UnreadableAnswer, aws } from "./aws.ts";
import { asArgument, forgetMarks, heldNames, isOffIn, keepHeld, offNames, switchMachine } from "./off.ts";
import { connectedFirst, isThere, isThisComputer, momentOf, othersIn, pricedIn, pricedNames, pricesText, removePrice, setPrice, table } from "./prices.ts";
import { DISPATCHING, OWN, dispatcherFile, dispatcherHere, isName, isOwnName } from "./reach.ts";
import { whenFree } from "./runs.ts";
import { standsHere } from "./stands.ts";
import type { Stand, Stands } from "./stands.ts";
import { isOf, removeTier, setTier, tierLines, tiersText } from "./tiers.ts";

/** How often the dispatcher is asked how a machine stands that is given back, in milliseconds. */
const EVERY = 1000;

/** How long a dispatcher may give no answer meanwhile, in milliseconds. One that starts again takes some seconds. */
const PATIENCE = 60_000;

/** How long after a dispatcher last did something it may be starting again, though it holds no lock, in milliseconds. It lets go of its lock just before the new code takes its place. */
const RESTART = 10_000;

/** How long the worker has to go once its instance is terminated, in milliseconds. The dispatcher can take about a minute to miss one that fell silent. */
const GONE_LIMIT = 120_000;

/** A machine that is rented at AWS. */
export interface Instance {
  id: string;
  /** Its Name tag in one line, or its ID when it has none or an empty one. */
  name: string;
  /** Such as c8g.2xlarge. */
  kind: string;
  isSpot: boolean;
  /** Since when it is up, in milliseconds since 1970. */
  since: number;
}

/** The part of what `aws ec2 describe-instances` answers that is read here. */
interface Described {
  Reservations: { Instances: { InstanceId: string; InstanceType: string; LaunchTime: string; InstanceLifecycle?: string; Tags?: { Key: string; Value: string }[] }[] }[];
}

/** The machines that are rented now, by name, with rent-2 before rent-10. It throws a HiveError as aws does, which has `limit` milliseconds to answer and is ended by `stop`, and which gets that `profile` in place of the one that is set, with `isAlone` as aws has it. */
export async function rentedInstances(limit = LIMIT, stop?: AbortSignal, profile?: string, isAlone = false): Promise<Instance[]> {
  const { Reservations } = (await aws(["ec2", "describe-instances", "--filters", "Name=tag:hive-rent,Values=yes", "Name=instance-state-name,Values=pending,running"], limit, stop, profile, isAlone)) as Described;
  return Reservations.flatMap(({ Instances }) => Instances)
    .map((one) => ({
      id: one.InstanceId,
      name: one.Tags?.find(({ Key }) => Key === "Name")?.Value.replace(/\s+/g, " ").trim() || one.InstanceId, // The tag can be there and be empty, and a line break in it would pass for another machine's line.
      kind: one.InstanceType,
      isSpot: one.InstanceLifecycle === "spot", // One on demand has none.
      since: Date.parse(one.LaunchTime),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

/** How machines are given back, with the times in milliseconds. */
interface GivingBack {
  /** Called with each line on how it goes. */
  say: (text: string) => void;
  /** Ends each wait. A machine whose instance isn't terminated by then is kept. */
  stop: AbortSignal;
  /** Ends aws too while it runs, for the dispatcher, which has little time to end. A machine that aws was just then terminating may be gone all the same. */
  breaks?: AbortSignal;
  /** How long until the dispatcher is asked again. */
  every?: number;
  /** How long a dispatcher that was there may give no answer, as while it starts again. */
  patience?: number;
  /** How long the worker has to go once its instance is terminated. */
  limit?: number;
}

/**
 * Gives the rented machine called `only` back, or every one for null, all at the same time. Each gets no new runs, and
 * its instance is terminated once it has no run. What hive keeps for its name goes once its worker has gone. It
 * throws a HiveError when no machine is called so, when aws can't say which there are, and, once it is done with the
 * others, for those that couldn't be given back.
 */
export async function giveBack(only: string | null, how: GivingBack): Promise<void> {
  let instances: Instance[];
  try {
    instances = await rentedInstances(LIMIT, how.breaks);
  } catch (error) {
    throw how.stop.aborted || (error instanceof AwsError && error.isInterrupted) ? new HiveError(STOPPED) : error; // A Ctrl-C reaches aws too, which can end before hive hears its own, and is all that went wrong then.
  }
  const names = [...new Set(instances.map(({ name }) => name))].filter((name) => only === null || name === only);
  if (names.length === 0) {
    if (only !== null) throw new HiveError(`No rented machine is called ${only}.`);
    return how.say("No machine is rented.");
  }
  const ended = await Promise.allSettled(names.map((name) => giveOneBack(name, instances.filter((one) => one.name === name).map(({ id }) => id), how)));
  const errors = ended.flatMap((one) => (one.status === "rejected" ? [one.reason as unknown] : []));
  const unexpected = errors.find((error) => !(error instanceof HiveError));
  if (unexpected !== undefined) throw unexpected;
  if (errors.length === 1) throw errors[0]; // As it is, so that the dispatcher can tell a SwitchedOn.
  if (errors.length > 0) throw new HiveError(errors.map((error) => (error as HiveError).message).join("\n"));
}

const STOPPED = "hive was stopped.";

/** That someone switched the machine on while it was being given back, so it stays. */
export class SwitchedOn extends HiveError {}

/** That a machine was given back, but what hive kept for its name couldn't be taken away, and `why`. */
export class StillKept extends HiveError {
  why: string;
  constructor(name: string, why: string) {
    super(`${name} was given back. What hive kept for its name may still be there. ${why}`);
    this.why = why;
  }
}

/** Gives the machine called `name` back, whose instances have those IDs. It has more than one when two were launched with one name. */
async function giveOneBack(name: string, ids: string[], how: GivingBack): Promise<void> {
  let wasOff = false;
  /** The dispatcher's name for the machine once it is switched off, or null while it isn't, as when it has no worker. */
  let worker: string | null = null;
  try {
    wasOff = isOffNow(name);
    worker = await switchedOff(name, how);
    if (worker !== null) await untilFree(name, how);
    if (how.stop.aborted) throw new HiveError(STOPPED);
    await aws(["ec2", "terminate-instances", "--instance-ids", ...ids], LIMIT, how.breaks);
  } catch (error) {
    if (!isSaid(error) || error instanceof SwitchedOn) throw error;
    const stands = wasOff ? "It is still switched off for test runs." : worker === null ? "" : await onAgain(worker);
    throw new HiveError(`${error.message}\n${name} wasn't given back. ${stands}`.trimEnd());
  }
  if (worker !== null) await untilGone(name, how);
  let wrong: string | null = null;
  try {
    forget(name);
  } catch (error) {
    if (!isSaid(error)) throw error;
    wrong = error.message;
  }
  how.say(`Gave ${name} back.`);
  if (wrong !== null) throw new StillKept(name, wrong);
}

/**
 * Takes away what hive keeps for the name of a rented machine that is no longer there: whether it is switched off or
 * held, its tier and its price. The price goes last, so that when something fails before that, a later look at the
 * prices still finds the machine. It throws a HiveError when one of the files can't be read or saved. It asks no
 * dispatcher and waits for nothing in between, since several machines are given back at the same time.
 */
function forget(name: string): void {
  if (isOwn(name) || !isName(name)) return; // Nothing is kept for a name that no worker can have, such as one with a space.
  forgetMarks(name);
  removeTier(name);
  if (!isThisComputer(name)) removePrice(name);
}

/** Takes away what hive keeps for the names of those rented machines, as forget does, and tells `onDone` of each, with what went wrong or null. While another hive rents machines, it takes nothing away and tells of none, since that one may be renting one of those names. It throws as takeRenting does. */
export function forgetGone(names: string[], onDone: (name: string, error: unknown) => void): void {
  const free = takeRenting();
  if (free === null) return;
  try {
    for (const name of names) {
      let wrong: unknown = null;
      try {
        forget(name);
      } catch (error) {
        wrong = error;
      }
      onDone(name, wrong);
    }
  } finally {
    free();
  }
}

/** Whether another hive rents machines now. When that can't be told, one may. */
export function mayBeRenting(): boolean {
  try {
    return isHeld(dispatcherFile("renting"), RENTING);
  } catch {
    return true;
  }
}

/** What hive keeps for machines, each by the name that the file has: a tier, a price, and that it is switched off or held. A file that can't be read gives none. */
function keptLines(): [worker: string, what: string][] {
  const files: (() => [worker: string, what: string][])[] = [
    () => offNames().map((name) => [name, "off"]),
    () => heldNames().map((name) => [name, "held"]),
    () => tierLines(tiersText()).map(({ name, tier }) => [name, `tier ${tier}`]),
    () => pricedIn(pricesText()).map(({ name, price }) => [name, `$${price}`]),
  ];
  return files.flatMap((linesOf) => {
    try {
      return linesOf();
    } catch {
      return [];
    }
  });
}

/** What hive keeps for each name of the form that rented machines have, as a text that is another one once any of it changes. A name for which it keeps nothing isn't there. */
export function keptByName(): Map<string, string> {
  const kept = new Map<string, string>();
  for (const [worker, what] of keptLines()) {
    const name = rentedNameOf(worker);
    if (name !== null) kept.set(name, `${kept.get(name) ?? ""}${what}\n`);
  }
  return kept;
}

/** What hive keeps for the machine of that name, which can have any form, as such a text, or an empty one for nothing. */
export const keptFor = (name: string) => keptLines().flatMap(([worker, what]) => (isOf(worker, name) ? [`${what}\n`] : [])).join("");

/** Whether what went wrong is for the person who runs hive: a HiveError, or a file or a command that the system refused. Anything else is a bug. */
const isSaid = (error: unknown): error is Error => error instanceof HiveError || (error as NodeJS.ErrnoException).syscall !== undefined;

/** What it says, with a full stop, which the system's own errors have none of. */
const asSentence = ({ message }: Error) => message.replace(/\.?$/, ".");

/** Switches the machine off when it has a worker that is there or has a run, and gives back the dispatcher's name for it, or null when it has none or no dispatcher runs. It waits for a dispatcher that is starting again, since a run goes on meanwhile. */
async function switchedOff(name: string, { stop, every = EVERY, patience = PATIENCE }: GivingBack): Promise<string | null> {
  const end = Date.now() + patience;
  while (!stop.aborted) {
    try {
      const stands = await standsHere();
      const all = workersOf(stands, name);
      const isWorking = isThere(connectedFirst(othersIn(stands)), name) || all.some(({ state }) => state === "busy"); // After a start, the dispatcher knows of a run before it has heard from its worker.
      if (all.length > 0 && isWorking) {
        await switchMachine(all[0]!.name, true);
        return all[0]!.name;
      }
      if (stands !== null || !isAround()) return null;
    } catch (error) {
      if (!(error instanceof HiveError) || !hasEnded()) throw error; // Otherwise the dispatcher has ended since it was asked, and the next look says whether it is starting again.
    }
    if (Date.now() >= end) throw notBack(patience);
    await pause(every, stop);
  }
  return null;
}

/** Whether no dispatcher can be asked now. When one of its files can't be read, that isn't known, and what went wrong before is still what to say. */
function hasEnded(): boolean {
  try {
    return dispatcherHere() === null;
  } catch {
    return false;
  }
}

/** Whether a dispatcher that couldn't be asked just now is there all the same: it holds its lock, or it did something so short ago that it may only have let go of that to start again. */
function isAround(): boolean {
  const did = statSync(dispatcherFile("did.jsonl"), { throwIfNoEntry: false })?.mtimeMs ?? 0; // The last that it writes, with the lock still held, is that it stopped, or a machine that it rented or gave back as it stopped.
  return isHeld(dispatcherFile("lock"), DISPATCHING) || Date.now() - did < RESTART;
}

const notBack = (patience: number) => new HiveError(`The dispatcher is starting or stopping, and gave no answer in ${patience / 1000} seconds.`);

/** Whether the machine is switched off. It throws a HiveError when the file can't be read. */
function isOffNow(name: string): boolean {
  return !isOwn(name) && isOffIn(offNames(), name);
}

/** The names under which the machine is held, and why that can't be told, or nothing when it can. */
function heldNow(name: string): { held: string[]; unread: string } {
  if (isOwn(name)) return { held: [], unread: "" };
  try {
    return { held: heldNames().filter((one) => isOf(one, name)), unread: "" };
  } catch (error) {
    return { held: [], unread: (error as Error).message };
  }
}

/** The workers of the machine called `name`, or none for a name of this computer, whose own worker is on no rented machine. */
function workersOf(stands: Stands | null, name: string): Stand[] {
  if (isOwn(name)) return [];
  return (stands?.machines.slice(1) ?? []).filter((one) => isOf(one.name, name));
}

const isOwn = (name: string) => name === OWN || isOwnName(name);

/** Switches a machine that is kept on for test runs, and gives back what to say of it. One that was held still is. When it can't be switched on, or whether it is held can't be told, that is said, and why. */
async function onAgain(name: string): Promise<string> {
  const { held, unread } = heldNow(name);
  try {
    await switchMachine(name, false);
    if (held.length > 0) keepHeld(held);
  } catch (error) {
    if (!isSaid(error)) throw error;
    return `It still gets no test runs, and can't be switched on: ${asSentence(error)} hive machine on ${asArgument(name)} does that later.`;
  }
  const stands = held.length > 0 ? "It is held, as it was." : unread === "" ? "It gets test runs again." : "It is switched on again.";
  return `${stands} ${unread}`.trim();
}

/** Whether the machine was switched on since. A file that can't be read says nothing of that, and the dispatcher goes by what it read before. */
function isOnAgain(name: string): boolean {
  try {
    return !isOffNow(name);
  } catch {
    return false;
  }
}

/** Waits until the machine has no run and can get none, which is once the dispatcher has read that it is off. One that has stopped, and doesn't start again in time, gives out no runs. It throws a SwitchedOn when someone switches the machine on meanwhile, since it can then get runs for good, and a HiveError when the dispatcher runs, or is starting or stopping, and goes on giving no answer. */
async function untilFree(name: string, { say, stop, every = EVERY, patience = PATIENCE }: GivingBack): Promise<void> {
  let hasSaid = false;
  let answered = Date.now();
  while (!stop.aborted) {
    let stands: Stands | null = null;
    let failure: HiveError | null = null;
    try {
      stands = await standsHere();
    } catch (error) {
      if (!(error instanceof HiveError)) throw error;
      failure = error;
    }
    if (stands !== null) {
      answered = Date.now();
      const its = workersOf(stands, name);
      if (its.every(({ state, isOff }) => state !== "busy" && isOff === true)) return;
      if (isOnAgain(name)) throw new SwitchedOn(`${name} was switched on for test runs while it was being given back, so it stays.`);
      if (!hasSaid && its.some(({ state }) => state === "busy")) {
        say(`Waiting for the run on ${name} to end.`);
        hasSaid = true;
      }
    } else if (Date.now() - answered >= patience) {
      if (failure !== null) throw failure;
      if (isAround()) throw notBack(patience);
      return;
    }
    await pause(every, stop);
  }
}

/** Waits until the machine's worker has gone, for `limit` at most. */
async function untilGone(name: string, { stop, every = EVERY, limit = GONE_LIMIT }: GivingBack): Promise<void> {
  const end = Date.now() + limit;
  while (!stop.aborted && Date.now() < end) {
    const stands = await standsHere().catch(() => null); // One that gives no answer may only be starting again.
    if (stands !== null && !workersOf(stands, name).some(({ state, isConnected }) => state === "busy" || isConnected === true)) return;
    await pause(every, stop);
  }
}

const pause = (time: number, stop: AbortSignal) => setTimeout(time, undefined, { signal: stop }).catch(() => {}); // It is only ever stopped.

/** A launch template at AWS, and what a machine from it is. */
interface Template {
  name: string;
  kind: string;
  isSpot: boolean;
  /** In dollars for an hour, as hive machine price takes it. */
  price: string;
}

/** The launch templates, in the order in which they are tried. docs/rented-machines.md has them too. */
const TEMPLATES: Template[] = [
  { name: "hive-rent-arm64", kind: "c8g.2xlarge", isSpot: true, price: "0.16" },
  { name: "hive-rent-x86_64", kind: "c7i.2xlarge", isSpot: true, price: "0.19" },
  { name: "hive-rent-x86_64-on-demand", kind: "c7i.2xlarge", isSpot: false, price: "0.357" },
];

/** The tier of a rented machine, behind the user's own. */
const TIER = "4";

/** How many machines are rented at the same time at most, by hand and at any level. docs/rented-machines.md names it too. */
export const MOST = 32;

/** The name of the worker on a rented machine, by the machine's name. */
export const workerOn = (name: string) => `ubuntu@${name}`;

/** The name of the rented machine that the worker is on, by the dispatcher's name for the worker, or null when it hasn't the form of one: rent- and a number from 1, as rent/boot.sh takes it. It goes by the exact text and not by bare(), so that a machine of the user's own never passes for a rented one. */
export function rentedNameOf(worker: string): string | null {
  const name = worker.slice(worker.lastIndexOf("@") + 1);
  return /^rent-[1-9][0-9]*$/.test(name) ? name : null;
}

/** The names of the rented machines among those that the workers are on, each once. */
export const rentedNamesOf = (workers: string[]) => [...new Set(workers.flatMap((worker) => rentedNameOf(worker) ?? []))];

/** The codes with which AWS says that it has no room for a machine now, or that the spot quota is used up. */
const NO_ROOM = ["InsufficientInstanceCapacity", "MaxSpotInstanceCountExceeded"];

/** The code with which AWS says that there is no launch template of that name. */
const NO_TEMPLATE = "InvalidLaunchTemplateName.NotFoundException";

/** What is so while the lock of rentMachines is held. */
const RENTING = "another hive is renting machines";

/** How many machines are launched at the same time at most, at a level that holds its machines and for a spike. docs/rented-machines.md names it too. */
const AT_ONCE = 8;

/** How long rentMachines waits, in milliseconds. */
const WAITS = {
  /** For aws to launch a machine. aws tries again by itself when AWS has no room, which takes a while. */
  launch: 120_000,
  /** Until AWS lists each machine that was launched. */
  listed: 60_000,
  /** Between two looks. */
  look: 1000,
};

/**
 * Rents as many machines as `count` says, each from the first template that AWS
 * has room for, and tells `says` of each as soon as it is launched. It throws a
 * HiveError, having launched none, when `count` is no whole number from 1 up, when
 * there would be more than MOST machines, and as rentedInstances and standsHere
 * do. It also throws one at the first machine that can't be launched, and then
 * those before it stay. One hive rents at a time, and another waits for it.
 * `onRented` is told of each machine that was launched.
 */
export async function rentMachines(count: string, says: (line: string) => void, waits = WAITS, onRented: (name: string) => void = () => {}): Promise<void> {
  if (!/^[1-9][0-9]*$/.test(count)) throw new HiveError(`hive rent up takes a whole number from 1 up, such as 2, and ${count} is none.`);
  const free = await lockRenting(says, waits.look);
  await rentLocked(free, () => Number(count), { says, waits, onLaunch: (name, isSure) => isSure && onRented(name) });
}

/**
 * Rents for the dispatcher, as rentMachines does: as many machines as `count`
 * says for those that are rented by then. While another hive rents, it rents
 * none. `onLaunch` is told of each machine that is or may be launched,
 * `onRefused` of each that can't be or of which that can't be told, and `stop`
 * ends it with those that were launched by then. It throws as rentMachines does,
 * but when there would be more than MOST machines, it rents only up to that.
 * With `holds`, it launches on spot only, some at the same time, and one that
 * can't be launched keeps no other from being, and isn't thrown.
 */
export async function rentUpTo(count: (rented: Instance[]) => number, how: Pick<Renting, "says" | "onLaunch" | "onRefused" | "stop" | "holds">): Promise<void> {
  const free = takeRenting();
  if (free !== null) await rentLocked(free, count, { ...how, waits: WAITS, mayRentFewer: true });
}

/** How rentLocked rents. */
interface Renting {
  says: (line: string) => void;
  waits: typeof WAITS;
  /** Whether it rents up to MOST machines when it is to rent more than that leaves. Otherwise it rents none then, and throws. */
  mayRentFewer?: boolean;
  /** Told of each machine that is launched, or for false may be. */
  onLaunch: (name: string, isSure: boolean) => void;
  /** Told of each machine whose launch was begun and failed, was held back since `stop` or `goesOn` of `holds` ended it, or can't be told to have worked, and why. The names whose turn hadn't come by then aren't told. */
  onRefused?: (name: string, error: unknown) => void;
  stop?: AbortSignal;
  /** That a level has it rent which holds its machines, or a spike. */
  holds?: Holding;
}

/** What rentLocked asks and tells while it rents for a level that holds its machines, or for a spike. */
interface Holding {
  /** Whether it is still to rent for that. It is asked before each launch. */
  goesOn: () => boolean;
  /** Told that a launch template isn't there, each time that this is found. */
  onMissing: (line: string) => void;
}

/** Rents as rentMachines says, and frees the lock that it holds with `free` once AWS lists the machines. */
async function rentLocked(free: () => void, count: (rented: Instance[]) => number, how: Renting): Promise<void> {
  const launched = new Set<string>();
  const onLaunch = (name: string, isSure: boolean) => {
    launched.add(name);
    how.onLaunch(name, isSure);
  };
  try {
    const missing = new Map<string, string>();
    const names = await freeNames(count, how);
    const { holds, stop } = how;
    /** Rents one after the other, until no name is left, or `stop` or `goesOn` of `holds` ends it. Without `holds`, it throws at the first that can't be launched. */
    const rentsOn = async () => {
      while (names.length > 0 && !stop?.aborted && holds?.goesOn() !== false) {
        const name = names.shift()!;
        try {
          await rentAs(name, missing, { ...how, onLaunch });
        } catch (error) {
          how.onRefused?.(name, error);
          if (holds === undefined) throw error;
        }
      }
    };
    await Promise.all(Array.from({ length: holds === undefined ? 1 : AT_ONCE }, rentsOn));
  } finally {
    try {
      await untilListed(launched, how.waits, how.stop);
    } finally {
      free();
    }
  }
}

/** Takes the lock of rentMachines, once no other hive has it, and gives back what frees it. It throws as takeRenting does. */
async function lockRenting(says: (line: string) => void, look: number): Promise<() => void> {
  const free = takeRenting();
  if (free !== null) return free;
  says("Another hive is renting machines, so this one waits until it is done.");
  return whenFree(takeRenting, look);
}

/** Takes the lock of rentMachines and gives back what frees it, or null when another hive has it. It throws a HiveError when the lock can't be read or written. */
function takeRenting(): (() => void) | null {
  const file = dispatcherFile("renting");
  try {
    hiveFolder("dispatcher"); // No dispatcher may have run here yet.
    return lock(file, RENTING);
  } catch (error) {
    if (error instanceof HiveError) throw error;
    throw new HiveError(`hive can't take the lock ${file}, which has one hive rent at a time: ${(error as Error).message}`);
  }
}

/** The names of the form that rented machines have which have a price, as each has that hive rented and that isn't given back yet, or null when the prices can't be read. */
export function mayBeRented(): string[] | null {
  try {
    return rentedNamesOf(pricedNames(pricesText()));
  } catch {
    return null;
  }
}

/** Whether a rented machine may be there, by mayBeRented. One may when the prices can't be read. */
export const mayHaveRented = () => mayBeRented()?.length !== 0;

/** Names for new machines, drawn at random, as many as `counted` says for the machines that are rented now. None is that of a rented machine, of a worker that the dispatcher lists, also of one that has gone, or of a machine with a price, which one has that was launched and that AWS doesn't list yet. It throws a HiveError when there would be more than MOST machines, but with `mayRentFewer` it gives only as many names as are left up to that. */
async function freeNames(counted: (rented: Instance[]) => number, { stop, mayRentFewer = false }: Renting): Promise<string[]> {
  const instances = await rentedInstances(LIMIT, stop);
  const count = counted(instances);
  if (count === 0) return [];
  const known = connectedFirst(othersIn(await standsHere()));
  for (const { name } of known) if (rentedNameOf(name) !== null) isThere(known, name); // It throws for a dispatcher of an older hive, before anything is set.
  const priced = pricedNames(pricesText());
  if (!mayRentFewer && instances.length + count > MOST) throw new HiveError(`hive rents ${MOST} machines at most, and ${instances.length} are rented now.`);
  const names = new Set<string>();
  while (names.size < Math.min(count, MOST - instances.length)) {
    const name = `rent-${randomInt(10_000, 100_000)}`;
    const isTaken = instances.some((one) => one.name === name) || [...known.map((one) => one.name), ...priced].some((worker) => isOf(worker, name));
    if (!isTaken) names.add(name);
  }
  return [...names];
}

/** Launches the machine `name` from the first template that AWS has room for, of those on spot with `holds`, with its tier and price set before. `missing` has what AWS said of each template that isn't there, which isn't tried again, and gets those found here. `onLaunch` is told once the machine is or may be launched. It throws a HiveError when it isn't launched, as notRented gives it, or when that can't be told, and then the tier and the price stay. */
async function rentAs(name: string, missing: Map<string, string>, { says, waits, onLaunch, stop, holds }: Renting): Promise<void> {
  const worker = workerOn(name);
  const refused: string[] = [];
  let hasPrice = false; // Whether this hive gave it one.
  for (const template of TEMPLATES.filter(({ isSpot }) => isSpot || holds === undefined)) {
    const gone = missing.get(template.name);
    if (gone !== undefined) {
      refused.push(`${template.name}: ${gone}`);
      continue;
    }
    try {
      await setTier(worker, TIER);
      await setPrice(worker, template.price);
      hasPrice = true;
      if (stop?.aborted || holds?.goesOn() === false) throw new HiveError(STOPPED); // So that its price goes again.
      await launch(name, template, waits.launch, stop);
    } catch (error) {
      const unsure = error instanceof UnreadableAnswer ? `${error.message} So` : error instanceof AwsError && error.isUnanswered ? `${error.said}, so` : null;
      if (unsure !== null) {
        onLaunch(name, false); // There may be a machine, which then costs what its price says.
        throw new HiveError(`${unsure} hive can't tell whether ${name} was launched from ${template.name}. See whether hive rent lists it before you rent again.`);
      }
      if (!(error instanceof AwsError) || error.code === null) throw notRented(name, hasPrice, refused, (error as Error).message);
      refused.push(`${template.name}: ${error.said}`);
      if (error.code === NO_TEMPLATE) {
        missing.set(template.name, error.said);
        (holds?.onMissing ?? says)(`There is no launch template called ${template.name} at AWS, so it is skipped.`);
      } else if (!NO_ROOM.includes(error.code)) break;
      continue;
    }
    onLaunch(name, true);
    says(`Rented ${name}, a ${template.kind} ${template.isSpot ? "on spot" : "on demand"} at $${template.price} an hour. It takes runs in a minute or two.`);
    return;
  }
  throw notRented(name, hasPrice, refused);
}

/** Takes the tier of a machine that wasn't launched away, and its price when it `hasPrice`, and gives the error to end with: what AWS said to each template that it `refused`, then `why` when something else ended it, and that the price may still be there when it can't be taken away. */
function notRented(name: string, hasPrice: boolean, refused: string[], why?: string): HiveError {
  const lines = refused.length === 0 ? [] : [`No machine was rented as ${name}. AWS said:`, ...refused.map((one) => `  ${one}`)];
  if (why !== undefined) lines.push(why);
  try {
    removeTier(workerOn(name));
  } catch {
    // The dispatcher takes away later what is kept for a name with no machine.
  }
  try {
    if (hasPrice) removePrice(workerOn(name));
  } catch (error) {
    const { message } = error as Error;
    lines.push(`Its price may still be there.${message === why ? "" : ` ${message}`}`); // What AWS said is still to be read.
  }
  return new HiveError(lines.join("\n"));
}

/** Launches a machine from the template, with the name by which it joins and the tag by which rentedInstances finds it. It throws as aws does. */
async function launch(name: string, template: Template, limit: number, stop?: AbortSignal): Promise<void> {
  const tags = `ResourceType=instance,Tags=[{Key=Name,Value=${name}},{Key=hive-rent,Value=yes}]`;
  await aws(["ec2", "run-instances", "--launch-template", `LaunchTemplateName=${template.name}`, "--tag-specifications", tags], limit, stop);
}

/** Waits until AWS lists each of those machines, or for `listed` at most, or until `stop`. It may do so only some time after a launch, and before that the next hive that rents wouldn't count them, so that there could be more than MOST. */
async function untilListed(names: Set<string>, { listed, look }: typeof WAITS, stop?: AbortSignal): Promise<void> {
  const left = new Set(names);
  const end = Date.now() + listed;
  for (let rest = listed; left.size > 0 && rest > 0 && !stop?.aborted; rest = end - Date.now()) {
    try {
      for (const { name } of await rentedInstances(Math.min(rest, LIMIT), stop)) left.delete(name);
    } catch (error) {
      if (!(error instanceof HiveError)) throw error; // One that aws gives changes nothing about what was launched.
    }
    if (left.size > 0) await setTimeout(Math.max(0, Math.min(look, end - Date.now())), undefined, { signal: stop }).catch(() => {}); // It is only ever stopped.
  }
}

/** A line for each machine that is rented now, with its kind, spot or on demand, since when it is up and whether its worker is connected, or what to say when there is none. With no dispatcher, no worker is connected. It throws a HiveError as aws and standsHere do, and when the dispatcher is of an older hive, which can't say who is connected. */
export async function rentedText(): Promise<string> {
  const instances = await rentedInstances();
  if (instances.length === 0) return "No machine is rented.";
  const known = connectedFirst(othersIn(await standsHere()));
  return table(instances.map(({ name, kind, isSpot, since }) => [name, kind, isSpot ? "spot" : "on demand", `since ${momentOf(since)}`, isThere(known, name) ? "connected" : "not connected"]));
}
