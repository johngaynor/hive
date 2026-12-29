// Keeps a run between commands, so that it can be picked up again, and to one
// hive at a time. Each card's worktree has one, in a file inside git's own
// folder, where no commit comes across it. It goes when the worktree is
// removed. Its hold, its agent and the watch's notes of it are files beside it.
// An agent's commands may write in git's folder, so hive keeps a record in
// ~/.hive, which nothing in a sandbox can write, of what it last saved of each
// run, and takes no run that differs from its record.

import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { HiveError } from "../error.ts";
import { hiveFolder, read, save, writeOwn } from "../files.ts";
import { fileOf, sharedFile } from "../git/git.ts";
import { asked, heldBy, holder, isGoing, isHeld, lock } from "../lock.ts";
import type { Run } from "./run-types.ts";

/** That the run of a card can't be told to be as hive saved it, since something else changed or removed it, or it or its record can't be read. */
export class ChangedRun extends HiveError {}

/**
 * Saves the run, and records that hive did. It may be read, or this hive be
 * killed, at any moment, so the record has the text before and the new one until
 * the new one is in place. The one before is by the record, never by the file,
 * which may be forged. With no record, the run goes first, since nobody can
 * vouch for what was there before. The record also says which folder the run is
 * of, and that only once the run is there, so a run that isn't there though the
 * record names its folder was removed. It says of a benchmark's trial that it is
 * one, and of which repo, for when the run can't be gone by. Throws a HiveError
 * when the record can't be read or written, and leaves the run as it was then. So
 * the new record is written beside its place before the run is, and only put there
 * afterwards.
 */
export function saveRun(run: Run): void {
  const file = fileOf(run.folder);
  const text = `${JSON.stringify(run, null, 2)}\n`;
  const record = recordFile(file);
  const identity = identityOf(run.folder);
  keeping(file, record, () => {
    const before = recorded(record);
    hiveFolder(RECORDS);
    if (before !== null) save(record, [...before, hashOf(text)].join("\n"));
    rmSync(newOf(record), { force: true }); // One that a save left which was cut off could be written also in a folder where nothing can be renamed.
    writeOwn(newOf(record), [hashOf(text), identity, ...(run.trial === undefined ? [] : [`${TRIAL}${JSON.stringify(run.trial.repo)}`])].join("\n"));
  });
  save(file, text);
  keeping(file, record, () => renameSync(newOf(record), record));
}

/** Where the new `record` is written, before it is put in its place. */
function newOf(record: string): string {
  return `${record}.new`;
}

/** Does `act`, a part of a save of the run in `file` that is only about its record. Throws a HiveError that names the record when that fails. */
function keeping(file: string, record: string, act: () => void): void {
  try {
    act();
  } catch (error) {
    throw new HiveError(`hive can't keep a record of the run in ${file}, since it can't read or write ${record}. ${(error as Error).message}. Put that right first, such as what is in the way there, or who may read and write it.`);
  }
}

/** Saves a run that hasn't got any further, such as one whose factory was expanded, so that savedAt still gives when it was saved before. One that wasn't saved yet is saved as saveRun does. */
export function resaveRun(run: Run): void {
  const file = fileOf(run.folder);
  const before = statSync(file, { throwIfNoEntry: false });
  saveRun(run);
  if (before !== undefined) utimesSync(file, before.atime, before.mtime);
}

/** The record of what hive last saved of the run in `checkout`. Only getting it runs git, so it can be dropped after the worktree has gone. */
export function recordOf(checkout: string): { isThere: () => boolean; drop: () => void } {
  const record = recordFile(fileOf(checkout));
  const drop = () => {
    try {
      rmSync(record, { force: true });
      rmSync(newOf(record), { force: true });
    } catch {} // One that is left does no harm, since it names another folder than that of a new worktree there, and a new run writes over it.
  };
  return { isThere: () => existsSync(record), drop };
}

/** The record of the run in `file`. It is named by the real path of git's folder for the worktree, which stays when the worktree is moved. */
function recordFile(file: string): string {
  return path.join(homedir(), ".hive", RECORDS, hashOf(realpathSync.native(path.dirname(file))));
}

/** How the line of a record begins that says that the run is of a benchmark's trial. The main folder of the real repo follows, as JSON, so that a line break in its path ends no line. */
const TRIAL = "trial ";

/** Records that the repo in `checkout`, which has no run, is one that a benchmark made from the repo whose main folder is `real`, so that trialRepoOf tells it, as it does of a trial. The record names no run and no folder, so readRun still finds none there. The `drop` of recordOf removes it. It throws when the record can't be written. */
export function noteTrial(checkout: string, real: string): void {
  hiveFolder(RECORDS);
  save(recordFile(fileOf(checkout)), `${TRIAL}${JSON.stringify(real)}`);
}

/** The lines of `record`, or null when there is no record: the hashes of the texts that hive may have saved last, the identity of the folder that it saved one in, and the line that TRIAL begins when that one is of a trial. One of noteTrial has only the last of these. */
function recorded(record: string): string[] | null {
  return read(record)?.split("\n") ?? null;
}

/** The lines of the record of the run in `file`, as `recorded` gives them. Throws a ChangedRun when they can't be read, since that can't tell whether the run is as hive saved it. */
function recordedOf(file: string): string[] | null {
  const record = recordFile(file);
  try {
    return recorded(record);
  } catch (error) {
    throw new ChangedRun(`hive can't tell whether the run in ${file} is as it saved it, so this card can't go on, since its record ${record} can't be read. ${(error as Error).message}. ${unreadAdvice(path.dirname(record))}`);
  }
}

/** What to do about a record in the folder `records` that can't be read. While hive can't open that folder or write in it, no record there can be deleted and no card started, so only putting the folder right helps. */
function unreadAdvice(records: string): string {
  try {
    accessSync(`${records}/.`, constants.W_OK | constants.X_OK); // With the dot, a file in the folder's place fails too.
  } catch {
    return `Put the folder ${records} right first, such as what is in its place, or who may open it and write in it, since hive needs that for every card. Then go on with the card, if the run is as hive saved it.`;
  }
  return "Let hive read the record, and go on with the card if the run is as hive saved it. If the run is there and right as it is, you can delete the record instead, and go on with the card. Otherwise, start the card again once its worktree and branch, and then the record, are gone.";
}

/**
 * What tells the folder of a worktree from one that was made in its place later,
 * wherever it is moved, or null when it is gone. A Mac never gives the number of
 * a folder to another one, while its time of birth can be changed. Elsewhere the
 * number is given again, and nothing can change the time.
 */
function identityOf(folder: string): string | null {
  const stat = statSync(folder, { bigint: true, throwIfNoEntry: false });
  if (stat === undefined) return null;
  return process.platform === "darwin" ? `folder ${stat.ino}` : `folder ${stat.ino} ${stat.birthtimeNs}`;
}

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The run kept in `checkout`, or null when none was started there. Throws a ChangedRun when something other than hive changed it, or removed it. One with no record is taken as it is. */
export function readRun(checkout: string): Run | null {
  return readRunIn(fileOf(checkout), checkout);
}

/** Whether the run that hive last saved in `checkout` is of a benchmark's trial, as trialRepoOf tells it. */
export function isTrialByRecord(checkout: string): boolean {
  return trialRepoOf(checkout) !== null;
}

/** The main folder of the real repo, when the run that hive last saved in `checkout` is of a benchmark's trial, or when noteTrial recorded that repo for it, or null otherwise. It goes by hive's record, so it holds also once something else changed or removed the run. With no record, or one that can't be read or whose line of the trial is cut off, hive can't tell, and it says null. */
export function trialRepoOf(checkout: string): string | null {
  try {
    const line = recordedOf(fileOf(checkout))?.find((line) => line.startsWith(TRIAL));
    return line === undefined ? null : (JSON.parse(line.slice(TRIAL.length)) as string);
  } catch (error) {
    if (error instanceof ChangedRun || error instanceof SyntaxError) return null; // The second is of a line that is cut off.
    throw error;
  }
}

/** What the run in `checkout` says of its card, whether hive saved it so or not, or null when there is none or it can't be read. It is only for stopping a card, and never for going on with one or merging it. */
export function unprovenRun(checkout: string): Pick<Run, "card" | "started" | "handoffs"> | null {
  try {
    const { card, started, handoffs } = JSON.parse(textOf(fileOf(checkout))) as Run;
    return typeof card === "string" && typeof started === "string" && Array.isArray(handoffs) ? { card, started, handoffs } : null;
  } catch {
    return null;
  }
}

/** How often the run and its record are read before they are said to differ. Each time that they do since hive was saving the run, that save has ended meanwhile. */
const MOST_READS = 5;

function readRunIn(file: string, checkout: string): Run | null {
  if (!existsSync(file)) {
    if (!isMissing(file, checkout)) return null;
    // Looked for again, since a hive that saved its first run just now had the run there before its record.
    if (!existsSync(file)) throw new ChangedRun(`The run that hive saved in ${file} is gone, so this card can't go on. Something other than hive removed it. Look at what its worktree and branch hold, and start the card again once they are gone. To keep the worktree for something else, delete ${recordFile(file)}.`);
  }
  try {
    // The folder is where the run is found, since the one it was saved with may have been moved.
    return { ...(JSON.parse(readSaved(file)) as Run), folder: checkout };
  } catch (error) {
    if (error instanceof ChangedRun) throw error;
    throw new HiveError(`The run in ${file} can't be read, so this card can't go on. Start it again once its worktree and branch are gone. ${(error as Error).message}`);
  }
}

/** Whether hive saved a run in `file`, which isn't there, though its worktree in `checkout` is. A worktree that is being removed loses its run too, and one that was made where another was removed by hand finds the record of that one's run. When the folder of the records can't be read, nothing says that there is one, and most worktrees have none, so it says no. */
function isMissing(file: string, checkout: string): boolean {
  if (!existsSync(path.join(checkout, ".git")) || !existsSync(path.dirname(file)) || !existsSync(recordFile(file))) return false;
  const identity = identityOf(checkout);
  return identity !== null && (recordedOf(file)?.includes(identity) ?? false);
}

/** The text of the run in `file`, whoever wrote it. Something may have put a pipe there, and a read of that would wait for ever. */
function textOf(file: string): string {
  if (!statSync(file).isFile()) throw new Error("It is no ordinary file");
  return readFileSync(file, "utf8");
}

/** The text of the run in `file`, once it is seen to be one that hive saved, or to have no record. Throws a ChangedRun when it is neither, or when it can't be read and has a record. */
function readSaved(file: string): string {
  for (let reads = 0; reads < MOST_READS; reads++) {
    let text: string;
    try {
      text = textOf(file);
    } catch (error) {
      if (recordedOf(file) === null) throw error;
      throw new ChangedRun(`The run that hive saved in ${file} can't be read, so this card can't go on. That is so when something other than hive changed the file, or who may read it. Put that right and go on with the card, or start it again once its worktree and branch are gone. ${(error as Error).message}.`);
    }
    const lines = recordedOf(file);
    if (lines === null || lines.includes(hashOf(text))) return text;
  }
  throw new ChangedRun(`The run in ${file} was changed by something other than hive, so this card can't go on. If the file is right as it is, such as when you changed it yourself, delete ${recordFile(file)} and go on with the card. Otherwise, start it again once its worktree and branch are gone.`);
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

/** When the hive that last had the run in `checkout` got it, or null when none has it noted. */
export function lockedAt(checkout: string): Date | null {
  return gotAt(fileOf(checkout, RUN_LOCK));
}

/** When the hive that `runLock` names got the run, or null when there is no such file. */
function gotAt(runLock: string): Date | null {
  const stat = statSync(runLock, { throwIfNoEntry: false });
  return stat === undefined ? null : new Date(Math.floor(stat.mtimeMs)); // Rounded down, as the times in the log are, so that the two compare.
}

/** A hive that has a run. */
export interface Runner {
  pid: number;
  /** That process as the run's lock names it, for isGoing. */
  by: string;
  /** When it got the run. */
  since: Date;
}

/** Who runs the card in `checkout`, and where that hive's output is kept. Only getting this runs git, so it can be asked every second, and after the worktree has gone too. `hive` and `agentLeft` throw a HiveError when ps can't say. */
export function runnerIn(checkout: string) {
  const run = fileOf(checkout);
  const [runLock, agentLock, output] = [RUN_LOCK, AGENT_LOCK, OUTPUT].map((name) => besideIt(run, name)) as [string, string, string];
  return {
    /** As outputOf has it. */
    output,
    /** What the run's lock says, whether that process is still going or not, or null when there is none. */
    lock: () => read(runLock),
    /** The hive that has the run, or null when none has. */
    hive: (): Runner | null => {
      const [by, since] = [read(runLock), gotAt(runLock)];
      return by !== null && since !== null && isGoing(by) ? { pid: parseInt(by), by, since } : null;
    },
    /** As agentLeftIn has it. */
    agentLeft: () => leftOf(agentLock, runLock),
    /** Whether git still has its own folder for the worktree. Git removes that last when it removes the worktree, and keeps it when the worktree is moved, or is deleted without git. */
    isKept: () => statSync(path.dirname(run), { throwIfNoEntry: false }) !== undefined,
  };
}

/** The file called `name` in the same folder as `file`. */
function besideIt(file: string, name: string): string {
  return path.join(path.dirname(file), name);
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
interface Carried {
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
  const agentLock = fileOf(checkout, AGENT_LOCK);
  return leftOf(agentLock, besideIt(agentLock, RUN_LOCK));
}

/** The process that `agentLock` names, when it is still going and the one that `runLock` names isn't. */
function leftOf(agentLock: string, runLock: string): number | null {
  const agent = heldBy(agentLock, RUNNING);
  return agent !== null && !isHeld(runLock, RUNNING) ? agent : null;
}

/** Where the stop of a card came from: the human, with hive stop, in Herdr or in Telegram, an AI app that hive remote answers, or a move of its issue to Canceled in Linear. */
export type StoppedBy = "you" | "app" | "Linear";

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
  /** Puts the hold on, and gives back whether it did. One from Linear or an app never takes the place of a hold that is on, and the human's does. */
  put: (by?: StoppedBy) => boolean;
  lift: () => void;
} {
  const file = fileOf(checkout, HOLD);
  const by = () => {
    const held = read(file);
    return held === null ? null : held === "Linear" || held === "app" ? held : "you"; // The human's is empty, as it was before hive kept this.
  };
  const put = (by: StoppedBy = "you") => {
    if (by !== "you") return writeNew(file, by);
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

/** The file where a hive that runs the card in `checkout` keeps what it prints, for hive follow. It takes the place of the one of the hive before it: as a watch starts that hive, or else as that hive starts its first step. Of a hive in a terminal, it has a copy from that step on, unless that runs a benchmark's trial. */
export function outputOf(checkout: string): string {
  return besideIt(fileOf(checkout), OUTPUT); // Not by its own name, since git would give what a link there leads to, and a new hive's file takes the place of the link itself.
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

/** The folder of ~/.hive that holds the records of the runs. */
const RECORDS = "saved-runs";

const RUN_LOCK = "hive-run.lock";
const AGENT_LOCK = "hive-agent.lock";
const HOLD = "hive-stopped";
const CANCELED = "hive-canceled";
const OUTPUT = "hive-output.txt";
const CARRIED = "hive-carried.json";
const ENDING = "hive-ending.txt";
