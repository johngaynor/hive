// The hive rent commands, for the machines that are rented at AWS.

import { giveBack, rentMachines, rentedText } from "../runner/instances.ts";
import { say } from "./out.ts";

/** hive rent: lists the machines that are rented now. */
export async function rent(): Promise<void> {
  say(await rentedText());
}

/** hive rent up: rents as many machines as `count` says, and says so of each as soon as it is launched. */
export async function rentUp(count = "1"): Promise<void> {
  await rentMachines(count, say);
}

/** hive rent down: gives the machine called `which` back, or every one for --all. A machine that still has its instance when hive is stopped is kept, and a second stop doesn't wait for that. */
export async function rentDown(which: string): Promise<void> {
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, () => stop.abort());
  await giveBack(which === "--all" ? null : which, { say, stop: stop.signal });
}
