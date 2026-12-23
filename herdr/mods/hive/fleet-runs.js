// Reads the last runs of the machine that is picked in the tile Fleet, through
// machine-runs.ts, and keeps them for the tile's pane.
//
// They are read when the machine is picked, and again once it stands in another way
// than at the last read, as when a run on it has ended. The hive test that started
// the run writes its line only after the dispatcher has the machine as idle, so they
// are then read once more at the tile's next look.
//
// It is kept only here, as the pick is, so it lasts while Herdr runs, also when the
// tile is made anew.
import { take } from "./balance.js";

/** The machine whose runs these are, by its full name, or null before a pick, what machine-runs.ts last said of it, or null before that, how the machine stood at the last read, and whether to read once more. */
let kept = { of: null, said: null, stood: "", again: false };
/** How many reads have begun, and the number of the newest that was kept. */
let begun = 0;
let newest = 0;

const standOf = ({ state, since }) => JSON.stringify([state, since]);

/** What is known of the runs of the machine with that full name: `{ runs }`, or `{ problem }` with why they couldn't be read, or null before the first read has ended. */
export const runsOf = (name) => (kept.of === name ? kept.said : null);

/** Reads the runs of the machine that was just picked, from its row as tests.js shares it. Those of the same machine stay until the read ends. */
export function readRuns(row, cx) {
  kept = { of: row.name, said: runsOf(row.name), stood: standOf(row), again: false };
  read(cx);
}

/** Reads the runs of the picked machine again when it is time to, given its row, or undefined while it isn't there. One that wasn't there as it was picked has its first read here. The tile calls it at each of its looks. */
export function lookAtRuns(row, cx) {
  if (row === undefined) return;
  if (row.name !== kept.of) return readRuns(row, cx);
  const changed = standOf(row) !== kept.stood;
  if (!changed && !kept.again) return;
  kept = { ...kept, stood: standOf(row), again: changed };
  read(cx);
}

/** Reads them, and has the tile drawn again when that said something new. */
function read(cx) {
  const ended = run(kept.of, ++begun); // Not in the spawn, which may go with the tile that was clicked.
  cx.spawn(async (cx) => {
    if (await ended) cx.notify();
  });
}

/** Runs machine-runs.ts as the read of that number, and gives whether what is kept has changed. An answer that comes after that of a newer read, or once another machine is picked, is dropped. */
async function run(name, number) {
  const said = await take("machine-runs.ts", name);
  if (name !== kept.of || number < newest) return false;
  newest = number;
  const changed = JSON.stringify(said) !== JSON.stringify(kept.said);
  kept = { ...kept, said };
  return changed;
}
