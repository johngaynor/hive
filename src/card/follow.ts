// Prints what the hive that runs a card prints, for hive follow in the card's
// worktree. That is what hive keeps in the card's hive-output.txt, wherever that
// hive was started. It only reads, and takes no lock, so the card goes on as if it
// weren't there.

import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { HiveError } from "../error.ts";
import { whyShut } from "../git/git.ts";
import { isGoing } from "../lock.ts";
import { watchOf } from "../watch/file.ts";
import { isForNow, standOf } from "./overview.ts";
import { runnerIn } from "./run-file.ts";
import type { Runner } from "./run-file.ts";
import { MOST_SECONDS, agentLeft } from "./stop.ts";

const SECOND = 1000;

/** How long a card whose hive has ended has to be taken up by another one, as the watch does to break it down, before it counts as run by none. */
const TAKEN_UP_MS = 2 * SECOND;

/** How long a hive may have had the card with nothing of its output there before that is said. */
const NOTHING_MS = 10 * SECOND;

/**
 * Has `say` print all that the hive that runs the card in `checkout` has kept of
 * what it prints, as outputOf has it, and then what it goes on to keep, and so for
 * each hive after it, until none runs the card. `repo` is the repo's main folder.
 * Gives back the last line to print, which says how the card stands then. Throws a
 * HiveError when hive can't tell that, when it can't read what the hive prints,
 * when that one was killed and its agent is still at work, or when for a while ps
 * hasn't been able to say who is still going, or git couldn't be started.
 */
export async function followCard(checkout: string, repo: string, say: (text: string) => void): Promise<string> {
  let look: (() => string | null) | null = null;
  let untoldSince: number | null = null; // Since when ps or git can't be asked.
  for (;; await setTimeout(SECOND)) {
    try {
      look ??= looker(checkout, repo, say); // Here, since it runs git.
      const last = look();
      if (last !== null) return last;
      untoldSince = null;
    } catch (error) {
      if (!isForNow(error)) throw error;
      untoldSince ??= Date.now(); // Until it has gone on for long, nothing counts as changed, and the next look asks again.
      if (Date.now() - untoldSince <= MOST_SECONDS * SECOND) continue;
      if (error instanceof HiveError) throw error;
      const shut = whyShut(repo);
      throw new HiveError(`Couldn't tell who runs this card or how it stands, since ${shut === null ? `git couldn't be started: ${(error as Error).message}` : `the repo's main folder can't be opened: ${shut}`}`);
    }
  }
}

/** Gives the function that looks once at the card for followCard, and prints what has come. It gives back the last line once no hive runs the card, and null until then. It can be called again after it threw an error that isForNow says yes to. */
function looker(checkout: string, repo: string, say: (text: string) => void): () => string | null {
  const card = runnerIn(checkout); // Got once, since git can't say once the worktree has gone.
  const output = outputIn(card.output, say);
  let open: Runner | null = null; // The hive whose output is open, until it has ended.
  let from: Date | null = null; // When the first hive that this has seen with the card got it. What was written before that is of an earlier one.
  let told = ""; // The hive that it has said has printed nothing here.
  let leftSince: number | null = null; // Since when there is only an agent.
  let freeSince: number | null = null; // Since when there is nothing.
  /** Says once that nothing is here of what the hive that has the card prints, when it has had the card for long enough. */
  const sayNothing = ({ pid, by, since }: Runner) => {
    if (told === by || Date.now() - since.getTime() < NOTHING_MS) return;
    told = by;
    say(`There is nothing here yet from the hive that runs this card, process ${pid}.`);
  };
  return () => {
    if (open !== null) {
      let isOver = false;
      try {
        // By its process, and not by the run's lock: a hive that fails lets go of the run before it says why, and one that breaks the card down removes the worktree before it says so.
        isOver = !isGoing(open.by); // Asked first, so that nothing that it prints before its end is missed.
      } finally {
        output.printOn(isOver); // Also when ps can't say.
      }
      if (!isOver) {
        if (output.isBlank() && card.lock() === open.by) sayNothing(open); // Its file can be there with no whole line, as when the disk was full at the first one.
        return null;
      }
      open = null;
    }

    const hive = card.hive();
    if (hive !== null) {
      from ??= hive.since;
      leftSince = freeSince = null;
      if (watchOf(repo)?.pid === hive.pid) return null; // The watch never runs a step. It has the card only for a moment, and prints nothing here.
      // The lock is looked at again after the open, since another hive may have taken the card since, with a file of its own. When none has it, this one has only just let go of it.
      if (output.open(hive.since, () => [hive.by, null].includes(card.lock()))) open = hive;
      else sayNothing(hive);
      return null;
    }

    const agent = card.agentLeft();
    if (agent !== null) {
      freeSince = null;
      leftSince ??= Date.now(); // An agent that was stopped with its hive ends a moment after it.
      if (Date.now() - leftSince > MOST_SECONDS * SECOND) throw agentLeft(agent);
      return null;
    }

    leftSince = null;
    freeSince ??= Date.now();
    if (from !== null) {
      const isOver = Date.now() - freeSince >= TAKEN_UP_MS;
      output.open(from, (isLast) => !isLast); // That of a hive that had the card only between two looks. It may still say why it failed.
      output.printOn(isOver);
      if (!isOver) return null;
    }
    const stand = standOf(repo, checkout);
    if (stand === null) {
      if (!card.isKept()) return "This card is gone, since its worktree has been cleared away.";
      if (Date.now() - freeSince <= MOST_SECONDS * SECOND) return null; // It may be that git has yet to remove the rest of the worktree.
      throw new HiveError(`hive can't tell how this card stands, since its worktree isn't in ${checkout} any more, though git still has it, as when it was moved, or deleted by hand. If it was moved, run hive follow where it is now.`);
    }
    if (stand.status === "Working") return null; // A hive has taken it up just now.
    return `No step of this card is running now. ${stand.status}: ${stand.text}`;
  };
}

/** What the hives of a card print to `path`, each to a new file there, for `say` to print. */
function outputIn(path: string, say: (text: string) => void) {
  /** The file that was opened last, with its number, what was read of its last line, which isn't whole yet, and whether nothing of it is printed yet. It stays open once its hive has ended, or the system could give a newer file the same number. */
  let last: { file: number; ino: number; rest: Buffer; isBlank: boolean } | null = null;
  /** Prints each whole line that has come to that file since the last time, and with `isOver`, also a last line that isn't whole. */
  const printOn = (isOver: boolean) => {
    if (last === null) return;
    const come = Buffer.concat([last.rest, readFileSync(last.file)]); // It reads on from where it stopped before.
    const end = isOver ? come.length : come.lastIndexOf("\n") + 1;
    last.rest = come.subarray(end);
    if (end === 0) return;
    last.isBlank = false;
    say(come.toString("utf8", 0, end).replace(/\n$/, "")); // say ends the last line itself.
  };
  /**
   * Opens the file that is there now and prints it, once the rest of the last one is
   * printed, and gives back whether it did. It doesn't when there is none, when
   * nothing was written to it from `since` on, or when `isIts` says no, which is
   * told whether it is the last one again. The agents may write in that folder, so
   * a link isn't followed, and a pipe isn't waited for.
   */
  const open = (since: Date, isIts: (isLast: boolean) => boolean): boolean => {
    let file: number | null = null;
    try {
      file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = fstatSync(file);
      if (!stat.isFile()) throw new Error("it is no ordinary file");
      if (Math.floor(stat.mtimeMs) < since.getTime() || !isIts(stat.ino === last?.ino)) return false;
      printOn(true);
      if (last !== null) closeSync(last.file);
      last = { file, ino: stat.ino, rest: Buffer.alloc(0), isBlank: true };
      file = null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw new HiveError(`hive can't read ${path}, which has what this card's hive prints: ${(error as Error).message}`);
    } finally {
      if (file !== null) closeSync(file);
    }
    printOn(false);
    return true;
  };
  return { open, printOn, isBlank: () => last !== null && last.isBlank };
}
