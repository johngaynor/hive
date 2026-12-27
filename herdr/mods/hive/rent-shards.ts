// Sets into how many shards a long run of all the tests goes, or auto or off, from now
// on, as hive rent shards <n> does, but with the time of --over that holds, and prints what
// that command prints. A pick from the dropdown under Shards in hive-v3's Test balance
// runs this, so that hive's own code says what is allowed and writes the setting. It
// prints why on stderr, and ends with 1, when hive refuses it, such as when it can't be
// saved.

import { plain } from "../../../src/plain.ts";
import { pickRentShards } from "../../../src/runner/rent-shards-text.ts";

const [word, ...rest] = process.argv.slice(2);
try {
  if (word === undefined || rest.length > 0) throw new Error("Give a number of shards, auto or off, as in 8.");
  console.log(plain(await pickRentShards(word)));
} catch (error) {
  console.error(plain((error as Error).message));
  process.exit(1);
}
