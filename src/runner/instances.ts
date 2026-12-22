// The machines that are rented at AWS now, as AWS itself has them: each instance
// with the tag hive-rent=yes that is pending or running. So one whose worker
// never connected is among them. They are listed and given back here. What rented
// machines cost, by when their workers were connected, is in rented.ts.

import { statSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { HiveError } from "../error.ts";
import { isHeld } from "../lock.ts";
import { aws } from "./aws.ts";
import { asArgument, heldText, isOffIn, keepHeld, namesIn, offText, switchMachine } from "./off.ts";
import { connectedFirst, isThere, momentOf, othersIn, table } from "./prices.ts";
import { DISPATCHING, OWN, dispatcherFile, dispatcherHere, isOwnName } from "./reach.ts";
import { standsHere } from "./stands.ts";
import type { Stand, Stands } from "./stands.ts";
import { isOf } from "./tiers.ts";

/** How often the dispatcher is asked how a machine stands that is given back, in milliseconds. */
const EVERY = 1000;

/** How long a dispatcher may give no answer meanwhile, in milliseconds. One that starts again takes some seconds. */
const PATIENCE = 60_000;

/** How long after a dispatcher last did something it may be starting again, though it holds no lock, in milliseconds. It lets go of its lock just before the new code takes its place. */
const RESTART = 10_000;

/** How long the worker has to go once its instance is terminated, in milliseconds. The dispatcher can take about a minute to miss one that fell silent. */
const LIMIT = 120_000;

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

/** The machines that are rented now, by name, with rent-2 before rent-10. It throws a HiveError as aws does. */
export async function rentedInstances(): Promise<Instance[]> {
  const { Reservations } = (await aws(["ec2", "describe-instances", "--filters", "Name=tag:hive-rent,Values=yes", "Name=instance-state-name,Values=pending,running"])) as Described;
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
export interface GivingBack {
  /** Called with each line on how it goes. */
  say: (text: string) => void;
  /** Ends each wait. A machine whose instance isn't terminated by then is kept. */
  stop: AbortSignal;
  /** How long until the dispatcher is asked again. */
  every?: number;
  /** How long a dispatcher that was there may give no answer, as while it starts again. */
  patience?: number;
  /** How long the worker has to go once its instance is terminated. */
  limit?: number;
}

/**
 * Gives the rented machine called `only` back, or every one for null, all at the same time. Each gets no new runs, and
 * its instance is terminated once it has no run. It is switched on again once its worker has gone, so that another
 * machine can have its name. It throws a HiveError when no machine is called so, when aws can't say which there are,
 * and, once it is done with the others, for those that couldn't be given back.
 */
export async function giveBack(only: string | null, how: GivingBack): Promise<void> {
  let instances: Instance[];
  try {
    instances = await rentedInstances();
  } catch (error) {
    throw how.stop.aborted ? new HiveError(STOPPED) : error; // A Ctrl-C reaches aws too, and is all that went wrong then.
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
  if (errors.length > 0) throw new HiveError(errors.map((error) => (error as HiveError).message).join("\n"));
}

const STOPPED = "hive was stopped.";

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
    await aws(["ec2", "terminate-instances", "--instance-ids", ...ids]);
  } catch (error) {
    if (!isSaid(error)) throw error;
    const stands = wasOff ? "It is still switched off for test runs." : worker === null ? "" : await onAgain(worker, true);
    throw new HiveError(`${error.message}\n${name} wasn't given back. ${stands}`.trimEnd());
  }
  if (worker !== null) await untilGone(name, how);
  const wrong = await freed(name, worker ?? name);
  how.say(`Gave ${name} back.`);
  if (wrong !== "") throw new HiveError(`${name} was given back. ${wrong}`);
}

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
      if (!(error instanceof HiveError) || dispatcherHere() !== null) throw error; // Otherwise the dispatcher has ended since it was asked, and the next look says whether it is starting again.
    }
    if (Date.now() >= end) throw notBack(patience);
    await pause(every, stop);
  }
  return null;
}

/** Whether a dispatcher that couldn't be asked just now is there all the same: it holds its lock, or it did something so short ago that it may only have let go of that to start again. */
function isAround(): boolean {
  const did = statSync(dispatcherFile("did.jsonl"), { throwIfNoEntry: false })?.mtimeMs ?? 0; // That it stopped is the last that it writes.
  return isHeld(dispatcherFile("lock"), DISPATCHING) || Date.now() - did < RESTART;
}

const notBack = (patience: number) => new HiveError(`The dispatcher is starting or stopping, and gave no answer in ${patience / 1000} seconds.`);

/** Frees the name of a machine whose instance is terminated: it is no longer switched off or held. `worker` is the machine's name there. Gives back what went wrong, or nothing. */
async function freed(name: string, worker: string): Promise<string> {
  try {
    const { held, unread } = heldNow(name);
    return isOffNow(name) || held.length > 0 ? await onAgain(worker, false) : unread;
  } catch (error) {
    if (!isSaid(error)) throw error;
    return `${asSentence(error)} It may still get no test runs, and hive machine on ${asArgument(worker)} switches it on then.`;
  }
}

/** Whether the machine is switched off. It throws a HiveError when the file can't be read. */
function isOffNow(name: string): boolean {
  if (isOwn(name)) return false;
  try {
    return isOffIn(namesIn(offText()), name);
  } catch (error) {
    throw new HiveError(`Which machines are switched off can't be told, since ${dispatcherFile("off")} can't be read: ${(error as Error).message}`);
  }
}

/** The names under which the machine is held, and why that can't be told, or nothing when it can. */
function heldNow(name: string): { held: string[]; unread: string } {
  if (isOwn(name)) return { held: [], unread: "" };
  try {
    return { held: namesIn(heldText()).filter((one) => isOf(one, name)), unread: "" };
  } catch (error) {
    return { held: [], unread: `Whether it is held can't be told, since ${dispatcherFile("held")} can't be read: ${(error as Error).message}` };
  }
}

/** The workers of the machine called `name`, or none for a name of this computer, whose own worker is on no rented machine. */
function workersOf(stands: Stands | null, name: string): Stand[] {
  if (isOwn(name)) return [];
  return (stands?.machines.slice(1) ?? []).filter((one) => isOf(one.name, name));
}

const isOwn = (name: string) => name === OWN || isOwnName(name);

/** Switches the machine on for test runs, and gives back what to say of one that `isKept`, or else nothing. That it is held ends only with its instance. When it can't be switched on, or whether it is held can't be told, that is said, and why. */
async function onAgain(name: string, isKept: boolean): Promise<string> {
  const { held, unread } = heldNow(name);
  try {
    await switchMachine(name, false);
    if (isKept && held.length > 0) keepHeld(held);
  } catch (error) {
    if (!isSaid(error)) throw error;
    return `It still gets no test runs, and can't be switched on: ${asSentence(error)} hive machine on ${asArgument(name)} does that later.`;
  }
  const stands = !isKept ? "" : held.length > 0 ? "It is held, as it was." : unread === "" ? "It gets test runs again." : "It is switched on again.";
  return `${stands} ${unread}`.trim();
}

/** Waits until the machine has no run and can get none, which is once the dispatcher has read that it is off. One that has stopped, and doesn't start again in time, gives out no runs. It throws a HiveError when the dispatcher runs, or is starting or stopping, and goes on giving no answer. */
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
async function untilGone(name: string, { stop, every = EVERY, limit = LIMIT }: GivingBack): Promise<void> {
  const end = Date.now() + limit;
  while (!stop.aborted && Date.now() < end) {
    const stands = await standsHere().catch(() => null); // One that gives no answer may only be starting again.
    if (stands !== null && !workersOf(stands, name).some(({ state, isConnected }) => state === "busy" || isConnected === true)) return;
    await pause(every, stop);
  }
}

const pause = (time: number, stop: AbortSignal) => setTimeout(time, undefined, { signal: stop }).catch(() => {}); // It is only ever stopped.

/** A line for each machine that is rented now, with its kind, spot or on demand, since when it is up and whether its worker is connected, or what to say when there is none. With no dispatcher, no worker is connected. It throws a HiveError as aws and standsHere do, and when the dispatcher is of an older hive, which can't say who is connected. */
export async function rentedText(): Promise<string> {
  const instances = await rentedInstances();
  if (instances.length === 0) return "No machine is rented.";
  const known = connectedFirst(othersIn(await standsHere()));
  return table(instances.map(({ name, kind, isSpot, since }) => [name, kind, isSpot ? "spot" : "on demand", `since ${momentOf(since)}`, isThere(known, name) ? "connected" : "not connected"]));
}
