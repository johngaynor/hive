// The reads of the cards that merged in the last 24 hours, with merges.ts, for the comb of
// the tile Needs you and the strip of hours under it. They are of the repos whose cards the
// tile has: one, those of a space, or with ALL chosen those of every space. needs.js says
// when it is time for one, and comb.js what becomes of what was read.
import { placeOf } from "./all-spaces.js";
import { take as run } from "./balance.js";
import { Reads } from "./reads.js";

/** How often they are read. */
export const MERGES_MS = 5000;

export class MergeReads extends Reads {
  /** The merges as merges.ts last gave them for this space and repo, or null until the first read of these has ended. They stay when a later read fails, and are none when the first one did. */
  list = null;
  /** How many reads have begun, and which of them was the last to end, the first being 1. One whose repos were no longer those to read when it ended doesn't count as ended. */
  begun = 0;
  ended = 0;
  /** What the comb waits for, as its `awaits` has it. */
  awaited = null;
  /** The repos to read, as placeOf gives them, the space and the repo that they are of, and the key of those that were last read. */
  place = { key: null, folders: [] };
  of = null;
  last = null;

  /** Takes what the panel lists, as `listed` of all-spaces.js gives it, for the repos to read. In another space or repo, what was read of the one before is dropped. A repo that joins or leaves a space drops nothing. */
  goTo(at) {
    const of = JSON.stringify([at.space, at.repo]);
    if (of !== this.of) this.list = null;
    this.of = of;
    this.place = placeOf(at);
  }

  /** Whether a read is to begin at once: none has ended here yet, the repos are others than those last read, or the comb waits for a read that hasn't begun. */
  get isDue() {
    return this.list === null || this.place.key !== this.last || (this.awaited !== null && this.awaited >= this.begun);
  }

  /** The same as of Reads, and not with no repo to read. */
  read(cx) {
    if (this.place.folders.length > 0) super.read(cx);
  }

  async take(cx) {
    const { key, folders } = this.place;
    this.last = key;
    const number = ++this.begun;
    const read = await run("merges.ts", ...folders);
    if (key !== this.place.key) return; // It is of other repos. Those here are due then.
    this.ended = number;
    const before = JSON.stringify(this.list);
    this.list = read.problem === undefined ? read : (this.list ?? []);
    if (JSON.stringify(this.list) !== before || (this.awaited !== null && number > this.awaited)) cx.notify(); // A redraw draws the whole window again.
  }
}
