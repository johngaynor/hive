// The machines that are rented at AWS now, as AWS itself has them: each instance
// with the tag hive-rent=yes that is pending or running. So one whose worker
// never connected is among them. They are listed and given back here. What rented
// machines cost, by when their workers were connected, is in rented.ts.

import { setTimeout } from "node:timers/promises";
import { HiveError } from "../error.ts";
import { aws } from "./aws.ts";
import { asArgument, heldText, isOffIn, keepHeld, namesIn, offText, switchMachine } from "./off.ts";
import { connectedFirst, isThere, momentOf, othersIn, table } from "./prices.ts";
import { OWN, isOwnName } from "./reach.ts";
import { standsHere } from "./stands.ts";
import type { Stand, Stands } from "./stands.ts";
import { isOf } from "./tiers.ts";

/** How often the dispatcher is asked how a machine stands that is given back, in milliseconds. */
const EVERY = 1000;

/** How long a dispatcher may give no answer meanwhile, in milliseconds. One that starts again takes some seconds. */
const PATIENCE = 60_000;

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
  const wasOff = isNamedIn(offText, name);
  let its: Stand[] = [];
  try {
    const stands = await standsHere();
    const all = workersOf(stands, name);
    if (isThere(connectedFirst(othersIn(stands)), name) || all.some(({ state }) => state === "busy")) its = all; // After a start, the dispatcher knows of a run before it has heard from its worker.
    if (its.length > 0 && !how.stop.aborted) {
      await switchMachine(its[0]!.name, true);
      await untilFree(name, how);
    }
    if (how.stop.aborted) throw new HiveError(STOPPED);
    await aws(["ec2", "terminate-instances", "--instance-ids", ...ids]);
  } catch (error) {
    const stands = wasOff ? "It is still switched off for test runs." : its.length === 0 ? "" : await onAgain(its[0]!.name, true);
    throw error instanceof HiveError ? new HiveError(`${error.message}\n${name} wasn't given back. ${stands}`.trimEnd()) : error;
  }
  if (its.length > 0) await untilGone(name, how);
  const isListed = [offText, heldText].some((text) => isNamedIn(text, name));
  const wrong = isListed ? await onAgain(its[0]?.name ?? name, false) : "";
  how.say(`Gave ${name} back.`);
  if (wrong !== "") throw new HiveError(`${name} was given back. ${wrong}`);
}

/** The workers of the machine called `name`, or none for a name of this computer, whose own worker is on no rented machine. */
function workersOf(stands: Stands | null, name: string): Stand[] {
  if (isOwn(name)) return [];
  return (stands?.machines.slice(1) ?? []).filter((one) => isOf(one.name, name));
}

const isOwn = (name: string) => name === OWN || isOwnName(name);

/** Whether that file of machines names the one called `name`, which a name of this computer never counts as. */
const isNamedIn = (text: () => string, name: string) => !isOwn(name) && isOffIn(namesIn(text()), name);

/** Switches the machine on for test runs, and gives back what to say of one that `isKept`, or else nothing. That it is held ends only with its instance. When it can't be switched on, that is said, and why. */
async function onAgain(name: string, isKept: boolean): Promise<string> {
  try {
    const held = isKept ? namesIn(heldText()).filter((one) => isOf(one, name)) : [];
    await switchMachine(name, false);
    if (held.length === 0) return isKept ? "It gets test runs again." : "";
    keepHeld(held);
    return "It is held, as it was.";
  } catch (error) {
    return `It is still switched off for test runs, and can't be switched on: ${(error as Error).message} hive machine on ${asArgument(name)} does that later.`;
  }
}

/** Waits until the machine has no run and can get none, which is once the dispatcher has read that it is off. One that has stopped, and doesn't start again in time, gives out no runs. It throws a HiveError when the dispatcher runs and goes on giving no answer. */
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

/** A line for each machine that is rented now,with its kind, spot or on demand, since when it is up and whether its worker is connected, or what to say when there is none. With no dispatcher, no worker is connected. It throws a HiveError as aws and standsHere do, and when the dispatcher is of an older hive, which can't say who is connected. */
export async function rentedText(): Promise<string> {
  const instances = await rentedInstances();
  if (instances.length === 0) return "No machine is rented.";
  const known = connectedFirst(othersIn(await standsHere()));
  return table(instances.map(({ name, kind, isSpot, since }) => [name, kind, isSpot ? "spot" : "on demand", `since ${momentOf(since)}`, isThere(known, name) ? "connected" : "not connected"]));
}
