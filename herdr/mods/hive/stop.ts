// Interrupts the process group of a pid, as Ctrl-C does in its terminal, so that
// a watch or a routine and the sessions it runs hear it. The panel runs this for
// Stop.

import { interrupt } from "../../../src/card/stop.ts";

const pid = Number(process.argv[2]);
try {
  if (!Number.isInteger(pid) || pid <= 1) throw new Error(`${process.argv[2]} is no process id`);
  interrupt(pid);
} catch (error) {
  console.error(`Couldn't stop it: ${(error as Error).message.split("\n")[0]}`);
  process.exit(1);
}
