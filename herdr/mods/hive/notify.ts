// Prints which events the notifier sends, as { on, problem } in JSON: the events
// that ~/.hive/notify switches on, and why the file couldn't be followed, or null.
// Given on or off and an event, it switches that event so first. The settings
// dialog runs this, so that hive's own code reads and writes the file.

import { EVENT_NAMES, readSwitches, saveSwitches } from "../../../src/notify/switches.ts";
import type { EventName } from "../../../src/card/events.ts";

const [how, name] = process.argv.slice(2);
try {
  if (how !== undefined) {
    // What it was given isn't passed on, since it could be anything.
    if (how !== "on" && how !== "off") throw new Error("An event can only be switched on or off.");
    if (!EVENT_NAMES.includes(name as EventName)) throw new Error(`Only an event can be switched: ${EVENT_NAMES.join(", ")}.`);
    // A file that can't be followed has the defaults, so it is saved as those with this one change.
    const { on } = readSwitches();
    if (how === "on") on.add(name as EventName);
    else on.delete(name as EventName);
    saveSwitches(on);
  }
  const { on, problem } = readSwitches();
  console.log(JSON.stringify({ on: EVENT_NAMES.filter((event) => on.has(event)), problem }));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
