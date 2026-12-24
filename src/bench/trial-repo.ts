// Makes the throwaway repo that a benchmark's trial runs a past card again in,
// and removes it. It is a clone whose origin is a bare repo beside it, with only
// the commit that the card started from and that commit's ancestors. So a push
// there reaches only a folder on disk, and the commit that fixed the card isn't
// there to find. A worktree of the real repo would share its commits and remotes.

import { lstatSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { HiveError, saidBy } from "../error.ts";
import { checkoutOf, git, gitRaw, works } from "../git/git.ts";
import { askOrigin, hasOrigin, isHere } from "../git/origin.ts";

/** A trial's repo, by the absolute paths of the two folders that it is. */
export interface TrialRepo {
  /** The bare repo, which has one branch, called as the real repo's default branch. */
  origin: string;
  /** The clone of it that the trial works in. */
  repo: string;
}

/** The environment of a git that takes neither the human's own settings nor the computer's. Those could have it run a hook that refuses the push, or a filter such as Git LFS's, which fails without the files that only the real remote has. */
const NO_SETTINGS = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

/** What takes in a push to a folder, as a shell runs it. git gives it nothing of the -c options of the git that pushes, and so nothing of what turns hooks off there. */
const RECEIVE = `${Object.entries(NO_SETTINGS).map(([name, value]) => `${name}=${value}`).join(" ")} git-receive-pack`;

/** The folders of the trial's repo that is in `folder`, an absolute path. */
function within(folder: string): TrialRepo {
  return { origin: path.join(folder, "origin.git"), repo: path.join(folder, "repo") };
}

/**
 * Makes a trial's repo in `folder`, which isn't there yet, at `commit`, a hash of
 * 40 characters that the real repo of `checkout` has. It asks the real repo's
 * origin what its default branch is called, and changes nothing in the real repo.
 * When it can't make all of it, it throws a HiveError and leaves no `folder`, but
 * for one that was there before, which it leaves as it was. The folders above it
 * that it made stay.
 */
export function makeTrialRepo(checkout: string, commit: string, folder: string): TrialRepo {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new HiveError(`${commit} isn't the 40-character hash of a commit.`);
  if (checkoutOf(checkout) === null) throw new HiveError(`git finds no checkout of a repo in ${checkout}.`); // Also when there is a repo, such as a bare one.
  if (isPartial(checkout)) throw new HiveError(`The repo in ${checkout} is a partial clone, and git would fetch what it left out. Give a checkout that was cloned in full.`);
  if (!isHere(checkout, commit)) throw new HiveError(`git finds no commit ${commit} in the repo in ${checkout}.`);
  if (!hasOrigin(checkout)) throw new HiveError(`The repo in ${checkout} has no remote called origin, which says what its default branch is called.`);

  const own = path.resolve(folder); // git runs in other folders than this process does.
  makeFolder(own);
  const { origin, repo } = within(own);
  try {
    const { branch } = askOrigin(checkout);
    // The commit's hash is a SHA-1, whatever git makes new repos with by itself.
    gitRaw(own, { env: NO_SETTINGS }, "init", "--quiet", "--bare", "--template=", "--object-format=sha1", `--initial-branch=${branch}`, origin);
    // This git takes the real repo's settings, which could have it send tags along, push submodules to their own remotes, or want a signature or an option that a folder doesn't take.
    git(checkout, "-c", "push.pushOption=", "push", "--quiet", "--no-follow-tags", "--no-recurse-submodules", "--no-signed", `--receive-pack=${RECEIVE}`, origin, `${commit}:refs/heads/${branch}`);
    gitRaw(own, { env: NO_SETTINGS }, "clone", "--quiet", "--template=", "--origin", "origin", origin, repo);
  } catch (error) {
    try {
      rmSync(own, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Why the repo couldn't be made is what there is to say.
    }
    throw error instanceof HiveError ? error : couldNotMake(own, error);
  }
  return { origin, repo };
}

/** Whether the repo was cloned with only some of its objects, as by --filter=blob:none. git fetches one that is missing as soon as it is asked for it. */
function isPartial(checkout: string): boolean {
  return works(checkout, "config", "--get-regexp", "^(remote\\..*\\.promisor|extensions\\.partialclone)$");
}

/** Makes `folder`, and those above it that are missing, for only the user to open, since other users of the computer aren't to read the code. */
function makeFolder(folder: string): void {
  try {
    mkdirSync(path.dirname(folder), { recursive: true, mode: 0o700 });
  } catch (error) {
    throw couldNotMake(folder, error); // Here a file in the way is an EEXIST too, and it isn't at `folder`.
  }
  try {
    mkdirSync(folder, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw couldNotMake(folder, error);
    throw new HiveError(`There is something at ${folder} already, so no trial's repo is made there.`);
  }
}

function couldNotMake(folder: string, error: unknown): HiveError {
  return new HiveError(`Couldn't make a trial's repo in ${folder}: ${saidBy(error)}`);
}

/** Removes the trial's repo in `folder`, with all that is in that folder. Throws a HiveError when the folder doesn't hold one, and then removes nothing, or when it can't remove all of it. */
export function removeTrialRepo(folder: string): void {
  const own = path.resolve(folder); // It also takes a / off the end, with which a link would pass for the folder that it leads to.
  const { origin, repo } = within(own);
  try {
    if (![own, origin, repo].every(isFolder)) throw new HiveError(`${own} doesn't hold a trial's repo, which has both origin.git and repo in it, so nothing is removed.`);
    rmSync(own, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    throw error instanceof HiveError ? error : new HiveError(`Couldn't remove all of the trial's repo in ${own}: ${saidBy(error)}`);
  }
}

/** Whether there is a folder at `at` itself, and not a link to one. */
function isFolder(at: string): boolean {
  return lstatSync(at, { throwIfNoEntry: false })?.isDirectory() === true;
}
