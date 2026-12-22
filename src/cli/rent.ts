// The hive rent commands, for the machines that are rented at AWS.

import { rentMachines, rentedText } from "../runner/instances.ts";
import { say } from "./out.ts";

/** hive rent: lists the machines that are rented now. */
export async function rent(): Promise<void> {
  say(await rentedText());
}

/** hive rent up: rents as many machines as `count` says, and says so of each as soon as it is launched. */
export async function rentUp(count = "1"): Promise<void> {
  await rentMachines(count, say);
}
