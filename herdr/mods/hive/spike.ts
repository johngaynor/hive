// Asks the dispatcher to rent machines once, up to as many as max holds, as hive rent
// spike does, and prints what the command prints. The button Spike of hive-v3's Test
// balance runs this, so that hive's own code decides whether it may. It prints why on
// stderr, and ends with 1, when hive refuses it, such as with no dispatcher running.

import { plain } from "../../../src/plain.ts";
import { askForSpike } from "../../../src/runner/spike.ts";

try {
  console.log(plain(await askForSpike()));
} catch (error) {
  console.error(plain((error as Error).message));
  process.exit(1);
}
