// Prints the last runs of the tests that ended on one machine, by the name that the
// dispatcher has for it, as JSON for the pane of the tile Fleet: `{ runs }`, the newest
// first, or `{ problem }` with why they can't be read. A run has its card, unless it
// had none, its repo, whether it passed, how many tests ended and how many seconds it
// took. One from before hive kept some of these is without them. fleet-runs.js runs this.

import { plain } from "../../../src/plain.ts";
import { usesOn } from "../../../src/runner/compute.ts";

/** How many runs the pane lists at most. */
const MOST = 20;

const [machine, ...rest] = process.argv.slice(2);
if (!machine || rest.length > 0) throw new Error("Give the name of one machine, as in mini-1.");

function runsNow() {
  try {
    return { runs: usesOn(machine!, MOST).map(({ card, repo, passed, tests, seconds }) => ({ card, repo, passed, tests, seconds })) };
  } catch (error) {
    return { problem: (error as Error).message };
  }
}

// The panel draws each text as it is, and the title of a card is someone else's.
console.log(JSON.stringify(runsNow(), (_, value: unknown) => (typeof value === "string" ? plain(value) : value)));
