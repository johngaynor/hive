// The hive rent command, for the machines that are rented at AWS.

import { rentedText } from "../runner/instances.ts";
import { say } from "./out.ts";

/** hive rent: lists the machines that are rented now. */
export async function rent(): Promise<void> {
  say(await rentedText());
}
