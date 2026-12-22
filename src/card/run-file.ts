// Keeps a run between commands, so that it can be picked up again, and to one
// hive at a time. Each card's worktree has one, in a file inside git's own
// folder, where no commit and no agent comes across it. It goes when the
// worktree is removed. Its hold, its agent and the watch's notes of it are
// files beside it.

import { existsSync, readFileSync, rmSync, statSync, utimesSync } from "node:fs";
import path from "node:path";
import { HiveError } from "../error.ts";
import { read, save, writeOwn } from "../files.ts";
import { fileOf, sharedFile } from "../git/git.ts";
import { asked, heldBy, holder, isHeld, lock } from "../lock.ts";
import type { Run } from "./run-types.ts";

export function saveRun(run: Run): void {
  save(fileOf(run.folder), `${JSON.stringify(run, null, 2)}\n`);
}

/** Saves a run that hasn't got any further, such as one whose factory was expanded, so that savedAt still gives when it was saved before. */
export function resaveRun(run: Run): void {
  const file = fileOf(run.folder);
  const { atime, mtime } = statSync(file);
  saveRun(run);
  utimesSync(file, atime, mtime);
}

/** The run kept in `checkout`, or null when none was started there. */
export function readRun(checkout: string): Run | null {
  return readRunIn(fileOf(checkout), checkout);
}

function readRunIn(file: string, checkout: string): Run | null {
  if (!existsSync(file)) return null;
  try {
    // The folder is where the run is found, since the one it was saved with may have been moved.
    return { ...(JSON.parse(readFileSync(file, "utf8")) as Run), folder: checkout };
  } catch (error) {
    throw new HiveError(`The run in ${file} can't be read, so this card can't go on. Start it again once its worktree and branch are gone. ${(error as Error).message}`);
  }
}

/** Keeps the run in `checkout` to this process until the function it gives back is called. Gives null when a hive has it already, or one that was killed left its agent there. */
export function lockRun(checkout: string): (() => void) | null {
  return agentLeftIn(checkout) === null ? lock(fileOf(checkout, RUN_LOCK), RUNNING) : null;
}

/** Whether a hive that is still going has the run in `checkout`, or one that was killed left its agent there. */
export function isLocked(checkout: string): boolean {
  return isHeld(fileOf(checkout, RUN_LOCK), RUNNING) || agentLeftIn(checkout) !== null;
}

/** The hive that has the run in `checkout`, by its process, or null when none has. */
export function runnerOf(checkout: string): number | null {
  return heldBy(fileOf(checkout, RUN_LOCK), RUNNING);
}

/** Hands the run in `checkout`, which this process has locked, to the process `pid`, so that nobody else can take it in between. When that one has ended already, the run is free. */
export function handRun(checkout: string, pid: number): void {
  save(fileOf(checkout, RUN_LOCK), asked("Couldn't hand this card to its own hive", pid));
}

/** Gives the function that lets go of the run in `checkout` once another process has handed it to this one, and null until then. */
export function runHanded(checkout: string): (() => void) | null {
  const file = fileOf(checkout, RUN_LOCK);
  return heldBy(file, RUNNING) === process.pid ? () => rmSync(file, { force: true }) : null;
}

/** What a watch notes of the hive that it has started for a card. */
export interface Carried {
  /** That hive's process. */
  pid: number;
  /** How many of the run's hand-offs the watches have told of. */
  told: number;
}

/**
 * The hive that a watch has started for the card in `checkout`. Its notes are
 * files beside the run, so that a watch that starts later can go on from them.
 * Only getting this runs git, so it can be asked every second, and after the
 * worktree has gone too.
 */
export function carriedIn(checkout: string) {
  const folder = path.dirname(fileOf(checkout));
  const [run, runLock, agentLock, note, ending] = ["hive-run.json", RUN_LOCK, AGENT_LOCK, CARRIED, ENDING].map((name) => path.join(folder, name)) as [string, string, string, string, string];
  return {
    /** The watch's note, or null when there is none, as once a human has gone on with the card. */
    note: (): Carried | null => {
      const text = read(note);
      return text === null ? null : (JSON.parse(text) as Carried);
    },
    /** Notes that the hive `pid` has the card from here, before it begins. */
    begin: (carried: Carried) => {
      rmSync(ending, { force: true });
      save(note, JSON.stringify(carried));
    },
    tell: (carried: Carried) => save(note, JSON.stringify(carried)),
    drop: () => rmSync(note, { force: true }),
    /** Whether the hive `pid` still has the run, or was killed and left its agent there. */
    isGoing: (pid: number): boolean => {
      const by = heldBy(runLock, RUNNING);
      return by === null ? isHeld(agentLock, RUNNING) : by === pid;
    },
    run: () => readRunIn(run, checkout),
    /** Why that hive has ended, which is empty when the card only came to where it stops, or null when it didn't say, as when it was killed. */
    ending: () => read(ending),
  };
}

/** Says, for the watch that started this hive for the card in `checkout`, why it ends, as `ending` of carriedIn has it. Call it with the run still locked. */
export function saveEnding(checkout: string, why: string): void {
  save(fileOf(checkout, ENDING), why);
}

/** Gives a function that notes which process is the agent at work in `checkout`, since an agent goes on when its hive is killed. Get it before the agent starts, as it runs git, which Ctrl-C stops too. The function throws a HiveError when ps fails. */
export function agentNote(checkout: string): (pid: number) => void {
  const file = fileOf(checkout, AGENT_LOCK);
  return (pid) => writeOwn(file, holder(pid));
}

/** The process of the agent that is at work in `checkout`, or null when there is none. */
export function agentIn(checkout: string): number | null {
  return heldBy(fileOf(checkout, AGENT_LOCK), RUNNING);
}

/** The process of an agent that is still at work in `checkout` though its hive is gone, or null when there is none. */
export function agentLeftIn(checkout: string): number | null {
  const agent = agentIn(checkout);
  return agent !== null && !isHeld(fileOf(checkout, RUN_LOCK), RUNNING) ? agent : null;
}

/** Where the stop of a card came from: the human here, with hive stop or in Herdr, or a move of its issue to Canceled in Linear. */
export type StoppedBy = "you" | "Linear";

/**
 * The hold on the card in `checkout`, which is on from when the card is stopped
 * until the human goes on with it. Until then, no watch runs it. It is a file of
 * its own, since the hive that has the run locked is another one, and saves the
 * run whole. Only getting the hold runs git, so it can be asked after the
 * worktree has gone too, and is off then.
 */
export function holdOf(checkout: string): {
  isOn: () => boolean;
  /** Where the stop came from, or null when the hold is off. */
  by: () => StoppedBy | null;
  /** Puts the hold on, and gives back whether it did. One from Linear never takes the place of a hold that is on, and the human's does. */
  put: (by?: StoppedBy) => boolean;
  lift: () => void;
} {
  const file = fileOf(checkout, HOLD);
  const by = () => {
    const held = read(file);
    return held === null ? null : held === "Linear" ? "Linear" : "you"; // The human's is empty, as it was before hive kept this.
  };
  const put = (by: StoppedBy = "you") => {
    if (by === "Linear") return writeNew(file, by);
    writeOwn(file, "");
    return true;
  };
  return { isOn: () => existsSync(file), by, put, lift: () => rmSync(file, { force: true }) };
}

/** Writes `file` unless there is one already, and gives back whether it did. */
function writeNew(file: string, text: string): boolean {
  try {
    writeOwn(file, text, "wx");
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return false;
  }
}

/**
 * Whether a watch has seen that the issue of the card in `checkout` is
 * cancelled, and the card was held then. It stays so when the human goes on with
 * the card, so that the same cancellation doesn't stop it again, until a watch
 * finds the issue not cancelled and forgets it. It is a file of its own, as the
 * hold is.
 */
export function cancellationOf(checkout: string): { isSeen: () => boolean; see: () => void; forget: () => void } {
  const file = fileOf(checkout, CANCELED);
  return { isSeen: () => existsSync(file), see: () => writeOwn(file, ""), forget: () => rmSync(file, { force: true }) };
}

/** The file that has what the hive that startApart or startCarrying started last prints as it runs the card in `checkout`. */
export function outputOf(checkout: string): string {
  return fileOf(checkout, OUTPUT);
}

/**
 * Notes that this process is starting the card called `name`, in the repo that
 * `checkout` is of, until the function it gives back is called. Its worktree
 * may not be there yet, so the lock isn't kept with that. Gives null when
 * another hive is starting it. The function can be called again, and does
 * nothing then, since another hive may have the lock by that time.
 */
export function lockStart(checkout: string, name: string): (() => void) | null {
  let free = lock(startLock(checkout, name), STARTING);
  if (free === null) return null;
  return () => {
    free?.();
    free = null;
  };
}

/** Whether a hive that is still going is starting the card called `name`, in the repo that `checkout` is of. */
export function isStarting(checkout: string, name: string): boolean {
  return isHeld(startLock(checkout, name), STARTING);
}

function startLock(checkout: string, name: string): string {
  return sharedFile(checkout, `hive-start-${name}.lock`);
}

/** When the run in `checkout` was last saved but by resaveRun, which is when the step it is at began. */
export function savedAt(checkout: string): Date {
  return statSync(fileOf(checkout)).mtime;
}

/** What is so while each lock is held. A card whose agent is at work is running too. */
const RUNNING = "this card is running";
const STARTING = "this card is being started";

const RUN_LOCK = "hive-run.lock";
const AGENT_LOCK = "hive-agent.lock";
const HOLD = "hive-stopped";
const CANCELED = "hive-canceled";
const OUTPUT = "hive-output.txt";
const CARRIED = "hive-carried.json";
const ENDING = "hive-ending.txt";
