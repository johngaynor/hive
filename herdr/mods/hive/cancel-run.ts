// Has the dispatcher cancel the run of the tests with that number, as hive
// dispatcher cancel does, and prints what the command prints. The X on a row of
// hive-v3's tile Test runs runs this. It prints why on stderr, and ends with 1, when
// the run can't be cancelled, such as when it has ended already.

import { plain } from "../../../src/plain.ts";
import { cancelOne } from "../../../src/runner/purge.ts";

const [number = ""] = process.argv.slice(2);
try {
  console.log(plain(await cancelOne(number)));
} catch (error) {
  console.error(plain((error as Error).message));
  process.exit(1);
}
