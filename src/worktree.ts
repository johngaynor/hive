// Gives a card a worktree and a branch of its own, so that it touches nothing
// in the checkout it was started from, and other cards can run beside it.
// Takes them away again once the card has merged, and keeps the checkout's own
// copy of the default branch up to date with what merges.

import { execFile } from "node:child_process";
import { existsSync, rmdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { readCommands } from "./commands.ts";
import { HiveError } from "./error.ts";
import { git } from "./store.ts";

export interface Worktree {
  /** Its folder, as an absolute path. */
  folder: string;
  branch: string;
}

/** What each card's branch starts with, which tells the branches hive made from any others. */
const CARD_BRANCH = "card/";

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
  const branch = CARD_BRANCH + name;
  const { repo } = worktreesOf(checkout);
  const folder = path.join(`${repo}-worktrees`, name);

  const reword = "If this card was started before, carry it on from its own folder. If it is another card, start it in other words.";
  if (works(checkout, "show-ref", "--verify", `refs/heads/${branch}`)) throw new HiveError(`There is a branch ${branch} already. ${reword}`);
  if (existsSync(folder)) throw new HiveError(`There is a folder ${folder} already. ${reword}`);
  if (!works(checkout, "remote", "get-url", "origin")) {
    throw new HiveError("A card starts from the default branch of the repo's origin, and this repo has no remote called origin.");
  }

  attempt("Couldn't fetch from origin", () => fetch(checkout));
  const latest = `refs/remotes/origin/${defaultBranch(checkout)}`;
  readCommands(checkout); // No step could start with ones that hive can't take, so nothing is made then.

  // The branch is made first, on its own: once that works, the branch and the folder are this card's to clear away.
  attempt(`Couldn't make the branch ${branch}`, () => git(checkout, "branch", "--no-track", branch, latest));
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

/** How often a fetch is tried while others keep getting there first. */
const MOST_FETCHES = 5;

function fetch(checkout: string, tries = MOST_FETCHES): void {
  try {
    git(checkout, "fetch", "--quiet", "origin");
  } catch (error) {
    if (tries === 1 || !wasOvertaken(error)) throw error;
    fetch(checkout, tries - 1);
  }
}

/** Whether a fetch failed only since another one moved the same branch meanwhile, such as that of a card started at the same time. Tried again, it finds the branch moved. */
function wasOvertaken(error: unknown): boolean {
  return saidBy(error).includes("cannot lock ref");
}

/** The name of origin's default branch, as git last heard it. */
function defaultBranch(checkout: string): string {
  try {
    return git(checkout, "symbolic-ref", "--short", "refs/remotes/origin/HEAD").slice("origin/".length);
  } catch {
    throw new HiveError("Git doesn't know which branch is origin's default. Tell it with: git remote set-head origin <branch>");
  }
}

/** The main folder of the repo that `checkout` is of, and each worktree made from it that is on a branch. */
export function worktreesOf(checkout: string): { repo: string; worktrees: Worktree[] } {
  // Git lists the main folder first, whichever of the repo's worktrees this is.
  const [main, ...others] = git(checkout, "worktree", "list", "--porcelain").split("\n\n");
  const line = (worktree: string, name: string) => worktree.split("\n").find((text) => text.startsWith(`${name} `))?.slice(name.length + 1);
  const worktrees = others.flatMap((worktree) => {
    const [folder, branch] = [line(worktree, "worktree")!, line(worktree, "branch")?.replace("refs/heads/", "")];
    return branch === undefined || !isWorktree(folder) ? [] : [{ folder, branch }];
  });
  return { repo: line(main!, "worktree")!, worktrees };
}

/** Whether the worktree is still there. Git lists one that was deleted too, and something may have made its folder again since, such as a dev server. */
export function isWorktree(folder: string): boolean {
  return existsSync(path.join(folder, ".git"));
}

/**
 * Removes a card's worktree and its branch, here and on origin, once its pull
 * request has merged with `commit` as its newest. When that would lose work,
 * it removes nothing and gives back why.
 */
export function removeWorktree({ folder, branch }: Worktree, commit: string): string | null {
  const { repo } = worktreesOf(folder);
  if (git(folder, "status", "--porcelain") !== "") return "it has changes that aren't committed";
  // The pull request may have gone on from here on GitHub, so its newest commit may have to be fetched.
  const merged = () => works(folder, "merge-base", "--is-ancestor", "HEAD", commit);
  if (!merged() && !(works(folder, "fetch", "--quiet", "origin", commit) && merged())) return "it has commits that aren't in the pull request";
  const ours = branch.startsWith(CARD_BRANCH);
  try {
    // The branch on origin goes first, since a card whose worktree is gone isn't looked at again. GitHub may have deleted it already.
    const there = ours ? git(repo, "ls-remote", "origin", `refs/heads/${branch}`).split("\t")[0]! : "";
    if (there !== "" && there !== commit) return "its branch on GitHub has changed since the merge";
    // The lease has origin refuse when someone pushes meanwhile. No code is pushed, so the repo's pre-push hook has nothing to check.
    if (there !== "") git(repo, "push", "--quiet", "--no-verify", `--force-with-lease=refs/heads/${branch}:${commit}`, "origin", `:refs/heads/${branch}`);
    git(repo, "worktree", "remove", folder);
    git(repo, "branch", "--quiet", "-D", branch); // GitHub has its commits. After a squash, -d would refuse.
    if (ours) git(repo, "update-ref", "-d", `refs/remotes/origin/${branch}`); // Git keeps this one when GitHub deleted the branch.
    return null;
  } catch (error) {
    return `git can't remove it: ${saidBy(error)}`;
  }
}

/**
 * Removes the worktree of a card that nothing was built in, and its branch.
 * Origin never got that, so a branch of the same name there isn't this card's.
 * When this would lose work, it removes nothing and gives back why.
 */
export function dropWorktree(folder: string): string | null {
  const { repo } = worktreesOf(folder);
  const main = defaultBranch(repo);
  const branch = CARD_BRANCH + path.basename(folder);
  const tip = git(repo, "for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`);
  if (git(folder, "status", "--porcelain") !== "") return "it has changes that aren't committed";
  // The worktree may have gone off its branch, so what each is at has to be there.
  for (const commit of tip === "" ? ["HEAD"] : ["HEAD", tip]) {
    if (!works(folder, "merge-base", "--is-ancestor", commit, `refs/remotes/origin/${main}`)) return `it has commits that aren't on ${main}`;
  }
  try {
    git(repo, "worktree", "remove", folder);
    if (tip !== "") git(repo, "branch", "--quiet", "-D", branch);
    return null;
  } catch (error) {
    return `git can't remove it: ${saidBy(error)}`;
  }
}

/**
 * Brings the default branch in the repo's main folder up to date with
 * origin's, as a pull would. Gives back its name when that moved it. When it
 * can't be done by going straight forward, with no work there touched, it
 * changes nothing and says why.
 */
export async function pullDefaultBranch(repo: string, tries = MOST_FETCHES): Promise<string | null> {
  const branch = defaultBranch(repo);
  const [own, latest] = [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`];
  try {
    // A connection that was cut, as when the computer slept, could otherwise keep the watch waiting for good.
    await promisify(execFile)("git", ["fetch", "--quiet", "origin", branch], { cwd: repo, timeout: 60_000 });
  } catch (error) {
    if (tries > 1 && wasOvertaken(error)) return pullDefaultBranch(repo, tries - 1);
    throw new HiveError(`Couldn't fetch from origin: ${saidBy(error)}`);
  }
  if (works(repo, "merge-base", "--is-ancestor", latest, own)) return null;

  const behind = (why: string) => new HiveError(`${branch} isn't up to date, since ${why}`);
  const on = git(repo, "branch", "--show-current");
  if (on !== branch) throw behind(`the checkout is on ${on || "no branch"}`);
  if (!works(repo, "merge-base", "--is-ancestor", own, latest)) throw behind("it has commits that aren't on GitHub");
  try {
    // Left to itself, git overwrites an ignored file that is in the way, such as a .env, and may stash edits and fail to put them back.
    git(repo, "merge", "--ff-only", "--quiet", "--no-overwrite-ignore", "--no-autostash", latest);
  } catch (error) {
    throw behind(`git can't pull it: ${saidBy(error)}`);
  }
  return branch;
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
    throw new HiveError(`${failure}: ${saidBy(error)}`);
  }
}

/** What to tell the human of an error. A HiveError says all that they need. Anything else is a fault in hive. */
export function wrongWith(error: unknown): string {
  return error instanceof HiveError ? error.message : `hive itself went wrong: ${saidBy(error).split("\n")[0]}`;
}

/** What a command that failed said, or how it failed when it said nothing. */
export function saidBy(error: unknown): string {
  const { stderr, message } = error as Error & { stderr?: string };
  return stderr?.trim() || message;
}
