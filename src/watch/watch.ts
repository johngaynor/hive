// Watches every card of a repo at once. On each pass it looks at every card, has
// each decision that the card needs made, and says how each card stands. Each
// kind of decision lives in a module of its own:
//
// - stands.ts reads how each card stands, has the rest seen to, and
//   saves what it saw for the Herdr panel, with the machines that can't run the
//   tests.
// - back.ts sends a card back for a conflict or a failed check, and
//   updates a branch that is behind.
// - automerge.ts turns GitHub's auto-merge on and off, keeps a pull
//   request that only a human may merge from it, and merges one itself where
//   no check is required.
// - close.ts closes the issue of what has merged, and the issues above
//   it, clears the merged card away, and archives the team's closed issues.
// - starts.ts starts what a merge frees, the issues in Todo, and a
//   breakdown's sub-issues.
// - carry.ts runs a card on in a hive of its own, follows it, and breaks
//   a card down.
// - linear.ts answers, stops and goes on with a card from Linear.
// - repo.ts keeps the default branch in the repo's main folder up to
//   date, and brings down the service stacks that no card needs.
// - common.ts holds what they share, and types.ts the types of a
//   watch and of how a card stands.
//
// The steps of a card run in a hive of the card's own, which the watch starts
// and follows. How far the watch got is kept with each card's run, so it can be
// stopped at any time, and the next one goes on from there. That is also how it
// goes on when a merge changes hive's own code: it ends, and starts again with
// the new code, since the old may not be able to read what has come in. The
// cards' own hives run on meanwhile, and the next watch follows them. Only when
// the human stops the watch does it stop them too. It also notes what it did in
// a file for the Services tile of hive-v3 in Herdr to list. Nothing here goes by that.

import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { HiveError } from "../error.ts";
import { HIVE, codeIn, hasChanged } from "../git/code.ts";
import { checkoutOf } from "../git/git.ts";
import { noteDid } from "../card/log.ts";
import { tryAgain } from "../card/run-factory.ts";
import type { Status, Watch } from "./types.ts";
import { readRequired } from "./automerge.ts";
import type { CheckRule } from "./automerge.ts";
import { pickUp } from "./carry.ts";
import { archiveClosed, startLeft } from "./close.ts";
import { MINUTE, isStopped, readAsks } from "./common.ts";
import type { Asks } from "./common.ts";
import { readStatuses } from "./linear.ts";
import type { Statuses } from "./linear.ts";
import { sweepStacks, update } from "./repo.ts";
import { look, machinesNow, noteMachines, tellPanel } from "./stands.ts";
import { startTodo } from "./starts.ts";
import { worktreesOf } from "../git/worktree.ts";

/** `hive` is the folder of the hive that runs the watch. */
export function newWatch(checkout: string, on: Watch["on"] = {}, hive = HIVE): Watch {
  const { repo } = worktreesOf(checkout);
  const code = isFrom(hive, repo) ? codeIn(hive) : null;
  return { repo, code, working: new Map(), apart: new Set(), stuck: new Map(), ending: false, parents: Promise.resolve(), foundParents: new Map(), todoSaid: new Map(), archiveTried: null, archiveSaid: null, repliesSaid: new Map(), statusesSaid: null, waitsSaid: new Map(), requiredSaid: null, uncheckedSaid: new Set(), stopsSaid: new Map(), movesSaid: new Map(), othersPut: new Map(), servicesSaid: null, login: null, reviewsSaid: new Set(), reviewReadSaid: new Map(), on };
}

/** Whether the hive in the folder `hive` runs from the main folder `repo`. Where hive refuses to run git in its own checkout, this says no: a watch of `repo` itself fails without it, before this or as it starts, and that of another repo is not to. */
function isFrom(hive: string, repo: string): boolean {
  try {
    return checkoutOf(hive) === repo;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return false;
  }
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
  tryAgain();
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
