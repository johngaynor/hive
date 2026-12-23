// How busy each machine is, for the tile Fleet of the layout hive-v3: this computer
// from reading.ts, and the others over SSH from macs.ts, which can take up to 30
// seconds when one is slow. So the two are read apart, each with one read at a time.
//
// It reads as Compute comes on and then every 5 seconds, only while Compute shows
// and the window can be seen, whether or not the bottom bar is on. It doesn't go by the
// readings that the bar shares, since the bar drops those while it doesn't show its
// Machines widget. But both have tests.js run macs.ts, which has one run at a time.
//
// The figures go at the first look that finds that the reads have paused, or that
// more than a minute went by with no look, as when the Mac slept. A read that the tile
// started before that counts for nothing when it ends, and is followed by another at
// once while Compute shows. The readings of the last 30 minutes stay, for charts.
import { window } from "herdr";
import { take } from "./balance.js";
import { withReading } from "./fleet.js";
import { askOthers } from "./tests.js";
import { v3View } from "./v3-view.js";

/** How often the machines are read. */
export const READ_MS = 5000;
/** After this long with no look, as when the Mac slept, the figures are old. */
const STALE_MS = 60_000;

/** The readings that are kept, as withReading keeps them: this computer's, and the others' by name. They outlive the tile. */
let history = { here: [], others: {} };

/** The readings of the 30 minutes up to the last read, each with its time: this computer's as `here`, and the `others` by name. Older ones go only when a read ends, so after a pause some can be from longer ago. */
export const fleetHistory = () => history;

function keepHere(reading) {
  history = { ...history, here: withReading(history.here, reading, Date.now()) };
}

function keepOthers(readings) {
  const now = Date.now();
  const names = new Set([...Object.keys(history.others), ...Object.keys(readings)]);
  const kept = [...names].map((name) => [name, withReading(history.others[name] ?? [], readings[name] ?? null, now)]);
  history = { ...history, others: Object.fromEntries(kept.filter(([, its]) => its.length > 0)) };
}

/** This computer's reading, or null when it couldn't be read. */
async function askHere() {
  const said = await take("reading.ts");
  return said.problem === undefined ? said : null;
}

/** The others' readings by name, each null when it gave none, and none at all when they couldn't be read. */
async function askEach() {
  return Object.fromEntries(((await askOthers()) ?? []).map(({ name, reading }) => [name, reading]));
}

const NOTHING = { here: null, others: {} };

export class FleetReads {
  /** How busy each machine is now, as fleetOf takes it. */
  now = NOTHING;
  /** Whether Compute showed and the window could be seen at the last look, and when that was. */
  on = false;
  at = 0;
  /** Whether each read is running. */
  busy = { here: false, others: false };
  /** How often the figures were dropped, so that a read from before that counts for nothing. */
  drops = 0;

  /** `ended` is called with the `cx` of a read that has ended and counts. */
  constructor(ended) {
    this.ended = ended;
  }

  /** Reads when it is time to: when `timed`, or at once when Compute has just come on. */
  look(cx, timed) {
    const now = Date.now();
    const wasOn = this.on;
    const isStale = now - this.at > STALE_MS;
    this.on = v3View() === "compute" && window()?.visible !== false;
    this.at = now;
    if (wasOn && (!this.on || isStale)) {
      this.now = NOTHING;
      this.drops += 1;
    }
    if (!this.on || !(timed || !wasOn || isStale)) return;
    this.read(cx, "here", askHere, keepHere);
    this.read(cx, "others", askEach, keepOthers);
  }

  /** Reads `key` of the figures with `ask`, unless that runs, and has `keep` put it in the history. */
  read(cx, key, ask, keep) {
    if (this.busy[key]) return;
    this.busy[key] = true;
    cx.spawn(async (cx) => {
      let drops, said;
      do {
        drops = this.drops;
        said = await ask();
      } while (drops !== this.drops && this.on);
      this.busy[key] = false;
      if (drops !== this.drops) return;
      this.now = { ...this.now, [key]: said };
      keep(said);
      this.ended(cx);
    });
  }
}
