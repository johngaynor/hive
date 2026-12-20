// Watches every card of a repo at once. On each pass it reads where each card
// has got to and what GitHub says of its pull request, sends a card back to
// its last step when something went wrong there, or first has GitHub update its
// branch when a check failed and that is behind, has it update the branch too
// when its checks passed and GitHub holds it back only for being behind, while
// auto-merge is on, closes the issue of what has merged, and each issue above that when the one below was its last open part,
// starts the issues that any of them was the last blocker of, clears the merged
// card away, makes the sub-issues of a card that a step it ran breaks down and
// starts those that nothing blocks, starts each issue in Todo of the Linear team
// that the repo's hive.yaml names, when nothing blocks it, answers a card that
// asks with the first reply in its question's thread on its Linear issue by the
// owner of hive's key, stops a card whose Linear issue was moved to Canceled,
// whatever runs it, goes on with such a card once that owner has moved the issue
// to Todo, and says how each card stands. About once an hour it archives that
// team's issues that were closed more than a day ago. It brings down the
// service stacks that hive brought up for cards that no hive runs any more,
// as after a kill, or whose worktree is gone. It also keeps
// the default branch in the repo's main folder up to date, and says when another
// machine can't run the tests. When the repo's hive.yaml asks for auto-merge,
// and the pull request leaves alone what only a human may change and has nothing
// that no reviewer saw, it has GitHub merge it once the required checks pass
// where the default branch requires a check, and merges it itself, as a squash,
// once every check on it has passed where the default branch requires none. It runs no card that was stopped, and
// neither merges it nor lets GitHub do so, until the human goes on with it, here
// or in Linear.
//
// The steps of a card run in a hive of the card's own, which the watch starts
// and follows. How far the watch got is kept with each card's run, so it can be
// stopped at any time, and the next one goes on from there. That is also how it
// goes on when a merge changes hive's own code: it ends, and starts again with
// the new code, since the old may not be able to read what has come in. The
// cards' own hives run on meanwhile, and the next watch follows them. Only when
// the human stops the watch does it stop them too. It also notes what it did in
// a file for the Watch tab in Herdr to list. Nothing here goes by that.

import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { cardsFrom, hasCard, howStand, makeSlices, startFree } from "./breakdown.ts";
import { NotACard, askOnIssue, beginAgain, closeIssue, closedBefore, endsOf, headOf, readCard, replyToQuestion, settleQuestion, sourceOf, statusTypesOf, whoMovedToTodo, whoPutThere } from "./card.ts";
import type { Closed, Closing, Dependent, Slice } from "./card.ts";
import { HIVE, codeIn, hasChanged } from "./code.ts";
import type { Code } from "./code.ts";
import { COMMANDS_FILE, parseHiveFile, readAutomerge, readRepo } from "./commands.ts";
import type { Automerge } from "./commands.ts";
import { startCarrying } from "./detach.ts";
import { noteCardEvent } from "./events.ts";
import { END, readFactory } from "./factory.ts";
import type { Factory } from "./factory.ts";
import { isBehind, mergePull, readPull, requiresCheck, turnOffAutoMerge, turnOnAutoMerge, updateBranch } from "./github.ts";
import type { Pull } from "./github.ts";
import { keepUnmerged, stopFromLinear } from "./hold.ts";
import { linesOf, noteDid, stepsLogged } from "./log.ts";
import { filesChanged, hasOrigin, latestOf, onlyMergedSince, readAt } from "./origin.ts";
import type { Latest } from "./origin.ts";
import { progressOf } from "./progress.ts";
import { MOST_TIMES, QUESTION, answerGate, fixedAt, isFinished, issuesShown, position, ranTooOften, resumeRun, sentFor, waitsFor } from "./run.ts";
import { hiveStacks, stackDown } from "./services.ts";
import { factoryOf, spaceLabel, whoseFactory } from "./space.ts";
import { standsHere } from "./stands.ts";
import { isStartedElsewhere, startCard } from "./start.ts";
import { isSeenTo } from "./step.ts";
import type { Handoff, Note } from "./step.ts";
import { checkoutOf } from "./git.ts";
import { cancellationOf, carriedIn, handRun, holdOf, isLocked, lockRun, readRun, runnerOf, savedAt, saveRun } from "./run-file.ts";
import type { StoppedBy } from "./run-file.ts";
import type { Merged, Run, Updated } from "./run-types.ts";
import { readTests } from "./tests-report.ts";
import { mergedIn, readLook, readSeen, saveLook, saveSeen } from "./watch-file.ts";
import type { Need, Seen } from "./watch-file.ts";
import { TRACKERS } from "./trackers/index.ts";
import type { IssueName, PutThere, Todo, Tracker } from "./trackers/tracker.ts";
import { besides, cutOffStart, dropWorktree, isWorktree, offBranch, pullDefaultBranch, removeWorktree, worktreesOf, wrongWith } from "./worktree.ts";
import type { OffBranch, Worktree } from "./worktree.ts";

/** How a card stands, or the repo's main folder when its default branch can't be kept up to date, or a machine that can't run the tests, or the dispatcher when it can't say which do. */
export interface Status {
  /** The card's name, or the repo's, or the machine's, or `hive dispatcher`. */
  card: string;
  folder: string;
  text: string;
  /** Whether it waits for the human. Otherwise hive or GitHub is at work on it. */
  needsYou: boolean;
  /** Whether `hive resume` in its folder is how to go on. */
  resume: boolean;
  /** Whether `hive answer` there can say what its step is to do differently. */
  answer: boolean;
  /** The commands that clear it away, when its start was cut off. */
  clear?: string[];
}

export interface Watch {
  /** The repo's main folder. */
  repo: string;
  /** The hive that runs the watch, and the commit its code is from, or null when that isn't in the repo's main folder, so that no merge there changes it. */
  code: Code | null;
  /** The cards this watch has started or sent back to a step, or that one before it had, by folder, until each stops again. It never fails. */
  working: Map<string, Promise<void>>;
  /** Those of them whose steps run in a hive of their own, so that the watch can end meanwhile. It is at work on the others itself. */
  apart: Set<string>;
  /** The cards whose session ended with no answer, or whose breakdown couldn't be finished or cleared away, by folder, with why. They aren't tried again each minute. */
  stuck: Map<string, string>;
  /** Whether it is about to end, so that it begins nothing more, and leaves that to the next watch. Once on, it stays on. */
  ending: boolean;
  /** Ends once all that is above each card that a pass has come to so far is seen to. That is done for one card at a time, all the way up, since two that merge by the same look may be the last open parts of one parent. It never fails. */
  parents: Promise<unknown>;
  /** What this pass has found became of each parent, by its link, so that nothing of it is said twice, and what it blocked is seen to once. */
  foundParents: Map<string, Closing["closed"]>;
  /** What was said last of each issue in Todo that couldn't be started, and of the team when its issues there couldn't be read or the factory for them couldn't be told, by its name, so that it isn't said again on every pass. */
  todoSaid: Map<string, string>;
  /** When it last tried to archive the team's closed issues, in milliseconds, or null when it hasn't yet. */
  archiveTried: number | null;
  /** Why they couldn't all be archived last, so that it isn't said again on every try, or null once they can be. */
  archiveSaid: string | null;
  /** Why the replies to the question of each card that waits at one couldn't be read last, by its folder, so that it isn't said again on every pass. It goes once they can be. */
  repliesSaid: Map<string, string>;
  /** Why the statuses of the cards' issues couldn't be read last, so that it isn't said again on every pass, or null once they can be. */
  statusesSaid: string | null;
  /** Why it couldn't tell last whether the issues that each card waits for are closed, by its folder, so that it isn't said again on every pass. It goes once they can be read. */
  waitsSaid: Map<string, string>;
  /** Why GitHub couldn't say last whether the default branch requires a check, so that it isn't said again on every pass, or null once it can. */
  requiredSaid: string | null;
  /** The cards whose pull request the watch would merge itself but for having no check, by folder, once that is said, so that it isn't said again on every pass. Each goes once its pull request has checks. */
  uncheckedSaid: Set<string>;
  /** Why each card whose issue is cancelled couldn't be held last, by its folder, so that it isn't said again on every pass. */
  stopsSaid: Map<string, string>;
  /** Why each card that Linear stopped stays so though its issue is in Todo, by its folder, so that it isn't said again on every pass. */
  movesSaid: Map<string, string>;
  /** Each issue in Todo that someone other than the owner of hive's key put there, by its name, with when it was last changed as the list of them says, so that it isn't read again until it changes. */
  othersPut: Map<string, string>;
  /** Why the service stacks that no card needs couldn't be looked for or brought down last, so that it isn't said again on every pass, or null once they can be. */
  servicesSaid: string | null;
  on: {
    handoff?: (card: string, handoff: Handoff) => void;
    /** `closing` is what became of the card's issue, or null when it came from none, or when how the card stood has said already that the issue couldn't be closed. */
    merged?: (card: string, pull: Pull, closing: Closing | null) => void;
    /** What became of the issues that a merged card's issue blocked, or one above that once it is closed, and of the sub-issues that nothing blocks of a card that was broken down: a line or more for each, as it was started, moved or left alone. */
    chained?: (text: string) => void;
    /** A card was broken down, and what could be started of it was. `stands` says how its sub-issues stand, `kept` why its worktree is still there, or null when that is gone, and `yours` whether any sub-issue is the human's to start. */
    sliced?: (run: Run, stands: string, kept: string | null, yours: boolean) => void;
    /** What became of an issue above a merged card's, when its last open sub-issue was closed, or when it couldn't be read. */
    parent?: (text: string) => void;
    /** The default branch in the repo's main folder has moved on to origin's latest. */
    updated?: (branch: string) => void;
    /** The watch's own code has changed, so it starts again. */
    outOfDate?: () => void;
  };
}

/** `hive` is the folder of the hive that runs the watch. */
export function newWatch(checkout: string, on: Watch["on"] = {}, hive = HIVE): Watch {
  const { repo } = worktreesOf(checkout);
  const code = checkoutOf(hive) === repo ? codeIn(hive) : null;
  return { repo, code, working: new Map(), apart: new Set(), stuck: new Map(), ending: false, parents: Promise.resolve(), foundParents: new Map(), todoSaid: new Map(), archiveTried: null, archiveSaid: null, repliesSaid: new Map(), statusesSaid: null, waitsSaid: new Map(), requiredSaid: null, uncheckedSaid: new Set(), stopsSaid: new Map(), movesSaid: new Map(), othersPut: new Map(), servicesSaid: null, on };
}

/** Whether the repo's main folder has moved to a commit with other code than the watch runs, whoever moved it. When git can't say, it hasn't: the next pass asks again. */
export function isOutOfDate({ code }: Watch): boolean {
  return code !== null && hasChanged(code);
}

const MINUTE = 60_000;
/** How long after a step GitHub may take to start the checks on what it pushed. Until then, having none means nothing. An update of a branch gets as long to show. */
const CHECKS_START = 3 * MINUTE;

/**
 * Makes a pass each minute, and at once when a card it sent back stops, and
 * shows how the cards stand. It goes on until `stop`, which ends the cards'
 * own hives too, and waits until they have ended. It also ends when its own code
 * has changed, and gives back whether the watch is to start again for that. The
 * cards' own hives run on then, and it waits only for what it is at itself, such
 * as a breakdown.
 */
export async function keepWatch(watch: Watch, show: (cards: Status[]) => void, stop: AbortSignal): Promise<boolean> {
  const repo = path.basename(watch.repo);
  noteDid(watch.repo, { name: repo, text: "The watch started" });
  let stopped: boolean;
  try {
    while (!stop.aborted && !isOutOfDate(watch)) {
      const before = [...watch.working.values()]; // One that ends during the pass may have been looked at too early, so the next pass comes at once.
      const stands = await pass(watch, stop);
      if (!stop.aborted) show(stands);
      if (stop.aborted || isOutOfDate(watch)) break;
      await Promise.race([setTimeout(MINUTE, undefined, { signal: stop }), ...before, ...watch.working.values()]);
    }
    if (!(await isStopped(stop))) {
      noteDid(watch.repo, { name: repo, text: "hive itself has changed, so the watch starts again" });
      watch.on.outOfDate?.();
    }
  } catch (error) {
    if (!(await isStopped(stop))) throw error;
  } finally {
    watch.ending = true;
    const isBusy = () => [...watch.working.keys()].some((folder) => stop.aborted || !watch.apart.has(folder)); // The stop may come only now.
    const untilIdle = async () => {
      while (isBusy()) await setTimeout(100);
    };
    await untilIdle();
    stopped = await isStopped(stop); // The last time that it is asked, so that no stop is heard after this and not passed on.
    if (stopped) {
      followRest(watch, stop);
      await untilIdle();
    }
    noteDid(watch.repo, { name: repo, text: "The watch stopped" });
  }
  return !stopped;
}

/** Follows each card whose own hive still runs and that this watch doesn't follow yet, so that `stop`, which has come, ends that too. The stop may have come before the first look was through, or have ended a git of that look. */
function followRest(watch: Watch, stop: AbortSignal): void {
  for (const { folder } of worktreesOf(watch.repo).worktrees) {
    try {
      if (!watch.working.has(folder)) pickUp(watch, folder, stop);
    } catch {} // Such as hand-offs that can't be told, of a hive that has ended. The next watch says why.
  }
}

/** Whether the watch was told to stop. Ctrl-C reaches a git that a pass is running too, and what goes wrong by that can come just before the stop is heard of here, so this waits a moment first. */
async function isStopped(stop: AbortSignal): Promise<boolean> {
  await setTimeout(100);
  return stop.aborted;
}

/**
 * Looks at every card once, does what each needs, and gives back how each
 * stands, with what else needs the human. When `stop` comes meanwhile, what it
 * found isn't saved for the panel, since the stop may be all that was wrong.
 */
export async function pass(watch: Watch, stop?: AbortSignal): Promise<Status[]> {
  const machines = machinesNow(watch); // Asked meanwhile, since the dispatcher may take a while to answer.
  watch.foundParents.clear();
  let asks: Asks | undefined;
  const asksOnce = () => (asks ??= readAsks(watch.repo));
  let statuses: Promise<Statuses> | undefined;
  const statusesOnce = () => (statuses ??= readStatuses(watch, stop));
  let required: Promise<CheckRule> | undefined;
  const requiredOnce = (branch: string) => (required ??= readRequired(watch, branch, stop)); // It is always the default branch.
  // First, so that the cards it starts are looked at with the rest.
  const stands: (Status | null)[] = await startLeft(watch, stop);
  const { worktrees } = worktreesOf(watch.repo);
  stands.push(...(await Promise.all(worktrees.map((worktree) => look(watch, worktree, asksOnce, statusesOnce, requiredOnce, stop)))));
  // A card that merged may have had others started, which are to be listed with the rest.
  const started = worktreesOf(watch.repo).worktrees.filter(({ folder }) => !worktrees.some((before) => before.folder === folder));
  stands.push(...(await Promise.all(started.map((worktree) => look(watch, worktree, asksOnce, statusesOnce, requiredOnce, stop)))));
  // This comes after the cards, so that one cleared away just now is in what it brings in.
  const updated = await update(watch);
  // After the cards, so that what a merge started has a card. What it starts is looked at on the next pass.
  await startTodo(watch, asksOnce, stop);
  sweepStacks(watch, asksOnce, stop);
  await archiveClosed(watch, asksOnce, stop);
  const { asked, problem } = await machines;
  const broken = asked.flatMap(({ machine, why }) => (why === null ? [] : [{ machine, why }]));
  const down = broken.map(({ machine, why }) => ({ card: machine, folder: watch.repo, text: `can't run the tests: ${why}`, needsYou: true, resume: false, answer: false }));
  if (stop === undefined || !(await isStopped(stop))) {
    noteMachines(watch, asked);
    tellPanel(watch, [
      ...(updated === null ? [] : [{ kind: "repo" as const, name: updated.card, text: updated.text }]),
      ...broken.map(({ machine, why }) => ({ kind: "machine" as const, name: machine, text: why })),
    ]);
  }
  return [...stands, updated, problem, ...down].filter((status) => status !== null);
}

/** A machine that runs the tests, and why it can't now, or null when it can. */
interface Runner {
  machine: string;
  why: string | null;
}

/** The machines of the dispatcher, which run the tests. There are none while none runs, as hive test then runs them here. When the dispatcher can't say, there are none either, and `problem` says why. It never fails. */
async function machinesNow({ repo }: Watch): Promise<{ asked: Runner[]; problem: Status | null }> {
  try {
    const stands = await standsHere();
    return { asked: (stands?.machines ?? []).map(({ name, why }) => ({ machine: name, why })), problem: null };
  } catch (error) {
    return { asked: [], problem: { card: "hive dispatcher", folder: repo, text: wrongWith(error), needsYou: true, resume: false, answer: false } };
  }
}

/** Starts what the cards blocked that a watch of an older hive cleared away while it waited to start again, and what the issues above them did. Gives back those that something went wrong with, which stay for the next pass. */
async function startLeft(watch: Watch, stop?: AbortSignal): Promise<Status[]> {
  const wrong: Status[] = [];
  for (const { name, read, drop } of mergedIn(watch.repo)) {
    try {
      const merged = read();
      const closed = closedBefore(merged.card, merged.parents);
      if (closed !== null) {
        const parents = closed.parents.filter(({ closing }) => isNewlyFound(watch, closing));
        if (!(await startNext(watch, merged, closed.issue, parents, stop))) break;
      }
      drop();
    } catch (error) {
      wrong.push({ card: name, folder: watch.repo, text: wrongWith(error), needsYou: true, resume: false, answer: false });
    }
  }
  return wrong;
}

/** Notes each machine that can't run the tests now and could when a watch last looked, or the other way round. It goes by what tellPanel saved then, so it comes before that. */
function noteMachines({ repo }: Watch, asked: Runner[]): void {
  const before = new Set(readLook(repo)?.needs.flatMap(({ kind, name }) => (kind === "machine" ? [name] : [])));
  for (const { machine, why } of asked) {
    if (why !== null && !before.has(machine)) noteDid(repo, { name: machine, text: "Can't run the tests" });
    if (why === null && before.has(machine)) noteDid(repo, { name: machine, text: "Can run the tests again" });
  }
}

/** Saves that the watch has looked, and what needs the human that isn't a card, for the Herdr panel. The watch goes on without it when that fails, as on a full disk. */
function tellPanel(watch: Watch, needs: Need[]): void {
  try {
    saveLook(watch.repo, needs);
  } catch {}
}

/** Keeps the default branch in the repo's main folder up to date, whoever merged what. Gives null when it is. */
async function update({ repo, on }: Watch): Promise<Status | null> {
  try {
    const branch = await pullDefaultBranch(repo);
    if (branch !== null) {
      on.updated?.(branch);
      noteDid(repo, { name: path.basename(repo), text: `Has the latest ${branch}` });
    }
    return null;
  } catch (error) {
    return { card: path.basename(repo), folder: repo, text: wrongWith(error), needsYou: true, resume: false, answer: false };
  }
}

/** Says how a card stands, in each of the four ways it can. A stuck one can be resumed, or told what to do differently. */
function standsOf(card: Worktree | OffBranch) {
  const stands = (needsYou: boolean, resume: boolean, answer: boolean) => (text: string): Status => ({ card: nameOf(card), folder: card.folder, text, needsYou, resume, answer });
  return { inHand: stands(false, false, false), needsYou: stands(true, false, false), needsResume: stands(true, true, false), stuck: stands(true, true, true) };
}

/**
 * Gives null for a worktree that holds no card, or whose card is cleared away.
 * Whatever goes wrong is told as how this card stands, so that the watch goes
 * on for the others. What it saw is saved for the Herdr panel.
 */
async function look(watch: Watch, card: Worktree | OffBranch, asks: () => Asks, statuses: () => Promise<Statuses>, required: AsksRequired, stop?: AbortSignal): Promise<Status | null> {
  const { inHand, needsYou } = standsOf(card);
  const again = () => look(watch, card, asks, statuses, required, stop);
  /** Stops the card when its issue is cancelled. Gives back whether to look at it again, since it was stopped, or another hive has taken it up or let go of it while Linear was asked. */
  const hasChanged = async (wasLocked: boolean) => (await stopIfCanceled(watch, card, statuses, stop)) || isLocked(card.folder) !== wasLocked;
  try {
    if (readRun(card.folder) === null) {
      const cut = cutOffStart(watch.repo, card);
      return cut && { ...needsYou(cut.text), clear: cut.clear };
    }
    if (!watch.working.has(card.folder)) pickUp(watch, card.folder, stop);
    if (isLocked(card.folder)) {
      if (!watch.working.has(card.folder)) watch.stuck.delete(card.folder); // Another hive has it, so why it stopped before no longer holds.
      if (await hasChanged(true)) return again();
      return inHand(running(card));
    }
    const work = watch.working.get(card.folder);
    if (work !== undefined) {
      await work; // Its own hive has just ended, and the watch is yet to tell of that.
      return again();
    }
    const run = readRun(card.folder)!;
    if (card.branch === null) return (await hasChanged(false)) ? again() : leftOff(watch, card, run);
    const saw = (pull: Seen["pull"], status: Status, url: string | null): Status => {
      noteSeen(card.folder, run, { pull, needsYou: status.needsYou, url, text: status.text });
      saveSeen(card.folder, { pull, text: status.text, needsYou: status.needsYou, handoffs: run.handoffs.length, url });
      return status;
    };

    let pull: Pull | null;
    try {
      pull = await readPull(card, run.started);
    } catch (error) {
      if (await hasChanged(false)) return again(); // It may have merged, but a held card that has is cleared away all the same.
      return saw(null, needsYou(wrongWith(error)), null);
    }
    if (pull?.state === "MERGED") {
      saw("merged", inHand("merged, and its worktree and branch are being removed"), pull.url);
      const kept = await clearAway(watch, card, pull, stop);
      return kept === null ? null : saw("merged", needsYou(`merged, but its worktree is still there, since ${kept}`), pull.url);
    }
    if (await hasChanged(false)) return again();
    return saw(pull === null ? "none" : pull.state === "CLOSED" ? "closed" : "open", await seeTo(watch, card, run, pull, asks, statuses, required, stop), pull?.url ?? null);
  } catch (error) {
    if (!isWorktree(card.folder)) return null; // A hive that broke the card down has removed it meanwhile, or a human has.
    return needsYou(wrongWith(error));
  }
}

/**
 * Notes in the events file what the watch sees now of the card in `folder`,
 * when it differs from its last look: that its pull request has merged, or that
 * its open pull request has come to need the human, at the run's end, with the
 * card not stopped. It never throws.
 */
function noteSeen(folder: string, run: Run, { pull, needsYou, url, text }: Pick<Seen, "pull" | "needsYou" | "url" | "text">): void {
  let before: Seen | null;
  try {
    before = readSeen(folder);
  } catch {
    before = null; // A note that can't be read is as none.
  }
  if (pull === "merged") {
    if (before?.pull !== "merged") noteCardEvent("merged", run, () => ({ summary: `Merged, ${url}`, ...(url !== null && url !== undefined && { pull: url }) }));
    return;
  }
  if (pull !== "open" || !needsYou || (before?.needsYou === true && before.pull === "open")) return;
  try {
    if (holdOf(folder).by() !== null || position(readFactory(run.factory), run).next !== END) return;
  } catch {
    return; // How the card stands says why.
  }
  noteCardEvent("waiting-on-you", run, () => ({ summary: `Needs you: ${firstLine(text)}`, ...(url !== null && url !== undefined && { pull: url }) }));
}

/** The type of the status of each card's issue in Linear, by the issue's link. */
type Statuses = Map<string, string>;

/**
 * Reads the statuses of the issues of all cards at once. When they can't be
 * read, it gives none, says why once, until that changes, and the next pass asks
 * again. Nothing is said when the watch was stopped meanwhile, which may be all
 * that was wrong. It never fails.
 */
async function readStatuses(watch: Watch, stop?: AbortSignal): Promise<Statuses> {
  try {
    const cards = worktreesOf(watch.repo).worktrees.flatMap(({ folder }) => {
      try {
        return readRun(folder)?.card ?? [];
      } catch {
        return []; // How that card stands says why.
      }
    });
    const statuses = await statusTypesOf(cards);
    watch.statusesSaid = null;
    return statuses;
  } catch (error) {
    if (stop !== undefined && (await isStopped(stop))) return new Map();
    const why = wrongWith(error);
    if (watch.statusesSaid !== why) {
      watch.statusesSaid = why;
      watch.on.chained?.(`hive couldn't read the statuses of the cards' issues in Linear, so a move to Canceled stops no card and a move to Todo has none go on until it can, and it tries again on the next pass:\n${why}`);
      noteDid(watch.repo, { name: path.basename(watch.repo), text: `The statuses of its cards' issues in Linear couldn't be read: ${firstLine(why)}` });
    }
    return new Map();
  }
}

/**
 * Stops the card when its issue in Linear is cancelled, unless it is held
 * already or that cancellation has been seen before, as when the human has gone
 * on with the card since. Gives back whether it is held from now on. What still
 * runs it then is said once, and isn't interrupted again, since that could be
 * the human's own hive by the next pass. A card that can't even be held is tried
 * again on each pass.
 */
async function stopIfCanceled(watch: Watch, { folder }: Worktree | OffBranch, statuses: () => Promise<Statuses>, stop?: AbortSignal): Promise<boolean> {
  const run = readRun(folder)!;
  const source = sourceOf(run.card);
  if (source === null) return false;
  const type = (await statuses()).get(source.link);
  if (type === undefined) return false;
  if (type !== "unstarted") watch.movesSaid.delete(folder);
  const cancellation = cancellationOf(folder);
  if (type !== "canceled") {
    cancellation.forget();
    watch.stopsSaid.delete(folder);
    return false;
  }
  if (cancellation.isSeen() || watch.ending || stop?.aborted) return false;

  const hold = holdOf(folder);
  let text = "Stopped from Linear";
  try {
    if (!(await stopFromLinear(folder))) return false;
  } catch (error) {
    if (!isWorktree(folder)) throw error; // The card has gone meanwhile.
    const isHeld = hold.by() === "Linear";
    const halted = stop !== undefined && (await isStopped(stop)); // That may be all that was wrong.
    if (halted && !isHeld) return false;
    const why = wrongWith(error).replace(/\s*\n\s*/g, " ");
    if (!halted) {
      text = isHeld ? `${text}, but what runs it hasn't ended: ${why}` : `Couldn't be stopped from Linear: ${why}`;
      if (!isHeld && watch.stopsSaid.get(folder) === text) return false;
      watch.on.chained?.(`${source.name} is cancelled in Linear. ${text}`);
    }
    if (!isHeld) {
      watch.stopsSaid.set(folder, text);
      noteDid(watch.repo, { name: source.name, text });
      return false;
    }
  }
  watch.stopsSaid.delete(folder);
  noteDid(watch.repo, { name: source.name, text });
  return true;
}

/** How a card stands that is on no branch, by its run alone. The watch leaves such a card as it is, and doesn't ask for its pull request: what it did there could spoil a rebase that is stopped partway. */
function leftOff(watch: Watch, card: OffBranch, run: Run): Status {
  const { needsYou, stuck } = standsOf(card);
  const { waits, next, last, killed, failed } = stopOf(watch, card, run);
  const stopped = () => {
    const why = watch.stuck.get(card.folder);
    return stuck(why === undefined ? `stopped before ${next} was done` : `${next} stopped: ${why}`);
  };
  const why = killed ?? failed;
  const stands = waits ?? (why !== null ? stuck(why) : last === undefined || next !== END ? stopped() : needsYou(`ended after ${last.step}`));
  return { ...stands, text: `${stands.text} (${offBranch(card.folder)})` };
}

/** Where a card that isn't running has stopped. `waits` is how it stands when it waits for the human whatever its pull request says, `held` whether that is since it was stopped, here or from Linear, `breaks` whether that is only for its breakdown to be finished, `killed` says so when its hive was killed during the step it is at, and `failed` is what its last step said when that failed, which may be before that. */
function stopOf(watch: Watch, card: Worktree | OffBranch, run: Run) {
  const { needsResume, stuck } = standsOf(card);
  const { next, gate, slices } = position(readFactory(run.factory), run);
  const last = run.handoffs.at(-1);
  const by = holdOf(card.folder).by();
  const held = by !== null;
  const waits = () => {
    const stopped = by === "Linear" ? "stopped from Linear" : "stopped by you";
    if (held) return next === END ? needsResume(`${stopped} after ${last!.step} was done`) : stuck(`${stopped} before ${next} was done`);
    if (gate !== undefined) return needsResume(last?.needsHuman ? `${last.step} asks you: ${firstLine(last.text)}` : `asks you: ${gate.prompt}`);
    if (slices !== undefined) {
      const why = watch.stuck.get(card.folder);
      if (isFinished(slices)) return needsResume(`broken down, but its worktree is still there${why === undefined ? "" : `, since ${why}`}`);
      return needsResume(`its breakdown into sub-issues isn't finished${why === undefined ? "" : `: ${why}`}`);
    }
    return ranTooOften(run, next) ? stuck(`stopped, since ${next} has run ${MOST_TIMES} times with no word from you in between`) : null;
  };
  const failed = last?.next === null && !last.needsHuman && last.note === undefined ? `${last.step} failed: ${firstLine(last.text)}` : null;
  const killed = linesOf(run, stepsLogged(card.folder)).at(-1)?.event === "killed" ? `hive was killed during ${next}` : null;
  return { waits: waits(), held, gate, breaks: !held && gate === undefined && slices !== undefined, next, last, killed, failed };
}

/** Does what a card that hasn't merged needs, and gives back how it stands. Once `stop` has come, it leaves a card that was stopped partway to the next watch, since this one starts no more steps. */
async function seeTo(watch: Watch, card: Worktree, run: Run, pull: Pull | null, asks: () => Asks, statuses: () => Promise<Statuses>, required: AsksRequired, stop?: AbortSignal): Promise<Status> {
  const { inHand, needsYou, stuck } = standsOf(card);
  if (holdOf(card.folder).by() === "Linear" && (await mayGoOn(watch, run, statuses, stop))) {
    const stands = await goOnFromTodo(watch, card, run, stop);
    return stands === null ? seeTo(watch, card, run, pull, asks, statuses, required, stop) : inHand(stands);
  }
  const { waits, held, gate, breaks, next, last, killed, failed } = stopOf(watch, card, run);
  const why = watch.stuck.get(card.folder);
  // When a watch started it or sent it back, it sees it through, from wherever a watch that was stopped left it.
  const ofWatch = run.byWatch === true || sentFor(run) !== undefined;
  if (breaks && ofWatch && why === undefined && !stop?.aborted) return inHand(sendBack(watch, card, run, stop));
  if (!held && gate !== undefined && !watch.ending && !stop?.aborted) {
    const reply = await readReply(watch, run, stop);
    if (reply !== null) return inHand(await answerFrom(watch, card, run, reply, stop));
  }
  if (waits !== null) {
    if (!held || pull === null) return waits;
    const mayMerge = await keepUnmerged(card, pull);
    return { ...waits, text: `${waits.text}${mayMerge === null ? "" : `, but GitHub may still merge it, since ${mayMerge}`}, ${pull.url}` };
  }
  // One that a watch started or sent back goes on below, unless its step had failed since.
  if (killed !== null && (failed !== null || !ofWatch)) return stuck(killed);
  if (last === undefined || (failed === null && next !== END)) {
    if (why !== undefined) return stuck(`${next} stopped: ${why}`);
    if (!ofWatch || stop?.aborted) return stuck(`stopped before ${next} was done`);
    return inHand(sendBack(watch, card, run, stop));
  }
  if (pull === null) return failed === null ? needsYou(`ended after ${last.step}, with no pull request`) : stuck(failed);

  if (pull.state === "CLOSED") return needsYou(`its pull request was closed without merging, ${pull.url}`);
  const issues = waitsFor(run);
  const waiting = issues === null ? null : await seeToWait(watch, card, run, pull, issues, stop);
  if (waiting !== null) return waiting;
  noteUpdated(card, run, pull);
  if (pull.checks !== "none") watch.uncheckedSaid.delete(card.folder);
  const updated = sayUpdated(run, pull);
  const note = problemOf(pull);
  if (pull.conflicts === null || note !== null) {
    const stays = await turnOffUnchecked(watch, card, run, pull, asks, required);
    if (stays !== null) return needsYou(`${stays}, ${pull.url}`);
  }
  if (pull.conflicts === null) return inHand(`waits for GitHub to say whether it conflicts with ${pull.base}, ${pull.url}${updated}`);
  settle(card, run, pull);
  if (note !== null) {
    const update = pull.conflicts ? {} : await seeToUpdate(watch, card, run, pull, stop);
    if (update.stands !== undefined) return inHand(update.stands);
    const { why: notUpdated } = update;
    const also = notUpdated === undefined ? "" : `, and ${firstLine(notUpdated)}`;
    const since = fixedAt(run);
    const before = run.handoffs.some(
      ({ note: earlier }, i) => i >= since && earlier?.problem === note.problem && earlier.commit === note.commit && !run.handoffs.slice(i + 1).some(({ settled }) => settled),
    );
    if (before) return needsYou(`its pull request still ${note.problem}, ${pull.url}${also}. ${failed ?? `${last.step} said: ${firstLine(last.text)}`}`);
    if (triedTooOften(run)) return needsYou(`its pull request ${note.problem}, ${pull.url}${also}, and ${MOST_TIMES} tries haven't put it right`);
    try {
      // First, or GitHub could merge what the step pushes before its files are read.
      if (pull.autoMerge) await turnOffAutoMerge(card, pull);
    } catch (error) {
      return needsYou(`its pull request ${note.problem}, ${pull.url}${also}, and the card isn't sent back, since ${wrongWith(error)}`);
    }
    if (notUpdated !== undefined) note.text += ` The watch tried to bring the branch up to date with ${pull.base} first, but ${notUpdated}.`;
    return inHand(sendBack(watch, card, run, stop, { note, pull, also }));
  }

  const auto = await seeToAutoMerge(watch, card, run, pull, failed, asks(), required);
  if (auto.stays) return needsYou(`${auto.why}, ${pull.url}`);
  const soon = Date.now() - savedAt(card.folder).getTime() < CHECKS_START;
  const starting = pull.checks === "none" && soon;
  const checking = starting || pull.checks === "running";
  if (auto.on) {
    if (checking || pull.held === null) return inHand(`GitHub merges it once its required checks pass, ${pull.url}${updated}`);
    // Only one that is otherwise ready to merge is updated, so that each merge into its base runs no more checks than it has to.
    if (pull.held === "behind" && pull.checks === "passed") {
      const update = await seeToUpdate(watch, card, run, pull, stop, true);
      if (update.stands !== undefined) return inHand(update.stands);
      if (update.why !== undefined) return needsYou(`auto-merge is on, but ${whyHeld(pull)}, and ${firstLine(update.why)}, ${pull.url}`);
    }
    return needsYou(`auto-merge is on, but ${whyHeld(pull)}, ${pull.url}`);
  }
  if (checking) return inHand(`waits for ${starting ? "checks to start" : "the checks"} on ${pull.url}${updated}`);
  if (auto.merges) return mergeItself(watch, card, run, pull, soon);
  const heldBack = pull.held === null ? "" : whyHeld(pull);
  const but = [pull.checks === "none" ? "no check has run on it" : "", failed ?? "", auto.why, heldBack].filter((text) => text !== "").join(", and ");
  return needsYou(`ready to merge, ${pull.url}${but === "" ? "" : `, but ${but}`}`);
}

/**
 * How a card stands that waits for `issues`, the ones that the cards of its
 * last step were put in, and leaves its pull request alone meanwhile. Once they
 * are all closed as done, it notes that on the hand-off, and gives null, since
 * the pull request is then to be seen to like any other. As soon as one is closed
 * with nothing merged, it notes that, with a line at the hand-off's start that
 * says so, and asks the human on the card's issue, as at any question. When they
 * can't be read, it keeps waiting, and says why once, until that changes.
 */
async function seeToWait(watch: Watch, card: Worktree, run: Run, pull: Pull, issues: IssueName[], stop?: AbortSignal): Promise<Status | null> {
  const { inHand } = standsOf(card);
  const names = (some: IssueName[]) => some.map(({ name }) => name).join(" and ");
  const are = (some: IssueName[]) => (some.length === 1 ? "is" : "are");
  const waiting = (open: IssueName[], but = "") => inHand(`waits for ${issuesShown(open)}, before its failed check on ${pull.url} is seen to${but}`);
  let ends: Awaited<ReturnType<typeof endsOf>>;
  try {
    ends = await endsOf(issues);
    watch.waitsSaid.delete(card.folder);
  } catch (error) {
    if (stop !== undefined && (await isStopped(stop))) return waiting(issues); // That may be all that was wrong.
    const why = wrongWith(error);
    if (watch.waitsSaid.get(card.folder) !== why) {
      watch.waitsSaid.set(card.folder, why);
      watch.on.chained?.(`hive couldn't tell whether ${names(issues)} ${are(issues)} closed, which ${nameOf(card)} waits for, so it waits on, and hive tries again on the next pass:\n${why}`);
      noteDid(watch.repo, { name: issueOf(run), text: `Couldn't tell whether ${names(issues)} ${are(issues)} closed, which it waits for: ${firstLine(why)}` });
    }
    return waiting(issues, `, but hive can't tell whether ${issues.length === 1 ? "it is" : "they are"} closed: ${firstLine(why)}`);
  }
  const [open, dropped] = [issues.filter((_, i) => ends[i] === "open"), issues.filter((_, i) => ends[i] === "dropped")];
  const closed = issues.filter((_, i) => ends[i] !== "open");
  const last = run.handoffs.at(-1)!;
  if (dropped.length === 0) {
    if (open.length > 0) return waiting(open);
    changeRun(card, run, () => (last.waited = { closed, fixed: true }));
    return last.waited === undefined ? waiting(issues) : null; // Another hive has the card, or ran it meanwhile.
  }

  const were = `${dropped.length === 1 ? "was" : "were"} closed with nothing merged`;
  const line = `${issuesShown(dropped)} ${were}, which this card waited for, so hive asks you now. See whether the failed check on ${pull.url} still fails.`;
  changeRun(card, run, () => {
    last.waited = { closed };
    last.text = `${line}\n\n${last.text}`;
  });
  if (last.waited === undefined) return waiting(issues); // As above.
  const asked = structuredClone(run);
  const lines = await askOnIssue(asked, QUESTION);
  changeRun(card, run, () => Object.assign(run, asked));
  watch.on.chained?.(`${nameOf(card)} asks you, since ${names(dropped)} ${were}, which it waited for.`);
  for (const said of lines) watch.on.chained?.(said);
  noteDid(watch.repo, { name: issueOf(run), text: `Asks you, since ${names(dropped)} ${were}, which it waited for` });
  return stopOf(watch, card, run).waits!;
}

/**
 * Merges a pull request into a default branch that requires no check, once
 * every check on it has passed, GitHub holds it back for nothing, and 3 minutes
 * have gone by since the card's run was last saved, so that a slower check has
 * had time to show. Its checks have ended, and nothing else keeps it from the
 * watch. With no check at all, it isn't merged, and the watch says why once
 * for each card, until `seeTo` sees the pull request with checks. A merge that fails is
 * tried again on the next pass.
 */
async function mergeItself(watch: Watch, card: Worktree, run: Run, pull: Pull, soon: boolean): Promise<Status> {
  const { inHand, needsYou } = standsOf(card);
  const last = run.handoffs.at(-1)!;
  if (pull.checks === "none") {
    if (!watch.uncheckedSaid.has(card.folder)) {
      watch.uncheckedSaid.add(card.folder);
      watch.on.chained?.(`hive doesn't merge ${nameOf(card)}, since no check has run on ${pull.url}, and nothing counts as passed when nothing ran. Merge it yourself, or have a check run on it.`);
      noteDid(watch.repo, { name: issueOf(run), text: `Not merged, since no check has run on ${numberOf(pull)}`, pull: numberOf(pull) });
    }
    return needsYou(`ready to merge, ${pull.url}, but no check has run on it, so the watch doesn't merge it`);
  }
  if (pull.held !== null) return needsYou(`ready to merge, ${pull.url}, but ${whyHeld(pull)}`);
  if (soon) return inHand(`waits ${CHECKS_START / MINUTE} minutes after ${last.step} before it merges it, so that a slower check can show, ${pull.url}`);
  if (holdOf(card.folder).isOn()) return needsYou(`${JUST_STOPPED}, ${pull.url}`); // It may have been stopped since this pass looked.
  try {
    await mergePull(card, pull);
  } catch (error) {
    return needsYou(`ready to merge, ${pull.url}, but ${wrongWith(error)}`);
  }
  noteDid(watch.repo, { name: issueOf(run), text: `Merged ${numberOf(pull)} as a squash, since every check on it passed and the default branch requires none`, pull: numberOf(pull) });
  return inHand(`the watch merged it, ${pull.url}`);
}

/** What GitHub's own rules hold a pull request back for, when they do. */
function whyHeld({ held, base }: Pull): string {
  return `GitHub says that the pull request is ${held === "behind" ? `behind ${base}` : "blocked, such as by a review that it needs"}`;
}

/** What the repo asks for on origin's default branch, with that branch's newest commit, or why that can't be told. */
type Asks = (Automerge & { latest: Latest; why: null }) | { why: string };

function readAsks(repo: string): Asks {
  try {
    const latest = latestOf(repo);
    return { ...readAutomerge(repo, latest), latest, why: null };
  } catch (error) {
    return { why: wrongWith(error) };
  }
}

/** Whether the default branch requires a check, or that GitHub can't say, or that the watch was stopped while it asked, which may be all that was wrong. */
type CheckRule = "required" | "none" | "unknown" | "stopped";
/** Asks it of this branch, which is the default one. */
type AsksRequired = (branch: string) => Promise<CheckRule>;

/** Asks GitHub whether `branch` requires a check. When GitHub can't say, it says why once, until that changes, and the next pass asks again. It never fails. */
async function readRequired(watch: Watch, branch: string, stop?: AbortSignal): Promise<CheckRule> {
  try {
    const required = await requiresCheck({ folder: watch.repo }, branch);
    watch.requiredSaid = null;
    return required ? "required" : "none";
  } catch (error) {
    if (stop !== undefined && (await isStopped(stop))) return "stopped";
    const why = wrongWith(error);
    if (watch.requiredSaid !== why) {
      watch.requiredSaid = why;
      watch.on.chained?.(`Auto-merge stays off until GitHub can say whether ${branch} requires a check, and hive asks again on the next pass:\n${why}`);
      noteDid(watch.repo, { name: path.basename(watch.repo), text: `Auto-merge stays off: ${firstLine(why)}` });
    }
    return "unknown";
  }
}

/** Why GitHub's auto-merge is to be off by what the default branch requires, or an empty text when it isn't, or when the watch was stopped before it knew. Where none is required, the watch merges the pull request itself. */
function whyUnchecked(required: CheckRule): string {
  if (required === "none") return "the default branch requires no check, so only the watch merges it";
  if (required === "unknown") return "hive couldn't tell whether the default branch requires a check, so it waits for you to merge it";
  return "";
}

/**
 * Turns auto-merge off on a pull request that something is wrong with, or may
 * be, when the repo asks for auto-merge and this one is the human's to merge, or
 * GitHub may merge it with no check passed, which is where none is required, so
 * that only the watch merges it, or where GitHub can't say. Otherwise it stays
 * as it is. Gives back why it is still on when it can't be turned off, or null.
 */
async function turnOffUnchecked({ repo }: Watch, card: Worktree, run: Run, pull: Pull, asks: () => Asks, required: AsksRequired): Promise<string | null> {
  if (!pull.autoMerge) return null;
  const asked = asks();
  if (asked.why !== null || !asked.automerge) return null;
  let why: string;
  try {
    why = whyYours(repo, run, pull, asked.latest, asked.except);
  } catch (error) {
    why = wrongWith(error);
  }
  if (why === "") why = whyUnchecked(await required(asked.latest.branch));
  if (why === "") return null;
  try {
    await turnOffAutoMerge(card, pull);
    pull.autoMerge = false;
    return null;
  } catch (error) {
    return `${why}, but ${wrongWith(error)}`;
  }
}

/**
 * Turns GitHub's auto-merge on for an open pull request with nothing wrong,
 * when the repo asks for it and its default branch requires a check, or off when
 * this one is the human's to merge, or the watch's own. Gives back whether it
 * is on, or else why not, which is empty when the repo doesn't ask for it,
 * `failed` says why, or `merges` is on, which says that the default branch
 * requires no check, so that the watch merges the pull request itself once its
 * checks have passed. `stays` is when it is on, shouldn't be, and can't be
 * turned off. GitHub is asked what the branch requires only when nothing else
 * keeps it off, and when the watch is stopped meanwhile, auto-merge stays as it
 * is.
 */
async function seeToAutoMerge({ repo }: Watch, card: Worktree, run: Run, pull: Pull, failed: string | null, asks: Asks, required: AsksRequired): Promise<{ on: boolean; why: string; stays?: true; merges?: true }> {
  if (asks.why !== null) return { on: false, why: asks.why };
  if (!asks.automerge) return { on: false, why: "" };
  let why = "";
  let merges = false;
  try {
    why = whyYours(repo, run, pull, asks.latest, asks.except);
    const isHeld = () => holdOf(card.folder).isOn();
    if (isHeld()) why = JUST_STOPPED;
    if (why === "" && failed === null) {
      const checked = await required(asks.latest.branch);
      if (isHeld()) why = JUST_STOPPED; // It may have been stopped while GitHub was asked.
      else if (checked === "none") merges = true;
      else why = whyUnchecked(checked);
      if (why === "" && checked === "stopped") return { on: pull.autoMerge, why };
    }
    if (why === "" && failed === null && !merges) {
      if (!pull.autoMerge) await turnOnAutoMerge(card, pull);
      return { on: true, why: "" };
    }
  } catch (error) {
    why = wrongWith(error);
  }
  const off = { on: false, why, ...(merges ? { merges: true as const } : {}) };
  if (!pull.autoMerge) return off;
  try {
    await turnOffAutoMerge(card, pull);
    return off;
  } catch (error) {
    return { on: false, why: `${why || failed || whyUnchecked("none")}, but ${wrongWith(error)}`, stays: true };
  }
}

/**
 * Why a pull request is the human's to merge though the repo asks for
 * auto-merge, or an empty text when it isn't. `except` is what the repo
 * protects. hive itself protects only the file that holds that list, whatever
 * the list names, since a change to it could take everything else off. A listed
 * folder can also be a link, with no path under it. Case is ignored, since
 * `.Claude` is `.claude` on a Mac's usual disk. One with something that no
 * reviewer saw is the human's too.
 */
function whyYours(repo: string, run: Run, { base, commit }: Pull, latest: Latest, except: string[]): string {
  if (base !== latest.branch) return `it goes into ${base} and not ${latest.branch}, so it waits for you to merge it`;
  const listed = [COMMANDS_FILE, ...except].map(withoutCase);
  const isProtected = (name: string) => listed.some((path) => name === path || name.startsWith(`${path}/`));
  const file = filesChanged(repo, latest, commit).find((name) => isProtected(withoutCase(name)));
  return file === undefined ? whyUnreviewed(repo, run, commit, latest) : `it changes ${file}, so it waits for you to merge it`;
}

/**
 * Why a pull request whose newest commit is `commit` has something that no
 * reviewer saw, or an empty text when it hasn't. A reviewer is any agent but the
 * factory's main one, and what the last of them to be done had before it is what
 * was seen. Clean merges of the default branch since then change nothing of the
 * card's. In a factory with no such agent, nothing is ever reviewed, so there
 * this keeps nothing from merging.
 */
function whyUnreviewed(repo: string, { factory, handoffs }: Run, commit: string, latest: Latest): string {
  const { steps, mainAgent } = readFactory(factory);
  const isReview = (step: string) => steps[step]!.agent !== mainAgent;
  if (!Object.keys(steps).some(isReview)) return "";
  const seen = handoffs.findLast(({ step, next }) => next !== null && isReview(step))?.commit;
  if (seen === undefined) return "hive has no record of which commit was reviewed, so it waits for you to merge it";
  return onlyMergedSince(repo, latest, seen, commit) ? "" : "its newest commit wasn't reviewed, so it waits for you to merge it";
}

/**
 * A path in the one form that all its spellings share on a disk that ignores
 * case. Lower case alone would miss `ſ`, which such a disk takes for `s`, and
 * upper case alone `ẞ`, which it takes for `ss`.
 */
function withoutCase(name: string): string {
  return name.normalize("NFD").toLowerCase().toUpperCase().normalize("NFD");
}

const FAILED_CHECK = "has a failed check";

/** Whether the watch has sent the card back as often as it may since a human last answered, or since a try last put things right. */
function triedTooOften({ handoffs }: Run): boolean {
  const last = handoffs.findLastIndex(({ answers, settled }) => answers.length > 0 || settled);
  // A hand-off's note comes after its answers and after it settled anything, so it counts.
  return handoffs.slice(Math.max(last, 0)).filter(({ note }) => note !== undefined).length >= MOST_TIMES;
}

/**
 * Marks the last step as settled once GitHub says that what the card was sent
 * back for is put right. A pull request that stays open for long may conflict
 * any number of times, and only a card that gets nowhere should stop.
 */
function settle(card: Worktree, run: Run, { conflicts, checks }: Pull): void {
  const note = sentFor(run);
  const last = run.handoffs.at(-1)!;
  const putRight = note?.problem === FAILED_CHECK ? checks === "passed" : !conflicts;
  if (note === undefined || last.settled || !putRight) return;
  changeRun(card, run, () => (last.settled = true));
}

/** Has `change` made to the run, and saves it, unless another hive has it or ran it meanwhile. */
function changeRun(card: Worktree, run: Run, change: () => void): void {
  const free = lockRun(card.folder);
  if (free === null) return;
  try {
    if (!isDeepStrictEqual(readRun(card.folder), run)) return;
    change();
    saveRun(run);
  } finally {
    free();
  }
}

/**
 * Has GitHub bring the branch of a pull request with a failed check up to date
 * when it is behind its base, since the fix may have merged there. It does so
 * once for each commit, and not for the commit that came of it, and once more
 * when the fix that the card waited for has merged since. Gives back how the card
 * stands while that is under way. With no `stands`, the card is to go
 * back, and `why` is what kept the branch from being updated, if anything did.
 * Auto-merge stays as it is, which is off unless the default branch requires a
 * check and the pull request isn't the human's to merge: the card's own changes
 * are the same after it. Where none is required, the update saves the run, so
 * the watch merges the pull request no sooner than 3 minutes after it.
 *
 * With `behind`, it is for a pull request whose checks passed, and that GitHub
 * holds back only since it is behind its base, while auto-merge is on. Then it
 * is updated once for each commit, also for one that came of an update, since
 * the base may have moved on again since, and GitHub's word stands for whether it
 * is behind. A `why` then keeps the card waiting for the human, not sent back.
 */
async function seeToUpdate(watch: Watch, card: Worktree, run: Run, pull: Pull, stop?: AbortSignal, behind = false): Promise<{ stands?: string; why?: string }> {
  const { url, base, commit, failed } = pull;
  const waits = () => ({ stands: `waits for the new checks on ${url}${sayUpdated(run, pull)}` });
  const before = updatedOf(run);
  if (!behind && before?.became === commit) return {};
  if (before?.commit === commit) {
    if (before.why !== undefined) return { why: before.why };
    if (Date.now() - savedAt(card.folder).getTime() < CHECKS_START) return waits();
    const why = `its branch got no new commit in the ${CHECKS_START / MINUTE} minutes after the watch asked GitHub to update it with ${base}`;
    changeRun(card, run, () => (before.why = why));
    return { why };
  }

  const halted = async () => stop !== undefined && (await isStopped(stop)); // That ends a gh too, and the next watch sees to the card.
  if (!behind) {
    try {
      if (!(await isBehind(card, pull))) return {};
    } catch (error) {
      return (await halted()) ? { stands: `its pull request ${FAILED_CHECK}, ${url}` } : { why: wrongWith(error) };
    }
  }
  const free = takeRun(card, run);
  if (typeof free === "string") return { stands: free };
  try {
    const update: Updated = { commit, failed, after: run.handoffs.length, ...(behind ? { behind: true as const } : {}) };
    run.updated = update;
    saveRun(run);
    try {
      await updateBranch(card, pull);
    } catch (error) {
      if (await halted()) return waits(); // GitHub may have done it all the same.
      update.why = wrongWith(error);
      saveRun(run);
      return { why: update.why };
    }
    const since = behind ? sinceBehind(base) : `since a check failed on it: ${failed.join(", ")}`;
    noteDid(watch.repo, { name: issueOf(run), text: `Updated ${numberOf(pull)} with ${base}, ${since}`, pull: numberOf(pull) });
    return waits();
  } finally {
    free();
  }
}

/** The last update of the pull request's branch, unless a fix that the card waited for has merged since. Nothing is updated during that wait, so the number of hand-offs tells. */
function updatedOf(run: Run): Updated | undefined {
  return run.updated !== undefined && run.updated.after > fixedAt(run) ? run.updated : undefined;
}

/** Notes which commit came of the last update of the pull request's branch, once GitHub shows it. */
function noteUpdated(card: Worktree, run: Run, { commit }: Pull): void {
  const { updated } = run;
  if (updated === undefined || updated.commit === commit || updated.became !== undefined || updated.why !== undefined || updated.after !== run.handoffs.length) return;
  changeRun(card, run, () => (updated.became = commit));
}

/** What to add to how a card stands while its pull request waits for an update by the watch, or for the checks on what came of it, or an empty text. */
function sayUpdated(run: Run, { base, commit, checks }: Pull): string {
  const updated = updatedOf(run);
  if (updated === undefined || updated.why !== undefined || (commit !== updated.commit && commit !== updated.became)) return "";
  // Checks that passed on the commit that was updated are why it was, when it was behind.
  if (checks === "passed" && (commit !== updated.commit || updated.behind !== true)) return "";
  return ` (the watch updated its branch with ${base}, ${updated.behind === true ? sinceBehind(base) : `since a check failed: ${updated.failed.join(", ")}`})`;
}

/** Why the watch updated a branch that GitHub held back only for being behind `base`. */
function sinceBehind(base: string): string {
  return `since GitHub merges nothing into ${base} that is behind it`;
}

/** What is wrong with an open pull request that its card's agent may put right. A conflict comes first, since GitHub runs no new checks until it is settled. */
function problemOf({ url, base, commit, conflicts, checks, failed }: Pull): Note | null {
  const at = `its newest commit, ${commit}`;
  if (conflicts) {
    return { problem: `conflicts with ${base}`, commit, text: `The pull request ${url} conflicts with ${base}, at ${at}.` };
  }
  if (checks === "failed") {
    return { problem: FAILED_CHECK, commit, text: `A check failed on the pull request ${url}, at ${at}: ${failed.join(", ")}.` };
  }
  return null;
}

/** How a card stands that the human stopped after this pass had seen that it wasn't. The next pass lists it as stopped. */
const JUST_STOPPED = "you have just stopped it";

/** Keeps the run that this pass has seen to this process, until the function it gives back is called, or gives back how the card stands when that can't be. `heldBy` is whose hold the card is to have, where null is none. */
function takeRun(card: Worktree, seen: Run, heldBy: StoppedBy | null = null): (() => void) | string {
  const free = lockRun(card.folder);
  if (free === null) return running(card);
  const by = holdOf(card.folder).by();
  if (by !== null && by !== heldBy) {
    free();
    return JUST_STOPPED; // Looked at under the lock, since hive stop looks for that once the hold is on.
  }
  if (by !== heldBy || !isDeepStrictEqual(readRun(card.folder), seen)) {
    free();
    return "has just moved on"; // Another hive ran it meanwhile. The next pass sees where it is now.
  }
  return free;
}

/** Runs the card on, from its last step with the note of `back` for it when there is a new one, which is on that pull request. `also` is what to add to why. Gives back how the card stands then, and doesn't wait for it. */
function sendBack(watch: Watch, card: Worktree, run: Run, stop?: AbortSignal, back?: { note: Note; pull: Pull; also: string }): string {
  const free = takeRun(card, run);
  if (typeof free === "string") return free;
  if (back !== undefined) {
    const last = run.handoffs.at(-1)!;
    last.note = back.note;
    saveRun(run);
    noteDid(watch.repo, { name: issueOf(run), text: `Sent back to ${last.step}, since ${whyBack(back.pull)}${back.also}`, pull: numberOf(back.pull) });
  }
  carryOn(watch, run, free, stop);
  return `${running(card)}${back?.also ?? ""}`;
}

/**
 * The first reply by the owner of hive's key in the thread of the question that
 * the card waits at, or null. It goes by what the thread holds, so a reply that
 * came while no watch ran counts too. When the thread can't be read, it says why
 * once, until that changes, and the next pass asks again. Nothing is said when
 * the watch was stopped meanwhile, which may be all that was wrong.
 */
async function readReply(watch: Watch, run: Run, stop?: AbortSignal): Promise<string | null> {
  try {
    const reply = await replyToQuestion(run);
    watch.repliesSaid.delete(run.folder);
    return reply;
  } catch (error) {
    if (stop !== undefined && (await isStopped(stop))) return null;
    const name = issueOf(run);
    const why = wrongWith(error);
    const line = `hive couldn't read the replies to the question on ${name}, so it waits for your answer in Herdr or with hive answer, and tries again on the next pass:\n${why}`;
    if (watch.repliesSaid.get(run.folder) === line) return null;
    watch.repliesSaid.set(run.folder, line);
    watch.on.chained?.(line);
    noteDid(watch.repo, { name, text: `Its replies in Linear couldn't be read: ${firstLine(why)}` });
    return null;
  }
}

/**
 * Answers the question that the card waits at with `reply`, as hive answer
 * does: it records the answer, resolves the question's thread and moves the
 * issue back to In Progress, and runs the step again in the card's own hive.
 * Gives back how the card stands then, and doesn't wait for it.
 */
async function answerFrom(watch: Watch, card: Worktree, run: Run, reply: string, stop?: AbortSignal): Promise<string> {
  const free = takeRun(card, run);
  if (typeof free === "string") return free;
  let lines: string[];
  try {
    answerGate(readFactory(run.factory), run, reply);
    lines = await settleQuestion(run);
    saveRun(run);
  } catch (error) {
    free();
    throw error;
  }
  noteDid(watch.repo, { name: issueOf(run), text: "Answered in Linear" });
  for (const line of lines) watch.on.chained?.(line);
  carryOn(watch, run, free, stop);
  return running(card);
}

/**
 * Whether a card that Linear stopped is to go on, since the owner of hive's key
 * has moved its issue to Todo. When someone else did, or it can't be told who,
 * it says so once, until that changes, and the next pass asks again. Nothing is
 * said when the watch was stopped meanwhile, which may be all that was wrong.
 */
async function mayGoOn(watch: Watch, run: Run, statuses: () => Promise<Statuses>, stop?: AbortSignal): Promise<boolean> {
  const source = sourceOf(run.card);
  if (source === null || (await statuses()).get(source.link) !== "unstarted" || watch.ending || stop?.aborted) return false;
  const { name, link } = source;
  let text: string;
  let line: string;
  try {
    const mover = await whoMovedToTodo(link);
    if (watch.ending || stop?.aborted || mover === null) return false;
    if (mover === "owner") {
      watch.movesSaid.delete(run.folder);
      return true;
    }
    const why = mover === "other" ? "someone other than the owner of hive's Linear key moved its issue to Todo" : "Linear doesn't say who moved its issue to Todo";
    text = `Stays stopped, since ${why}`;
    line = `${name} stays stopped, since ${why}. Go on with it with hive resume in its worktree, or in Herdr: ${link}`;
  } catch (error) {
    if (stop !== undefined && (await isStopped(stop))) return false;
    const why = wrongWith(error);
    text = `Who moved its issue to Todo couldn't be read, so it stays stopped: ${firstLine(why)}`;
    line = `hive couldn't read who moved ${name} to Todo, so it stays stopped, and hive tries again on the next pass:\n${why}`;
  }
  if (watch.movesSaid.get(run.folder) === line) return false;
  watch.movesSaid.set(run.folder, line);
  watch.on.chained?.(line);
  noteDid(watch.repo, { name, text });
  return false;
}

/**
 * Goes on with a card that Linear stopped from where that was, as hive resume
 * does, and moves its issue to In Progress. Gives back how the card stands then,
 * and doesn't wait for it, or null when it has no step to run and nothing to
 * break down, so that it only isn't held any more.
 */
async function goOnFromTodo(watch: Watch, card: Worktree, run: Run, stop?: AbortSignal): Promise<string | null> {
  const free = takeRun(card, run, "Linear");
  if (typeof free === "string") return free;
  let runs: boolean;
  try {
    const { next, gate, slices } = position(readFactory(run.factory), run);
    runs = gate === undefined && (next !== END || slices !== undefined);
    if (runs) {
      run.byWatch = true; // So that the next watch carries it on when this one is stopped.
      resumeRun(run);
      saveRun(run); // A run with no hand-offs has none to mark, and isn't saved by that.
    }
    holdOf(card.folder).lift(); // Only now, so that the next watch does all of this when hive is killed before it.
    noteDid(watch.repo, { name: issueOf(run), text: "Goes on, since its issue was moved to Todo" });
    const line = await beginAgain(run.card);
    if (line !== null) watch.on.chained?.(line);
  } catch (error) {
    free();
    throw error;
  }
  if (!runs) {
    free();
    return null;
  }
  carryOn(watch, run, free, stop);
  return running(card);
}

/** A card's hold, which has to be asked for while its worktree is there. */
type Hold = ReturnType<typeof holdOf>;

/** Has `go` done as work on the card in `folder`, and doesn't wait for it. `after` comes once it has ended, however it did. */
function workOn(watch: Watch, folder: string, hold: Hold, go: () => Promise<void>, after = () => {}): void {
  const work = go()
    .catch((error: unknown) => {
      if (!hold.isOn()) watch.stuck.set(folder, wrongWith(error)); // One that the human stopped isn't stuck once they go on with it.
    })
    .finally(() => {
      watch.working.delete(folder); // First, since keepWatch waits until none is left, also when the lock can't be let go of.
      watch.apart.delete(folder);
      after();
    });
  watch.working.set(folder, work);
}

/**
 * Runs the card on as one that this watch works on, in a hive of its own, and
 * doesn't wait for it. `first` comes before its steps, and says whether they are
 * to run. `free` lets go of the run, and is called unless that hive has been
 * handed it. A card that is at its breakdown has no steps left, so the watch
 * makes its sub-issues itself.
 */
function carryOn(watch: Watch, run: Run, free: () => void, stop?: AbortSignal, first = async () => true): void {
  const { folder } = run;
  const hold = holdOf(folder); // Asked for now, since git can't say once the card's worktree has gone.
  watch.stuck.delete(folder);
  let isHanded = false;
  const go = async () => {
    if (!(await first()) || stop?.aborted || watch.ending || hold.isOn()) return;
    if (isSliced(run)) return makeSubIssues(watch, run, hold, stop);
    const carried = carriedIn(folder);
    const hive = await startCarrying(folder);
    try {
      carried.begin({ pid: hive.pid, told: run.handoffs.length });
      handRun(folder, hive.pid);
    } catch (error) {
      hive.drop();
      carried.drop();
      throw error;
    }
    isHanded = true;
    await follow(watch, folder, hold, carried, hive.pid, stop, hive.ended);
  };
  workOn(watch, folder, hold, go, () => {
    if (!isHanded) free();
  });
}

/** Goes on with the card in `folder` when a watch before this one has started a hive for it. While that still runs, this watch follows it. Otherwise it only tells what that one did which nobody has told of. */
function pickUp(watch: Watch, folder: string, stop?: AbortSignal): void {
  const carried = carriedIn(folder);
  const note = carried.note();
  if (note === null) return;
  if (mayBeGoing(carried, note.pid)) {
    const hold = holdOf(folder);
    workOn(watch, folder, hold, () => follow(watch, folder, hold, carried, note.pid, stop));
  } else {
    tellHandoffs(watch, carried);
    carried.drop();
  }
}

/** Whether the hive `pid` still has the card, which it is taken to when ps can't say, so that it is asked again. */
function mayBeGoing(carried: ReturnType<typeof carriedIn>, pid: number): boolean {
  try {
    return carried.isGoing(pid);
  } catch {
    return true;
  }
}

const SECOND = 1000;

/**
 * Follows the card's own hive, whose process is `pid`, until it has ended, and
 * tells each hand-off. Once `stop` has come, it interrupts that hive. A card that
 * ended in a breakdown is broken down, unless `stop` or the human's own stop has
 * come by then, or this watch is about to end. `ended` aborts when the hive ends,
 * if this process is the one that started it.
 */
async function follow(watch: Watch, folder: string, hold: Hold, carried: ReturnType<typeof carriedIn>, pid: number, stop?: AbortSignal, ended?: AbortSignal): Promise<void> {
  watch.apart.add(folder);
  const wake = AbortSignal.any([stop, ended].filter((signal) => signal !== undefined));
  let isInterrupted = false;
  let isTold = false;
  for (;;) {
    const going = mayBeGoing(carried, pid); // Asked first, since a hive saves its run before it lets go of it.
    try {
      tellHandoffs(watch, carried, going);
      isTold = true;
    } catch {
      isTold = false; // Such as a factory that can't be read. How the card stands says why.
    }
    if (!going) break;
    if (stop?.aborted && !isInterrupted) {
      isInterrupted = true;
      try {
        process.kill(-pid, "SIGINT"); // The group that it was started with, which has its agent too, also when only that is left.
      } catch {} // They ended by themselves just now.
    }
    await (wake.aborted ? setTimeout(100) : setTimeout(SECOND, undefined, { signal: wake }).catch(() => {}));
  }
  // With its note kept, the next look tries to tell the rest. With none, another hive has gone on with the card.
  if (!isTold || carried.note()?.pid !== pid) return;
  carried.drop();
  const why = carried.ending();
  if ((stop !== undefined && (await isStopped(stop))) || watch.ending || hold.isOn()) return;
  if (why !== "") return void watch.stuck.set(folder, why ?? "its hive ended without saying why, such as when it is killed");

  const free = lockRun(folder);
  if (free === null) return;
  try {
    const run = readRun(folder)!;
    if (!isSliced(run)) return;
    watch.apart.delete(folder); // The watch is at work on it itself from here.
    await makeSubIssues(watch, run, hold, stop);
  } finally {
    free();
  }
}

/** Tells each hand-off of the card that no watch has told of yet. While the card's hive may still be `going`, that leaves out a last one whose cards it hasn't put in issues yet, or started the cards of, so that it is told of with their links and what came of the starts. */
function tellHandoffs(watch: Watch, carried: ReturnType<typeof carriedIn>, going = false): void {
  const [note, run] = [carried.note(), carried.run()];
  if (note === null || run === null) return;
  const unput = going && (run.handoffs.at(-1)?.cards ?? []).some((card) => !isSeenTo(card));
  const upTo = run.handoffs.length - (unput ? 1 : 0);
  if (upTo <= note.told) return;
  const factory = readFactory(run.factory);
  for (let told = note.told + 1; told <= upTo; told++) {
    const handoffs = run.handoffs.slice(0, told);
    const text = howEnded(factory, { ...run, handoffs });
    carried.tell({ ...note, told }); // First, so that nothing is told twice.
    watch.on.handoff?.(nameOf(run), handoffs.at(-1)!);
    noteDid(watch.repo, { name: issueOf(run), text });
  }
}

/** Whether the card has been through its steps, and is to be broken down. */
function isSliced(run: Run): boolean {
  const { gate, slices } = position(readFactory(run.factory), run);
  return gate === undefined && slices !== undefined;
}

/**
 * Breaks the run's card down into the slices its last step gave, and starts
 * each that nothing blocks, in the same factory. Then removes the card's
 * worktree, since the card itself is never built. That goes last, and each
 * slice keeps that its start was tried, so that the next watch does the rest
 * when this one is stopped meanwhile. Nor does it go on once the human's own
 * stop, `hold`, is on. What goes wrong with the breakdown is told of, unless the
 * watch was stopped, which may be why.
 */
async function makeSubIssues(watch: Watch, run: Run, hold: Hold, stop?: AbortSignal): Promise<void> {
  const name = issueOf(run);
  const { slices } = run.handoffs.at(-1)! as { slices: Slice[] };
  let made: Awaited<ReturnType<typeof makeSlices>>;
  try {
    made = await makeSlices(run);
  } catch (error) {
    const what = isFinished(slices) ? "Its sub-issues couldn't be read, so no more of them were started" : "Couldn't be broken down";
    if (stop === undefined || !(await isStopped(stop))) noteDid(watch.repo, { name, text: `${what}: ${firstLine(wrongWith(error))}` });
    throw error;
  }
  if (made !== null) {
    const cause = { since: `${name} was broken down`, after: `after ${name} was broken down`, free: "nothing blocks it" };
    const halted = async () => (stop !== undefined && (await isStopped(stop))) || hold.isOn();
    if (!(await startFree(run, made, (issue) => startIssue(watch, run.factory, issue, cause, halted, stop)))) return;
  }
  const { stands, yours } = howStand(run, made);
  const kept = dropWorktree(run.folder);
  if (kept !== null) watch.stuck.set(run.folder, kept);
  const { length } = slices;
  const text = `Broken down into ${length} sub-issue${length === 1 ? "" : "s"}${kept === null ? ". Its worktree and branch are gone." : `, but its worktree is still there, since ${firstLine(kept)}`}`;
  noteDid(watch.repo, { name, text });
  watch.on.sliced?.(run, stands, kept, yours);
}

/** What an open pull request that problemOf finds something wrong with is sent back for, in a few words. */
function whyBack(pull: Pull): string {
  return pull.conflicts ? `${numberOf(pull)} conflicts with ${pull.base}` : `a check failed on ${numberOf(pull)}: ${pull.failed.join(", ")}`;
}

/** How the run's last step ended, and where the card goes from there. */
function howEnded(factory: Factory, run: Run): string {
  const { step, text, next: to, needsHuman } = run.handoffs.at(-1)!;
  const waits = waitsFor(run);
  if (waits !== null) return `${step} waits for ${waits.map(({ name }) => name).join(" and ")}`;
  if (needsHuman) return `${step} asks you`;
  if (to === null) return `${step} failed: ${firstLine(text)}`;
  const { next, gate, slices } = position(factory, run);
  const then = gate !== undefined ? ", and waits for your answer" : slices !== undefined ? ", and breaks the card down" : next === END ? "" : `, on to ${next}`;
  return `${step} is done${then}`;
}

/**
 * Closes the issue of a card that has merged, and each one above it that has no
 * other open part, starts those that any of them blocked, and removes the card's
 * worktree and its branch, or gives back why those are kept, with what became of
 * the issue. The worktree goes last, since a card whose worktree is gone isn't
 * looked at again.
 */
async function clearAway(watch: Watch, card: Worktree, pull: Pull, stop?: AbortSignal): Promise<string | null> {
  const free = lockRun(card.folder);
  if (free === null) return "a hive is at work in it";
  try {
    const run = readRun(card.folder)!;
    const closed = run.closing === undefined ? await closeIssue(run.card) : null;
    // Before anything is started, since an issue that several of them blocked is free only then. Also, the card is kept when the watch is stopped here, and the next one would see to all of that again.
    const above: Above | "stopped" = closed === null ? { parents: [] } : await seeToParents(watch, closed, stop);
    if (above === "stopped") return "the watch was stopped";
    const { parents, failed } = above;
    if (closed !== null && !(await startNext(watch, run, closed, parents, stop))) return "the watch was stopped";
    const closing = run.closing ?? closed?.closing ?? null;
    // Only now, since a card that was kept until here has what is above it tried again by the next look.
    if (failed !== undefined) tellParent(watch, failed.closing, failed.part);
    const kept = removeWorktree(card, pull.commit);
    if (kept === null) {
      const told = run.closing?.closed === null; // By how the card stood until now.
      watch.on.merged?.(nameOf(card), pull, told ? null : closing);
      noteDid(watch.repo, { name: issueOf(run), text: `Merged, ${numberOf(pull)}. Its worktree and branch are gone.`, pull: numberOf(pull) });
      return null;
    }
    if (closing === null) return kept;
    if (run.closing === undefined) saveRun({ ...run, closing });
    if (closing.closed === null) return `${kept}. ${leftOpen(closing)}`;
    return closing.closed === "now" ? `${kept}. ${closing.name} is closed` : kept;
  } finally {
    free();
  }
}

/** An issue that a merge closed, by its name, and what the watch's lines say became of it, after `since` and after `after`. */
interface Part {
  name: string;
  since: string;
  after: string;
}

/** The issue of a merged card, and one above that, as a Part. */
const asMerged = ({ closing: { name } }: Closed): Part => ({ name, since: "has merged", after: "merged" });
const asParent = ({ closing: { name } }: Closed): Part => ({ name, since: "is closed", after: "was closed" });

/** What became of the issues above a merged card's: those that are closed, the lowest first, without any that this pass had found closed already, and the one that couldn't be read or closed, with the part of it that was closed. */
interface Above {
  parents: Closed[];
  failed?: { closing: Closing; part: Part };
}

/**
 * Does what closeParents says once that is done for each card that came before,
 * and only then lets the next one go.
 */
function seeToParents(watch: Watch, issue: Closed, stop?: AbortSignal): Promise<Above | "stopped"> {
  const seen = watch.parents.then(() => closeParents(watch, issue, stop));
  watch.parents = seen.catch(() => {}); // What goes wrong is for this card alone.
  return seen;
}

/**
 * Closes the parent of a merged card's issue when no other part of it is open,
 * then that one's own parent, and so on upwards, until one has to stay open or
 * can't be read or closed. Says at once that one was closed, since the next look
 * finds it closed, and goes on past one that is closed already, which a watch
 * that was stopped partway may have left. The rest is for the caller: to start
 * what they blocked, and to say which couldn't be closed. When the watch was
 * stopped meanwhile, that may be all that was wrong, so the next one does this
 * again.
 */
async function closeParents(watch: Watch, issue: Closed, stop?: AbortSignal): Promise<Above | "stopped"> {
  const parents: Closed[] = [];
  for (let below = issue; below.closeParent !== undefined; ) {
    const part = below === issue ? asMerged(below) : asParent(below);
    const parent = await below.closeParent();
    if (parent?.closing.closed === "now") tellParent(watch, parent.closing, part);
    else if (stop !== undefined && (await isStopped(stop))) return "stopped";
    if (parent === null) break;
    if (parent.closing.closed === null) return { parents, failed: { closing: parent.closing, part } };
    if (parent.closing.closed === "now" || isNewlyFound(watch, parent.closing)) parents.push(parent);
    below = parent;
  }
  return { parents };
}

/** Whether this pass hadn't found the parent closed yet, which it has from now on. */
function isNewlyFound({ foundParents }: Watch, { link }: Closing): boolean {
  if ((foundParents.get(link) ?? null) !== null) return false;
  foundParents.set(link, "before");
  return true;
}

/** Says that the issue that `part` is a part of was closed, or that it couldn't be, unless this pass has said that, or found it closed, already. One that couldn't be closed for one part, and then was for another, is said again. */
function tellParent(watch: Watch, { name, link, closed, why = "" }: Closing, part: Part): void {
  if (closed === null && watch.foundParents.has(link)) return;
  watch.foundParents.set(link, closed);
  const [line, text] =
    closed === null
      ? [
          `hive couldn't read or close ${name}, which ${part.name} is a part of. Close it yourself once all its sub-issues are closed: ${link}\n${why}\nhive started nothing that ${name} blocks. Once it is closed, start that with hive run.`,
          `Couldn't be read or closed after ${part.name}, a part of it, ${part.after}, so nothing that it blocks was started: ${firstLine(why)}`,
        ]
      : [`${name} is closed, since its last open sub-issue, ${part.name}, ${part.since}: ${link}`, `Closed, since its last open sub-issue, ${part.name}, ${part.since}`];
  watch.on.parent?.(line);
  noteDid(watch.repo, { name, text });
}

/** Says that an issue couldn't be closed, and why. */
export function leftOpen({ name, link, why }: Closing): string {
  return `hive couldn't close ${name}, so close it yourself: ${link}\n${why}\nhive started nothing that ${name} blocks. Once it is closed, start that with hive run.`;
}

/**
 * Starts each issue that the issue of `merged` blocked, or one of `parents`, the
 * ones above it that are closed too, and that nothing blocks any more, in the
 * same factory. Says what became of every one, once also when several blocked
 * it. One that its status parks, such as in the backlog, is left there: a move
 * to Todo starts it. One that someone other than the owner of hive's key put in
 * its status is left too, as startIssue says. One that can't be
 * started doesn't keep the others from it. Gives back
 * false when the watch was stopped meanwhile, so that the next watch does the
 * rest: it goes on from what has a card by then.
 */
async function startNext(watch: Watch, merged: Pick<Merged, "factory">, issue: Closed, parents: Closed[], stop?: AbortSignal): Promise<boolean> {
  const seen = new Set<string>();
  if (!(await startAfter(watch, merged, issue, asMerged(issue), seen, stop))) return false;
  for (const parent of parents) if (!(await startAfter(watch, merged, parent, asParent(parent), seen, stop))) return false;
  return true;
}

/** Does what startNext says for what one issue blocked, other than the issues whose ids are in `seen`, and puts the rest there. `part` is how its lines name that one. */
async function startAfter(watch: Watch, merged: Pick<Merged, "factory">, { closing, dependents }: Closed, part: Part, seen: Set<string>, stop?: AbortSignal): Promise<boolean> {
  const { name } = part;
  const cause = { since: `${name} ${part.since}`, after: `after ${name} ${part.after}`, free: "nothing blocks it any more" };
  const stopped = async () => stop !== undefined && (await isStopped(stop));

  if (await stopped()) return false; // It may be why the issue couldn't be closed.
  if (closing.closed === null) {
    noteDid(watch.repo, { name, text: "Couldn't be closed, so nothing that it blocks was started" }); // The terminal has it from leftOpen.
    return true;
  }
  let issues: Dependent[];
  try {
    issues = (await dependents?.()) ?? [];
  } catch (error) {
    if (await stopped()) return false;
    const why = wrongWith(error);
    tell(watch, name, `Couldn't read what it blocks, so nothing was started: ${firstLine(why)}`, `hive couldn't read what ${name} blocks, so it started none of that. Start it yourself with hive run: ${closing.link}\n${why}`);
    return true;
  }

  for (const issue of issues) {
    if (seen.has(issue.id)) continue;
    seen.add(issue.id);
    if (issue.elsewhere !== null) leaveIssue(watch, issue, cause, `it is in another ${issue.elsewhere}`);
    else if ((await startIssue(watch, merged.factory, issue, cause, stopped, stop)) === "halted") return false;
  }
  return true;
}

/** What has an issue started, or left alone, as the watch's lines say it: `since` and `free` come after "has started, since", and `after` after "didn't start" and "couldn't start". */
interface Cause {
  since: string;
  after: string;
  free: string;
  /** Whether every pass finds the issue again. Why it is left alone is then said only when that has changed since the last time, and not at all when something else started it first, such as a routine that made it. */
  once?: true;
}

/**
 * Whether the cancelled issue called `name` still blocks what waits for it,
 * since the repo has a card of it that was stopped from Linear, or that no pass
 * has stopped yet. One that the human stopped doesn't count. Nor does one that
 * has merged, whose worktree is still there while what it blocked is started.
 * One that can't be read does, for as long as its worktree is there.
 */
function stillBlocks({ repo }: Watch, name: string): boolean {
  return cardsFrom(repo, name).some((folder) => {
    try {
      return holdOf(folder).by() !== "you" && readSeen(folder)?.pull !== "merged";
    } catch {
      return isWorktree(folder);
    }
  });
}

/**
 * Starts the card of an issue that nothing should block any more, in the
 * factory in the folder `factory`, and doesn't wait for it. Says what became of
 * it, also when it can't be started. Gives back whether it has a card then, or
 * "halted" when `halted` said that the watch is to start none now, which may
 * also be why something went wrong. Nothing is said or done then. One whose
 * status `parked` names is left alone once it is read in full, so that one that
 * is still blocked, say, gives that reason. Any other starts only when the owner
 * of hive's key put it in its status, by a move or by making it there. Why one
 * isn't started for that is said once, whatever led to it, and one that someone
 * else put there is noted, by when it was last changed, `updatedAt`, so that
 * startTodo doesn't read it again until it changes.
 */
async function startIssue(watch: Watch, factory: string, issue: IssueName & { parked?: string | null; updatedAt?: string }, cause: Cause, halted: () => Promise<boolean>, stop?: AbortSignal): Promise<"started" | "left" | "halted"> {
  const { since, after, free, once } = cause;
  try {
    const card = await readCard(issue.link, ({ name }) => stillBlocks(watch, name));
    let put: Awaited<ReturnType<typeof whoPutThere>> = "unchecked";
    // Linear is asked only once what needs no request leaves the issue to start.
    if ((issue.parked ?? null) === null && !hasCard(watch.repo, issue.name)) {
      try {
        put = await whoPutThere(issue.link);
      } catch (error) {
        if (await halted()) return "halted";
        const why = wrongWith(error);
        const text = `Who moved it to its status or made it there couldn't be read, so it wasn't started: ${firstLine(why)}`;
        // Only Todo finds an issue again on the next pass. What else leads to one tries once.
        const then = once ? ", and tries again on the next pass:" : `. Once you have checked who did, start it with hive run: ${issue.link}`;
        tell(watch, issue.name, text, `hive couldn't read who moved ${issue.name} to its status or made it there, so it didn't start it${then}\n${why}`, true);
        return "left";
      }
    }
    if (await halted()) return "halted";
    // Nothing may be waited for from here until the card has its run. Another card that merged may have blocked the issue too, and start it meanwhile.
    if (hasCard(watch.repo, issue.name)) {
      if (!once) leaveIssue(watch, issue, cause, "it has a card already");
      return "started";
    }
    if ((issue.parked ?? null) !== null) {
      leaveIssue(watch, issue, cause, `it is in ${issue.parked}: ${free}, and a move to Todo starts it`);
      return "left";
    }
    if (put === null) return "left"; // It has left its status meanwhile, and what it went to says what becomes of it.
    if (put !== "unchecked" && put.by !== "owner") {
      notOwners(watch, issue, put);
      return "left";
    }
    const started = startCard(watch.repo, factory, card, true);
    const { folder } = started.run;
    watch.todoSaid.delete(issue.name);
    watch.othersPut.delete(issue.name);
    tell(watch, issue.name, `Started, since ${since}`, `${issue.name} has started, since ${since} and ${free}. It runs in ${folder}, on the branch ${started.branch}, through ${whoseFactory(started.run.factory)}.`);
    carryOn(watch, started.run, started.free, stop, async () => {
      if (card.begin !== undefined) watch.on.chained?.(await card.begin());
      return stop === undefined || !(await isStopped(stop));
    });
    return "started";
  } catch (error) {
    if (await halted()) return "halted";
    if (error instanceof NotACard) {
      leaveIssue(watch, issue, cause, error.reason);
      return "left";
    }
    if (once && isStartedElsewhere(error, watch.repo, issue.name)) return "left";
    const why = wrongWith(error);
    tell(watch, issue.name, `Couldn't be started ${after}: ${firstLine(why)}`, `hive couldn't start ${issue.name} ${after}: ${issue.link}\n${why}`, once);
    return "left";
  }
}

/**
 * Says once that an issue isn't started, since someone other than the owner of
 * hive's key put it in its status, or Linear doesn't say who did, and how to
 * start it. The line is the same whatever led to the issue, so that a merge and
 * Todo don't both say it. One that someone else put there is noted, as
 * startIssue says.
 */
function notOwners(watch: Watch, { name, link, updatedAt }: IssueName & { updatedAt?: string }, { by, status }: PutThere): void {
  const who = by === "other" ? "someone other than the owner of hive's Linear key moved it" : "Linear doesn't say who moved it";
  const why = `${who} to ${status} or made it there`;
  tell(watch, name, `Not started, since ${why}`, `hive didn't start ${name}, since ${why}. Only that owner starts it: move it to Todo with that account, or start it with hive run: ${link}`, true);
  if (by === "other" && updatedAt !== undefined) watch.othersPut.set(name, updatedAt);
}

/** Says why the watch doesn't start an issue. */
function leaveIssue(watch: Watch, { name, link }: IssueName, { after, once }: Cause, reason: string): void {
  tell(watch, name, `Not started ${after}, since ${reason}`, `hive didn't start ${name} ${after}, since ${reason}: ${link}`, once);
}

/** Says what became of the issue called `name`: `line` in the terminal, and `did` in Herdr's Watch tab. With `once`, it says nothing when that is what it said last of `name`. */
function tell(watch: Watch, name: string, did: string, line: string, once?: true): void {
  if (once) {
    if (watch.todoSaid.get(name) === line) return;
    watch.todoSaid.set(name, line);
  }
  watch.on.chained?.(line);
  noteDid(watch.repo, { name, text: did });
}

/** What an issue that the watch starts from Todo is started by, as its lines say it. */
const FROM_TODO: Cause = { since: "it is in Todo", after: "from Todo", free: "nothing blocks it", once: true };

/**
 * Starts each issue that is in Todo in the place that the repo's hive.yaml names
 * in `issues`, when its tracker has a Todo, and nothing blocks it, its parent,
 * or a card in the repo. A cancelled blocker blocks as stillBlocks says. Of those,
 * it starts only the ones with the label of the repo's space, as spaceLabel gives
 * it. It says nothing of one with another space's label, and says once why it
 * doesn't start one with no Space label at all. Of those it starts only one that
 * the owner of hive's key put in Todo, as startIssue says. One that someone else
 * put there isn't read again until it changes. Each is
 * started in the factory that the repo's space names by then, and none is when
 * that can't be told. Before it reads the list, it has the tracker make the
 * space's label, and its group, where the team has neither, as makeLabel does,
 * and says once what it made. When that fails, it reads no list and starts none.
 * It goes by what a list of them says first, and says
 * nothing of one that it leaves alone by that, since every pass finds it again.
 * What it says of one that can't be started, of a factory that can't be told, of
 * a label that can't be made and of a list that can't be read, it says once,
 * until that changes. An issue may
 * have been made just now, by something that is starting it itself, such as a
 * routine: the one that comes first starts it, and the watch says nothing when
 * that is the other. It comes after the cards are looked at, so that what a
 * merge started has a card by then.
 */
async function startTodo(watch: Watch, asks: () => Asks, stop?: AbortSignal): Promise<void> {
  const halted = async () => watch.ending || (stop !== undefined && (await isStopped(stop)));
  if (watch.ending || stop?.aborted) return;
  const named = placeOf(watch, asks, "todo");
  if (named === null) return;
  const { place, tracker } = named;

  let factory: string;
  let label: string;
  try {
    factory = factoryOf(watch.repo);
    label = spaceLabel(watch.repo); // It can't throw once factoryOf hasn't, since both go by spaceOf.
  } catch (error) {
    if (await halted()) return;
    const why = wrongWith(error);
    tell(watch, place, `None of its issues in Todo is started: ${firstLine(why)}`, `hive starts none of the issues in Todo of the team ${place}:\n${why}`, true);
    return;
  }
  if (tracker.makeLabel !== undefined) {
    let made: "there" | "made" | "made-group";
    try {
      made = await tracker.makeLabel(place, label);
    } catch (error) {
      if (await halted()) return;
      const why = wrongWith(error);
      tell(watch, place, `None of its issues in Todo is started, since the label ${label} couldn't be made: ${firstLine(why)}`, `hive starts none of the issues in Todo of the team ${place}, since it couldn't make the label ${label} there:\n${why}`, true);
      return;
    }
    // Once it is made, the next pass finds it there, so this is said once.
    const group = label.slice(0, label.indexOf("/"));
    if (made === "made") tell(watch, place, `Made the label ${label}`, `hive made the label ${label} in the team ${place}, since an issue in Todo needs it to start.`);
    if (made === "made-group") tell(watch, place, `Made the label ${label} and its group ${group}`, `hive made the label ${label} in the team ${place}, and its group ${group}, since an issue in Todo needs it to start.`);
  }
  let todo: Todo[];
  try {
    todo = await tracker.todo!(place);
  } catch (error) {
    if (await halted()) return;
    const why = wrongWith(error);
    tell(watch, place, `Its issues in Todo couldn't be read, so none was started: ${firstLine(why)}`, `hive couldn't read the issues in Todo of the team ${place}, so it started none of them:\n${why}`, true);
    return;
  }
  // Only now, so that what was said of each issue in Todo holds until its team can be read again.
  for (const name of watch.todoSaid.keys()) if (!todo.some((issue) => issue.name === name)) watch.todoSaid.delete(name);
  for (const [name, updatedAt] of watch.othersPut) if (!todo.some((issue) => issue.name === name && issue.updatedAt === updatedAt)) watch.othersPut.delete(name);
  const isBlocked = ({ blocked, canceled }: Pick<Todo, "blocked" | "canceled">) => blocked || canceled.some((name) => stillBlocks(watch, name));
  const free = todo.filter(
    (issue) =>
      !issue.subIssues &&
      !isBlocked(issue) &&
      !hasCard(watch.repo, issue.name) &&
      (issue.parent === null || (!isBlocked(issue.parent) && !hasCard(watch.repo, issue.parent.name))) &&
      !watch.othersPut.has(issue.name), // Someone else put it there, and it hasn't changed since.
  );
  for (const issue of free) {
    if (!issue.labels.includes(label)) {
      // One with the label of another space is that space's, as its own watch starts it, so this says nothing of it.
      if (!issue.labels.some((one) => one.startsWith("Space/"))) leaveIssue(watch, issue, FROM_TODO, `it has no Space label: give it ${label} to start it`);
      continue;
    }
    if ((await startIssue(watch, factory, issue, FROM_TODO, halted, stop)) === "halted") return;
  }
}

/** The place that the repo's hive.yaml on origin's default branch names in `issues`, with its tracker, when that can do `can`. Otherwise, or when that can't be told, it is null. */
function placeOf({ repo }: Watch, asks: () => Asks, can: "todo" | "closedLongAgo"): { place: string; tracker: Tracker } | null {
  if (!hasOrigin(repo)) return null;
  const asked = asks();
  if (asked.why !== null) return null; // What a card's auto-merge and the update of the default branch say has it.
  const file = readAt(repo, asked.latest.commit, COMMANDS_FILE);
  const place = file === null ? null : parseHiveFile(file).issues;
  const tracker = place === null ? undefined : TRACKERS.find((one) => one[can] !== undefined && one.isPlace(place));
  return place === null || tracker === undefined ? null : { place, tracker };
}

/** How long after it tried to archive the closed issues the watch does so again. */
const ARCHIVE_EVERY = 60 * MINUTE;
/** How many issues in a row can't be archived before the watch leaves the rest to its next try, since each can take long to fail when the tracker can't be reached. */
const MOST_REFUSED = 3;

/**
 * Archives the issues that were closed more than a day ago in the place that the
 * repo's hive.yaml names in `issues`, when its tracker archives any, on the
 * first pass and then once an hour. One whose card has a worktree in the repo is
 * left for later, since the card may go on and change its issue. What goes
 * wrong is said once, until that changes or a try goes well, and doesn't keep
 * the other issues from it. Nothing is said when the watch was stopped
 * meanwhile, which may be all that was wrong. It never fails.
 */
async function archiveClosed(watch: Watch, asks: () => Asks, stop?: AbortSignal): Promise<void> {
  const isEnding = () => watch.ending || stop?.aborted === true;
  if (isEnding() || (watch.archiveTried !== null && Date.now() - watch.archiveTried < ARCHIVE_EVERY)) return;
  const named = placeOf(watch, asks, "closedLongAgo");
  if (named === null) return;
  const { place, tracker } = named;
  watch.archiveTried = Date.now();

  const halted = async () => watch.ending || (stop !== undefined && (await isStopped(stop)));
  const complain = (why: string, line: string, did: string) => {
    if (watch.archiveSaid === why) return;
    watch.archiveSaid = why;
    watch.on.chained?.(`hive couldn't ${line}, and tries again in an hour:\n${why}`);
    noteDid(watch.repo, { name: place, text: `${did}: ${firstLine(why)}` });
  };
  let closed: IssueName[];
  try {
    closed = await tracker.closedLongAgo!(place);
  } catch (error) {
    if (!(await halted())) complain(wrongWith(error), `read the closed issues of the team ${place}, so it archived none of them`, "Its closed issues couldn't be read, so none was archived");
    return;
  }

  let archived = 0;
  let refused = 0; // In a row.
  let wrong: string | null = null;
  for (const issue of closed) {
    if (isEnding() || refused === MOST_REFUSED) break;
    try {
      if (hasCard(watch.repo, issue.name)) continue;
      await tracker.archive!(issue);
      archived++;
      refused = 0;
    } catch (error) {
      if (await halted()) break;
      wrong ??= wrongWith(error);
      refused++;
    }
  }
  if (archived > 0) noteDid(watch.repo, { name: place, text: `Archived ${archived} issue${archived === 1 ? " that was" : "s that were"} closed for more than a day` });
  if (wrong !== null) complain(wrong, `archive every closed issue of the team ${place}`, "Not every closed issue could be archived");
  else if (!isEnding()) watch.archiveSaid = null;
}

/**
 * Brings down, with their volumes, the service stacks that hive brought up for
 * this repo's cards and that no card needs any more: those whose worktree is
 * gone, has no run, or has a run that no hive holds, as once it has ended, or
 * after a kill. A stack of a card that a hive runs is left alone, since a step
 * brings down itself what it doesn't need. Each that it brings down is noted by
 * its card. It runs only for a repo whose hive.yaml names services, since only
 * those have stacks. When Docker can't be asked, or a stack can't be brought
 * down, it says why once, until that changes, and tries again on the next pass.
 * It never fails.
 */
function sweepStacks(watch: Watch, asks: () => Asks, stop?: AbortSignal): void {
  if (watch.ending || stop?.aborted === true) return;
  const said = (why: string, did: string) => {
    if (watch.servicesSaid === why) return;
    watch.servicesSaid = why;
    noteDid(watch.repo, { name: path.basename(watch.repo), text: `${did}: ${firstLine(why)}` });
  };
  try {
    const read = asks();
    if (read.why !== null || Object.keys(readRepo(watch.repo, read.latest).services).length === 0) return;
    const stacks = hiveStacks(watch.repo);
    if (!Array.isArray(stacks)) return said(stacks.why, "Couldn't look for services that no card needs, since Docker couldn't be asked");
    let wrong: string | null = null;
    for (const stack of stacks) {
      if (path.dirname(stack.worktree) !== besides(watch.repo)) continue; // Another repo's card, which its own watch sees to.
      let run: Run | null = null;
      try {
        run = isWorktree(stack.worktree) ? readRun(stack.worktree) : null;
        if (run !== null && runnerOf(stack.worktree) !== null) continue;
      } catch (error) {
        wrong ??= wrongWith(error); // Such as ps that can't say whether its hive still goes. It is left until it can.
        continue;
      }
      const why = stackDown(watch.repo, stack);
      if (why !== null) {
        wrong ??= why;
        continue;
      }
      const card = run === null ? path.basename(stack.worktree) : issueOf(run);
      noteDid(watch.repo, { name: card, text: `Brought down its services, ${stack.project}, since ${run === null ? "its worktree or run is gone" : "no run of it goes on"}` });
    }
    if (wrong !== null) said(wrong, "Couldn't bring down every stack of services that no card needs");
    else watch.servicesSaid = null;
  } catch (error) {
    said(wrongWith(error), "Couldn't look for services that no card needs");
  }
}

function running({ folder }: Worktree | OffBranch): string {
  const run = readRun(folder)!;
  const { next, slices } = position(readFactory(run.factory), run);
  if (slices !== undefined) return "its sub-issues are being made";
  const note = sentFor(run);
  const tests = readTests(folder);
  const { doing, since } = tests ?? { doing: "running", since: savedAt(folder) };
  const progress = tests === null ? null : progressOf(folder);
  return `${next} is ${doing}, since ${since.toTimeString().slice(0, 5)}${note === undefined ? "" : `, as its pull request ${note.problem}`}${progress === null ? "" : `: ${progress}`}`;
}

function nameOf({ folder }: Worktree | OffBranch | Run): string {
  return path.basename(folder);
}

/** The name of the issue that the card came from, or the card's own when it came from none. */
function issueOf(run: Run): string {
  return headOf(run.card).id ?? nameOf(run);
}

/** What GitHub calls the pull request, such as #12, which its link ends in. */
function numberOf({ url }: Pull): string {
  return `#${url.split("/").at(-1)}`;
}

function firstLine(text: string): string {
  return text.split("\n")[0]!;
}
