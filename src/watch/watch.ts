// Watches every card of a repo at once. On each pass it looks at every card, has
// each decision that the card needs made, and says how each card stands. Each
// kind of decision lives in a module of its own:
//
// - watch-stands.ts reads how each card stands, has the rest seen to, and
//   saves what it saw for the Herdr panel, with the machines that can't run the
//   tests.
// - watch-back.ts sends a card back for a conflict or a failed check, and
//   updates a branch that is behind.
// - watch-automerge.ts turns GitHub's auto-merge on and off, keeps a pull
//   request that only a human may merge from it, and merges one itself where
//   no check is required.
// - watch-close.ts closes the issue of what has merged, and the issues above
//   it, clears the merged card away, and archives the team's closed issues.
// - watch-starts.ts starts what a merge frees, the issues in Todo, and a
//   breakdown's sub-issues.
// - watch-carry.ts runs a card on in a hive of its own, follows it, and breaks
//   a card down.
// - watch-linear.ts answers, stops and goes on with a card from Linear.
// - watch-repo.ts keeps the default branch in the repo's main folder up to
//   date, and brings down the service stacks that no card needs.
// - watch-common.ts holds what they share.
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
import type { Closing } from "../card/card.ts";
import { HIVE, codeIn, hasChanged } from "../git/code.ts";
import type { Code } from "../git/code.ts";
import { checkoutOf } from "../git/git.ts";
import type { Pull } from "../git/pulls.ts";
import { noteDid } from "../card/log.ts";
import type { Run } from "../card/run-types.ts";
import type { Handoff } from "../card/step.ts";
import { readRequired } from "./watch-automerge.ts";
import type { CheckRule } from "./watch-automerge.ts";
import { pickUp } from "./watch-carry.ts";
import { archiveClosed, startLeft } from "./watch-close.ts";
import { MINUTE, isStopped, readAsks } from "./watch-common.ts";
import type { Asks } from "./watch-common.ts";
import { readStatuses } from "./watch-linear.ts";
import type { Statuses } from "./watch-linear.ts";
import { sweepStacks, update } from "./watch-repo.ts";
import { look, machinesNow, noteMachines, tellPanel } from "./watch-stands.ts";
import { startTodo } from "./watch-starts.ts";
import { worktreesOf } from "../git/worktree.ts";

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
  /** The login of the account that gh is signed in as, once GitHub has said it, since only a review by that account sends a card back. */
  login: string | null;
  /** Each review that asks for changes by another account, by GitHub's id of it, once it is said that it sends nothing back, so that it isn't said again on every pass. */
  reviewsSaid: Set<string>;
  /** Why a review on the pull request of each card couldn't be read last, by its folder, so that it isn't said again on every pass. It goes once it can be. */
  reviewReadSaid: Map<string, string>;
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
  return { repo, code, working: new Map(), apart: new Set(), stuck: new Map(), ending: false, parents: Promise.resolve(), foundParents: new Map(), todoSaid: new Map(), archiveTried: null, archiveSaid: null, repliesSaid: new Map(), statusesSaid: null, waitsSaid: new Map(), requiredSaid: null, uncheckedSaid: new Set(), stopsSaid: new Map(), movesSaid: new Map(), othersPut: new Map(), servicesSaid: null, login: null, reviewsSaid: new Set(), reviewReadSaid: new Map(), on };
}

/** Whether the repo's main folder has moved to a commit with other code than the watch runs, whoever moved it. When git can't say, it hasn't: the next pass asks again. */
export function isOutOfDate({ code }: Watch): boolean {
  return code !== null && hasChanged(code);
}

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
