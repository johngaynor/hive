// Sets the level at which the dispatcher rents machines by itself, as hive rent
// level <level> does, or for one of a few times, as with --for, and prints what
// the level does. The button Set of hive-v3's Autoscaler tile runs this, and so does
// a pick from the Scaler dropdown of its Test balance, so that hive's own code writes
// the level. It prints why on stderr, and ends with 1,
// when hive refuses it, such as max with no time.

import { plain } from "../../../src/plain.ts";
import { LEVELS } from "../../../src/runner/figures.ts";
import { MAX_NEEDS_A_TIME, isLevel, setLevel } from "../../../src/runner/level.ts";

/** The times that a level can be set for here: 10m, for which a pick from the Scaler dropdown sets max, and those that the Autoscaler tile has to choose from. */
const TIMES = ["10m", "30m","1h", "2h", "4h"];

const [level, time, ...rest] = process.argv.slice(2);
try {
  if (level === undefined || rest.length > 0) throw new Error("Give a level, and a time or none, as in low 2h.");
  if (time !== undefined && !TIMES.includes(time)) throw new Error(`A level can be set for ${TIMES.slice(0, -1).join(", ")} or ${TIMES.at(-1)} here, and not for ${time}.`);
  if (time === undefined && isLevel(level) && LEVELS[level].holds) throw new Error(`${MAX_NEEDS_A_TIME}.`); // Without the command that setLevel names, which is for a terminal.
  console.log(plain(await setLevel(level, time)));
} catch (error) {
  console.error(plain((error as Error).message));
  process.exit(1);
}
