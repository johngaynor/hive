// Runs the tasks of a suite as trials for hive bench, each in a repo of its own
// under ~/hive-bench, all in this one process, and keeps what each did in git's
// folder of the real repo, with what a judge says of it when the suite has one.
// Beside the trials, it runs the tests once at the commit that each task starts
// from, its start, so that failures which were there already show. The agents, the
// tests and the judges are in this process's group, so that a Ctrl-C reaches them
// all, and then nothing more starts, what was under way is thrown away, and no
// repo of it is left.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { logOf, treeOf } from "../card/log.ts";
import { MOST_TIMES, position } from "../card/position.ts";
import { moveRun } from "../card/run-factory.ts";
import { agentIn, noteTrial, recordOf } from "../card/run-file.ts";
import type { Run } from "../card/run-types.ts";
import { runCard } from "../card/run.ts";
import { hearInterrupt, hearNow, whenKilled } from "../card/stop.ts";
import { startTrial } from "../card/trial.ts";
import { HiveError, saidBy } from "../error.ts";
import type { Task } from "../factory/factory.ts";
import { openOwn, read, writeOwn } from "../files.ts";
import { gitRaw } from "../git/git.ts";
import { forgetPlace } from "../git/place.ts";
import { wrongWith } from "../git/worktree.ts";
import { inOneLine } from "../plain.ts";
import { count } from "../runner/runs.ts";
import { benchesFolder } from "./folder.ts";
import { judgeTrial } from "./judge.ts";
import { nameOf, recordIn, wentBy } from "./record.ts";
import type { Correct, Side, StartLine, TrialLine } from "./record.ts";
import type { Ready } from "./suite.ts";
import { makeTrialRepo, removeTrialRepo } from "./trial-repo.ts";

/** A trial to run: the run `n` of the task through the factory of `side`. */
interface Trial {
  task: Task;
  side: Side;
  factory: string;
  n: number;
  /** What nameOf gives for it. */
  name: string;
}

/** A trial that is under way, or the tests at a task's start, by what there is of it to stop and to remove. */
interface UnderWay {
  /** The folder of its repo. */
  folder: string;
  /** The run of a trial's card, with what lets go of it, once it has started. A task's start has none. */
  card?: { run: Run; free: () => void };
  /** Drops hive's record of it, once there may be one. */
  drop?: () => void;
  /** Whether its tests are running: those on what the trial left, or those at the start. */
  isTested: boolean;
}

/** How a benchmark ended. */
export interface Ended {
  id: string;
  /** The folder of what hive kept of its trials. */
  folder: string;
  /** How many of its trials ended. */
  ended: number;
  /** How many of those have their line, without which hive bench show doesn't find one. */
  noted: number;
  /** How many trials there were to run. */
  of: number;
}

/** How long nothing may be at work after an interrupt before hive waits for no trial any more, in milliseconds. A trial ends sooner than that by itself, unless something other than its agent or its tests keeps it. */
const QUIET = 1000;

/** How long an agent that has heard the interrupt gets to end before it is interrupted again, in milliseconds. */
const PATIENCE = 10_000;

/**
 * Runs each task of `ready` `runs` times on each side, `atOnce` trials at the
 * same time, in the real repo whose main folder is `real`: run by run, then task
 * by task, and as it is before the candidate. Beside them, and not counted in
 * `atOnce`, it runs the tests at the start of each task, one task after another.
 * It tells `on` of each trial's line and of each start's once that is kept, the
 * latter with why its tests weren't run, and of what went wrong beside these. It
 * throws a HiveError, and has started no trial, when it can't make the folders or
 * note the start. After an interrupt, those under way have no line, and fewer
 * trials ended than there were, unless only the tests at a start were left.
 */
export async function runBench(real: string, ready: Ready, { runs, atOnce }: { runs: number; atOnce: number }, on: { ended: (line: TrialLine) => void; started: (line: StartLine, why?: string) => void; trouble: (text: string) => void }): Promise<Ended> {
  const stop = new AbortController();
  const interrupted = () => stop.abort();
  process.once("SIGINT", interrupted); // Only once, so that a second Ctrl-C ends hive as it does by itself.
  try {
    const { slug, folder: suite, tasks, factories } = ready;
    const id = `${new Date().toISOString().replace(/\.\d+Z$/, "Z").replace(/[-:]/g, "")}-${slug}`;
    const record = recordIn(real, id);
    const repos = path.join(benchesFolder(), id);
    makeFolder(repos);
    const made = [repos]; // Only what this benchmark made is removed again.
    try {
      makeFolder(record.folder);
      made.push(record.folder);
      record.started({ suite, factories, tasks: tasks.map((task) => task.slug), runs });
    } catch (error) {
      for (const folder of made) rmSync(folder, { recursive: true, force: true });
      throw error;
    }

    const trials = Array.from({ length: runs }, (_, i) => i + 1).flatMap((n) => tasks.flatMap((task) => (Object.keys(factories) as Side[]).map((side): Trial => ({ task, side, factory: factories[side]!, n, name: nameOf({ task: task.slug, side, n }) }))));
    const left = [...trials];
    const underWay = new Set<UnderWay>();
    let [ended, noted] = [0, 0];
    const work = async () => {
      for (let trial = stop.signal.aborted ? undefined : left.shift(); trial !== undefined; trial = stop.signal.aborted ? undefined : left.shift()) {
        const here: UnderWay = { folder: path.join(repos, trial.name), isTested: false };
        underWay.add(here);
        const line = await runTrial(real, trial, ready, here, path.join(record.folder, trial.name), stop, on.trouble);
        clear(here);
        underWay.delete(here);
        if (line === null) break;
        attempt(on.trouble, () => {
          record.trial(line);
          noted++;
        });
        ended++;
        on.ended(line);
      }
    };
    let tested = 0;
    const testStarts = async () => {
      for (const task of tasks) {
        if (stop.signal.aborted) break;
        const name = `${task.slug}-start`; // No trial is called so, since those end in a number.
        const here: UnderWay = { folder: path.join(repos, name), isTested: false };
        underWay.add(here);
        const start = await testStart(real, task, here, path.join(record.folder, name), stop.signal);
        clear(here);
        underWay.delete(here);
        if (start === null) break;
        attempt(on.trouble, () => record.start(start.line));
        tested++;
        on.started(start.line, start.why);
      }
    };
    const starts = testStarts(); // Before the trials, so that the time to make its first repo is in no trial's.
    await Promise.race([Promise.all([starts, ...Array.from({ length: Math.min(atOnce, trials.length) }, work)]), quiet(stop.signal, underWay)]);

    // Those that something other than an agent or their tests still keeps, once the benchmark was stopped.
    for (const one of underWay) {
      clear(one);
      dropped(path.join(record.folder, path.basename(one.folder)));
    }
    try {
      rmSync(repos, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      on.trouble(inOneLine(`hive couldn't remove all of ${repos}, so remove it yourself: ${saidBy(error)}`));
    }
    const untested = tasks.length - tested; // Only an interrupt leaves one out.
    if (ended === trials.length && untested > 0) on.trouble(`hive was stopped before it had run the tests at the start of ${count(untested, "task")}, which ${untested === 1 ? "has" : "have"} no line in starts.jsonl.`);
    attempt(on.trouble, () => record.ended(ended === trials.length ? "done" : "stopped"));
    return { id, folder: record.folder, ended, noted, of: trials.length };
  } finally {
    process.off("SIGINT", interrupted);
  }
}

/** Makes `folder` with those above it, for only the user to open. Throws a HiveError when it can't, or when it is there already. */
function makeFolder(folder: string): void {
  try {
    mkdirSync(path.dirname(folder), { recursive: true, mode: 0o700 });
    mkdirSync(folder, { mode: 0o700 });
  } catch (error) {
    throw new HiveError(inOneLine(`hive couldn't make the folder ${folder}: ${saidBy(error)}`)); // The id in its path ends in the name of the suite's folder, which can have a line break.
  }
}

/**
 * Runs all the tests at the commit that the task starts from, in a repo that it
 * makes in the folder of `here`, and keeps what they print in the folder `kept`,
 * which it makes only once that repo is there. Gives the start's line, with why on
 * one line when they weren't run, or null when the benchmark was stopped
 * meanwhile, and then nothing of it is kept. It never throws, and leaves the repo
 * there.
 */
async function testStart(real: string, task: Task, here: UnderWay, kept: string, stopped: AbortSignal): Promise<{ line: StartLine; why?: string } | null> {
  let testsPassed: boolean | null = null;
  let why: string | undefined;
  try {
    const { repo } = makeTrialRepo(real, task.repo.commit, here.folder);
    makeFolder(kept);
    attempt(() => {}, () => {
      here.drop = recordOf(repo).drop;
      noteTrial(repo, real); // Or hive compute would have these tests under the name of this repo, and hive test would find no earlier run of them.
    });
    if (await isStopped(stopped)) return dropped(kept); // An interrupt that came until here never reaches tests that start now.
    here.isTested = true;
    testsPassed = await testsPass(repo, path.join(kept, "tests.txt")).catch((error: unknown) => {
      why = error instanceof HiveError ? error.message : saidBy(error);
      return null;
    });
  } catch (error) {
    why = wrongWith(error);
  } finally {
    here.isTested = false;
  }
  if (await isStopped(stopped)) return dropped(kept);
  return { line: { task: task.slug, testsPassed }, ...(why !== undefined && { why: inOneLine(why) }) };
}

/** Does `act`, and tells `trouble` why when that fails, since the other trials go on. */
function attempt(trouble: (text: string) => void, act: () => void): void {
  try {
    act();
  } catch (error) {
    trouble(wrongWith(error));
  }
}

/**
 * Runs the trial in the folder of `here` until it stops, keeps what it did in
 * `kept`, and runs the tests on what it left. When the suite has a scorerModel, a
 * judge then says whether a trial that ended done did its task. Gives its line,
 * or null when the benchmark was stopped meanwhile, and then nothing of it is
 * kept. A `hive stop` in its worktree aborts `stop`, as Ctrl-C does, until the
 * trial has ended. It never throws, and leaves the trial's repo there.
 */
async function runTrial(real: string, { task, side, factory, n, name }: Trial, { stopBefore, scorerModel }: Pick<Ready, "stopBefore" | "scorerModel">, here: UnderWay, kept: string, stop: AbortController, trouble: (text: string) => void): Promise<TrialLine | null> {
  let why: string | undefined;
  let log: string | undefined;
  try {
    const { repo } = makeTrialRepo(real, task.repo.commit, here.folder);
    log = logOf(repo);
    const { run, free } = startTrial({ repo, factory, prompt: task.prompt, labels: task.labels, stopBefore, real });
    here.card = { run, free }; // Before the next, which runs git, so that the run is let go of also when that fails.
    here.drop = recordOf(run.folder).drop;
    const steps = moveRun(run);
    const how = await runCard(steps, run, {
      start: () => {
        if (stop.signal.aborted) throw new HiveError("the benchmark was stopped");
      },
    });
    if (how === "stopped") stop.abort();
    if (how === "looping") why = `${position(steps, run).next} has run ${MOST_TIMES} times with no answer in between, so the trial stopped`;
  } catch (error) {
    why = wrongWith(error);
  }
  if (await isStopped(stop.signal)) return null;

  const { card } = here;
  let text = "";
  let testsPassed: boolean | null = null;
  let correct: Correct | null = null;
  let judgeCost = 0;
  const ended = why === undefined ? card!.run.trial!.ended! : "failed";
  if (card !== undefined) {
    const troubles: string[] = [];
    const { run } = card;
    const unkept = (what: string, error: unknown) => inOneLine(`hive couldn't keep ${what} of ${name} (${saidBy(error)})`);
    card.free(); // First, so that the tests are no step's, and hive test logs nothing of them.
    const { patch, ...of } = keep(kept, run, log!, task.repo.commit, (what, error) => troubles.push(unkept(what, error)));
    text = of.text;
    if (await isStopped(stop.signal)) return dropped(kept); // An interrupt can be all that went wrong until here.
    for (const one of troubles) trouble(one);
    let untested: string | undefined;
    try {
      here.isTested = true;
      if (existsSync(run.folder)) testsPassed = await testsPass(run.folder, path.join(kept, "tests.txt"));
    } catch (error) {
      untested = inOneLine(`hive couldn't run the tests of ${name}${error instanceof HiveError ? `. ${error.message}` : `: ${saidBy(error)}`}`);
    } finally {
      here.isTested = false;
    }
    if (await isStopped(stop.signal)) return dropped(kept);
    if (untested !== undefined) trouble(untested);
    if (scorerModel !== null && ended === "done") {
      const judged = await judgeTrial(run, task, scorerModel, patch);
      if (await isStopped(stop.signal)) return dropped(kept); // The judge has heard the interrupt too, so whatever it gave counts for nothing.
      judgeCost = judged.cost;
      if ("failed" in judged) trouble(inOneLine(`hive couldn't judge ${name}: ${judged.failed}`));
      else {
        correct = judged.label;
        try {
          writeOwn(path.join(kept, "judge.txt"), `${judged.label}\n\n${judged.why}\n`);
        } catch (error) {
          trouble(unkept("the judge's answer", error));
        }
      }
    }
  }
  return { task: task.slug, side, factory, n, ended, ...(why !== undefined && { why }), ...wentBy(text), testsPassed, ...(scorerModel !== null && { correct, judgeCost }) };
}

/** Whether the benchmark was stopped, also by an interrupt that hive is about to hear, which may have ended a git, an agent or tests. The wait can be over before hive has looked for one, when another trial or start held hive up with a git of its own meanwhile, so hive looks once more after it. */
async function isStopped(stopped: AbortSignal): Promise<boolean> {
  await hearInterrupt();
  await hearNow();
  return stopped.aborted;
}

/** Takes away what was kept of a trial, or of the tests at a task's start, whose benchmark was stopped. */
function dropped(kept: string): null {
  attempt(() => {}, () => rmSync(kept, { recursive: true, force: true })); // One that is left has no line in trials.jsonl or starts.jsonl, and so counts for nothing.
  return null;
}

/**
 * Keeps in the folder `kept` what the trial of `run` did: its log, the run
 * itself, and all that it changed since `commit`, committed or not, but what git
 * ignores. Gives the text of the log, and the file with the change, or null when
 * that couldn't be kept whole, whatever is in its place then. When one of them
 * fails, it tells `failed` which, with why, and keeps the others.
 */
function keep(kept: string, run: Run, log: string, commit: string, failed: (what: string, error: unknown) => void): { text: string; patch: string | null } {
  const part = (what: string, act: () => void) => {
    try {
      act();
    } catch (error) {
      failed(what, error);
    }
  };
  const patch = path.join(kept, "change.patch");
  let [text, isWhole] = ["", false];
  part("the folder", () => mkdirSync(kept, { mode: 0o700 }));
  part("the change", () => {
    const tree = treeOf(run.folder);
    writeOwn(patch, ""); // Here first, so that only the user can read it. git writes it itself, since not all that it writes is UTF-8, and there is no most that it can.
    gitRaw(run.folder, {}, "diff-tree", "-p", "--binary", "--full-index", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", `--output=${patch}`, commit, tree);
    isWhole = true;
  });
  part("the log", () => {
    text = read(log) ?? ""; // With no step started, there is none.
    writeOwn(path.join(kept, "hive-log.jsonl"), text);
  });
  part("the run", () => writeOwn(path.join(kept, "hive-run.json"), `${JSON.stringify(run, null, 2)}\n`));
  return { text, patch: isWhole ? patch : null };
}

/** Runs all the tests in `folder` once, as hive test does there, with what they print in the file `output`, and gives back whether they passed. Throws a HiveError when they couldn't be run, as when the dispatcher refuses them. They run in this process's group, so an interrupt reaches them, and they end when hive is killed. */
async function testsPass(folder: string, output: string): Promise<boolean> {
  const to = openOwn(output, "w");
  try {
    const tests = spawn(process.execPath, [...process.execArgv, process.argv[1]!, "test"], { cwd: folder, stdio: ["ignore", to, to, "ipc"] });
    let ran = false as boolean; // Or TypeScript takes it for false for good.
    tests.once("message", () => (ran = true)); // hive test says so only once the tests have run to an end.
    const over = whenKilled((signal) => tests.kill(signal));
    try {
      const [code] = (await once(tests, "close")) as [number | null]; // Not its exit, which can come before what it said.
      if (!ran) throw new HiveError(`Why is in ${output}`);
      return code === 0;
    } finally {
      over();
    }
  } finally {
    closeSync(to);
  }
}

/**
 * Lets go of a trial that has stopped, or of a task's start whose tests have, and
 * removes its repo with all that hive noted of it elsewhere. It never throws. What
 * can't be removed stays in its folder, and is told of as the benchmark ends. A
 * trial's worktree goes in one move, and only then is the run let go of, since a
 * hive stop there waits for that, and could run no git in one that is half removed.
 */
function clear({ folder, card, drop }: UnderWay): void {
  const attempts = [
    () => card && renameSync(card.run.folder, `${card.run.folder}.removed`), // Beside it, where it is still kept from the agents of other trials.
    () => card?.free(),
    () => removeTrialRepo(folder),
    () => drop?.(),
    () => card && forgetPlace(card.run.folder),
  ];
  for (const act of attempts) attempt(() => {}, act);
}

/**
 * Waits until the benchmark is stopped, and then until no agent and no tests of
 * what is in `underWay` have been at work for QUIET. An agent that started too
 * late to hear the interrupt is given one, and so is one that hasn't ended by it
 * after PATIENCE.
 */
async function quiet(stopped: AbortSignal, underWay: Set<UnderWay>): Promise<void> {
  if (!stopped.aborted) await once(stopped, "abort");
  const at = Date.now();
  /** The agents that were at work when the interrupt came, which have heard it, and those that hive has interrupted itself. */
  const heard = new Set(agentsOf(underWay));
  const told = new Set<number>();
  for (let last = Date.now(); Date.now() - last < QUIET; await setTimeout(100)) {
    const agents = agentsOf(underWay);
    if (agents.length > 0 || [...underWay].some(({ isTested }) => isTested)) last = Date.now();
    for (const agent of agents) {
      if (told.has(agent) || (heard.has(agent) && Date.now() - at < PATIENCE)) continue;
      told.add(agent);
      attempt(() => {}, () => process.kill(agent, "SIGINT")); // It may have ended just now.
    }
  }
}

/** The agents at work in the trials, by their processes. One whose worktree is going has none. */
function agentsOf(underWay: Set<UnderWay>): number[] {
  return [...underWay].flatMap(({ card }) => {
    try {
      return card === undefined ? [] : (agentIn(card.run.folder) ?? []);
    } catch {
      return [];
    }
  });
}
