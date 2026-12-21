// Keeps a repo's watch to one hive at a time, and keeps what it saw for the
// Herdr panel: of each card, beside its run, and of the repo, in the folder that
// all of the repo's worktrees share.

import { readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { HiveError } from "../error.ts";
import { read, save } from "../files.ts";
import { fileOf, sharedFile } from "../git/git.ts";
import { heldSince, lock } from "../lock.ts";
import type { Merged } from "../card/run-types.ts";

/** What the watch saw when it last looked at a card, for the Herdr panel, which asks GitHub nothing itself. */
export interface Seen {
  /** How the card's pull request stood, or null when GitHub couldn't be asked. */
  pull: "none" | "open" | "closed" | "merged" | null;
  /** What the watch said of the card, and whether it waits for the human. */
  text: string;
  needsYou: boolean;
  /** How many hand-offs its run had then. With another number now, the card has run since. */
  handoffs: number;
  /** The pull request's link, or null when there is none or GitHub couldn't be asked. A file from before has none. */
  url?: string | null;
}

export function saveSeen(checkout: string, seen: Seen): void {
  save(fileOf(checkout, SEEN), JSON.stringify(seen));
}

/** What the watch last saw of the card in `checkout`, and when, or null when none has looked at it. */
export function readSeen(checkout: string): (Seen & { at: Date }) | null {
  const file = fileOf(checkout, SEEN);
  const [at, seen] = [statSync(file, { throwIfNoEntry: false })?.mtime, read(file)];
  return at === undefined || seen === null ? null : { ...(JSON.parse(seen) as Seen), at };
}

/** Keeps the watch over the repo that `checkout` is of to this process, as lockRun does a run. */
export function lockWatch(checkout: string): (() => void) | null {
  return lock(watchLock(checkout), WATCHING);
}

/** The process that watches the repo that `checkout` is of, and since when, or null when none does. */
export function watchOf(checkout: string): { pid: number; since: Date } | null {
  return heldSince(watchLock(checkout), WATCHING);
}

function watchLock(checkout: string): string {
  return sharedFile(checkout, "hive-watch.lock");
}

/** What the watch says needs the human that isn't a card: a machine that can't run the tests, or the repo's main folder when its default branch can't be brought up to date. */
export interface Need {
  kind: "machine" | "repo";
  /** The machine's name, or the repo's. */
  name: string;
  /** Why. */
  text: string;
}

/** When a watch last looked, and what it found. */
export interface Look {
  at: Date;
  needs: Need[];
}

/** Saves what the watch over the repo that `checkout` is of found when it looked, which is now, for the Herdr panel. */
export function saveLook(checkout: string, needs: Need[]): void {
  save(sharedFile(checkout, LOOK), JSON.stringify({ at: new Date(), needs } satisfies Look));
}

/** The last look of a watch at the repo that `checkout` is of, or null when that isn't saved or can't be read. */
export function readLook(checkout: string): Look | null {
  try {
    const { at: time, needs } = JSON.parse(readFileSync(sharedFile(checkout, LOOK), "utf8"));
    const at = new Date(time);
    const whole = typeof time === "string" && !Number.isNaN(at.getTime()) && Array.isArray(needs) && needs.every(isNeed);
    return whole ? { at, needs } : null;
  } catch {
    return null;
  }
}

function isNeed(need: Partial<Need> | null): boolean {
  return (need?.kind === "machine" || need?.kind === "repo") && typeof need.name === "string" && typeof need.text === "string";
}

/** The cards that an older watch has saved so in the repo that `checkout` is of, by name, each in a file of its own. `read` throws a HiveError when the file is damaged, and `drop` is for once all that the card blocked is seen to. */
export function mergedIn(checkout: string): { name: string; read: () => Merged; drop: () => void }[] {
  const shared = sharedFile(checkout, "");
  // One that ends in .new was never saved whole.
  const files = readdirSync(shared).filter((file) => file.startsWith(MERGED) && file.endsWith(".json"));
  return files.map((name) => {
    const file = path.join(shared, name);
    const read = () => {
      try {
        // Before hive closed more than one parent, it saved that one as `parent`, and before that, none.
        const { factory, card, parent, parents = parent === undefined ? [] : [parent] } = JSON.parse(readFileSync(file, "utf8")) as Pick<Merged, "factory" | "card"> & { parent?: Merged["parents"][number]; parents?: Merged["parents"] };
        return { factory, card, parents };
      } catch (error) {
        throw new HiveError(`merged, but hive can't read what to start after it from ${file}. Start what its issue blocked with hive run, and what each closed issue above that one did, and delete that file. ${(error as Error).message}`);
      }
    };
    return { name: name.slice(MERGED.length, -".json".length), read, drop: () => rmSync(file, { force: true }) };
  });
}

/** What is so while the lock is held. */
const WATCHING = "a hive watch is running for this repo";

const SEEN = "hive-pull.json";
const LOOK = "hive-watch.json";
/** What the name of each file that mergedIn reads starts with. */
const MERGED = "hive-merged-";
