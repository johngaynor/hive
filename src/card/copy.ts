// Keeps a copy of what this hive prints as it runs a card in a terminal, so that
// hive follow can print it elsewhere. src/card/detach.ts says when it begins, and
// say, complain and showDoing in src/cli/ add what they print. The one line that
// src/card/events.ts prints by itself isn't in it. It is written at once, so that
// the last line is there when hive exits right after it, and to a file that stays
// open, so that the file can go with the card's worktree before that line.

import { rmSync, writeFileSync } from "node:fs";
import { HiveError } from "../error.ts";
import { openOwn } from "../files.ts";
import { plain } from "../plain.ts";

/** The open file that has the copy, null once one couldn't be written, and undefined when none was begun. */
let to: number | null | undefined;

/** Opens a new file in place of what is at `file`, to write and to read, for only the user, since a hive follow may still be reading the last lines of the one before. Of a link there, only the link goes. An agent's command may put one there right after that, so this throws a HiveError when anything is there again by the time that it makes the file. */
export function openNew(file: string): number {
  rmSync(file, { force: true });
  try {
    return openOwn(file, "wx+");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new HiveError(`Something else put a file or a link at ${file} just as hive was making its own there for what it prints, so hive left it alone.`);
  }
}

/** Begins the copy in a new file in place of what is at `file`, with `said` as its first line. This process has one at most, so from the second call on, this does nothing, also when the first one failed. */
export function startCopy(file: string, said: string): void {
  if (to !== undefined) return;
  orEnd(() => (to = openNew(file)));
  copy(said);
}

/** Adds what this hive prints to the copy, with no colours, when there is one. */
export function copy(text: string): void {
  if (to === undefined || to === null) return;
  const file = to;
  orEnd(() => writeFileSync(file, `${plain(text)}\n`));
}

/** Does `act`, and when that fails, as with a full disk, says so on stderr and ends the copy for good. The card goes on without it. */
function orEnd(act: () => void): void {
  try {
    act();
  } catch (error) {
    to = null;
    console.error(plain(`hive couldn't keep what this card prints, so hive follow doesn't show the rest: ${(error as Error).message}`));
  }
}
