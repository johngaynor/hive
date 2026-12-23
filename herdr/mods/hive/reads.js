// When a part of the panel reads what it shares with the others, by a timer of its
// own. usage.js has what it reads of the Claude limits, and head-rented.js what it
// reads of the rented machines.
import { window } from "herdr";

/** The reads by a part of the panel, while it is the one to read. A class that extends this has `take`, which reads and shares what it read, and never throws. */
export class Reads {
  /** Whether a read is running, whether there has been one, and whether this part was the one to read when it last looked. */
  busy = false;
  readOnce = false;
  reading = false;

  /** Reads while `reads` says that this part is the one to: on the timer, or else at once when that has just become its job, as when a layout comes on. */
  look(cx, reads, timed) {
    const now = reads && (timed || !this.reading);
    this.reading = reads;
    if (now) this.read(cx);
  }

  /** Reads once, but not while another read goes on, nor while the window can't be seen, but for the first read. */
  read(cx) {
    if (this.busy || (this.readOnce && window()?.visible === false)) return;
    this.busy = true;
    this.readOnce = true;
    cx.spawn(async (cx) => {
      await this.take(cx);
      this.busy = false;
    });
  }
}
