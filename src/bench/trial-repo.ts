// Makes the throwaway repo that a benchmark's trial runs a past card again in,
// and removes it. It is a clone whose origin is a bare repo beside it, with only
// the commit that the card started from and that commit's ancestors. So a push
// there reaches only a folder on disk, unless the settings of whoever runs it
// send it elsewhere, and the commit that fixed the card isn't there to find. A
// worktree of the real repo would share its commits and remotes. It also says
// which folders the trial's agents are to be kept from, where that commit is.

import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { HiveError, saidBy } from "../error.ts";
import { writeOwn } from "../files.ts";
import { checkoutOf, gitRaw, works } from "../git/git.ts";
import { askOrigin, hasOrigin, isHere } from "../git/origin.ts";
import { besides, worktreesOf } from "../git/worktree.ts";

/** A trial's repo, by the absolute paths of the two folders that it is. */
export interface TrialRepo {
  /** The bare repo, which has one branch, called as the real repo's default branch. */
  origin: string;
  /** The clone of it that the trial works in. */
  repo: string;
}

/** What keeps git from reading the config and the attributes files of the human and of the computer. git reads the human's attributes file unless a setting names another. */
const NO_FILES = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_ATTR_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "core.attributesFile",
  GIT_CONFIG_VALUE_0: "/dev/null",
};

/** The variables of git's that hive's own environment has, but for the one that says where git's programs are. Some give git settings too, such as GIT_NAMESPACE. */
const variables = () => Object.keys(process.env).filter((name) => /^GIT_\w+$/.test(name) && name !== "GIT_EXEC_PATH");

/**
 * The environment of a git that takes neither the human's own settings nor the
 * computer's, from files or from hive's own environment. Those could have it run
 * a hook that refuses the push, write files with other line ends than the commit
 * has, or run a filter such as Git LFS's, which fails without the files that
 * only the real remote has.
 */
function noSettings(): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(variables().map((name) => [name, undefined])), ...NO_FILES };
}

/** What takes in a push to a folder with the environment of noSettings, as a shell runs it. git gives it nothing of the -c options of the git that pushes, and so nothing of what turns hooks off there. */
function receiver(): string {
  return ["env", ...variables().map((name) => `-u ${name}`), ...Object.entries(NO_FILES).map(([name, value]) => `${name}=${value}`), "git-receive-pack"].join(" ");
}

/** The variable that has git read the path of a trial's origin.git for a setting. */
const TO = "HIVE_TRIAL_ORIGIN";

/** The folders of the trial's repo that is in `folder`, an absolute path. */
function within(folder: string): TrialRepo {
  return { origin: path.join(folder, "origin.git"), repo: path.join(folder, "repo") };
}

/** The file beside a trial's `folder` that says that its repo is being made there, since the folder is still empty at first, as any other can be. */
function markerOf(folder: string): string {
  return `${folder}.hive-making`;
}

/**
 * Makes a trial's repo in `folder`, which isn't there yet, at `commit`, a hash of
 * 40 characters, in small letters or capitals, that the real repo of `checkout`
 * has. It asks the real repo's origin what its default branch is called, and
 * changes nothing in the real repo. When it can't make all of it, it throws a
 * HiveError and leaves no `folder`, but for one that was there before, which it
 * leaves as it was. The error says so when it can't remove what it had made. The
 * folders above it that it made stay. From before `folder` is there until all of
 * it is made or removed again, the file of markerOf is beside it, by which
 * hiddenFrom knows it. One that a hive left that was killed is taken over.
 */
export function makeTrialRepo(checkout: string, commit: string, folder: string): TrialRepo {
  if (!/^[0-9a-f]{40}$/i.test(commit)) throw new HiveError(`${commit} isn't the 40-character hash of a commit.`);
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
    gitRaw(own, { env: noSettings() }, "init", "--quiet", "--bare", "--template=", "--object-format=sha1", `--initial-branch=${branch}`, origin);
    // This git takes the settings of the real repo, the human and the computer. They could have it push to another place than this folder or to no folder at all, send tags along, push submodules to their own remotes, or want a signature or an option that a folder doesn't take. Of the rules for where a push goes, git takes the one for the longest start of the path, which is the whole path here.
    const here = ["insteadOf", "pushInsteadOf"].map((rule) => `--config-env=url.${origin}.${rule}=${TO}`);
    // It would also push a branch or a tag that is called by the commit's hash in place of the commit, but for the ^{object}, which no such name has in it.
    gitRaw(checkout, { env: { [TO]: origin, GIT_ALLOW_PROTOCOL: "file" } }, ...here, "-c", "push.pushOption=", "push", "--quiet", "--no-follow-tags", "--no-recurse-submodules", "--no-signed", `--receive-pack=${receiver()}`, origin, `${commit}^{object}:refs/heads/${branch}`);
    gitRaw(own, { env: noSettings() }, "clone", "--quiet", "--template=", "--origin", "origin", origin, repo);
  } catch (error) {
    const why = error instanceof HiveError ? error : couldNotMake(own, error);
    try {
      rmSync(own, { recursive: true, force: true, maxRetries: 3 });
    } catch (left) {
      throw new HiveError(`${why.message}\nhive couldn't remove what it had made of it either, so remove ${own} yourself: ${saidBy(left)}`);
    }
    throw why;
  } finally {
    unmark(own); // Only now, when the folder has origin.git and repo in it, or is gone.
  }
  return { origin, repo };
}

/** Whether the repo was cloned with only some of its objects, as by --filter=blob:none. git fetches one that is missing as soon as it is asked for it. */
function isPartial(checkout: string): boolean {
  return works(checkout, "config", "--get-regexp", "^(remote\\..*\\.promisor|extensions\\.partialclone)$");
}

/** Makes `folder`, and those above it that are missing, for only the user to open, since other users of the computer aren't to read the code. Before it makes `folder`, it makes the file of markerOf, which stays once `folder` is made. */
function makeFolder(folder: string): void {
  let isMarked: boolean;
  try {
    mkdirSync(path.dirname(folder), { recursive: true, mode: 0o700 });
    isMarked = mark(folder);
  } catch (error) {
    throw couldNotMake(folder, error); // Here a file in the way is an EEXIST too, and it isn't at `folder`.
  }
  try {
    mkdirSync(folder, { mode: 0o700 });
  } catch (error) {
    if (isMarked) unmark(folder); // Another may be of a hive that is making a trial's repo there right now.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw couldNotMake(folder, error);
    throw new HiveError(`There is something at ${folder} already, so no trial's repo is made there.`);
  }
}

/** Makes the file of markerOf, and gives back whether it did, which it doesn't when there is one already. */
function mark(folder: string): boolean {
  try {
    writeOwn(markerOf(folder), "", "wx");
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return false;
  }
}

/** Removes the file of markerOf. One that can't be removed stays, since all that it does is have `folder` count as a trial's. */
function unmark(folder: string): void {
  try {
    rmSync(markerOf(folder), { force: true });
  } catch {
    // As above.
  }
}

function couldNotMake(folder: string, error: unknown): HiveError {
  return new HiveError(`Couldn't make a trial's repo in ${folder}: ${saidBy(error)}`);
}

/**
 * The folders that no command of an agent may read in the trial whose worktree
 * is `folder`, by their absolute paths: the main folder of the real repo, `real`,
 * and the one that holds its worktrees, since the commit that fixed the card is
 * there, and then the folder of each other trial that is beside this one's now,
 * by name, also while it is being made, since that one may have the card done.
 * The real repo's two are given also when they aren't there. A link is given with
 * where it leads too, in case the sandbox doesn't follow it. What can't be looked
 * into beside the trial is passed over, since no command could read it either.
 * Throws a HiveError when it can't tell which trials there are, or when the trial
 * is in one of the real repo's two, since its agents could then read nothing of
 * their own.
 */
export function hiddenFrom(folder: string, real: string): string[] {
  const own = path.dirname(worktreesOf(folder).repo);
  const beside = path.dirname(own);
  /** Whether this trial's folder is `other`, or somewhere in it. */
  const isIn = (other: string) => `${own}${path.sep}`.startsWith(`${other}${path.sep}`);
  let names: string[];
  try {
    names = readdirSync(beside);
  } catch (error) {
    throw new HiveError(`hive can't read which trials are in ${beside}: ${saidBy(error)}`);
  }
  const withReal = (all: string[]) => all.flatMap((one) => [one, realOf(one)]);
  const reals = withReal([real, besides(real), besides(realOf(real))]);
  const holder = reals.find(isIn);
  if (holder !== undefined) throw new HiveError(`hive can't keep ${holder} from the agents of the trial in ${own}, which is in it. Make the trial's repo somewhere else.`);
  const others = names.sort().map((name) => path.join(beside, name)).filter((other) => isTrial(other) && !isIn(realOf(other)));
  return [...new Set([...reals, ...withReal(others)])];
}

/**
 * Whether `folder` is taken for a trial's: the file of markerOf is beside where it
 * really is, as while makeTrialRepo still asks what the default branch is called,
 * or it has one of the folders of a trial in it, of which a removal that failed
 * can have left any. An empty folder alone isn't, since there can be very many,
 * and claude takes only so much in its arguments. The file is looked for first,
 * since it goes only once the others are there.
 */
function isTrial(folder: string): boolean {
  const { origin, repo } = within(folder);
  return [markerOf(realOf(folder)), origin, repo, besides(repo)].some((one) => existsSync(one));
}

/** Where a folder really is, or its path as given when that can't be told, as when nothing is there. */
function realOf(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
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
