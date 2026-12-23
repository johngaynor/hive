// Gives a rented machine back to AWS, as hive rent down <name> does, by the name
// that AWS has it by, such as rent-2, and prints how that goes. The button Give
// back of the tile Fleet runs this. It waits until the machine has no run and, once
// it is terminated, until its worker has gone. It prints why on stderr, and ends
// with 1, when hive can't give it back. When it is stopped before the machine is
// terminated, the machine is kept, and stands as it did before.

import { plain } from "../../../src/plain.ts";
import { giveBack } from "../../../src/runner/instances.ts";

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, () => stop.abort());

const [name, ...rest] = process.argv.slice(2);
try {
  if (!name || rest.length > 0) throw new Error("Give the name of one rented machine, as in rent-2.");
  await giveBack(name, { say: (text) => console.log(plain(text)), stop: stop.signal });
} catch (error) {
  console.error(plain((error as Error).message));
  process.exit(1);
}
