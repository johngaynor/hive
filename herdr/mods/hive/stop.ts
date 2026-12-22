// Interrupts the process group of each pid that it is given, as Ctrl-C does in
// its terminal, so that a watch or a routine and the sessions it runs hear it. A
// group that several of them are in is interrupted once. The panel runs this for
// Stop. With several, why one couldn't be interrupted has its pid in front.

import { interruptEach } from "../../../src/card/stop.ts";

const given = process.argv.slice(2);
const pids = given.map(Number);
const bad = pids.findIndex((pid) => !Number.isInteger(pid) || pid <= 1);
if (bad !== -1 || pids.length === 0) {
  console.error(`Couldn't stop it: ${given[bad]} is no process id`);
  process.exit(1);
}
const failed = interruptEach(pids);
for (const [pid, why] of failed) console.error(`${pids.length > 1 ? `${pid}: ` : ""}Couldn't stop it: ${why}`);
if (failed.size > 0) process.exit(1);
