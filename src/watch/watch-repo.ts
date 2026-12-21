// What the watch keeps of the repo beside its cards. It keeps the default branch
// in the repo's main folder up to date, and brings down the service stacks that
// hive brought up for cards that no hive runs any more, as after a kill, or
// whose worktree is gone.

import path from "node:path";
import { readRepo } from "../spec/commands.ts";
import { noteDid } from "../card/log.ts";
import { HiveError } from "../error.ts";
import { readRun, runnerOf } from "../card/run-file.ts";
import { keepsServices } from "../card/run.ts";
import type { Run } from "../card/run-types.ts";
import { readFactory } from "../spec/factory.ts";
import { readSeen } from "./watch-file.ts";
import { hiveStacks, stackDown } from "../spec/services.ts";
import type { Status, Watch } from "./watch.ts";
import { firstLine, issueOf } from "./watch-common.ts";
import type { Asks } from "./watch-common.ts";
import { besides, isWorktree, pullDefaultBranch, wrongWith } from "../git/worktree.ts";

export { sweepStacks, update };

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

/**
 * Brings down, with their volumes, the service stacks that hive brought up for
 * this repo's cards and that no card needs any more: those whose worktree is
 * gone, has no run, or has a run that no hive holds, as once it has ended, or
 * after a kill. A stack of a card that a hive runs is left alone, since a step
 * brings down itself what it doesn't need. So is the stack of a run that ended
 * after a step with `x-keep-services: true`, while what the watch last saw of
 * its pull request is that it is open, or nothing yet, or that GitHub couldn't
 * be asked. It comes down once that pull request is closed, merged or not
 * there. Each that it brings down is noted by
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
      let since = "no run of it goes on";
      try {
        run = isWorktree(stack.worktree) ? readRun(stack.worktree) : null;
        if (run !== null && runnerOf(stack.worktree) !== null) continue;
        if (run !== null && keeps(run)) {
          const pull = readSeen(stack.worktree)?.pull ?? null;
          if (pull === null || pull === "open") continue; // For the human to try while it waits, or until the watch can tell.
          since = pull === "none" ? "it has no pull request" : pull === "closed" ? "its pull request is closed" : "its pull request merged";
        }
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
      noteDid(watch.repo, { name: card, text: `Brought down its services, ${stack.project}, since ${run === null ? "its worktree or run is gone" : since}` });
    }
    if (wrong !== null) said(wrong, "Couldn't bring down every stack of services that no card needs");
    else watch.servicesSaid = null;
  } catch (error) {
    said(wrongWith(error), "Couldn't look for services that no card needs");
  }
}

/** Whether `run` ended after a step that keeps the card's services up while its pull request is open. A factory that can't be read any more, or has lost the step, keeps none. */
function keeps(run: Run): boolean {
  try {
    return keepsServices(readFactory(run.factory), run);
  } catch (error) {
    if (error instanceof HiveError) return false;
    throw error;
  }
}
