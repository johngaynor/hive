// The service stacks that cards keep up while their pull requests wait, and how
// one of them gives up its slot to a card that needs one. The watch brings a
// kept stack down once its pull request is closed or merged.

import { HiveError } from "../error.ts";
import { noteDid } from "./log.ts";
import { readFactory } from "../factory/factory.ts";
import { hiveStacks, stackDown } from "../services/services.ts";
import type { Stack } from "../services/services.ts";
import { isWorktree } from "../git/worktree.ts";
import { issueOf } from "../watch/common.ts";
import { plainOf } from "./run-factory.ts";
import { readRun, runnerOf, savedAt } from "./run-file.ts";
import { keepsServices } from "./position.ts";
import type { Run } from "./run-types.ts";

/** Whether `run` ended after a step that keeps the card's services up while its pull request is open. A factory that can't be read any more, or has lost the step, keeps none. One that can't be expanded now, such as while GitHub can't be reached, doesn't say, so that throws why. */
export function keeps(run: Run): boolean {
  const plain = plainOf(run);
  try {
    return keepsServices(readFactory(plain), run);
  } catch (error) {
    if (error instanceof HiveError) return false;
    throw error;
  }
}

/**
 * Brings down, with its volumes, the kept stack among those of `up`, the
 * worktrees whose stacks are up, whose run ended longest ago, so that the card
 * of `run` can have its slot, and notes so for the Services tab. A kept stack is
 * one of a card that no hive runs, whose run ended after a step that keeps its
 * services. A stack that can't be told to be one, as when ps can't say, is left
 * alone. Gives whether it brought one down. It never throws.
 */
export function freeKeptSlot(run: Run, up: string[]): boolean {
  const stacks = hiveStacks(run.folder);
  if (!Array.isArray(stacks)) return false;
  let oldest: { stack: Stack; kept: Run; at: number } | null = null;
  for (const stack of stacks) {
    if (!up.includes(stack.worktree) || stack.worktree === run.folder) continue;
    try {
      const kept = isWorktree(stack.worktree) ? readRun(stack.worktree) : null;
      if (kept === null || runnerOf(stack.worktree) !== null || !keeps(kept)) continue;
      const at = savedAt(stack.worktree).getTime();
      if (oldest === null || at < oldest.at) oldest = { stack, kept, at };
    } catch {
      continue; // Such as ps that can't say whether its hive still goes, or a factory that can't be expanded now. It is left until it can.
    }
  }
  if (oldest === null || stackDown(run.folder, oldest.stack) !== null) return false;
  noteDid(oldest.stack.worktree, { name: issueOf(oldest.kept), text: `Brought down its services, ${oldest.stack.project}, so that ${issueOf(run)} could have its slot` });
  return true;
}
