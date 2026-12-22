// The machines that are rented at AWS now, as AWS itself has them: each instance
// with the tag hive-rent=yes that is pending or running. So one whose worker
// never connected is among them. What rented machines cost, by when their workers
// were connected, is in rented.ts.

import { aws } from "./aws.ts";
import { connectedFirst, isThere, momentOf, othersIn, table } from "./prices.ts";
import { standsHere } from "./stands.ts";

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

/** The machines that are rented now, by name, with rent-2 before rent-10. It throws a HiveError as aws does. */
export async function rentedInstances(): Promise<Instance[]> {
  const { Reservations } = (await aws(["ec2", "describe-instances", "--filters", "Name=tag:hive-rent,Values=yes", "Name=instance-state-name,Values=pending,running"])) as Described;
  return Reservations.flatMap(({ Instances }) => Instances)
    .map((one) => ({
      name: one.Tags?.find(({ Key }) => Key === "Name")?.Value.replace(/\s+/g, " ").trim() || one.InstanceId, // The tag can be there and be empty, and a line break in it would pass for another machine's line.
      kind: one.InstanceType,
      isSpot: one.InstanceLifecycle === "spot", // One on demand has none.
      since: Date.parse(one.LaunchTime),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

/** A line for each machine that is rented now, with its kind, spot or on demand, since when it is up and whether its worker is connected, or what to say when there is none. With no dispatcher, no worker is connected. It throws a HiveError as aws and standsHere do, and when the dispatcher is of an older hive, which can't say who is connected. */
export async function rentedText(): Promise<string> {
  const instances = await rentedInstances();
  if (instances.length === 0) return "No machine is rented.";
  const known = connectedFirst(othersIn(await standsHere()));
  return table(instances.map(({ name, kind, isSpot, since }) => [name, kind, isSpot ? "spot" : "on demand", `since ${momentOf(since)}`, isThere(known, name) ? "connected" : "not connected"]));
}
