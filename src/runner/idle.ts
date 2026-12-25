// How long a rented machine has no run before the dispatcher gives it back, at the
// levels that go by it, which are low, moderate and aggressive.
// ~/.hive/dispatcher/rent-idle has it as a whole number of minutes, such as `5`.
// It is 1 minute until the user sets another. figures.ts says which levels go by it,
// and scaler.ts gives the machines back.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { dispatcherFile } from "./reach.ts";
import { count } from "./runs.ts";
import { asked } from "./stands.ts";

const MINUTE = 60_000;

/** The idle time of a hive that never had one set, in milliseconds. docs/rented-machines.md and the usage name it too. */
export const IDLE_NEVER_SET = MINUTE;

/** The milliseconds of a whole number of minutes from 1 to 60, or null when the text is none. */
function minutesIn(text: string): number | null {
  const minutes = /^[1-9][0-9]?$/.test(text) ? Number(text) : 0;
  return minutes >= 1 && minutes <= 60 ? minutes * MINUTE : null;
}

/** The idle time as the file has it now, in milliseconds. It throws a HiveError when the file can't be read or understood. */
export function readIdle(): number {
  const file = dispatcherFile("rent-idle");
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`The idle time can't be read from ${file}: ${(error as Error).message}`);
  }
  if (text === null) return IDLE_NEVER_SET;
  const idle = minutesIn(text.trim());
  if (idle === null) throw new HiveError(`${file} has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.`);
  return idle;
}

/** The idle time as the file has it now, or null with why it can't be told. */
export function idleNow(): { idle: number; why: null } | { idle: null; why: string } {
  try {
    return { idle: readIdle(), why: null };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return { idle: null, why: error.message };
  }
}

/** When a machine is given back by that idle time, such as `after 5 minutes with no run`, with null for one that can't be told. */
export const afterIdle = (idle: number | null) => `after ${idle === null ? "the idle time" : count(idle / MINUTE, "minute")} with no run`;

const described = (idle: number) => `A rented machine is given back ${afterIdle(idle)}, at the levels low, moderate and aggressive. A spare stays while a run waits or a rented machine has one, and for that long after.`;

/** What hive rent idle says of the idle time that holds. It throws a HiveError as readIdle does. */
export const idleText = (): string => described(readIdle());

/** Sets the idle time to one such as 5m, and says what it does. It throws a HiveError when the time is none, or when the file can't be saved. */
export async function setIdle(time: string): Promise<string> {
  const idle = time.endsWith("m") ? minutesIn(time.slice(0, -1)) : null;
  if (idle === null) throw new HiveError("hive rent idle takes a whole number of minutes from 1 to 60 with m, as in 5m.");
  const file = dispatcherFile("rent-idle");
  try {
    hiveFolder("dispatcher");
    save(file, `${idle / MINUTE}\n`);
  } catch (error) {
    throw new HiveError(`The idle time can't be saved to ${file}: ${(error as Error).message}`);
  }
  const { note } = await asked();
  return [described(idle), ...note].join("\n");
}
