// What the watch keeps of the repo beside its cards: the default branch in the
// repo's main folder, which it keeps up to date.

import path from "node:path";
import { noteDid } from "../card/log.ts";
import type { Status, Watch } from "./types.ts";
import { pullDefaultBranch, wrongWith } from "../git/worktree.ts";

export { update };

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
