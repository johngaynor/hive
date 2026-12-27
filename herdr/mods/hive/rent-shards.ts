// Sets the most shards that a run goes as, or auto or off, from now on, as hive rent
// shards <n> does, and prints what that command prints. A pick from the dropdown under Shards in hive-v3's Test balance
// runs this, so that hive's own code says what is allowed and writes the setting. It
// prints why on stderr, and ends with 1, when hive refuses it, such as when it can't be
// saved.

import { plain } from "../../../src/plain.ts";
import { setRentShards } from "../../../src/runner/rent-shards-text.ts";

const [word, ...rest] = process.argv.slice(2);
try {
  if (word === undefined || rest.length > 0) throw new Error("Give a number of shards, auto or off, as in 8.");
  console.log(plain(await setRentShards(word)));
} catch (error) {
  console.error(plain((error as Error).message));
  process.exit(1);
}
