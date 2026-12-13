// Gives a card a worktree and a branch of its own, so that it touches nothing
// in the checkout it was started from, and other cards can run beside it.

import { existsSync, rmdirSync } from "node:fs";
import path from "node:path";
import { HiveError } from "./error.ts";
import { git } from "./store.ts";

export interface Worktree {
  /** Its folder, as an absolute path. */
  folder: string;
  branch: string;
}

/** The longest name a card gets, so that its folder and branch stay easy to read and type. */
const LONGEST_NAME = 50;

/** What a card's folder and branch are called, from its first line: `Add a --json flag` gives `add-a-json-flag`. */
export function cardName(card: string): string {
  const words = card.trim().split("\n")[0]!.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
  const name = words.replace(/[^a-z0-9]+/g, "-").replace(/^-/, "");
  return name.slice(0, LONGEST_NAME).replace(/-$/, "") || "card";
}

/** Makes the card's worktree beside the repo that `checkout` is of, from the latest of origin's default branch. */
export function makeWorktree(checkout: string, card: string): Worktree {
  const name = cardName(card);
  const branch = `card/${name}`;
  // Git lists the repo's main folder first, whichever of its worktrees this is.
  const repo = git(checkout, "worktree", "list", "--porcelain").split("\n")[0]!.slice("worktree ".length);
  const folder = path.join(`${repo}-worktrees`, name);

  const reword = "If this card was started before, carry it on from its own folder. If it is another card, start it in other words.";
  if (works(checkout, "show-ref", "--verify", `refs/heads/${branch}`)) throw new HiveError(`There is a branch ${branch} already. ${reword}`);
  if (existsSync(folder)) throw new HiveError(`There is a folder ${folder} already. ${reword}`);
  if (!works(checkout, "remote", "get-url", "origin")) {
    throw new HiveError("A card starts from the default branch of the repo's origin, and this repo has no remote called origin.");
  }

  attempt("Couldn't fetch from origin", () => git(checkout, "fetch", "--quiet", "origin"));
  const head = "refs/remotes/origin/HEAD";
  if (!works(checkout, "symbolic-ref", head)) {
    throw new HiveError("Git doesn't know which branch is origin's default. Tell it with: git remote set-head origin <branch>");
  }

  // The branch is made first, on its own: once that works, the branch and the folder are this card's to clear away.
  attempt(`Couldn't make the branch ${branch}`, () => git(checkout, "branch", "--no-track", branch, head));
  attempt(`Couldn't make a worktree at ${folder}`, () => {
    try {
      git(checkout, "worktree", "add", "--quiet", folder, branch);
    } catch (error) {
      works(checkout, "worktree", "remove", "--force", folder);
      works(checkout, "branch", "--quiet", "-D", branch);
      try {
        rmdirSync(path.dirname(folder));
      } catch {
        // It holds other cards, or was never made.
      }
      throw error;
    }
  });
  return { folder, branch };
}

/** Whether a git command succeeds. */
function works(folder: string, ...args: string[]): boolean {
  try {
    git(folder, ...args);
    return true;
  } catch {
    return false;
  }
}

/** Runs git commands that may fail for reasons only git knows, and passes on what git said. */
function attempt(failure: string, run: () => void): void {
  try {
    run();
  } catch (error) {
    const { stderr, message } = error as Error & { stderr?: string };
    throw new HiveError(`${failure}: ${stderr?.trim() || message}`);
  }
}
