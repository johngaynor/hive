// The machines that are rented at AWS now, as AWS itself has them: each instance
// with the tag hive-rent=yes that is pending or running. So one whose worker
// never connected is among them. What rented machines cost, by when their workers
// were connected, is in rented.ts. It also rents such machines, from the launch
// templates that the user made at AWS.

import { setTimeout } from "node:timers/promises";
import { HiveError } from "../error.ts";
import { hiveFolder } from "../files.ts";
import { lock } from "../lock.ts";
import { AwsError, LIMIT, UnreadableAnswer, aws } from "./aws.ts";
import { connectedFirst, isThere, momentOf, othersIn, removePrice, setPrice, table } from "./prices.ts";
import { dispatcherFile } from "./reach.ts";
import { whenFree } from "./runs.ts";
import { standsHere } from "./stands.ts";
import { setTier } from "./tiers.ts";

/** A machine that is rented at AWS. */
export interface Instance {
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

/** The machines that are rented now, by name, with rent-2 before rent-10. It throws a HiveError as aws does, which has `limit` milliseconds to answer. */
export async function rentedInstances(limit = LIMIT): Promise<Instance[]> {
  const { Reservations } = (await aws(["ec2", "describe-instances", "--filters", "Name=tag:hive-rent,Values=yes", "Name=instance-state-name,Values=pending,running"], limit)) as Described;
  return Reservations.flatMap(({ Instances }) => Instances)
    .map((one) => ({
      name: one.Tags?.find(({ Key }) => Key === "Name")?.Value.replace(/\s+/g, " ").trim() || one.InstanceId, // The tag can be there and be empty, and a line break in it would pass for another machine's line.
      kind: one.InstanceType,
      isSpot: one.InstanceLifecycle === "spot", // One on demand has none.
      since: Date.parse(one.LaunchTime),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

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

/** The names that a rented machine can have, the lowest first. */
const NAMES = Array.from({ length: 32 }, (_, i) => `rent-${i + 1}`);

/** The codes with which AWS says that it has no room for a machine now, or that the spot quota is used up. */
const NO_ROOM = ["InsufficientInstanceCapacity", "MaxSpotInstanceCountExceeded"];

/** The code with which AWS says that there is no launch template of that name. */
const NO_TEMPLATE = "InvalidLaunchTemplateName.NotFoundException";

/** What is so while the lock of rentMachines is held. */
const RENTING = "another hive is renting machines";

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
 * there would be more machines than names, and as rentedInstances and standsHere
 * do. It also throws one at the first machine that can't be launched, and then
 * those before it stay. One hive rents at a time, and another waits for it.
 */
export async function rentMachines(count: string, says: (line: string) => void, waits = WAITS): Promise<void> {
  if (!/^[1-9][0-9]*$/.test(count)) throw new HiveError(`hive rent up takes a whole number from 1 up, such as 2, and ${count} is none.`);
  const free = await lockRenting(says, waits.look);
  const launched = new Set<string>();
  try {
    const missing = new Map<string, string>();
    for (const name of await freeNames(Number(count))) await rentAs(name, missing, launched, says, waits.launch);
  } finally {
    try {
      await untilListed(launched, waits);
    } finally {
      free();
    }
  }
}

/** Takes the lock of rentMachines, once no other hive has it, and gives back what frees it. It throws a HiveError when the lock can't be read or written. */
async function lockRenting(says: (line: string) => void, look: number): Promise<() => void> {
  const file = dispatcherFile("renting");
  const take = () => {
    try {
      hiveFolder("dispatcher"); // No dispatcher may have run here yet.
      return lock(file, RENTING);
    } catch (error) {
      if (error instanceof HiveError) throw error;
      throw new HiveError(`hive can't take the lock ${file}, which has one hive rent at a time: ${(error as Error).message}`);
    }
  };
  const free = take();
  if (free !== null) return free;
  says("Another hive is renting machines, so this one waits until it is done.");
  return whenFree(take, look);
}

/** The lowest `count` names that no rented machine and no connected worker has. It throws a HiveError when there would be more than 32 machines. */
async function freeNames(count: number): Promise<string[]> {
  const instances = await rentedInstances();
  const known = connectedFirst(othersIn(await standsHere()));
  const rented = new Set(instances.map(({ name }) => name));
  const others = NAMES.filter((name) => !rented.has(name) && isThere(known, name)); // Such as one whose instance has no tag.
  const all = instances.length + others.length;
  if (all + count > NAMES.length) throw new HiveError(`hive rents ${NAMES.length} machines at most, ${NAMES[0]} to ${NAMES.at(-1)}, and ${all} are rented now.`);
  return NAMES.filter((name) => !rented.has(name) && !others.includes(name)).slice(0, count);
}

/** Launches the machine `name` from the first template that AWS has room for, with its tier and price set before. `missing` has what AWS said of each template that isn't there, which isn't tried again, and gets those found here. `launched` gets the name once the machine is or may be launched. It throws a HiveError when it isn't launched, as notRented gives it, or when that can't be told, and then the price stays. */
async function rentAs(name: string, missing: Map<string, string>, launched: Set<string>, says: (line: string) => void, limit: number): Promise<void> {
  const worker = `ubuntu@${name}`;
  const refused: string[] = [];
  let hasPrice = false; // Whether this hive gave it one, and not one from before.
  for (const template of TEMPLATES) {
    const gone = missing.get(template.name);
    if (gone !== undefined) {
      refused.push(`${template.name}: ${gone}`);
      continue;
    }
    try {
      await setTier(worker, TIER);
      await setPrice(worker, template.price);
      hasPrice = true;
      await launch(name, template, limit);
    } catch (error) {
      const unsure = error instanceof UnreadableAnswer ? `${error.message} So` : error instanceof AwsError && error.isUnanswered ? `${error.said}, so` : null;
      if (unsure !== null) {
        launched.add(name); // There may be a machine, which then costs what its price says.
        throw new HiveError(`${unsure} hive can't tell whether ${name} was launched from ${template.name}. See whether hive rent lists it before you rent again.`);
      }
      if (!(error instanceof AwsError) || error.code === null) throw notRented(name, hasPrice ? worker : null, refused, (error as Error).message);
      refused.push(`${template.name}: ${error.said}`);
      if (error.code === NO_TEMPLATE) {
        missing.set(template.name, error.said);
        says(`There is no launch template called ${template.name} at AWS, so it is skipped.`);
      } else if (!NO_ROOM.includes(error.code)) break;
      continue;
    }
    launched.add(name);
    says(`Rented ${name}, a ${template.kind} ${template.isSpot ? "on spot" : "on demand"} at $${template.price} an hour. It takes runs in a minute or two.`);
    return;
  }
  throw notRented(name, worker, refused);
}

/** Takes the price of the `worker` of a machine that wasn't launched away, which is null when this hive gave it none, and gives the error to end with: what AWS said to each template that it `refused`, then `why` when something else ended it, and that the price may still be there when it can't be taken away. */
function notRented(name: string, worker: string | null, refused: string[], why?: string): HiveError {
  const lines = refused.length === 0 ? [] : [`No machine was rented as ${name}. AWS said:`, ...refused.map((one) => `  ${one}`)];
  if (why !== undefined) lines.push(why);
  try {
    if (worker !== null) removePrice(worker);
  } catch (error) {
    const { message } = error as Error;
    lines.push(`Its price may still be there.${message === why ? "" : ` ${message}`}`); // What AWS said is still to be read.
  }
  return new HiveError(lines.join("\n"));
}

/** Launches a machine from the template, with the name by which it joins and the tag by which rentedInstances finds it. It throws as aws does. */
async function launch(name: string, template: Template, limit: number): Promise<void> {
  const tags = `ResourceType=instance,Tags=[{Key=Name,Value=${name}},{Key=hive-rent,Value=yes}]`;
  await aws(["ec2", "run-instances", "--launch-template", `LaunchTemplateName=${template.name}`, "--tag-specifications", tags], limit);
}

/** Waits until AWS lists each of those machines, or for `listed` at most. It may do so only some time after a launch, and the next hive that rents would give their names again before that. */
async function untilListed(names: Set<string>, { listed, look }: typeof WAITS): Promise<void> {
  const left = new Set(names);
  const end = Date.now() + listed;
  for (let rest = listed; left.size > 0 && rest > 0; rest = end - Date.now()) {
    try {
      for (const { name } of await rentedInstances(Math.min(rest, LIMIT))) left.delete(name);
    } catch (error) {
      if (!(error instanceof HiveError)) throw error; // One that aws gives changes nothing about what was launched.
    }
    if (left.size > 0) await setTimeout(Math.max(0, Math.min(look, end - Date.now())));
  }
}

/** A line for each machine that is rented now, with its kind, spot or on demand, since when it is up and whether its worker is connected, or what to say when there is none. With no dispatcher, no worker is connected. It throws a HiveError as aws and standsHere do, and when the dispatcher is of an older hive, which can't say who is connected. */
export async function rentedText(): Promise<string> {
  const instances = await rentedInstances();
  if (instances.length === 0) return "No machine is rented.";
  const known = connectedFirst(othersIn(await standsHere()));
  return table(instances.map(({ name, kind, isSpot, since }) => [name, kind, isSpot ? "spot" : "on demand", `since ${momentOf(since)}`, isThere(known, name) ? "connected" : "not connected"]));
}
