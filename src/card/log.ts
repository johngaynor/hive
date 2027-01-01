// Keeps a log of the steps that the repo's cards run, of each time a step or a
// routine runs the tests, of each judge that grades a step or a card for a scorer, and of
// each time that the human takes a step over, with a line as each one starts and as it ends.
// It is one file for the whole repo, inside git's own folder, so it stays when
// a card's worktree or a routine's checkout goes. A second file beside it has
// what the repo's watches did, for the Services tile of hive-v3 in Herdr, which
// shows only the newest of that. A third, among the dispatcher's own files, has the
// same of this computer's dispatcher, for that tile too. hive goes by the log to say
// why a card has stopped, and by how the last step that the card ran ended to tell
// which session hive take opens, if any. It leaves a card whose hive was killed to the
// human. It decides nothing by the other two files.

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import type { SessionError } from "../agent/claude.ts";
import type { Scorer } from "../factory/factory.ts";
import { dispatcherFile, ownName } from "../runner/reach.ts";
import type { Finding, Handoff } from "./run-types.ts";
import { hearInterrupt, whenKilled } from "./stop.ts";
import { read, save, writeOwn } from "../files.ts";
import { fileOf, git, gitIndexed, sharedFile } from "../git/git.ts";
import { holdOf, lockedAt } from "./run-file.ts";
import type { Run } from "./run-types.ts";
import { countTests, failedTests } from "../runner/tests-report.ts";

/** One line of the log. */
export interface Entry {
  /** When it was written, in UTC. */
  time: string;
  /** The card's name. With none, a routine ran the tests. */
  card?: string;
  /** When the card's run began, which tells it from another card of the same name. */
  run?: string | undefined;
  /** The step's name, with /tests after it when the line is about the tests it ran, /score when it is about a judge that grades it, or the whole card once this step led to its end, and /taken when it is about the human, who took it over with hive take. No step has a / in its own name. Of a routine it is the routine's name, always with /tests. */
  step: string;
  /** A step crashed when its session gave no answer, and was killed when its hive was. One that only started was stopped, or is still running, or its hive ended with no chance to say so. Tests pass or fail. A judge scored the step or the card, crashed when it gave none of its scorer's labels, or was killed when its hive was or the human stopped it. What the human took over started as its session opened, and ended as that did, whatever ended it, or was killed when its hive was. */
  event: "started" | "done" | "needs-human" | "failed" | "crashed" | "killed" | "passed" | "scored" | "ended";
  /** Where the card goes next, when the step is done. */
  next?: string | undefined;
  /** How long it took. */
  seconds?: number;
  /** What the step cost, in US dollars, as Claude Code works it out. */
  cost?: number | undefined;
  /** Whether an older hive skipped the step, by its `x-without-app`, on its done line. That line has no session and no cost. This one skips none. */
  skipped?: true | undefined;
  /** The Claude Code session that ran it. */
  session?: string | undefined;
  /** The grade and class of each finding that a step with `x-findings` gave as it ended, and who found it first when it said so, in their order. With none, it gave none, or the step can't give them, or the line is from before hive kept them. */
  findings?: Finding[] | undefined;
  /** What a step that asked the human said of it at a glance, as its hand-off keeps it, on a needs-human line only. With none, the step gave none, or the line is from before hive kept it. */
  brief?: string | undefined;
  /** Whether that step said that a plain yes takes the answer it recommends, on a needs-human line only. With none, it didn't say so, or the line is from before hive kept it. */
  recommends?: true | undefined;
  /** Whether a step that crashed had the web or an MCP server. A run that crashed hands off nothing that could say so. hive take goes by it when it opens the session of that run. With none, the step had neither, or the line is from before hive kept it. */
  heard?: true | undefined;
  /** Why it crashed. */
  why?: string;
  /** When it crashed since its session stopped at a usage limit, or for want of credit, which. */
  limit?: "usage" | "credits" | undefined;
  /** When that usage limit resets, where Claude Code said so, in UTC. */
  resets?: string | undefined;
  /** When it crashed since the system refused to start claude, the system's code for that, such as ENOENT. With none, claude was started, or Node refused before it asked the system, as for an argument with a NUL in it, or it crashed before that, or the line is from before hive kept it. */
  code?: string | undefined;
  /** On a line with that code, the PATH that hive looked for claude on, whole, which begins with the folder of hive's own `hive`. */
  path?: string | undefined;
  /** The machine that the tests ran on. With none, they ran here, and this computer had no name then. */
  on?: string | undefined;
  /** How many tests there were, when they report it. */
  tests?: number | undefined;
  /** How many whole seconds the tests waited in line for a machine, which seconds counts too. Only a run that went through the dispatcher has it, so one that ran here with none has none, and lines from before hive kept it have none either. */
  waited?: number | undefined;
  /** How many whole seconds a run of all the tests that no dispatcher had waited until no other such run went on on this computer, which seconds counts too. With none, it didn't have to wait so. */
  turn?: number | undefined;
  /** The processor time that the tests took, with all that they started, in seconds, when it is known. */
  cpu?: number | undefined;
  /** The full hash of the commit that the checkout was on when the tests started. */
  commit?: string;
  /** Whether the checkout had changes then that weren't committed, so that the tests ran on other code than the commit's. Edits inside a submodule don't count. With none, the line doesn't say. */
  uncommitted?: true | undefined;
  /** The hash of the git tree of what the checkout had when the tests started, with its changes that weren't committed and its new files, but none that git ignores. Two runs on the same content have the same tree, whether it was committed or not. With none, it couldn't be made, or the line is from before hive kept it. */
  tree?: string | undefined;
  /** The tests that failed, as their report names them, on a line of tests that failed, when it names any. Each has its full name, and its file from the repo's root when the report says it. */
  failedTests?: FailedTest[] | undefined;
  /** The areas of the tests that ran, when that wasn't all of them. */
  areas?: string[] | undefined;
  /** The name of the scorer whose judge the line is about, on each line of a judge. */
  scorer?: string;
  /** What that judge grades, beside the scorer's name: a run of the step, or the whole card, which the step led to its end. */
  scope?: "stage" | "task";
  /** Which round that is, from 1: how many hand-offs the step has by then, or how many times the card has gone to its end. */
  round?: number;
  /** The name of the factory's own folder. */
  factory?: string;
  /** The full SHA that each import file of the factory named as the card started, by the file's alias. With none, it had no import file, or the card is from before hive kept them. */
  imports?: Record<string, string> | undefined;
  /** The label that the judge gave, on a scored line only, as are the rest. */
  label?: string;
  /** That label's score, from 0 to 1. */
  score?: number;
  /** The least score that passes, by the scorer. */
  passing?: number;
  /** Whether the score passes. */
  passed?: boolean;
}

/** A test that failed in a run, as the log has it. */
export interface FailedTest {
  /** Its full name, as hive prints it at the end of a run that failed. */
  name: string;
  /** Its file, from the repo's root, when the report says it. */
  file?: string;
}

/** Does `work`, which runs `step` next in `run`, and logs when it starts and how it ends. `hears` says whether the step has the web or an MCP server. */
export async function logStep(run: Run, step: string, work: () => Promise<Handoff>, hears = false): Promise<Handoff> {
  const hold = holdOf(run.folder);
  const { file, write, seconds } = begin(run.folder, run, step);
  const ended = whenKilled(() => {
    if (!hold.isOn()) write({ event: "killed", seconds: seconds() }); // With the hold on, the human had stopped it already.
  });
  try {
    const handoff = await work();
    const { next, needsHuman, session, sessionCost, findings, brief, recommends } = handoff;
    const event = needsHuman ? "needs-human" : next === null ? "failed" : "done";
    const asked = needsHuman ? { brief, recommends } : {}; // A hand-off for a gate has a brief too, and asks nothing of the step's own.
    write({ event, next: next ?? undefined, seconds: seconds(), cost: stepCost(file, session, sessionCost), session, findings, ...asked });
    return handoff;
  } catch (error) {
    if (hold.isOn()) throw error; // The human stopped it, so it didn't crash.
    write({ event: "crashed", seconds: seconds(), ...crashOf(file, error as SessionError), heard: hears || undefined });
    throw error;
  } finally {
    ended();
  }
}

/** What a judge grades, as its lines have it. */
export type Graded = Required<Pick<Entry, "step" | "scope" | "round">>;

/** The label that a judge gave, with its score and why, and the judge's session with what it cost. */
export interface Scored {
  label: string;
  score: number;
  why: string;
  session: string;
  cost: number;
}

/**
 * Does `work`, in which a judge of `scorer` grades what `graded` says of `run`:
 * the step that it has just done, or the whole card, which that step led to its
 * end. Logs when it starts and how it ends. Gives back what `work` does, or
 * null when it threw, since a judge that fails stops no card. A judge that was
 * stopped is logged as killed, also when the human stopped it. Ctrl-C and hive
 * stop have hive exit while the judge is at work, so that line is written then.
 */
export async function logScore(run: Run, { step, scope, round }: Graded, { name, passingScore }: Pick<Scorer, "name" | "passingScore">, work: () => Promise<Scored>): Promise<Scored | null> {
  const hold = holdOf(run.folder);
  const { file, write, seconds } = begin(run.folder, run, `${step}${JUDGED}`, { scorer: name, scope, round, factory: path.basename(run.from ?? run.factory), imports: run.imports });
  const killed = () => write({ event: "killed", seconds: seconds() });
  const ended = whenKilled(killed);
  process.once("exit", killed); // No exit comes after a signal that whenKilled hears, so only one of the two writes it.
  try {
    const scored = await work();
    const { label, score, session, cost } = scored;
    write({ event: "scored", label, score, passing: passingScore, passed: score >= passingScore, seconds: seconds(), cost: stepCost(file, session, cost), session });
    return scored;
  } catch (error) {
    await hearInterrupt(); // An interrupt ends the judge too, and maybe before this hive has heard it.
    if (hold.isOn()) killed();
    else write({ event: "crashed", seconds: seconds(), ...crashOf(file, error as SessionError) });
    return null;
  } finally {
    ended();
    process.off("exit", killed);
  }
}

/** Logs that the human has just taken over `step` of `run`, in `session`. Gives back what logs that their session has ended, and what logs that hive was killed and so ended it. */
export function logTaken(run: Run, step: string, session: string): { ended: () => void; killed: () => void } {
  const { write, seconds } = begin(run.folder, run, `${step}${TAKEN}`);
  return {
    ended: () => write({ event: "ended", seconds: seconds(), session }),
    killed: () => write({ event: "killed", seconds: seconds() }),
  };
}

/** What the line of a session that crashed with `error` has of why. Any error can come here, so the code and the path are only those in `unstarted`, and not those that an error of a file has of its own. */
function crashOf(file: string, { message, session, limit, unstarted }: SessionError): Partial<Entry> {
  return { cost: stepCost(file, session?.id, session?.cost), session: session?.id, why: message, limit: limit?.kind, resets: limit?.resets?.toISOString(), code: unstarted?.code, path: unstarted?.path };
}

/** How a run of the tests ended. */
export interface Tested {
  /** Its exit code, which is 0 when they passed. */
  code: number;
  /** Whether it was stopped before it ended, so that it says nothing about the tests. */
  stopped: boolean;
  /** The machine they ran on, when it wasn't this one. */
  on?: string | undefined;
  /** How long they took, without their wait in line. */
  seconds: number;
  /** How many tests ended, when they went through the dispatcher. Otherwise the report in their checkout says it, which is of one run at a time. */
  tests?: number;
  /** How long passed from when the run was started until it had the machine that ran them to their end, in whole seconds, rounded down. With none, no dispatcher had the run, and they ran here. */
  waited?: number;
  /** How many whole seconds a run here with no dispatcher waited for another run of all the tests to end. With none, it didn't have to. */
  turn?: number | undefined;
  /** The processor time they took, with all that they started, in seconds. It may not be known when they were stopped. */
  cpu?: number | undefined;
  /** The report of the tests, or its part on those that failed, as hive prints them at the end of a run that failed. */
  report?: string;
}

/** Does `work`, which runs the tests in `checkout`, and logs when it starts and how it ends. They are run by `name`, which is a step of the card in `run`, or a routine when that is null. `areas` has those that run, when that isn't all of them. `work` calls what it is given right before the tests start, when they had to wait and so may run on other code than the checkout had then: the line on how they ended has that code. */
export async function logTests(checkout: string, run: Run | null, name: string, work: (waited: () => void) => Promise<Tested>, areas?: string[]): Promise<Tested> {
  let code = codeIn(checkout);
  const { write, seconds } = begin(checkout, run, `${name}/tests`, { ...code, areas });
  const tested = await work(() => (code = codeIn(checkout)));
  if (tested.stopped) return tested;
  const passed = tested.code === 0;
  write({ ...code, event: passed ? "passed" : "failed", seconds: seconds(), on: tested.on ?? ownName() ?? undefined, tests: endedIn(checkout, tested), waited: tested.waited, turn: tested.turn, cpu: tested.cpu, failedTests: passed ? undefined : failedIn(tested.report ?? "") });
  return tested;
}

/** The tests that `report` names as failed, each with its file when the first line below it is one, which ends in its line and maybe its column. Undefined when it names none. */
function failedIn(report: string): FailedTest[] | undefined {
  const failed = failedTests(report).map(({ name, about }): FailedTest => {
    const file = /^(.+?):\d+(?::\d+)?$/.exec(about.split("\n")[0]!.trim())?.[1];
    return file === undefined ? { name } : { name, file };
  });
  return failed.length > 0 ? failed : undefined;
}

/** How many tests ended in a run in `checkout` that has just ended, or undefined when they didn't report it. */
export function endedIn(checkout: string, { tests }: Tested): number | undefined {
  return (tests ?? countTests(checkout).ended) || undefined;
}

/** Which code `checkout` has now: its commit, whether there are changes that aren't committed, and the tree of all that it has. Files that git ignores and edits inside a submodule don't count, and new files do, whatever the user's own settings for git say. */
function codeIn(checkout: string): Pick<Entry, "commit" | "uncommitted" | "tree"> {
  const changes = git(checkout, "--no-optional-locks", "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=dirty");
  return { commit: git(checkout, "rev-parse", "HEAD"), uncommitted: changes !== "" || undefined, tree: treeIn(checkout) };
}

/** The tree of all that `checkout` has now, as treeOf gives it, or undefined when it can't be made. */
function treeIn(checkout: string): string | undefined {
  try {
    return treeOf(checkout);
  } catch {
    return undefined; // The tests run all the same, and the line only says less.
  }
}

/**
 * The hash of the tree of all that `checkout` has now, as a commit of all its
 * changes and new files would have it. It throws git's error when it can't be
 * made, as when a file can't be read. It is staged in a copy of the checkout's
 * index, which keeps git from hashing again what hasn't changed, so that the
 * checkout's own index and files are left alone. Each process has its own copy,
 * since a routine's runs can start at once.
 * This add starts a git status inside each submodule and each repo that is staged.
 * With --no-optional-locks, that one doesn't write the index there, which could
 * run a hook that the config there sets, whose name hive doesn't know.
 */
export function treeOf(checkout: string): string {
  const index = fileOf(checkout, `hive-tree-index-${process.pid}`);
  try {
    const own = fileOf(checkout, "index");
    if (existsSync(own)) copyFileSync(own, index);
    gitIndexed(checkout, index, "--no-optional-locks", "add", "--all", "--", ":/");
    return gitIndexed(checkout, index, "write-tree");
  } finally {
    rmSync(index, { force: true });
    rmSync(`${index}.lock`, { force: true });
  }
}

/** How many tests the last run of them that passed had, for any card of the repo that `checkout` is of, or undefined when the log doesn't say. One that failed may have ended early, one of some areas had only theirs, and a routine's don't count. */
export function testsBefore(checkout: string): number | undefined {
  return readLog(logOf(checkout)).findLast(({ card, event, tests, areas }) => card !== undefined && event === "passed" && tests !== undefined && areas === undefined)?.tests;
}

/** The log of the repo that `checkout` is of. */
export function logOf(checkout: string): string {
  return path.join(git(checkout, "rev-parse", "--path-format=absolute", "--git-common-dir"), "hive-log.jsonl");
}

/** Logs that `step` starts in `checkout`, for the card in `run` or for none, and gives back what it takes to log how it ends. Both lines have what is in `also`. */
function begin(checkout: string, run: Run | null, step: string, also: Partial<Entry> = {}) {
  const file = logOf(checkout);
  const began = Date.now();
  const card = run === null ? {} : { card: path.basename(run.folder), run: run.started };
  const write = (entry: Pick<Entry, "event"> & Partial<Entry>) => {
    const line: Entry = { time: new Date().toISOString(), ...card, step, ...also, ...entry };
    appendLine(file, line);
  };
  write({ event: "started" });
  return { file, write, seconds: () => Math.round((Date.now() - began) / 1000) };
}

/**
 * The step's own part of what its session has cost: whatever the session's
 * lines don't have yet. Claude Code forgets what a session cost when it was
 * stopped partway, so the step after that can come out too low, but not below 0.
 */
function stepCost(file: string, session: string | undefined, sessionCost: number | undefined): number | undefined {
  if (session === undefined || sessionCost === undefined) return undefined;
  const before = readLog(file).filter((entry) => entry.session === session).reduce((sum, { cost }) => sum + (cost ?? 0), 0);
  return Math.max(0, Number((sessionCost - before).toFixed(4)));
}

/** The lines of the log in `file`, as readLines reads them. */
export function readLog(file: string): Entry[] {
  return readLines<Entry>(file);
}

/** The same, but it throws when the file is there and can't be read, which readLog takes for one with no lines. */
export function readLogOrThrow(file: string): Entry[] {
  return linesIn<Entry>(read(file) ?? "");
}

/** Those of `log` that are on steps, without those on the tests a step ran, on the judges that graded a step or a whole card, and on the steps that the human took over. */
export function stepsIn(log: Entry[]): Entry[] {
  return log.filter(({ step }) => !step.includes("/"));
}

/** What the log's lines on the judges have after the step's name, and those on what the human took over. */
const [JUDGED, TAKEN] = ["/score", "/taken"] as const;

/**
 * The judge that is at work on `run`, whose lines of the log are `lines`, as
 * `the judge of plan` or `the judge of the card`, and since when, or null when
 * none is. Ask only of a run that is locked. A judge that started before it was
 * is one whose hive ended with no chance to log that.
 */
export function judgeAtWork({ folder }: Run, lines: Entry[]): { who: string; since: Date } | null {
  const last = lines.at(-1);
  if (last?.event !== "started" || !last.step.endsWith(JUDGED)) return null;
  const since = new Date(last.time);
  const locked = lockedAt(folder);
  if (locked !== null && since < locked) return null;
  return { who: `the judge of ${last.scope === "task" ? "the card" : last.step.slice(0, -JUDGED.length)}`, since };
}

/** Those of `log` that are of `run`, and not of another card of the same name. */
export function linesOf(run: Run, log: Entry[]): Entry[] {
  return log.filter((line) => line.card === path.basename(run.folder) && line.run === run.started);
}

/** One thing that a watch or the dispatcher did, for its tab in Herdr to list. */
export interface Did {
  /** When, in UTC. */
  time: string;
  /** What it is about: the card, by its issue's name when it has one, or the machine, or the repo or other checkout, or `Scaler` for what the dispatcher rented, couldn't rent or gave back by itself. */
  name: string;
  text: string;
  /** The pull request that `text` names, such as #12, which the tab draws brighter. */
  pull?: string | undefined;
  /** It is on a test run, as only the dispatcher's lines can be, and not on a machine or the dispatcher itself. The Services tile's pill Tests lists only these. */
  tests?: true;
}

/** Where the watches of a repo note what they did, in the folder that its worktrees share. */
const DID = "hive-watch.jsonl";

/** How many of those lines are kept, the newest ones. */
const MOST_DID = 100;

/** How many of the dispatcher's lines are kept, the newest ones. They are more, since a busy dispatcher adds 100 in less than an hour. */
const MOST_DISPATCHED = 300;

/**
 * Notes what the watch over the repo that `checkout` is of has just done. Only
 * that watch may call it, since it writes the file whole. The watch goes on
 * without the line when that fails, as on a full disk.
 */
export function noteDid(checkout: string, did: Omit<Did, "time">): void {
  noteIn(() => sharedFile(checkout, DID), MOST_DID, did);
}

/** What the watches over the repo that `checkout` is of did, in the order they did it, without lines that are no such thing. */
export function readDid(checkout: string): Did[] {
  return didIn(sharedFile(checkout, DID));
}

/** The same, but it throws when the file is there and can't be read, which readDid takes for one with no lines. */
export function readDidOrThrow(checkout: string): Did[] {
  return didInOrThrow(sharedFile(checkout, DID));
}

/** Notes what the dispatcher of this computer has just done, in `file`, which is its did.jsonl. Only that dispatcher may call it, and goes on without the line when it fails, as with noteDid. */
export function noteDispatched(file: string, did: Omit<Did, "time">): void {
  noteIn(() => file, MOST_DISPATCHED, did);
}

/** What the dispatchers of this computer did, as readDidOrThrow gives what the watches did. */
export function readDispatched(): Did[] {
  return didInOrThrow(dispatcherFile("did.jsonl"));
}

/** Adds a line to the file that `fileOf` finds, and keeps the newest `most` of them. When that fails, it does nothing. */
function noteIn(fileOf: () => string, most: number, did: Omit<Did, "time">): void {
  try {
    const file = fileOf();
    const lines = [...didIn(file), { time: new Date().toISOString(), ...did }].slice(-most);
    save(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  } catch {}
}

function didIn(file: string): Did[] {
  return readLines<Did>(file).filter(isDid);
}

function didInOrThrow(file: string): Did[] {
  return linesIn<Did>(read(file) ?? "").filter(isDid);
}

function isDid(line: Partial<Did> | null): boolean {
  return typeof line?.time === "string" && !Number.isNaN(Date.parse(line.time)) && typeof line.name === "string" && typeof line.text === "string" && (line.pull === undefined || typeof line.pull === "string") && (line.tests === undefined || line.tests === true);
}

/** Adds a line to a file that has one JSON object on each, and makes its folder when there is none. */
export function appendLine(file: string, line: object): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeOwn(file, `${JSON.stringify(line)}\n`, "a"); // In one write, since several hives may be at it at once.
  } catch {
    // Such as a disk that is full. What was done counts for more than its line here.
  }
}

/** The lines of such a file, or none when it is gone or can't be read. One that is damaged is left out, such as one that was cut off when the power went, or is still being written. */
export function readLines<Line>(file: string): Line[] {
  try {
    return linesIn<Line>(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

/** The lines in the text of such a file, without the damaged ones. */
export function linesIn<Line>(text: string): Line[] {
  return text.split("\n").flatMap((line) => lineIn<Line>(line));
}

function lineIn<Line>(line: string): Line[] {
  try {
    return [JSON.parse(line) as Line];
  } catch {
    return [];
  }
}
