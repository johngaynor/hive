// Switches a machine off or on for test runs, as hive machine off and hive
// machine on do, by the name that the Tests section shows for it, and prints
// what it did. The switch on each card of the Machines tab runs this, so that
// hive's own code writes the mark. It prints why on stderr, and ends with 1,
// when it couldn't, such as for a name that the dispatcher doesn't list.

import { switchMachine } from "../../../src/runner/off.ts";

const [how, name, ...rest] = process.argv.slice(2);
try {
  if ((how !== "off" && how !== "on") || name === undefined || rest.length > 0) throw new Error("A machine can only be switched with off <name> or on <name>.");
  console.log(await switchMachine(name, how === "off"));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
