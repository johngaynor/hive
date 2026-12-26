// Prints how long a rented machine has no run before the dispatcher gives it back,
// as a whole number of minutes, or null when low, moderate and aggressive don't all
// have the same time. Given a time such as 5m, it sets that at all three first. The
// settings run this, so that the code of hive rent idle reads and writes the files.

import { plain } from "../../../src/plain.ts";
import { oneIdle, setIdle } from "../../../src/runner/idle.ts";

const time = process.argv[2];
try {
  if (time !== undefined) await setIdle(time);
  console.log(oneIdle());
} catch (error) {
  console.error(plain((error as Error).message)); // It may quote rent-figures.json.
  process.exit(1);
}
