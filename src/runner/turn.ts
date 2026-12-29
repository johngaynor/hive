// Has the runs of all the tests that go on here with no dispatcher take turns,
// whichever checkout each is of, since several at once starve the computer and
// fail each other's tests.
//
// The turn is a lock file in ~/.hive, which counts for as long as the process
// that made it is going. So a run whose hive was killed no longer has it. It is
// apart from the note of in-use.ts, for which no run waits.

import path from "node:path";
import { hiveFolder } from "../files.ts";
import { PsFailed, lock } from "../lock.ts";
import { whenFree } from "./runs.ts";

/** How often a run that waits looks whether it is its turn, in milliseconds. */
const LOOK = 1000;

/** What a run says while another has the turn. */
export const TURN_TAKEN = "Another run of all the tests goes on on this computer, so this one waits for its turn.";

/**
 * Waits until no other run of all the tests has the turn on this computer, and
 * then has it, until `free` is called. `turn` is how many whole seconds that took,
 * or undefined when it needn't wait. `says` is told once that another run has the
 * turn, and once when ps can't say whether one has, for which it looks again too.
 * When the lock can't be read or saved for another reason, such as a disk that is
 * full, the run goes on without the turn, since the tests count for more.
 */
export async function takeTurn(says: (text: string) => void): Promise<{ free: () => void; turn: number | undefined }> {
  const began = Date.now();
  const said = new Set<string>();
  const waits = (why: string, text: string) => {
    if (!said.has(why)) says(text);
    said.add(why);
    return null;
  };
  const look = () => {
    try {
      return lock(path.join(hiveFolder(), "all-tests.lock"), "a run of all the tests goes on on this computer") ?? waits("taken", TURN_TAKEN);
    } catch (error) {
      if (error instanceof PsFailed) return waits("ps", `${error.message}. hive looks again each second until ps can say.`);
      return () => {};
    }
  };
  const free = await whenFree(look, LOOK);
  return {
    free: () => {
      try {
        free();
      } catch {
        // No one takes the lock of a process that has ended for one that counts.
      }
    },
    turn: said.size === 0 ? undefined : Math.round((Date.now() - began) / 1000),
  };
}
