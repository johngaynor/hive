// Keeps a run between commands, so that it can be picked up again, and to one
// hive at a time. Each card's worktree has one, in a file inside git's own
// folder, where no commit and no agent comes across it. It goes when the
// worktree is removed. A repo's watch is kept to one hive in the same way.

import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, closeSync, existsSync, fchmodSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { Closing } from "./card.ts";
import { HiveError } from "./error.ts";
import type { Handoff } from "./step.ts";

/** A card on its way through a factory. Where it has got to follows from its hand-offs. */
export interface Run {
  /** The factory's folder, as an absolute path. */
  factory: string;
  /** What the human wants done. */
  card: string;
  /** The link to the issue it came from, when that can be broken down into sub-issues. */
  issue?: string | undefined;
  /** The checkout it works in. */
  folder: string;
  /** When it began, in UTC. A run saved before hive kept this has none. */
  started?: string;
  /** The step it starts at, which its card's labels settled as it began. A run saved before hive kept this has none, and starts at the factory's `first`. */
  start?: string;
  /** Whether a watch started it, so that when that watch is stopped, the next one carries it on. One that the human started is theirs to go on with. */
  byWatch?: boolean;
  /** What became of its issue when it merged. It is kept only when the worktree couldn't be removed, so that the issue isn't seen to again. */
  closing?: Closing;
  handoffs: Handoff[];
  /** What the human said to do differently each time it was stuck. It isn't kept with a hand-off, since a step that crashed has none. */
  told?: Told[];
  /** The last time that a watch had GitHub bring the branch of its pull request up to date. */
  updated?: Updated;
  /** Whether hive has said that the team of its issue has no status called Needs Human, which it says only once. */
  toldNoNeedsHuman?: boolean;
}

/** An update of a pull request's branch for a failed check, or for being behind, with its base merged in. It is saved before GitHub is asked, so that no commit gets a second one. */
export interface Updated {
  /** The pull request's newest commit when the check failed, or when it was behind. */
  commit: string;
  /** The names of the checks that failed, none when it was behind. */
  failed: string[];
  /** Whether it was for a pull request whose checks passed, which GitHub held back only for being behind its base. */
  behind?: true;
  /** How many hand-offs there were then. With more, a new commit may be a step's. */
  after: number;
  /** The commit that came of it, once a watch has seen that. */
  became?: string;
  /** Why it failed, if it did. */
  why?: string;
}

/** What the human said to do differently to a step that the card was stuck at. */
export interface Told {
  text: string;
  /** How many hand-offs there were then. The next one is of the step that it was said to. */
  after: number;
}

/** The checkout that `folder` is in, or null when it isn't in one. */
export function checkoutOf(folder: string): string | null {
  try {
    return git(folder, "rev-parse", "--show-toplevel");
  } catch {
    return null;
  }
}

export function saveRun(run: Run): void {
  save(fileOf(run.folder), `${JSON.stringify(run, null, 2)}\n`);
}

/** Saves a file whole or not at all, since the watch may read it at any moment. */
export function save(file: string, text: string): void {
  writeOwn(`${file}.new`, text);
  renameSync(`${file}.new`, file);
}

/** Writes a file that only the user can read or write. */
export function writeOwn(file: string, text: string, flags = "w"): void {
  const opened = openOwn(file, flags);
  try {
    writeFileSync(opened, text);
  } finally {
    closeSync(opened);
  }
}

/** Opens a file to write it, and has only the user read or write it from then on, also when it was there before. Other users of the computer aren't to read the cards and the code. hive sets no umask for that, since git and the tests would get it too. */
export function openOwn(file: string, flags: string): number {
  const opened = openSync(file, flags, 0o600);
  try {
    fchmodSync(opened, 0o600); // The mode above counts only for a file that is made.
  } catch (error) {
    closeSync(opened);
    throw error;
  }
  return opened;
}

/** The folder `names` in ~/.hive, or that one itself. It is made when it isn't there, and only the user can open ~/.hive from then on, also when others could before. */
export function hiveFolder(...names: string[]): string {
  const all = path.join(homedir(), ".hive");
  const folder = path.join(all, ...names);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if ((statSync(all).mode & 0o077) !== 0) chmodSync(all, 0o700);
  return folder;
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

// Every function here that asks whether a lock is held throws a HiveError when ps can't say, so that a caller stops rather than goes on beside another hive.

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

/** Keeps the tests in `checkout` to this process, as lockRun does its run. */
export function lockTests(checkout: string): (() => void) | null {
  return lock(fileOf(checkout, TESTS_LOCK), TESTING);
}

/** Whether a hive that is still going has locked the tests in `checkout`. In a routine's, it runs them here, with no dispatcher. */
export function isTesting(checkout: string): boolean {
  return isHeld(fileOf(checkout, TESTS_LOCK), TESTING);
}

/** Notes that this process has a run of the tests in a routine's checkout, which can have several at once, until the function it gives back is called. It keeps no other run from going on. */
export function noteTester(checkout: string): () => void {
  return lock(fileOf(checkout, `hive-tests-${process.pid}.lock`), TESTING) ?? (() => {}); // No other process has that name for its lock.
}

/** Each hive that has a run of the tests in a routine's checkout, by its process, whether the run goes on or waits. */
export function testersIn(checkout: string): number[] {
  const folder = path.dirname(fileOf(checkout, TESTS_LOCK));
  const locks = readdirSync(folder).filter((name) => /^hive-tests-\d+\.lock$/.test(name));
  return locks.flatMap((name) => heldBy(path.join(folder, name), TESTING) ?? []);
}

/** Has only this process keep a run of the tests of a routine's checkout, until the function it gives back is called. Gives null while another does. */
export function lockKeeping(checkout: string): (() => void) | null {
  return lock(fileOf(checkout, KEEPING_LOCK), "a run of the tests is being kept in this checkout");
}

/** Notes what hive does with the tests in `checkout`, which it has locked, such as `running the tests on mini`, and which areas of them run, or none when they all do. None have ended yet. */
export function noteTests(checkout: string, doing: string, areas: string[] = []): void {
  reportTests(checkout, { passed: 0, failed: 0 });
  save(fileOf(checkout, TESTS_NOTE), [doing, ...areas].join("\n"));
}

/** What hive does with the tests in `checkout`, which areas of them run, as in noteTests, and since when, or null when it isn't at them. */
export function readTests(checkout: string): { doing: string; areas: string[]; since: Date } | null {
  if (!isTesting(checkout)) return null;
  const file = fileOf(checkout, TESTS_NOTE);
  const since = statSync(file, { throwIfNoEntry: false })?.mtime;
  if (since === undefined) return null;
  const [doing = "", ...areas] = readFileSync(file, "utf8").split("\n");
  return { doing, areas, since };
}

/** Notes that this process waits to bring up the services of the card in `checkout`, and where it stands, such as `waiting for services, 2nd in line`. */
export function noteServicesWait(checkout: string, doing: string): void {
  save(fileOf(checkout, SERVICES_WAIT), `${thisProcess()}\n${doing}`);
}

/** Takes away the note of noteServicesWait, once the card waits no more. */
export function clearServicesWait(checkout: string): void {
  rmSync(fileOf(checkout, SERVICES_WAIT), { force: true });
}

/** Where the card in `checkout` stands as it waits to bring up its services, and since when, or null when no hive that is still going waits for them. */
export function readServicesWait(checkout: string): { doing: string; since: Date } | null {
  const file = fileOf(checkout, SERVICES_WAIT);
  const text = read(file);
  if (text === null) return null;
  const [by = "", doing = ""] = text.split("\n");
  const since = statSync(file, { throwIfNoEntry: false })?.mtime;
  if (since === undefined || doing === "" || !isGoing(by)) return null;
  return { doing, since };
}

/** The file where the tests that run in `checkout` can add a line such as `total 185` before the first one ends, and one as each ends, which starts with `passed` or `failed`. Below `failed <name>`, lines indented by two spaces can say more of that test: its file, then its error. They can also add `started <file>` and `ended <file>` as each test file does so, which only overdue.sh reads. */
export function testsReport(checkout: string): string {
  return fileOf(checkout, TESTS_REPORT);
}

/** Has the report say how many tests have ended, and how many there are in all when that is known, when they can't add to it themselves. */
export function reportTests(checkout: string, { passed, failed, total = 0 }: { passed: number; failed: number; total?: number }): void {
  save(testsReport(checkout), (total > 0 ? `total ${total}\n` : "") + "passed\n".repeat(passed) + "failed\n".repeat(failed));
}

/** How many tests have ended in `checkout` by their report, how many of those failed, when the last one ended, and how many there are in all, or null when it doesn't say. `last` is when the report last changed, which it also does as a test file starts or ends. */
export function countTests(checkout: string): { ended: number; failed: number; last: Date; total: number | null } {
  const file = testsReport(checkout);
  const report = read(file);
  if (report === null) return { ended: 0, failed: 0, last: new Date(), total: null };
  const lines = report.split("\n");
  const failed = lines.filter((line) => line.startsWith("failed")).length;
  const total = lines.reduce((sum, line) => sum + Number(/^total (\d+)$/.exec(line)?.[1] ?? 0), 0); // Each test runner may add its own.
  return { ended: failed + lines.filter((line) => line.startsWith("passed")).length, failed, last: statSync(file).mtime, total: total || null };
}

/** The report of the tests in `checkout`, or nothing when there is none. */
export function readReport(checkout: string): string {
  return read(testsReport(checkout)) ?? "";
}

/** The tests that failed by the text of their report, in the order they ended, each with what the lines below it say, which may be nothing. One that it doesn't name is left out. */
export function failedTests(report: string): { name: string; about: string }[] {
  const failed: { name: string; about: string[] }[] = [];
  let last: string[] | undefined; // What is said of the test that the line above is of, when that one is in `failed`.
  for (const line of report.split("\n")) {
    if (line.startsWith("  ")) last?.push(line.slice(2));
    else {
      const name = line.startsWith("failed ") ? line.slice("failed ".length).trim() : "";
      last = name === "" ? undefined : [];
      if (last !== undefined) failed.push({ name, about: last });
    }
  }
  return failed.map(({ name, about }) => ({ name, about: about.join("\n") }));
}

/** The routine that a throwaway checkout is of. */
export interface RoutineNote {
  name: string;
  /** The folder of its report, which the output of each run of the tests is kept in. */
  kept: string;
  /** Whether its agent has ended, so that no run of the tests is to begin any more. */
  over?: boolean;
}

/** Notes that `checkout` is the throwaway checkout of a routine, so that the tests that run there are logged and kept as the routine's. It goes with the checkout. */
export function noteRoutine(checkout: string, routine: RoutineNote): void {
  save(fileOf(checkout, ROUTINE), JSON.stringify(routine));
}

/** The routine whose checkout `checkout` is, or null when it is no routine's. */
export function routineIn(checkout: string): RoutineNote | null {
  const note = read(fileOf(checkout, ROUTINE));
  return note === null ? null : (JSON.parse(note) as RoutineNote);
}

/** Notes that this process does the routine whose checkout `checkout` is, until the function it gives back is called. */
export function lockRoutine(checkout: string): () => void {
  return lock(fileOf(checkout, ROUTINE_LOCK), ROUTINE_RUNNING) ?? (() => {}); // No other process makes a checkout of that name.
}

/** The routine that runs in `checkout`, the process that does it, and since when, or null when none does, as once its hive was killed. */
export function routineRunning(checkout: string): { name: string; pid: number; since: Date } | null {
  const routine = routineIn(checkout);
  const held = routine && heldSince(fileOf(checkout, ROUTINE_LOCK), ROUTINE_RUNNING);
  return held && { name: routine.name, ...held };
}

/** Has git leave the folder called `name` at the root of `checkout` alone, so that it shows as no change. It does so in all of the repo's worktrees from then on. */
export function ignoreFolder(checkout: string, name: string): void {
  ignore(checkout, `/${name}/`);
}

/** Has git leave the file called `name` at the root of `checkout` alone, as ignoreFolder does a folder. */
export function ignoreFile(checkout: string, name: string): void {
  ignore(checkout, `/${name}`);
}

function ignore(checkout: string, line: string): void {
  const file = fileOf(checkout, "info/exclude");
  const had = read(file) ?? "";
  if (had.split("\n").includes(line)) return;
  mkdirSync(path.dirname(file), { recursive: true }); // A git folder made from an empty template has no info folder.
  appendFileSync(file, `${had === "" || had.endsWith("\n") ? "" : "\n"}${line}\n`);
}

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

/** The process that watches the repo that `checkout` is of, and since when, or null when none does. */
export function watchOf(checkout: string): { pid: number; since: Date } | null {
  return heldSince(watchLock(checkout), WATCHING);
}

/** The process that holds the lock, and since when, or null when none does. Throws as isHeld does. */
export function heldSince(file: string, what: string): { pid: number; since: Date } | null {
  const [since, pid] = [statSync(file, { throwIfNoEntry: false })?.mtime, parseInt(read(file) ?? "")];
  return since !== undefined && isHeld(file, what) ? { pid, since } : null;
}

function watchLock(checkout: string): string {
  return sharedFile(checkout, "hive-watch.lock");
}

/** A file in the folder that all of the repo's worktrees share, for what is of no one card, such as a watch, which is over them all. */
export function sharedFile(checkout: string, name: string): string {
  return path.join(git(checkout, "rev-parse", "--path-format=absolute", "--git-common-dir"), name);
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

/** A card that merged and was cleared away by a watch of an older hive, which left what its issue blocked to be started by the next one. No watch saves these any more. */
export interface Merged extends Pick<Run, "factory" | "card"> {
  /** The issues above its own that were closed too, so that what they blocked is to be started as well. */
  parents: Pick<Closing, "name" | "link">[];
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

/** What is so while each lock is held. A card whose agent is at work is running too. */
const RUNNING = "this card is running";
const STARTING = "this card is being started";
const TESTING = "the tests are running in this checkout";
const WATCHING = "a hive watch is running for this repo";
const ROUTINE_RUNNING = "a routine is running in this checkout";

const RUN_LOCK = "hive-run.lock";
const AGENT_LOCK = "hive-agent.lock";
const HOLD = "hive-stopped";
const CANCELED = "hive-canceled";
const OUTPUT = "hive-output.txt";
const CARRIED = "hive-carried.json";
const ENDING = "hive-ending.txt";
const TESTS_LOCK = "hive-tests.lock";
const KEEPING_LOCK = "hive-routine-runs.lock";
const TESTS_NOTE = "hive-tests.txt";
const TESTS_REPORT = "hive-tests-report.txt";
const SERVICES_WAIT = "hive-services-wait.txt";
const ROUTINE = "hive-routine.txt";
const ROUTINE_LOCK = "hive-routine.lock";
const SEEN = "hive-pull.json";
const LOOK = "hive-watch.json";
/** What the name of each file that mergedIn reads starts with. */
const MERGED = "hive-merged-";

/**
 * Makes `file` name this process, until the function it gives back is called.
 * Gives null when it names another that is still going. `what` is what is so
 * while it is held, such as `this card is running`, for the HiveError when ps
 * can't say. The file is then left as it was.
 */
export function lock(file: string, what: string): (() => void) | null {
  const left = read(file);
  if (isHeld(file, what)) return null;
  const self = asked(`Couldn't note that ${what}`, process.pid);
  const free = () => rmSync(file, { force: true });
  if (left !== null && read(file) === left) free(); // A hive that was stopped leaves its lock behind. Another hive may have seen so too, and have put its own there meanwhile.
  const own = `${file}.${process.pid}`;
  writeOwn(own, self);
  try {
    linkSync(own, file); // Unlike a write, it fails when another hive got there first.
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return null;
  } finally {
    rmSync(own);
  }
  return free;
}

/** Whether the process that the lock names is still going. Throws a HiveError when ps can't say, with `what`, as lock does. */
export function isHeld(file: string, what: string): boolean {
  const by = read(file) ?? "";
  const pid = parseInt(by);
  return pid > 0 && by === asked(`Couldn't tell whether ${what}`, pid);
}

/** The process that holds the lock, or null when none does. Throws as isHeld does. */
function heldBy(file: string, what: string): number | null {
  return isHeld(file, what) ? parseInt(read(file) ?? "") || null : null;
}

/** This process, as a lock names it, for isGoing. Throws a HiveError when ps can't say when it started. */
export function thisProcess(): string {
  return asked("Couldn't tell when this hive started", process.pid);
}

/** Whether the process that thisProcess gave `by` in is still going. It asks ps only when some process has that id. Throws a HiveError when ps can't say. */
export function isGoing(by: string): boolean {
  const pid = parseInt(by);
  return pid > 0 && !hasEnded(pid) && by === asked(`Couldn't tell whether the process ${pid} is going`, pid);
}

/** What holder gives, or a HiveError that starts with `failure`. */
function asked(failure: string, pid: number): string {
  try {
    return holder(pid);
  } catch (error) {
    throw new HiveError(`${failure}, since ${(error as Error).message}`);
  }
}

/** Gives null when there is no such file, as when another hive has just removed it. */
function read(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null;
  }
}

/**
 * A process, by its id and when it started, since ids are used again. Empty when
 * it has ended, also when its parent has yet to ask how. A watch never does that
 * for the hives that it started before it started itself again. Throws a
 * HiveError when ps can't say.
 */
function holder(pid: number): string {
  try {
    const env = { ...process.env, LC_ALL: "C", TZ: "UTC" }; // So that every hive writes the time the same way.
    const said = execFileSync("ps", ["-o", "stat=", "-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }).trim();
    const [, state = "", started = ""] = /^(\S+)\s+(.*)$/.exec(said) ?? [];
    return state.startsWith("Z") ? "" : `${pid} ${started}`;
  } catch (error) {
    const { status, stderr, message } = error as Error & { status?: number | null; stderr?: string | null };
    const said = stderr?.trim() ?? "";
    // For a process that has ended, ps exits with 1 and says nothing. It may also complain of an id that is too high.
    if ((status === 1 && said === "") || hasEnded(pid)) return "";
    throw new HiveError(`ps failed: ${(said || message).split("\n")[0]}`);
  }
}

/** Whether no process has this id. One that has it may still be another than before, which only ps can tell. */
function hasEnded(pid: number): boolean {
  try {
    process.kill(pid, 0); // This sends it nothing.
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** When the run in `checkout` was last saved, which is when the step it is at began. */
export function savedAt(checkout: string): Date {
  return statSync(fileOf(checkout)).mtime;
}

/** A file of hive's for `checkout` alone, in git's own folder. It goes when the worktree does. */
export function fileOf(checkout: string, name = "hive-run.json"): string {
  return git(checkout, "rev-parse", "--path-format=absolute", "--git-path", name);
}

/** What git sets to say which repo it is in, for what it runs itself, such as a hook. `git rev-parse --local-env-vars` lists them, with two more that hold settings, which someone may have set on purpose. */
const REPO_VARIABLES = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
];

// With them, git goes to that repo whatever folder it is run in. They go as this file loads, which every script
// of hive's that starts git does, and so do its tests. So nothing that hive starts gets them, such as gh or a repo's tests.
for (const name of REPO_VARIABLES) delete process.env[name];

/**
 * Runs git in `folder` and gives back what it printed. When git fails, the
 * error's `stderr` says why. Git can have refs that put another commit in the
 * place of one, and an agent can make those, so here they don't count.
 */
export function git(folder: string, ...args: string[]): string {
  return execFileSync("git", ["--no-replace-objects", ...args], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Whether a git command succeeds. One that a signal ended, as by Ctrl-C, gave no answer, so that is an error and not a no. */
export function works(folder: string, ...args: string[]): boolean {
  try {
    git(folder, ...args);
    return true;
  } catch (error) {
    if ((error as { signal?: string | null }).signal) throw error;
    return false;
  }
}
