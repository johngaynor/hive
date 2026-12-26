// What hive rent idle says and sets: how long a rented machine has no run before the
// dispatcher gives it back, at low, moderate and aggressive together. figures.ts has
// that time of each level, which hive rent set sets for one alone, and scaler.ts
// gives the machines back.

import { HiveError } from "../error.ts";
import { IDLE_AT, listed, readFigures, saveIdle } from "./figures.ts";
import type { LevelFigures } from "./figures.ts";
import { count } from "./runs.ts";
import { asked } from "./stands.ts";

const MINUTE = 60_000;

const after = (idle: number) => `after ${count(idle / MINUTE, "minute")}`;

/** When a machine is given back by that idle time, such as `after 5 minutes with no run`, with null for one that can't be told. */
export const afterIdle = (idle: number | null) => `${idle === null ? "after the idle time" : after(idle)} with no run`;

/** The one idle time of the three levels, in milliseconds, or null when they differ. */
function oneOf(figures: LevelFigures): number | null {
  const [one, ...others] = new Set(IDLE_AT.map((level) => figures[level].idle));
  return others.length === 0 ? one! : null;
}

/** When a spare is given back, which is that long after the rented machines were last in use. */
const spareStays = (howLong: string) => `A spare stays while a run waits or a rented machine has one, and for ${howLong} after.`;

function described(figures: LevelFigures): string {
  const one = oneOf(figures);
  if (one !== null) return `A rented machine is given back ${afterIdle(one)}, at the levels ${listed(IDLE_AT)}. ${spareStays("that long")}`;
  return `A rented machine is given back ${listed(IDLE_AT.map((level, i) => `${i === 0 ? afterIdle(figures[level].idle) : after(figures[level].idle)} at ${level}`))}. ${spareStays("its level's time")}`;
}

/** The figures of the levels as they hold now. It throws a HiveError when the idle time of one of the three can't be told. */
function told(): LevelFigures {
  const { figures, noIdle } = readFigures();
  const [why] = Object.values(noIdle);
  if (why !== undefined) throw new HiveError(why);
  return figures;
}

/** What hive rent idle says of the idle times that hold. It throws a HiveError when one can't be told. */
export const idleText = (): string => described(told());

/** The one idle time of low, moderate and aggressive, in minutes, or null when they differ. It throws a HiveError when one can't be told. */
export function oneIdle(): number | null {
  const one = oneOf(told());
  return one === null ? null : one / MINUTE;
}

/** Sets the idle time of the three levels to one such as 5m, and says what it does. It throws a HiveError as saveIdle does. */
export async function setIdle(time: string): Promise<string> {
  const said = described(saveIdle(time));
  const { note } = await asked();
  return [said, ...note].join("\n");
}
