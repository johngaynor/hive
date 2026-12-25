// A spike: machines that the user has the dispatcher rent once, up to as many as
// max holds, whatever the level. The level stays, and gives each back by its own
// rules.
//
// hive rent spike leaves the moment at which it was asked for in
// ~/.hive/dispatcher/rent-spike, as in `2026-12-22T14:21:02.000Z`. The dispatcher's
// next look takes the file away and rents, as scaler.ts has it, so each spike is
// taken once, also when the dispatcher starts again.

import { rmSync } from "node:fs";
import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { LEVELS, readFigures } from "./figures.ts";
import { afterIdle, idleNow } from "./idle.ts";
import { levelNow } from "./level.ts";
import { dispatcherFile } from "./reach.ts";
import { count } from "./runs.ts";
import { standsHere } from "./stands.ts";

const MINUTE = 60_000;

/** How many machines are rented in all after a spike. */
export const SPIKE = LEVELS.max.most;

/** How long after it was asked for a spike may still be taken, in milliseconds. docs/rented-machines.md names it too. */
const LASTS = 2 * MINUTE;

/** Asks the dispatcher for a spike, and gives back what to say of it. It throws a HiveError, having asked for nothing, when the figures of the levels can't be told, since a dispatcher that starts then rents nothing, when no dispatcher runs, it is of an older hive or it can't answer, when the level is one at which a spike is of no use or can't be read, and when the file can't be saved. */
export async function askForSpike(): Promise<string> {
  const figures = readFigures();
  const stands = await standsHere();
  if (stands === null) throw new HiveError("No dispatcher is running, so nothing was rented. Start it, then spike again.");
  if (stands.renting === undefined) throw new HiveError("The dispatcher is of an older hive, so it can't rent a spike, and nothing was rented. Stop it, then start it again.");
  const level = levelNow();
  if (level === "off") throw new HiveError("The level is off, which gives each machine back as soon as it has no run, so a spike would rent for nothing. Set another level with hive rent level, then spike again.");
  const { holds, most, spares } = figures[level];
  if (holds) throw new HiveError(`The level is ${level}, which holds ${most} machines already.`);
  const file = dispatcherFile("rent-spike");
  try {
    hiveFolder("dispatcher");
    save(file, `${new Date().toISOString()}\n`);
  } catch (error) {
    throw new HiveError(`The spike can't be saved to ${file}: ${(error as Error).message}`);
  }
  const { idle, why } = idleNow();
  const stay = spares === 0 ? "" : `, but for ${count(spares, "spare")} while a run waits or a rented machine has one`;
  return `Asked the dispatcher to rent up to ${SPIKE} machines. The level stays ${level}, which gives each back ${afterIdle(idle)}${stay}.${why === null ? "" : `\n${why}`}`;
}

/** When the spike was asked for that no look has taken yet, in milliseconds since 1970, or null when there is none. It throws a HiveError when the file can't be read or has no time. */
export function spikeAskedAt(): number | null {
  const file = dispatcherFile("rent-spike");
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`Whether a spike was asked for can't be read from ${file}: ${(error as Error).message}`);
  }
  if (text === null) return null;
  const asked = Date.parse(text.trim());
  if (Number.isNaN(asked)) throw new HiveError(`${file} has no time that hive knows, so nothing was rented. Spike again with hive rent spike.`);
  return asked;
}

/** Whether a spike that was asked for then is too old to be taken at that moment. */
export const isTooOld = (asked: number, at: number) => at - asked > LASTS;

/** Takes the file of the spike away, so that no look takes the spike again. It throws a HiveError when it can't. */
export function removeSpike(): void {
  const file = dispatcherFile("rent-spike");
  try {
    rmSync(file, { force: true });
  } catch (error) {
    throw new HiveError(`The spike in ${file} can't be taken away, so nothing was rented for it: ${(error as Error).message}`);
  }
}
