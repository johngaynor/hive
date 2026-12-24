// Prints how long a rented machine has no run before the dispatcher gives it back,
// as a whole number of minutes. Given a time such as 5m, it sets that first. The
// settings run this, so that the code of hive rent idle reads and writes the file.

import { readIdle, setIdle } from "../../../src/runner/idle.ts";

const time = process.argv[2];
try {
  if (time !== undefined) await setIdle(time);
  console.log(readIdle() / 60_000);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
