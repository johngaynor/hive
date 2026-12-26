// The note that this computer is in use by a run of the tests, for the Herdr
// panel: one with no dispatcher, or one of the dispatcher's own worker. No run
// waits for it. With several at once, one of them has the note.
//
// The note is a file, which counts for as long as the process that made it is
// going. So a run whose hive was killed no longer has it. When ps can't say
// whether that process is going, it counts as going, since the panel looks again
// soon. Which checkout the run is of is in a file of its own, and nothing here
// goes by it.

import { readFileSync, renameSync, statSync, utimesSync } from "node:fs";
import path from "node:path";
import { HiveError } from "../error.ts";
import { hiveFolder, save, writeOwn } from "../files.ts";
import { isHeld, lock } from "../lock.ts";

/** Notes that this process runs the tests of `checkout` here, since `began`, until the function it gives back is called. Gives null when another run has the note, or may have. */
export function noteInUse(checkout: string, began = new Date()): (() => void) | null {
  const [taken, file] = [fileOf("machines"), fileOf("checkouts")];
  const free = unlessUnsure(() => lock(taken, IN_USE), null);
  if (free === null) return null;
  unlessFails(() => {
    // The checkout has that time before it is in place, and the lock, which is newer until then, gets it last. So whoever reads the two at any moment has the checkout only with since when its run goes on.
    writeOwn(`${file}.new`, checkout);
    utimesSync(`${file}.new`, began, began);
    renameSync(`${file}.new`, file);
    utimesSync(taken, began, began);
  });
  return () => {
    unlessFails(() => save(file, checkout)); // Again, since its time now says when this computer was last in use.
    free();
  };
}

/** Does `work`, or as much of it as goes, such as on a disk that is full. The run counts for more than what the panel can say of it. */
function unlessFails(work: () => void): void {
  try {
    work();
  } catch {
    // As above.
  }
}

/** Whether a run has the note, of which checkout it is, and since when this computer is in use, or isn't. */
export function useNow(): { taken: boolean; since: Date | null; checkout: string | null } {
  const [file, note] = [fileOf("machines"), fileOf("checkouts")];
  const taken = unlessUnsure(() => isHeld(file, IN_USE), true);
  const [began, noted] = [file, note].map((name) => statSync(name, { throwIfNoEntry: false })?.mtime);
  // With a lock left behind by a hive that was killed, no one knows when its run ended.
  if (!taken) return { taken, since: began === undefined ? (noted ?? null) : null, checkout: null };
  // One that couldn't save its checkout leaves that of the run before.
  const isIts = began !== undefined && noted !== undefined && noted >= began;
  return { taken, since: began ?? null, checkout: isIts ? readFileSync(note, "utf8") : null };
}

/** What is so while the note's lock is held. */
const IN_USE = "a run of the tests has this machine";

/** What `ask` gives, or `unsure` when ps can't say whether the lock is held. Whoever asks does so again soon. */
function unlessUnsure<T>(ask: () => T, unsure: T): T {
  try {
    return ask();
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return unsure;
  }
}

/** The note's lock, or the file with its checkout. An older hive had such files for other machines too. */
function fileOf(name: "machines" | "checkouts"): string {
  return path.join(hiveFolder("tests", name), "this one");
}
