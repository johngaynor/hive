// Gives a card a worktree and a branch of its own, so that it touches nothing
// in the checkout it was started from, and other cards can run beside it.
// Takes them away again once the card has merged, and keeps the checkout's own
// copy of the default branch up to date with what merges. Also makes and
// removes the checkout of a routine, which has no branch.

import { existsSync, rmSync, rmdirSync, statSync } from "node:fs";
import path from "node:path";
import { readRepo } from "../repo/commands.ts";
import { copyDesigns, copyKeptDesign, copyOwnDesign, repoNamed } from "../repo/design.ts";
import type { NamedDesigns } from "../repo/design.ts";
import { HiveError, saidBy } from "../error.ts";
import { askOrigin, bringIn, hasOrigin, latestOf } from "./origin.ts";
import type { Latest } from "./origin.ts";
import { fileOf, git, gitAside, gitRaw, works } from "./git.ts";
import { NoListing, checkListing, checkPlace, forgetPlace, notePlace, worktreesIn } from "./place.ts";
import { isStarting, readRun, recordOf } from "../card/run-file.ts";

export interface Worktree {
  /** Its folder, as an absolute path. */
  folder: string;
  branch: string;
}

/** A worktree that is on no branch, as while a rebase or a bisect in it is stopped partway. */
export interface OffBranch {
  folder: string;
  branch: null;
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

/** Where the card's worktree would be, beside the repo that `checkout` is of, and its branch. Throws a HiveError that says why when one can't be made there, by what is on this computer, since origin isn't asked. */
export function freePlace(checkout: string, card: string): Worktree {
  const name = cardName(card);
  const branch = CARD_BRANCH + name;
  const { repo, worktrees } = worktreesOf(checkout);
  const folder = path.join(besides(repo), name);

  const before = worktrees.find((worktree) => worktree.folder === folder);
  const cut = before === undefined ? null : cutOff(repo, before);
  if (cut !== null) throw new HiveError(`This card has a worktree already, ${folder}, but ${cut.text}:\n${cut.clear.map((line) => `  ${line}`).join("\n")}`);
  const reword = "If this card was started before, carry it on from its own folder. If it is another card, start it in other words.";
  if (hasBranch(checkout, branch)) throw new HiveError(`There is a branch ${branch} already. ${reword}`);
  if (existsSync(folder)) throw new HiveError(`There is a folder ${folder} already. ${reword}`);
  if (!hasOrigin(checkout)) {
    throw new HiveError("A card starts from the default branch of the repo's origin, and this repo has no remote called origin.");
  }
  checkListing(checkout); // Before the branch is made, since git could then neither make the worktree nor remove the branch again.
  return { folder, branch };
}

/** Makes the card's worktree beside the repo that `checkout` is of, from the latest of origin's default branch, with a copy of each design that `designsOf` gives for it that is saved. Without it, those are the designs that the repo's own hive.yaml names. */
export function makeWorktree(checkout: string, card: string, designsOf?: (latest: Latest) => NamedDesigns): Worktree {
  const { folder, branch } = freePlace(checkout, card);

  attempt("Couldn't fetch from origin", () => fetch(checkout)); // The agents compare their work with origin's branches as they are here.
  const latest = latestOf(checkout);
  const { design } = readRepo(checkout, latest); // No step could start with what hive can't take, so nothing is made then.
  const designs = designsOf === undefined ? repoNamed(checkout, design) : designsOf(latest);

  // The branch is made first, on its own: once that works, the branch and the folder are this card's to clear away.
  attempt(`Couldn't make the branch ${branch}`, () => git(checkout, "branch", "--no-track", branch, latest.commit));
  attempt(`Couldn't make a worktree at ${folder}`, () => {
    try {
      git(checkout, "worktree", "add", "--quiet", folder, branch);
      notePlace(folder); // Before any git runs there, which an older worktree's note would refuse.
      recordOf(folder).drop(); // That of a card whose worktree was here and was removed by hand, or that card's old run would pass for this one's.
      copyDesigns(folder, designs); // So that the designs are there before the first step looks.
      copyKeptDesign(folder, card); // And those of the card that this one is a part of.
      copyOwnDesign(folder, card); // And those that a chat saved for the card's own issue.
    } catch (error) {
      const clear = [
        () => (git(checkout, "worktree", "remove", "--force", folder), forgetPlace(folder)),
        () => git(checkout, "branch", "--quiet", "-D", branch),
        () => rmdirSync(path.dirname(folder)), // Unless it holds other cards.
      ];
      for (const remove of clear) {
        try {
          remove();
        } catch {
          // It may never have been made. Each of the others is still to go, and why git failed first is what there is to say.
        }
      }
      throw error;
    }
  });
  return { folder, branch };
}

/** How often a fetch is tried while others keep getting there first. */
const MOST_FETCHES = 5;

/** Fetches all of origin's branches. As each fetch in this file, it writes no FETCH_HEAD, since an agent's script can have made that a link, and git would write through it to a file anywhere. */
function fetch(checkout: string, tries = MOST_FETCHES): void {
  try {
    git(checkout, "fetch", "--quiet", "--no-recurse-submodules", "--no-write-fetch-head", "origin");
  } catch (error) {
    if (tries === 1 || !wasOvertaken(error)) throw error;
    fetch(checkout, tries - 1);
  }
}

/** Whether a fetch failed only since another one moved the same branch meanwhile, such as that of a card started at the same time. Tried again, it finds the branch moved. */
function wasOvertaken(error: unknown): boolean {
  return saidBy(error).includes("cannot lock ref");
}

/** The folder that holds the worktrees of the repo's cards. */
export function besides(repo: string): string {
  return `${repo}-worktrees`;
}

/** Whether the repo has the branch, asked by `ask`, which is works, or worksOnceStarted for what can ask again later. */
function hasBranch(checkout: string, branch: string, ask = works): boolean {
  return ask(checkout, "show-ref", "--verify", `refs/heads/${branch}`);
}

/** What to say of a card whose worktree, in `folder`, is on no branch. git is asked in `checkout`, which is another one of the repo when hive runs no git in the worktree, and by `ask`, as hasBranch has it. */
export function offBranch(folder: string, checkout = folder, ask = works): string {
  return `its worktree is on no branch, and needs to go back to ${hasBranch(checkout, ownBranch(folder), ask) ? ownBranch(folder) : "its own"}`;
}

/** The branch that hive made for the card whose worktree is in `folder`, which may be on another one now. */
export function ownBranch(folder: string): string {
  return CARD_BRANCH + path.basename(folder);
}

/** Whether the repo has that branch, which it doesn't for a routine's checkout. git is asked in `checkout`. */
export function hasOwnBranch(folder: string, checkout: string): boolean {
  return hasBranch(checkout, ownBranch(folder));
}

/** What to say of a card whose start was cut off, and the commands that clear it away. */
interface CutOff {
  text: string;
  clear: string[];
}

/** That of the card in a worktree with no run, or null when hive didn't make the worktree, or the card is being started right now. Whether the repo has its branch is asked by `ask`, as hasBranch has it. */
export function cutOffStart(repo: string, worktree: Worktree | OffBranch, ask = works): CutOff | null {
  // This comes before cutOff looks for the run, since a hive saves that before it lets go of the start.
  return isStarting(repo, path.basename(worktree.folder)) ? null : cutOff(repo, worktree, ask);
}

/** As cutOffStart, also when the card is being started. */
function cutOff(repo: string, { folder, branch }: Worktree | OffBranch, ask = works): CutOff | null {
  const own = CARD_BRANCH + path.basename(folder);
  const isOurs = path.dirname(folder) === besides(repo) && (branch === own || (branch === null && hasBranch(repo, own, ask)));
  if (!isOurs || readRun(folder) !== null) return null;
  const loses = workIn(folder, own);
  return {
    text: `its start was cut off, and it has no run. Clear it away to start the card again${loses === "" ? "" : `, but that loses its ${loses}`}`,
    // Forced twice, as git takes a worktree that it was stopped in the middle of making for a locked one.
    clear: [`cd "${repo}"`, `git worktree remove --force --force "${folder}"`, `git branch -D ${own}`],
  };
}

/** The work in a worktree that would go with it and its branch, or nothing when there is none. */
function workIn(folder: string, branch: string): string {
  try {
    const changes = git(folder, "--no-optional-locks", "status", "--porcelain", "--ignore-submodules=dirty") !== "";
    const commits = git(folder, "rev-list", "--max-count=1", "HEAD", `refs/heads/${branch}`, "--not", "--remotes=origin") !== "";
    const inside = submoduleIn(folder) !== null;
    return [...(changes ? ["changes that aren't committed"] : []), ...(commits ? ["commits that aren't on origin"] : []), ...(inside ? ["work in submodules, if there is any"] : [])].join(" and ");
  } catch {
    return "work, if it has any"; // Git was stopped so early that it can't tell.
  }
}

/**
 * Where the worktree may have work in a submodule, or in a repo that is staged
 * as one, or null when it can't. hive's status starts no git inside it, as
 * git.ts says, so hive can't tell whether there are edits or commits that are
 * only there. One that can't be opened counts too, and so does a modules folder
 * with no repo in it, since git refuses to remove the worktree for that alone.
 * With a submodule that no one tried to check out, there is nothing to lose, and
 * git removes the worktree.
 */
function submoduleIn(folder: string): string | null {
  const staged = gitRaw(folder, { maxBuffer: Infinity }, "ls-files", "--stage", "-z").split("\0");
  const isOut = staged.some((entry) => entry.startsWith("160000 ") && !hasGone(path.join(folder, entry.slice(entry.indexOf("\t") + 1))));
  if (isOut) return "it has a submodule that is checked out, which may have work in it";
  // Git leaves it there after git submodule deinit and git rm, with the repo in it, and after a clone that failed, with none.
  return existsSync(fileOf(folder, "modules")) ? "its git folder has a modules folder, where git keeps the repos of submodules, which may have commits that are only there" : null;
}

/** Why a worktree with no changes and no commits of its own is kept all the same, or null when it isn't. Git refuses to remove it then too, unless it is forced. */
function heldBy(folder: string): string | null {
  return existsSync(fileOf(folder, "locked")) ? "it is locked, as by git worktree lock" : submoduleIn(folder);
}

/** The main folder of the repo that `checkout` is of, and each worktree made from it that is still there. One that can't be opened, so that it can't be told, is left out, and `closed` is told of it and why. `gone` is told the folder of each that git still lists and that has no .git any more. */
export function worktreesOf(checkout: string, closed: (worktree: Worktree | OffBranch, error: unknown) => void = () => {}, gone: (folder: string) => void = () => {}): { repo: string; worktrees: (Worktree | OffBranch)[] } {
  const { repo, all } = listed(checkout);
  const worktrees = all.flatMap(({ folder, branch }) => {
    try {
      if (isThere(folder)) return [{ folder, branch }];
      gone(folder);
      return [];
    } catch (error) {
      closed({ folder, branch }, error);
      return [];
    }
  });
  return { repo, worktrees };
}

/** The main folder of the repo that `checkout` is of, and all of its worktrees as git has them, also those that are gone. When one of them, or a commondir in the repo's own git folder, keeps git from listing them, hive reads them itself, so that the others can still be seen to. */
function listed(checkout: string): { repo: string; all: (Worktree | OffBranch)[] } {
  let text: string;
  try {
    text = git(checkout, "worktree", "list", "--porcelain");
  } catch (error) {
    if (!(error instanceof NoListing)) throw error;
    return { repo: error.shared.replace(/\/\.git$/, ""), all: worktreesIn(error.shared).map(({ folder, branch }) => ({ folder, branch })) };
  }
  // Git lists the main folder first, whichever of the repo's worktrees this is.
  const [main, ...others] = text.split("\n\n");
  const line = (worktree: string, name: string) => worktree.split("\n").find((text) => text.startsWith(`${name} `))?.slice(name.length + 1);
  return { repo: line(main!, "worktree")!, all: others.map((worktree) => ({ folder: line(worktree, "worktree")!, branch: line(worktree, "branch")?.replace("refs/heads/", "") ?? null })) };
}

/** Whether the worktree is still there, and can be opened. Git lists one that was deleted too, and something may have made its folder again since, such as a dev server. */
export function isWorktree(folder: string): boolean {
  return existsSync(path.join(folder, ".git"));
}

/** Whether the worktree is surely gone, which one that can't be opened isn't. */
export function hasGone(folder: string): boolean {
  try {
    return !isThere(folder);
  } catch {
    return false;
  }
}

/** Whether the worktree is still there, as isWorktree says it, but throws when it can't be opened. */
function isThere(folder: string): boolean {
  return statSync(path.join(folder, ".git"), { throwIfNoEntry: false }) !== undefined;
}

/**
 * Removes a card's worktree and its branch, here and on origin, once its pull
 * request has merged with `commit` as its newest. When that would lose work,
 * it removes nothing and gives back why.
 */
export function removeWorktree({ folder, branch }: Worktree, commit: string): string | null {
  const { repo } = worktreesOf(folder);
  if (git(folder, "status", "--porcelain", "--ignore-submodules=dirty") !== "") return "it has changes that aren't committed";
  try {
    checkListing(repo); // Before the fetch, which would fail and seem to say that the commit isn't there, and before the branch on origin goes, or only that one would.
  } catch (error) {
    return `git can't remove it: ${saidBy(error)}`;
  }
  // The pull request may have gone on from here on GitHub, so its newest commit may have to be fetched.
  const merged = () => works(folder, "merge-base", "--is-ancestor", "HEAD", commit);
  if (!merged() && !(works(folder, "fetch", "--quiet", "--no-recurse-submodules", "--no-write-fetch-head", "origin", commit) && merged())) return "it has commits that aren't in the pull request";
  const held = heldBy(folder); // Asked before the branch on origin goes, since git would refuse only after that.
  if (held !== null) return held;
  const ours = branch.startsWith(CARD_BRANCH);
  try {
    // The branch on origin goes first, since a card whose worktree is gone isn't looked at again. GitHub may have deleted it already.
    const there = ours ? git(repo, "ls-remote", "origin", `refs/heads/${branch}`).split("\t")[0]! : "";
    if (there !== "" && there !== commit) return "its branch on GitHub has changed since the merge";
    // The lease has origin refuse when someone pushes meanwhile. No code is pushed, so the repo's pre-push hook, which hive's git doesn't run, would have nothing to check.
    if (there !== "") git(repo, "push", "--quiet", "--no-verify", `--force-with-lease=refs/heads/${branch}:${commit}`, "origin", `:refs/heads/${branch}`);
    const record = recordOf(folder);
    git(repo, "worktree", "remove", folder);
    forgetPlace(folder);
    record.drop();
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
  let main: Latest;
  try {
    main = latestOf(repo);
  } catch (error) {
    return wrongWith(error);
  }
  const branch = CARD_BRANCH + path.basename(folder);
  const tip = git(repo, "for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`);
  if (git(folder, "status", "--porcelain", "--ignore-submodules=dirty") !== "") return "it has changes that aren't committed";
  // The worktree may have gone off its branch, so what each is at has to be there.
  for (const commit of tip === "" ? ["HEAD"] : ["HEAD", tip]) {
    if (!works(folder, "merge-base", "--is-ancestor", commit, main.commit)) return `it has commits that aren't on ${main.branch}`;
  }
  const held = heldBy(folder);
  if (held !== null) return held;
  try {
    const record = recordOf(folder);
    git(repo, "worktree", "remove", folder);
    forgetPlace(folder);
    record.drop();
    if (tip !== "") git(repo, "branch", "--quiet", "-D", branch);
    return null;
  } catch (error) {
    return `git can't remove it: ${saidBy(error)}`;
  }
}

/** The folder for a checkout called `name` that is thrown away after use, beside the worktrees of the repo's cards. */
export function throwawayOf(checkout: string, name: string): string {
  return path.join(besides(worktreesOf(checkout).repo), name);
}

/** Makes a worktree in `folder` at `commit`, on no branch. What a failure leaves of it is for removeThrowaway too. */
export function makeThrowaway(checkout: string, folder: string, commit: string): void {
  attempt(`Couldn't make a worktree at ${folder}`, () => {
    git(checkout, "worktree", "add", "--quiet", "--detach", folder, commit);
    notePlace(folder);
  });
}

/** How often a git that a signal ended is run again, as by a Ctrl-C while the worktree goes. */
const MOST_REMOVALS = 5;

/** Removes the worktree in `folder` with all that is in it, however far the making of it got. Gives back why when it can't. */
export function removeThrowaway(checkout: string, folder: string, tries = MOST_REMOVALS): string | null {
  try {
    checkPlace(checkout); // Both first, or the folder would go, and git would still have the worktree.
    checkListing(checkout);
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 }); // Not by git, which a signal could end halfway.
    const isListed = git(checkout, "worktree", "list", "--porcelain").split("\n").includes(`worktree ${folder}`);
    // Forced twice, as git takes a worktree that it was stopped in the middle of making for a locked one.
    if (isListed) git(checkout, "worktree", "remove", "--force", "--force", folder);
    forgetPlace(folder);
  } catch (error) {
    if (tries > 1 && (error as { signal?: string | null }).signal) return removeThrowaway(checkout, folder, tries - 1);
    return saidBy(error);
  }
  try {
    rmdirSync(path.dirname(folder));
  } catch {
    // It holds the repo's cards, or was never made.
  }
  return null;
}

/**
 * Brings the default branch in the repo's main folder up to date with
 * origin's, as a pull would. Gives back its name when that moved it. When it
 * can't be done by going straight forward, with no work there touched, it
 * changes nothing and says why.
 */
export async function pullDefaultBranch(repo: string, tries = MOST_FETCHES): Promise<string | null> {
  const latest = askOrigin(repo);
  const { branch, commit } = latest;
  const own = `refs/heads/${branch}`;
  try {
    // A connection that was cut, as when the computer slept, could otherwise keep the watch waiting for good.
    await gitAside(repo, { timeout: 60_000 }, "fetch", "--quiet", "--no-recurse-submodules", "--no-write-fetch-head", "origin", branch);
  } catch (error) {
    if (tries > 1 && wasOvertaken(error)) return pullDefaultBranch(repo, tries - 1);
    throw new HiveError(`Couldn't fetch from origin: ${saidBy(error)}`);
  }
  bringIn(repo, latest); // The fetch has it, unless the branch was moved back meanwhile.
  if (works(repo, "merge-base", "--is-ancestor", commit, own)) return null;

  const behind = (why: string) => new HiveError(`${branch} isn't up to date, since ${why}`);
  const on = git(repo, "branch", "--show-current");
  if (on !== branch) throw behind(`the checkout is on ${on || "no branch"}`);
  if (!works(repo, "merge-base", "--is-ancestor", own, commit)) throw behind("it has commits that aren't on GitHub");
  const before = git(repo, "rev-parse", own); // Only here, since the repo may have no such branch while it is on another.
  try {
    // Left to itself, git overwrites an ignored file that is in the way, such as a .env, and may stash edits and fail to put them back.
    git(repo, "merge", "--ff-only", "--quiet", "--no-overwrite-ignore", "--no-autostash", commit);
  } catch (error) {
    throw behind(`git can't pull it: ${saidBy(error)}`);
  }
  // A Ctrl-C that ends the git above makes it seem that there was something to bring in.
  return git(repo, "rev-parse", own) === before ? null : branch;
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
