// Finds the space of a repo, without which none of its cards starts, and the
// factory that the space has its cards go through. A space is a folder in
// ~/.hive/spaces for repos that belong together. Its repos/ has a link to the
// main folder of each, and its hive.yaml names the factory, in factory for all of
// its repos, and in repo-factories for one of them, by the name of its link. A
// bare name, or space:<name>, is one of the space's own factories, the folders in its
// factories/. hive ships none, so hive:<name>, which once named one in hive's
// checkout, is refused with the command that gives the space one of its own.
// repo:<name> is one that the card's own repo holds, in factories/ at its root on
// origin's default branch, as repo-factory.ts reads it. The hive.yaml may also
// name designs on claude.ai for all of its repos' cards, whose files a chat saves
// into the space's design/. The space is outside every worktree, so no card's
// agent has it in its checkout, and it is read again each time. A space's folder is also the place to run hive from: when the
// space has one repo, hive there acts on that repo, and when it has several, hive
// watch, hive watching and hive log there are for each. A CLAUDE.md in the space's
// folder says how its repos relate. Every step of its repos' cards is given its
// text, with the space's name and folder and each repo's, read as each step starts.

import { lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { HiveError, saidBy } from "../error.ts";
import { parseDesigns } from "../repo/design.ts";
import type { Designs } from "../repo/design.ts";
import { readForCards } from "../factory/expand.ts";
import { FactoryError, graphOf, readSpec } from "../factory/factory.ts";
import type { FactoryGraph } from "../factory/factory.ts";
import { isNotFetched } from "../factory/imports.ts";
import { checkoutOf, git, hasNoCheckout, whyHidden, works } from "../git/git.ts";
import { githubRepoOf } from "../git/github-repo.ts";
import { NoGitInMain, NoGitThere, namesWorktree, signed } from "../git/place.ts";
import { worktreesOf } from "../git/worktree.ts";
import { asWord } from "../plain.ts";
import { HOLDS, NoOrigin, asLastFetched, asOnOrigin, heldIn, pathOf } from "./repo-factory.ts";
import type { HeldFactory, RepoAt } from "./repo-factory.ts";
import { keptNewest } from "./newest.ts";
import { USUAL_SOURCE, sharedOf } from "./shared.ts";
import type { SharedImport } from "./shared.ts";

/** The name of one folder that a shared factory can have. */
export const ONE_FOLDER = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

/** The folder of the space of the repo that `checkout` is of. It throws a HiveError that says what to do when the repo isn't in exactly one. Whether that space names a factory that there is isn't looked at. */
export function spaceOf(checkout: string): string {
  const { repo } = worktreesOf(checkout);
  const all = path.join(homedir(), ".hive/spaces");
  const [space, ...others] = spacesWith(repo, all);
  if (space === undefined) throw new HiveError(noSpace(repo, all));
  if (others.length > 0) {
    const list = [space, ...others].map((one) => `  ${one}`).join("\n");
    throw new HiveError(`${repo} is in more than one space, so hive can't tell which factory its cards go through:\n${list}\nRemove the link to it from the folder repos of all but one.`);
  }
  return space;
}

/** The main folder of the one repo of the space whose folder is `folder`, or null when `folder` is no space's folder. It throws a HiveError that says what to do when the space has more than one repo, or none, as when its links all lead to no git checkout. It also throws one that says why when hive can't use a link, as Refused has it, since that may be to the repo that is meant. With `passOver`, it does that only when there is no other repo. */
export function repoOfSpace(folder: string, passOver = false): string | null {
  const space = spaceAt(folder);
  if (space === null) return null;
  const repos = path.join(space, "repos");
  const found = linksOf(space);
  const checkouts = checkoutsOf(found);
  const [refused] = refusedOf(found);
  if (refused !== undefined && checkouts.length < (passOver ? 1 : 2)) throw cantUse(path.basename(space), refused);
  if (checkouts.length === 1) return checkouts[0]!.main!;
  if (checkouts.length > 1) {
    const list = [...checkouts.map(({ link, main }) => `  ${link} → ${main}`), ...refusedOf(found).map((one) => `  ${withWhy(one)}`)].sort().join("\n");
    throw new HiveError(`The space ${space} has more than one repo, so hive can't tell which one this is for:\n${list}\nhive works from a space's folder only when the space has one repo. Run this from the main folder of the repo that you mean.`);
  }
  const broken = found.map(({ link }) => `  ${path.join(repos, link)}`);
  const leads = broken.length === 0 ? "" : `\nThese links in it lead to no git checkout:\n${broken.join("\n")}`;
  throw new HiveError(`The space ${space} has no repo, so hive can't tell which one this is for.${leads}\nTo add one, name the repo's main folder:\n  hive space repo "${path.basename(space)}" "<repo's main folder>"`);
}

/** What a repo is picked for, with the command that names the repo. */
const NAMING = { card: 'hive run --repo <name> "<card>"', routine: "hive do --repo <name> <routine>" };
/** One of those in NAMING, or for any other command, what the repo is picked for in words, such as `LAB-12's card`, and the command that names the repo. */
export type PickedFor = keyof typeof NAMING | { called: string; naming: string };

/**
 * The checkout or main folder of the repo to start a card in, do a routine on,
 * or do what else `what` says, from `folder`, or null when `folder` is in no
 * checkout and is no space's folder. In a checkout, and in the folder of a space
 * with one repo, it is that repo, and in the folder of a space with several, the
 * one that `name` is a link to, or with no `name`, the one that the card's issue
 * is for by its `Repo/` label. `readIssue` gives that issue, or null when the
 * card is none whose labels hive reads, and is called only there. A routine has
 * none. It throws a HiveError that says what to do when `name` is another repo's
 * or none's, when neither `name` nor a label says which of several repos is
 * meant, and as repoOfSpace does for any other space. When `name` or the label
 * is that of a link that hive can't use, as Refused has it, the error says why.
 */
export async function pickRepo(folder: string, what: PickedFor, name?: string, readIssue: () => Promise<LabelledIssue | null> = async () => null): Promise<string | null> {
  const checkout = checkoutOf(folder);
  if (checkout !== null) {
    if (name !== undefined) {
      const { space, own, others, refused } = repoInSpace(checkout);
      refuseUnusable(name, space, refused);
      refuseOtherName(name, space, own, others, refused);
    }
    return checkout;
  }
  const space = spaceAt(folder);
  if (space === null) return null;
  const called = path.basename(space);
  const links = linksOf(space);
  const [repos, refused] = [reposOf(checkoutsOf(links)), refusedOf(links)];
  if (name !== undefined) refuseUnusable(name, called, refused);
  if (repos.length > 1) {
    if (name === undefined) {
      const issue = await readIssue();
      if (issue === null) {
        const { called: meant, naming } = typeof what === "string" ? { called: `this ${what}`, naming: NAMING[what] } : what;
        throw new HiveError(`The space ${called} has several repos, so hive can't tell which one ${meant} is for:\n${listOf(repos, refused)}\nName the repo: ${naming}`);
      }
      return repoByLabel(issue, called, repos, refused).folder;
    }
    const named = repos.find(({ links }) => links.includes(name));
    if (named === undefined) throw new HiveError(noRepoNamed(name, called, repos, refused));
    return named.folder;
  }
  const main = repoOfSpace(folder, name !== undefined);
  if (name !== undefined) refuseOtherName(name, called, repos[0]!, [], refused); // repoOfSpace throws when there is none.
  return main;
}

/** An issue to pick a repo for: its name, such as LAB-12, and its labels, each as `Group/name`. */
export interface LabelledIssue {
  name: string;
  labels: string[];
}

/** Which of `repos`, the several that the space called `space` has, the issue is for by its `Repo/` label. It throws a HiveError that lists them when it has none, or one that names none of them, and one that says why when that names one of `refused`. */
function repoByLabel({ name, labels }: LabelledIssue, space: string, repos: LinkedRepo[], refused: Refused[]): LinkedRepo {
  const named = repoNamedBy(labels, repos);
  const unusable = named?.repo === null ? refusedBy(labels, refused) : undefined;
  if (unusable !== undefined) throw cantUse(space, unusable);
  if (named === null) throw new HiveError(`${name} has no Repo label, and the space ${space} has several repos, so hive can't tell which one it is for:\n${listOf(repos, refused)}\nGive it the label Repo/<name> of its repo, or name the repo:\n  hive run --repo <name> ${name}`);
  if (named.repo === null) throw new HiveError(`${name} has the label ${named.label}, and the space ${space} has no repo of that name:\n${listOf(repos, refused)}`);
  return named.repo;
}

/** Throws a HiveError that says why when `name` is that of one of `refused`, the links of the space called `space` that hive can't use. */
function refuseUnusable(name: string, space: string, refused: Refused[]): void {
  const its = refused.find(({ link }) => link === name);
  if (its !== undefined) throw cantUse(space, its);
}

const cantUse = (space: string, { link, why }: Refused) => new HiveError(`hive can't use repos/${link} of the space ${space}: ${why}`);

/** What a list of the space's repos says of the link. */
const withWhy = ({ link, why }: Refused) => `${link}, which hive can't use: ${why}`;

/** Throws a HiveError that says where to go instead when `name` isn't one of the links of the repo `own`, which hive is run in. */
function refuseOtherName(name: string, space: string, own: LinkedRepo, others: LinkedRepo[], refused: Refused[]): void {
  if (own.links.includes(name)) return;
  const not = `This is the repo ${own.name}, and not ${name}.`;
  const other = others.find(({ links }) => links.includes(name));
  if (other !== undefined) throw new HiveError(`${not} Run this from ${other.folder}, or from the space's folder.`);
  throw new HiveError(`${not} ${noRepoNamed(name, space, [own, ...others], refused)}`);
}

/** The repo of the space in `space` that has a link called `name`, which needn't be its first. It throws a HiveError that lists the space's repos when none has, and one that says why when hive can't use that link, as Refused has it, or when it leads to another folder than a repo's main folder, by which no card goes. */
export function repoCalled(space: string, name: string): LinkedRepo {
  const links = linksOf(space);
  const called = path.basename(space);
  const [repos, refused] = [reposOf(checkoutsOf(links)), refusedOf(links)];
  refuseUnusable(name, called, refused);
  const named = repos.find(({ links }) => links.includes(name));
  if (named === undefined) throw new HiveError(noRepoNamed(name, called, repos, refused));
  const main = realpathSync.native(worktreesOf(named.folder).repo);
  if (main !== named.folder) throw new HiveError(`The link repos/${name} of the space ${called} leads to ${named.folder}, and not to the repo's main folder, which is ${main}. So no card goes by a factory that is named for it.`);
  return named;
}

function noRepoNamed(name: string, space: string, repos: LinkedRepo[], refused: Refused[]): string {
  if (repos.length === 0 && refused.length === 0) return `The space ${space} has no repo named ${name}. It has no repos.`;
  return `The space ${space} has no repo named ${name}:\n${listOf(repos, refused)}`;
}

/** A line for each of `repos`, by the first of its links, and for each of `refused`, the links that hive can't use, with why, in order. */
function listOf(repos: LinkedRepo[], refused: Refused[]): string {
  return [...repos.map(({ name, folder }) => `  repos/${name} → ${folder}`), ...refused.map((one) => `  repos/${withWhy(one)}`)].sort().join("\n");
}

/** A space whose folder hive is run in, when it has more than one repo: its folder, and the main folder of each repo, by its link in `repos`. */
export interface SpaceOfRepos {
  space: string;
  repos: { name: string; main: string }[];
}

/** The space whose folder is `folder`, with its repos, when it has more than one repo, or null when `folder` is no space's folder or the space has one repo or none. Links that lead to no git checkout, or that hive can't use, as Refused has it, don't count. */
export function spaceOfRepos(folder: string): SpaceOfRepos | null {
  const space = spaceAt(folder);
  if (space === null) return null;
  const repos = checkoutsOf(linksOf(space)).map(({ link, main }) => ({ name: link, main: main! }));
  return repos.length > 1 ? { space, repos } : null;
}

/** A repo of a space, by the first of its links and its main folder, with why it can't be opened, as `closed`, or null when it can. */
interface RepoOrClosed {
  name: string;
  main: string;
  closed: string | null;
}

/** The space whose folder is `folder`, with each of its repos once, by name, also one that can't be opened, or null when `folder` is no space's folder or the space has fewer than two such repos. Links that lead to no repo don't count. */
export function severalOrClosed(folder: string): { space: string; repos: RepoOrClosed[] } | null {
  const space = spaceAt(folder);
  if (space === null) return null;
  const repos = reposOrClosed(space);
  return repos.length < 2 ? null : { space, repos };
}

/** What severalOrClosed gives, for a watch of all the repos. It throws a HiveError that names each repo that can't be opened and says why. */
export function reposToWatch(folder: string): SpaceOfRepos | null {
  const several = severalOrClosed(folder);
  if (several === null) return null;
  const { space, repos } = several;
  const closed = repos.flatMap(({ name, closed }) => (closed === null ? [] : [`  ${name}: ${closed}`]));
  if (closed.length > 0) throw new HiveError(`hive can't open these repos of the space ${path.basename(space)}, so it starts a watch for none:\n${closed.join("\n")}`);
  return { space, repos: repos.map(({ name, main }) => ({ name, main })) };
}

/** The repos of the space in `space`, in two lists, each in the order of their links: those that git opens, as `repos`, and those that are there but can't be opened, as `closed`, each with why. It throws as reposOrClosed does. */
export function openedRepos(space: string): { repos: SpaceOfRepos["repos"]; closed: { name: string; why: string }[] } {
  const all = reposOrClosed(space);
  return {
    repos: all.flatMap(({ name, main, closed }) => (closed === null ? [{ name, main }] : [])),
    closed: all.flatMap(({ name, closed }) => (closed === null ? [] : [{ name, why: closed }])),
  };
}

/** The repos of the space in `space`, each once, by the first of its links, in order, also one that can't be opened. A link with no repo behind it is left out. It throws a SpacesUnread when it can't read the links. */
function reposOrClosed(space: string): RepoOrClosed[] {
  const seen = new Set<string>();
  const repos: RepoOrClosed[] = [];
  // Not linksOf, which leaves out a repo that can't be opened when its link's name starts with a dot.
  for (const link of linkNames(space)) {
    const main = ifThere(() => realpathSync.native(path.join(space, "repos", link)));
    if (main === null || seen.has(main)) continue;
    seen.add(main);
    const { opens, closed } = triedAt(main);
    if (opens || closed !== null) repos.push({ name: link, main, closed });
  }
  return repos;
}

/** Whether git opens the repo in `main`, and why not, as `closed`, when there is one that it can't open. `mayBeRepo` is whether `main` may be a repo's main folder all the same, as mayBeMain tells. */
function triedAt(main: string): { opens: boolean; closed: string | null; mayBeRepo: boolean } {
  try {
    git(main, "rev-parse", "--show-toplevel");
    return { opens: true, closed: null, mayBeRepo: true };
  } catch (error) {
    return { opens: false, closed: whyClosed(main, error), mayBeRepo: mayBeMain(main, error) };
  }
}

/** Why the repo in `folder`, where a link of a space leads, can't be opened, or null when it can, or when no repo with a checkout is there. */
export const whyUnopened = (folder: string): string | null => triedAt(folder).closed;

/** Whether `folder`, where git failed with `error` or hive ran none, may be a repo's main folder, going only by its files. It is none without a .git of its own, or when that leads to the git folder of a worktree. Nor is it when it is the worktree that hive noted and refused to run git in, unless its .git is a folder or a link, as of a repo made where the worktree was: a worktree's own is a file. It may be one when its .git can't be looked at. */
function mayBeMain(folder: string, error: unknown): boolean {
  let own: Stats | undefined;
  try {
    own = lstatSync(path.join(folder, ".git"), { throwIfNoEntry: false });
  } catch {
    return true;
  }
  if (own === undefined || namesWorktree(folder)) return false;
  return !(error instanceof NoGitThere && error.folder === folder && !own.isDirectory() && !own.isSymbolicLink());
}

/** A link in the `repos` of a space, by name, with the main folder of its repo, or why it can't be used, with the folder that it leads to, or null when it can't be followed there. `mayBeRepo` is whether it may be meant for a repo's main folder all the same: not when it leads to a folder or file that is no git checkout, or to one that is surely no main folder, such as a worktree, as mayBeMain tells. */
export type LinkOrWhy = { name: string; main: string; why: null } | { name: string; main: string | null; why: string; mayBeRepo: boolean };

/** Each link in the `repos` of the space in `space`, in order, also a second one to the same repo, and one that can't be used, which leaves the others as they are. One whose name starts with a dot is left out when it leads to no repo, so that a stray .DS_Store counts for nothing. It throws a SpacesUnread when it can't read `repos` itself. */
export function eachLink(space: string): LinkOrWhy[] {
  return linkNames(space).flatMap((name): LinkOrWhy[] => {
    const link = path.join(space, "repos", name);
    const none = (main: string | null, why: string) => (name.startsWith(".") ? [] : [{ name, main, why, mayBeRepo: main === null }]);
    let main: string;
    try {
      main = realpathSync.native(link);
    } catch (error) {
      const { code, message } = error as NodeJS.ErrnoException;
      if (code !== "ENOENT" && code !== "ENOTDIR") return [{ name, main: null, why: message, mayBeRepo: true }];
      const nowhere = whyNowhere(link);
      return nowhere === null ? [] : none(null, nowhere); // With null, it was taken away or replaced since the links were listed.
    }
    const { opens, closed, mayBeRepo } = triedAt(main);
    if (closed !== null) return [{ name, main, why: closed, mayBeRepo }];
    return opens ? [{ name, main, why: null }] : none(main, `It leads to ${main}, which is no git checkout`);
  });
}

/** That the link `link` leads to where nothing is, or null when missingFrom gives none. */
function whyNowhere(link: string): string | null {
  const missing = missingFrom(link);
  return missing === null ? null : `It leads to ${missing}, which isn't there`;
}

/** Where the link `link` leads when nothing is there, or null when it is no link, leads to something or can't be followed, as one that leads to itself. */
export function missingFrom(link: string): string | null {
  try {
    realpathSync.native(link);
    return null;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ENOENT" && code !== "ENOTDIR") return null; // missingAt would follow a link to itself without end.
  }
  try {
    const target = readlinkSync(link);
    return missingAt(path.isAbsolute(target) ? target : `${path.dirname(link)}/${target}`);
  } catch {
    return null;
  }
}

/** Where `file`, a whole path at which nothing is, really leads: each link on the way is followed as the system does it, a relative one from the real folder that it is in, up to the first name that isn't there. */
function missingAt(file: string): string {
  let real = "/";
  const rest = file.split("/");
  while (rest.length > 0) {
    const next = path.join(real, rest.shift()!);
    try {
      const target = readlinkSync(next);
      if (path.isAbsolute(target)) real = "/";
      rest.unshift(...target.split("/"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EINVAL") return path.join(next, ...rest);
      real = next; // It is there, and is no link.
    }
  }
  return real;
}

/** Why the repo in `main`, where git failed with `error`, can't be opened, or null when there is no repo with a checkout there. Where hive refused to run git, there is one, also when its .git is gone, but not when the repo there has none, as a bare one. There is one too where core.bare hides it, as whyHidden tells. */
function whyClosed(main: string, error: unknown): string | null {
  if (error instanceof HiveError && !isOfNoCheckout(main, error)) return error.message;
  const hidden = whyHidden(main);
  if (hidden !== null) return hidden;
  try {
    lstatSync(path.join(main, ".git"));
  } catch (unread) {
    const { code, message } = unread as NodeJS.ErrnoException;
    return code === "ENOENT" || code === "ENOTDIR" ? null : message; // ENOTDIR is of a stray file, such as .DS_Store.
  }
  return leadsToBare(main, error) ? null : (whyPast(main) ?? saidBy(error));
}

/** That git can't use the .git of `main`, on one line, where it goes by another git folder in its place and finds no checkout, since what git says then is only of that one. Null where git finds a checkout by that one or goes by none, as what it says then is of the .git, and where hive runs no git. */
function whyPast(main: string): string | null {
  const dotGit = path.join(main, ".git");
  try {
    const other = git(main, "rev-parse", "--absolute-git-dir");
    if (git(main, "rev-parse", "--is-inside-work-tree") === "true") return null;
    return works(main, "rev-parse", "--resolve-git-dir", dotGit) ? null : `git can't use ${signed(dotGit)}, and goes by ${signed(other)} there, which gives it no checkout`;
  } catch {
    return null;
  }
}

/** Whether the .git of `main`, where git finds no checkout and whyHidden gives no reason, is or leads to the git folder of a bare repo, which git can use. A repo whose .git git can't use may be damaged, and git may have gone past it to a bare repo further up. `error` is how git failed, or hive's refusal to run it in a repo that has no checkout, as isOfNoCheckout tells. */
function leadsToBare(main: string, error: unknown): boolean {
  const dotGit = path.join(main, ".git");
  if (error instanceof NoGitInMain) return goesBy(error) === dotGit;
  try {
    git(main, "rev-parse", "--resolve-git-dir", dotGit);
    return git(main, "rev-parse", "--is-inside-work-tree") === "false";
  } catch {
    return false;
  }
}

/** Whether the space in `space` has more than one repo. One that hive can't use counts too, when its own git folder has a commondir or core.bare hides its checkout. So does the repo that `checkout` is of, when it is given, whatever keeps git from its main folder. A link that can't be followed doesn't, so that a card under way never fails on it. */
export function hasSeveralRepos(space: string, checkout?: string): boolean {
  return reposOf(thereOf(followedLinks(space, [], checkout === undefined ? null : realpathSync.native(worktreesOf(checkout).repo)))).length > 1;
}

/** The repos of the space in `space`, as linkedRepos gives them, but for a link that followedLinks leaves out. */
export function followedRepos(space: string, without: string[]): LinkedRepo[] {
  return reposOf(checkoutsOf(followedLinks(space, without)));
}

/** The links of the space in `space`, but for one whose real path can't be had, such as one that leads to itself, which linksOf throws on. Those named in `without` are passed over, as if they were gone. `own` is as openedAt takes it. */
function followedLinks(space: string, without: string[] = [], own: string | null = null): Link[] {
  return linkNames(space).filter((link) => !without.includes(link)).flatMap((link): Link[] => {
    let main: string;
    try {
      main = realpathSync.native(path.join(space, "repos", link));
    } catch {
      return [];
    }
    return [{ link, main, ...openedAt(main, own) }];
  });
}

/** The folder of the space whose folder is `folder`, and the main folder of each of its repos, however many it has, or null when `folder` is no space's folder or isn't there. Links that lead to no git checkout don't count, and those that hive can't use are in `refused`, each with why. It throws a SpacesUnread when it can't read one of these, for the caller to say in words of its own, and a HiveError that says why when it has no repo but such a link. */
export function allReposOfSpace(folder: string): { space: string; repos: string[]; refused: Refused[] } | null {
  const space = spaceAt(folder);
  if (space === null || ifThere(() => statSync(space).isDirectory()) !== true) return null;
  const links = linksOf(space);
  const repos = checkoutsOf(links).map(({ main }) => main!);
  const refused = refusedOf(links);
  if (repos.length === 0 && refused[0] !== undefined) throw cantUse(path.basename(space), refused[0]);
  return { space, repos, refused };
}

/** The folder of the space whose folder is `folder`, as it is in ~/.hive/spaces, or null when `folder` is no space's folder, as one there whose name starts with a dot is none. Nothing in it is read. */
export function spaceAt(folder: string): string | null {
  const name = path.basename(path.resolve(folder));
  if (name.startsWith(".")) return null;
  const all = ifThere(() => realpathSync.native(path.join(homedir(), ".hive/spaces")));
  if (all === null || ifThere(() => realpathSync.native(path.dirname(path.resolve(folder)))) !== all) return null;
  return path.join(all, name);
}

/** The main folder of every repo that a space in ~/.hive/spaces links to, once each, in order, for the brief of the paired chat. Links that lead to no git checkout are left out. So is a repo that can't be opened, and `says` is told why, once for each. None when there is no ~/.hive/spaces. It throws a HiveError that says so when the spaces can't be read. */
export function reposOfSpaces(says: (line: string) => void): string[] {
  const all = path.join(homedir(), ".hive/spaces");
  try {
    const names = (ifThere(() => readdirSync(all)) ?? []).filter((name) => !name.startsWith(".") && ifThere(() => statSync(path.join(all, name)).isDirectory()) === true);
    const repos = new Map(names.flatMap((name) => reposOrClosed(path.join(all, name))).map(({ main, closed }) => [main, closed]));
    for (const [main, closed] of repos) if (closed !== null) says(`Left ${main} out of the brief: ${closed}`);
    return [...repos].flatMap(([main, closed]) => (closed === null ? [main] : [])).sort();
  } catch (error) {
    if (!(error instanceof SpacesUnread)) throw error;
    throw new HiveError(`hive can't read your spaces, so it can't brief you on your cards: ${error.why}`);
  }
}

/** Each space in ~/.hive/spaces, by name: the folders there whose names don't start with a dot. One that can't be looked at, or that is a link to where nothing is, has why, and the others are there all the same. Nothing in a space is read. None when there is nothing at ~/.hive/spaces. It throws a SpacesUnread when that itself can't be read, also when it or ~/.hive is a link to where nothing is, or no folder. */
export function eachSpace(): { name: string; folder: string; why: string | null }[] {
  const all = path.join(homedir(), ".hive/spaces");
  const found = ifThere(() => readdirSync(all));
  if (found === null) {
    for (const at of [path.dirname(all), all]) {
      if (ifThere(() => lstatSync(at)) === null || ifThere(() => statSync(at).isDirectory()) === true) continue;
      const missing = missingFrom(at);
      throw new SpacesUnread(missing === null ? `${at} is no folder` : `${at} leads to ${missing}, which isn't there`);
    }
    return [];
  }
  const names = found.filter((name) => !name.startsWith(".")).sort();
  return names.flatMap((name): ReturnType<typeof eachSpace> => {
    const folder = path.join(all, name);
    try {
      const isFolder = ifThere(() => statSync(folder).isDirectory());
      const why = isFolder === null ? whyNowhere(folder) : null;
      return isFolder === true || why !== null ? [{ name, folder, why }] : [];
    } catch (error) {
      if (!(error instanceof SpacesUnread)) throw error;
      return [{ name, folder, why: error.why }];
    }
  });
}

/** A link in the `repos` of a space, by name, with the main folder that it leads to, or null when it leads nowhere. */
interface Link extends Opened {
  link: string;
  main: string | null;
}

/** Whether a folder is in a git checkout, and why hive can't use it when it refuses to run git there, as in a worktree whose .git was replaced or whose note can't be read, or when core.bare hides the checkout, as whyHidden tells. Such a folder counts as in none, so that it doesn't keep the space's other repos from their cards. `isRepo` is whether the space has a repo there all the same: also where core.bare hides it and in a main folder whose git folder has a commondir, but not in such a worktree. */
interface Opened {
  opens: boolean;
  why: string | null;
  isRepo: boolean;
}

/** A link that hive can't use, and why: hive refuses to run git where it leads, or core.bare hides the checkout there, as Opened has it. */
export interface Refused {
  link: string;
  why: string;
}

const OPEN: Opened = { opens: true, why: null, isRepo: true };
const NO_REPO: Opened = { opens: false, why: null, isRepo: false };

/** Whether git opens `main`. `own` is the main folder of the repo of a checkout in which git has just run, or null with none. That one opens whatever keeps git from its main folder, such as a commondir in the repo's own git folder or core.bare, since the checkout may be a worktree, where git goes on. */
function openedAt(main: string, own: string | null): Opened {
  if (main === own) return OPEN;
  try {
    if (checkoutOf(main) !== null) return OPEN;
    const why = whyHidden(main);
    return why === null ? NO_REPO : { opens: false, why, isRepo: true };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    if (isOfNoCheckout(main, error)) return NO_REPO;
    return { opens: false, why: error.message, isRepo: error instanceof NoGitInMain };
  }
}

/** Whether `error` is hive's refusal to run git in `folder`, in a repo that has no checkout there, as hasNoCheckout tells. A link to a bare repo makes that no repo of the space, but for the repo's own cards, with a commondir in it as without. */
export const isOfNoCheckout = (folder: string, error: unknown): error is NoGitInMain => error instanceof NoGitInMain && hasNoCheckout(folder, error);

/** What git would go by where hive refused to run it: the .git of the main folder, or the git folder itself. */
const goesBy = ({ folder, gitDir, inGitFolder }: NoGitInMain) => (inGitFolder ? gitDir : path.join(folder, ".git"));

/** Whether `error` is hive's refusal to run git in `folder`, where git would go by `holds`, a .git or a git folder itself, and the repo has no checkout, as a bare one. When git can't use the nearest one, it goes past it, maybe to a bare repo further up, and so by another. */
export const isOfBare = (folder: string, holds: string, error: unknown): boolean => isOfNoCheckout(folder, error) && goesBy(error) === holds;

/** The checkout that `folder`, where a link of a space leads, is in, as checkoutOf gives it, or null also where hive runs no git and the repo has none, as a bare one. */
export function linkedCheckout(folder: string): string | null {
  try {
    return checkoutOf(folder);
  } catch (error) {
    if (isOfNoCheckout(folder, error)) return null;
    throw error;
  }
}

/** Those of `links` that lead to a git checkout. */
const checkoutsOf = (links: Link[]) => links.filter(({ opens }) => opens);

/** Those of `links` that lead to a repo of the space, also one that hive can't use, for what only counts the repos or reads their files. */
const thereOf = (links: Link[]) => links.filter(({ isRepo }) => isRepo);

/** Those of `links` that hive can't use, each with why. */
const refusedOf = (links: Link[]): Refused[] => links.flatMap(({ link, why }) => (why === null ? [] : [{ link, why }]));

/** Another repo of a card's space, by the name of its link in the space's repos/, and its main folder. */
export interface OtherRepo {
  name: string;
  folder: string;
}

/**
 * The other repos of the space of the repo that `checkout` is of, which the
 * card's agents may read: each link in the space's repos/ that leads to a git
 * checkout other than the repo's own main folder, by name. One that is a repo
 * all the same though hive can't use it, as Opened has it, is there too, since
 * its files are only read, and its keys are to be kept from the agents. None when
 * the repo is in no space or in more than one, or when the spaces can't be read,
 * so that a card under way never fails on it.
 */
export function otherReposOf(checkout: string): OtherRepo[] {
  try {
    const space = spaceOf(checkout);
    const own = realpathSync.native(worktreesOf(checkout).repo);
    return thereOf(linksOf(space)).flatMap(({ link, main }) => (main === own ? [] : [{ name: link, folder: main! }]));
  } catch (error) {
    if (error instanceof HiveError) return [];
    throw error;
  }
}

/** Each link in the `repos` of the space in `space`. One whose name starts with a dot is left out unless it leads to a git checkout, as .dotfiles may, or hive can say why it can't use it, so that a stray .DS_Store counts for nothing. `own` is as openedAt takes it. */
function linksOf(space: string, own: string | null = null): Link[] {
  const links = linkNames(space).map((link) => {
    const main = ifThere(() => realpathSync.native(path.join(space, "repos", link)));
    return { link, main, ...(main === null ? NO_REPO : openedAt(main, own)) };
  });
  return links.filter(({ link, opens, why }) => !link.startsWith(".") || opens || why !== null);
}

/** The name of everything in the `repos` of the space in `space`, in order. */
function linkNames(space: string): string[] {
  return (ifThere(() => readdirSync(path.join(space, "repos"))) ?? []).sort();
}

/** What the space of a repo has to say to every agent on its cards, as spaceGuidance gives it. */
export interface SpaceGuidance {
  name: string;
  folder: string;
  /** The text of the space's CLAUDE.md, trimmed. */
  text: string;
  /** Each repo of the space, by its link in `repos`, with its main folder, and whether it is the card's own. One that is a repo all the same though hive can't use it, as Opened has it, is there too. Links that lead to no git checkout are left out. */
  repos: { name: string; main: string; own: boolean }[];
}

/** The text of the CLAUDE.md of the space of the repo that `checkout` is of, with the space's name and folder and its repos, or null when the repo is in no one space, or the file isn't there, can't be read or is blank. It is read each time, so a change to it counts for the next step. */
export function spaceGuidance(checkout: string): SpaceGuidance | null {
  let folder: string;
  try {
    folder = spaceOf(checkout);
  } catch (error) {
    if (error instanceof HiveError) return null;
    throw error;
  }
  const text = spaceClaudeMd(folder);
  if (text === null) return null;
  let repos: SpaceGuidance["repos"];
  try {
    const own = realpathSync.native(worktreesOf(checkout).repo);
    repos = thereOf(linksOf(folder, own)).map(({ link, main }) => ({ name: link, main: main!, own: main === own }));
  } catch (error) {
    if (error instanceof HiveError) return null;
    throw error;
  }
  return { name: path.basename(folder), folder, text, repos };
}

/** The text of the CLAUDE.md in the space's `folder`, trimmed, as each step of its cards is given it, or null when it isn't there, isn't a file, can't be read or is blank. */
function spaceClaudeMd(folder: string): string | null {
  let text: string;
  try {
    const file = path.join(folder, "CLAUDE.md");
    if (!statSync(file).isFile()) return null;
    text = readFileSync(file, "utf8").trim();
  } catch {
    return null; // A file that can't be read is none, so that it never stops a card.
  }
  return text === "" ? null : text;
}

/** The label in Linear that an issue in Todo needs for the watch to start it in the repo that `checkout` is of, as `Space/<name>` after the folder of the repo's space. It throws as spaceOf does. */
export function spaceLabel(checkout: string): string {
  return `Space/${path.basename(spaceOf(checkout))}`;
}

/**
 * The labels of all the spaces that a repo is in, or may be in, in order. `checkouts` are its main folder and all
 * of its worktrees that git lists. A link to any of them, or to a folder in one, leads to the repo, and a space may have it when hive can't
 * list the space's links or follow one of them. When hive can't list the spaces themselves, `all` is false, and the
 * labels are only of those whose folder is among `folders`. `names` has, by label, the names of the links in that space
 * that lead to the repo, or null when hive can't tell them all.
 */
export function spaceLabels(checkouts: string[], folders: string[]): { labels: string[]; all: boolean; names: Record<string, string[] | null> } {
  const own = checkouts.flatMap((checkout) => orUnread(() => ifThere(() => realpathSync.native(checkout)), null) ?? []);
  const isOwn = (at: string) => own.includes(at) || (own.some((root) => at.startsWith(`${root}/`)) && ownsFolder(own, at));
  const namesIn = (space: string) => orUnread(() => linkNames(space).filter((link) => {
    const at = ifThere(() => realpathSync.native(path.join(space, "repos", link)));
    return at !== null && isOwn(at);
  }), null);
  const all = path.join(homedir(), ".hive/spaces");
  const listed = orUnread(() => (ifThere(() => readdirSync(all)) ?? []).filter((name) => !name.startsWith(".")), null);
  const spaces = listed?.map((name) => path.join(all, name)) ?? folders.flatMap((folder) => orUnread(() => spaceAt(folder), null) ?? []);
  const names = Object.fromEntries(spaces.map((space) => [`Space/${path.basename(asOnDisk(space))}`, namesIn(space)] as const).filter(([, links]) => links === null || links.length > 0));
  return { labels: Object.keys(names).sort(), all: listed !== null, names };
}

/** The folder `space` of a space, by the name that it has on the disk, since a Mac finds it by a name in other capitals too. It is as given when that can't be told. */
export function asOnDisk(space: string): string {
  const given = path.resolve(space);
  const all = path.dirname(given);
  try {
    const entry = lstatSync(given);
    if (!entry.isSymbolicLink()) return path.join(all, path.basename(realpathSync.native(given)));
    // The real path of a link is where it leads, so its own name is only in the list.
    const name = readdirSync(all).find((name) => lstatSync(path.join(all, name)).ino === entry.ino);
    return name === undefined ? given : path.join(all, name);
  } catch {
    return given;
  }
}

/** Whether the folder `at`, which is in one of the checkouts `own` of a repo, is of that repo, and not of another one that is in there. When git can't tell, it goes by the nearest folder upwards that is a checkout of the repo or its git folder, or that is of another repo, since it has a `.git` or is a git folder itself. It throws a SpacesUnread when it can't look there. */
function ownsFolder(own: string[], at: string): boolean {
  try {
    const checkout = checkoutOf(at);
    if (checkout !== null) return own.includes(realpathSync.native(checkout));
  } catch {} // hive runs no git there, or the folder has just gone.
  const has = (folder: string, name: string) => ifThere(() => lstatSync(path.join(folder, name))) !== null;
  const roots = [...own, ...own.map((root) => path.join(root, ".git"))];
  for (let folder = at; !roots.includes(folder); folder = path.dirname(folder)) {
    if (has(folder, ".git") || (has(folder, "HEAD") && has(folder, "objects"))) return false; // The second is a bare repo.
  }
  return true;
}

/** What `read` gives, or `otherwise` when it throws a SpacesUnread. */
function orUnread<T, U>(read: () => T, otherwise: U): T | U {
  try {
    return read();
  } catch (error) {
    if (error instanceof SpacesUnread) return otherwise;
    throw error;
  }
}

/** A repo of a space, by its main folder and the names of all the links in the space's repos/ that lead there, in order. The first of them is its `name`. */
export interface LinkedRepo extends OtherRepo {
  links: string[];
}

/** A repo in its space, as repoInSpace gives it. */
export interface RepoInSpace {
  /** The space's name. */
  space: string;
  own: LinkedRepo;
  /** The space's other repos, by name. */
  others: LinkedRepo[];
  /** The space's links that hive can't use. An issue may be for the repo of one of them, so with any, the space counts as one with several repos here. */
  refused: Refused[];
  /** The label in Linear that names this repo, as `Repo/<name>`, which an issue needs to start here from Todo, or null when the space has one repo, where it needs none. */
  label: string | null;
}

/** The repos of the space in `space`, by name. Links that lead to no git checkout don't count, and a second link to a repo makes no second repo. */
export function linkedRepos(space: string): LinkedRepo[] {
  return reposOf(checkoutsOf(linksOf(space)));
}

/** The repos that `links`, each to a repo, lead to, each once. */
function reposOf(links: Link[]): LinkedRepo[] {
  const repos = new Map<string, LinkedRepo>();
  for (const { link, main } of links) {
    const known = repos.get(main!);
    if (known === undefined) repos.set(main!, { name: link, folder: main!, links: [link] });
    else known.links.push(link);
  }
  return [...repos.values()];
}

/** The repo that `checkout` is of, in its space, with the space's other repos, as linkedRepos gives them. It throws as spaceOf does. */
export function repoInSpace(checkout: string): RepoInSpace {
  const space = spaceOf(checkout);
  const { repo } = worktreesOf(checkout);
  const main = realpathSync.native(repo);
  const links = linksOf(space, main);
  const [repos, refused] = [reposOf(checkoutsOf(links)), refusedOf(links)];
  const own = repos.find(({ folder }) => folder === main);
  if (own === undefined) throw new HiveError(noSpace(repo, path.dirname(space))); // Its link went just now.
  const others = repos.filter((one) => one !== own);
  return { space: path.basename(space), own, others, refused, label: others.length + refused.length > 0 ? `Repo/${own.name}` : null };
}

/** The labels that an issue made for the repo that `checkout` is of needs for the repo's watch to start it from Todo: its space's, and its own where the space has several repos. It throws as spaceOf does. */
export function issueLabels(checkout: string): string[] {
  const { label } = repoInSpace(checkout);
  return [spaceLabel(checkout), ...(label === null ? [] : [label])];
}

/** Which repo an issue is for: this one, `other` with which, one that its `Repo/` label names and the space doesn't have, or no one can tell, since it has no `Repo/` label and the space has several repos. `label` is that label as the issue has it, which may name the repo by another link than the first. When it is that of a link that hive can't use, `why` says why. */
type IssueRepo = { is: "own" } | { is: "other"; repo: LinkedRepo; label: string } | { is: "unknown"; label: string; why: string | null } | { is: "unlabelled" };

/** Which repo of the space of `repo` an issue with `labels`, each as `Group/name`, is for, by its `Repo/` label, as repoNamedBy has it. */
export function repoOfIssue(labels: string[], { own, others, refused }: RepoInSpace): IssueRepo {
  const named = repoNamedBy(labels, [own, ...others]);
  if (named === null) return others.length + refused.length > 0 ? { is: "unlabelled" } : { is: "own" };
  if (named.repo === null) {
    const its = refusedBy(labels, refused);
    return its === undefined ? { is: "unknown", label: named.label, why: null } : { is: "unknown", label: `Repo/${its.link}`, why: its.why };
  }
  return named.repo === own ? { is: "own" } : { is: "other", repo: named.repo, label: named.label };
}

/** The first of `refused` that a `Repo/` label among `labels` names. */
const refusedBy = (labels: string[], refused: Refused[]) => refused.find(({ link }) => labels.includes(`Repo/${link}`));

/** The first of `repos` that a `Repo/` label among `labels` names, by any of the repo's links, with that label. The repo is null when such a label names none of them, and all of it is when there is no such label. */
function repoNamedBy(labels: string[], repos: LinkedRepo[]): { repo: LinkedRepo | null; label: string } | null {
  const named = labels.filter((one) => one.startsWith("Repo/"));
  if (named.length === 0) return null;
  for (const repo of repos) {
    const label = named.find((one) => repo.links.some((link) => one === `Repo/${link}`));
    if (label !== undefined) return { repo, label };
  }
  return { repo: null, label: named[0]! };
}

/** Why the watch of `repo` doesn't start an issue that is for `whose`, as repoOfIssue gives it, in words that come after `since`, or null when it is for that repo. */
export function whyNotHere(whose: IssueRepo, { space, label }: RepoInSpace): string | null {
  if (whose.is === "own") return null;
  if (whose.is === "other") return `it is for the repo ${whose.repo.name}, whose watch starts it from Todo`;
  if (whose.is === "unknown" && whose.why !== null) return `it has the label ${whose.label}, whose repo hive can't use: ${whose.why}`;
  if (whose.is === "unknown") return `it has the label ${whose.label}, and the space ${space} has no repo of that name`;
  return `it has no Repo label, and the space ${space} has several repos: give it ${label} to start it here`;
}

/**
 * The folder of the factory that the cards of the repo that `checkout` is of go
 * through: the one that its space names for that repo under `repo-factories`, or
 * else the space's `factory`, which a repo that is named there doesn't need. A
 * bare name or space:<name> is one of the space's own, and hive:<name> is none, since
 * hive ships no factories. repo:<name> is the one that the repo itself holds on
 * origin's default branch, for which origin is asked, and its folder is the one that
 * hive has written it into. It throws a HiveError that says what to do when spaceOf
 * does, when the space's hive.yaml can't be read or has a `repo-factories` that
 * isn't a mapping, when what it names for the repo is no factory that its source
 * has, when origin can't be asked for one of the repo's, or when the factory can't
 * be used, in whose place hive uses none from elsewhere. When the factory isn't
 * for the repo, it throws one with only the reason, as whyNotFor gives it. With
 * `fetch` false, it asks no network: one of the repo's is given as origin was last
 * fetched, which no card may go by, and a factory with nothing wrong but an import
 * that isn't fetched yet is given all the same.
 */
export function factoryOf(checkout: string, { fetch = true }: { fetch?: boolean } = {}): string {
  const space = spaceOf(checkout);
  const { factory, byRepo } = writtenFactories(space);
  const main = realpathSync.native(worktreesOf(checkout).repo);
  const link = namedLink(space, byRepo, main);
  const name = firstLink(space, main);
  const own = fetch ? asOnOrigin(name, main, checkout) : asLastFetched(name, main);
  const { folder, repos } = usable(link === undefined ? factoryNamed(space, factory, { own }) : factoryNamed(space, byRepo[link], { own, repo: link }), fetch);
  const why = whyNotFor(folder, repos, checkout);
  if (why !== null) throw new HiveError(why);
  return folder;
}

/** The name of the first of the links in the space's repos/ that lead to the repo whose main folder is `main`, with no link in its path, or that folder's own name when its link went just now. */
function firstLink(space: string, main: string): string {
  return linkNames(space).find((link) => orUnread(() => ifThere(() => realpathSync.native(path.join(space, "repos", link))), null) === main) ?? path.basename(main);
}

/** The folder of the factory that `factory` of the space in `space` names, for `own`, one of its repos that `repo-factories` doesn't name, and the repos that the factory is for, as whyNotFor takes them. It throws as factoryOf does for that repo, but for what spaceOf throws, and not for a repo that the factory isn't for. */
export function factoryOfSpace(space: string, own: RepoAt): { folder: string; repos: string[] } {
  return usable(factoryNamed(space, writtenFactories(space).factory, { own }));
}

/** That the factory called `factory`, which a space names, can't be used, with all that is wrong with it, for who words that in another way than the message does. */
export class UnusableFactory extends HiveError {
  readonly factory: string;
  readonly problems: string[];
  /** Whether that is only how the factory was last fetched, as RepoAt has it, and not that this computer can't keep it. */
  readonly isLastFetched: boolean;
  constructor({ name, holder, isUnkept }: ResolvedFactory, { message, problems }: FactoryError) {
    const [whose, why] = holder === undefined ? ["the space", message] : [`the repo ${holder.name}`, new FactoryError(`${pathOf(name)} of ${holder.main} on ${holder.branch}`, problems).message];
    super(`The factory ${name} that the space names is ${whose}'s own, and hive uses none of another place in its stead.\n${why}`);
    this.isLastFetched = holder?.isLastFetched === true && !isUnkept;
    this.factory = name;
    this.problems = problems;
  }
}

/** The folder of a factory that a space names, and the repos that it is for. It throws an UnusableFactory when the factory can't be used. With `fetch` false, one with nothing wrong but an import that isn't fetched yet doesn't throw, and is for the repos that its own factory.yaml names, which no import changes. */
function usable(named: ResolvedFactory, fetch = true): { folder: string; repos: string[] } {
  const { folder } = named;
  try {
    return { folder, repos: reposFor(named, fetch) };
  } catch (error) {
    if (!fetch && error instanceof FactoryError && error.problems.every(isNotFetched)) {
      const { repositories } = readSpec(folder).data as { repositories: { owner: string; name: string }[] }; // Its schema has passed it, or that would be a problem too.
      return { folder, repos: repositories.map(({ owner, name }) => `${owner}/${name}`) };
    }
    throw error instanceof FactoryError ? new UnusableFactory(named, error) : error;
  }
}

/** The repos that a factory that resolveFactory found is for, as whyNotFor takes them. It throws a FactoryError with all that is wrong with the factory when it can't be used. With `fetch` false, an import that isn't fetched yet is such a problem. */
export function reposFor({ folder, problems }: Pick<ResolvedFactory, "folder" | "problems">, fetch = true): string[] {
  if (problems !== undefined) throw new FactoryError(folder, problems);
  return readForCards(folder, { fetch }).factory.repos;
}

/** Whether `written`, what a hive.yaml names as a factory, names one that a repo holds. */
export const isHeld = (written: unknown): written is string => typeof written === "string" && written.startsWith(HELD) && written.slice(HELD.length).trim() !== "";

/** How a name of a factory that a repo holds starts in a space's hive.yaml, whatever the repo is called. */
const HELD = "repo:";

/** The repos of the space in `space` that go by its `factory`, each once, by the first of its links, as `at` gives them: those that hive can open and that `repo-factories` doesn't name. It throws as writtenFactories does, but for a hive.yaml that isn't there. */
export function goingByFactory(space: string, at: typeof asLastFetched = asOnOrigin): RepoAt[] {
  const { byRepo } = writtenOrNone(space);
  const mains = new Map<string, string>();
  for (const { name, main, opens } of mainsOf(space)) if (opens && !mains.has(main)) mains.set(main, name);
  return [...mains].filter(([main]) => !isNamedIn(space, byRepo, main)).map(([main, name]) => at(name, main));
}

/** Whether `byRepo` names the repo whose main folder is `main`, as namedLink tells. A link that can't be followed, as one that leads to itself, counts as one to another repo, so that it keeps nothing from being said of this one. */
function isNamedIn(space: string, byRepo: WrittenFactories["byRepo"], main: string): boolean {
  return linkNames(space).some((link) => Object.hasOwn(byRepo, link) && orUnread(() => ifThere(() => realpathSync.native(path.join(space, "repos", link))), null) === main);
}

/**
 * Where the repo that `checkout` is of holds the factories that a space names for
 * its cards, each as the path of a folder from the repo's root. A pull request that
 * changes one waits for the human, since it changes what the next card's agents are
 * told and may do. There are none for a repo in no space, or whose space has no
 * hive.yaml or names a factory from elsewhere. When hive can't tell, as when a
 * hive.yaml can't be used or a link in a space leads to itself, it is the folder
 * that all of a repo's factories are in, so that only a pull request that changes
 * one of these waits for that.
 */
export function ownFactoryPaths(checkout: string): string[] {
  const main = realpathSync.native(worktreesOf(checkout).repo);
  try {
    return spacesWith(main, path.join(homedir(), ".hive/spaces")).flatMap((space) => {
      const { factory, byRepo } = writtenOrNone(space);
      const link = namedLink(space, byRepo, main);
      const written = link === undefined ? factory : byRepo[link];
      return isHeld(written) ? [pathOf(written.slice(HELD.length))] : [];
    });
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return [HOLDS];
  }
}

/**
 * Why no card starts in the repo that `checkout` is of through a factory that is
 * for `repos`, each as owner/name, or null when one does. With no `repos`, the
 * factory is for any repo. `folder` is the factory's own folder, and not the one
 * that it was expanded into, which says nothing to a person. GitHub takes a name
 * in other capitals as the same repo, and so does this.
 */
export function whyNotFor(folder: string, repos: string[], checkout: string): string | null {
  if (repos.length === 0) return null;
  const repo = githubRepoOf(checkout);
  if (repo !== null && repos.some((one) => one.toLowerCase() === repo.toLowerCase())) return null;
  const all = repos.length === 1 ? repos[0]! : `${repos.slice(0, -1).join(", ")} and ${repos.at(-1)}`;
  return `${heldIn(folder) === null ? path.resolve(folder) : whoseFactory(folder)} is for ${all}, not for ${repo ?? `the repo in ${worktreesOf(checkout).repo}, which has no remote on GitHub`}`;
}

/** What to call the factory in `folder`, with whose it is, as in "the space acme's factory small" or "the repo web's factory small". One that is neither is called by its folder. It goes by the folder alone and reads nothing, so it also works for a run whose factory or space is gone. */
export function whoseFactory(folder: string): string {
  const full = path.resolve(folder);
  const held = heldIn(full);
  if (held !== null) return `the repo ${held.repo}'s factory ${held.name}`;
  const [parent, name] = [path.dirname(full), path.basename(full)];
  const space = path.dirname(parent);
  if (path.basename(parent) === "factories" && path.dirname(space) === path.join(homedir(), ".hive/spaces") && !path.basename(space).startsWith(".")) return `the space ${path.basename(space)}'s factory ${name}`;
  return `the factory in ${full}`;
}

/** Where a factory is from: the space's own, or one that a repo of the space holds, whose name is then beside it as `repo`. */
type Whose = "space" | "repo";

/** The factory that a space's hive.yaml names, for the space or for one of its repos, as `hive factories` lists it. */
interface NamedFactory {
  /** The factory, when what is named resolves to one that the space or the repo has. */
  uses?: { written: string; name: string; whose: Whose; repo?: string; folder: string; called: string };
  /** What is wrong with what is named, so that no card goes through it. When that is the factory, it is what factoryOf says. That the factory isn't for a repo is in `notFor` of the SpaceListing instead, but for a space's `factory` that is for none of the repos that go by it, when each of those can be read. */
  problem?: string;
  /** Only with a problem that keeps hive from telling whether a factory is named, and which: the hive.yaml can't be read or used, the repo can't be opened, or the problem is `lastFetched`. With any other problem and no `uses`, there is surely none that cards go through. */
  unsure?: true;
  /** Only with a problem with a factory that the repo holds itself, as origin was last fetched. A card that starts asks origin, so one may start all the same. */
  lastFetched?: true;
}

/** A NamedFactory, and when the factory can be used, its folder and the repos that it is for, or when it is there and can't be, all that is wrong with it. */
interface FoundFactory {
  listing: NamedFactory;
  found?: { folder: string; repos: string[] };
  problems?: string[];
}

/** A name under `repo-factories` of a space's hive.yaml. One that is no link to a repo's main folder, as isMisnamed tells, or to a repo that git can't open has only a problem. One that leads to where hive refuses to run git has no problem for that, though no card starts there. */
interface RepoListing extends NamedFactory {
  name: string;
  /** Only on a repo that `repo-factories` doesn't name, by the first of its links, when `factory` names one that each repo holds itself and several repos go by it. */
  byFactory?: true;
}

/** A space in ~/.hive/spaces, as `hive factories` lists it. Its `uses` and `problem` are about `factory` of its hive.yaml alone, and so not about a repo that has a factory of its own. It has neither when `factory` leads to another factory for each of several repos, which are then in `repos`. */
export interface SpaceListing extends NamedFactory {
  name: string;
  folder: string;
  /** Whether it has a CLAUDE.md that each step of its cards is given, as spaceClaudeMd says: false when it is missing, isn't a file, can't be read or is blank. */
  claudeMd: boolean;
  /** Each name under `repo-factories` of its hive.yaml, when there is any and the file can be read, and then each repo that is `byFactory`. */
  repos?: RepoListing[];
  /** Each repo, by its link in the space's repos/, that the factory its cards go by isn't for, whether `factory` or `repo-factories` names that, with why, as whyNotFor gives it. A repo with two links is in it by each. One that can't be read is left out. When `factory` is for none of the repos that go by it, and each of them can be read, those are left out, and the reasons are the space's `problem`. `lastFetched` is as in NamedFactory. */
  notFor?: NotFor[];
  /** Each commit of a shared repo that a factory which the space or one of its repos uses imports, when there is any, with the newest one that hive kept, as sharedOf gives it. */
  shared?: SharedImport[];
  /** The space's own factories, and then those that each of its repos holds. */
  factories: FactoryListing[];
}

/** A repo of a space, by its link, that its factory isn't for. */
interface NotFor {
  name: string;
  why: string;
  lastFetched?: true;
}

/** A factory that a space can name. */
export interface FactoryListing {
  name: string;
  whose: Whose;
  /** The repo that holds it, when one does. */
  repo?: string;
  /** Where hive reads it. That of one that a repo holds isn't there when something in it is no file. */
  folder: string;
  called: string;
  /** Whether it is the one that the space uses, or one of those when `factory` leads to one in each repo. */
  used: boolean;
  /** When it can be used. */
  graph?: FactoryGraph;
  /** When it can't, all that is wrong with it. */
  problems?: string[];
}

/** Each space in ~/.hive/spaces, by name: the folders there whose names don't start with a dot. None when there is no ~/.hive/spaces. It throws a HiveError when the spaces can't be read, but not for a space that can't be used, which says why in its problem. It asks no origin, so it reads the factories that a repo holds as origin was last fetched, and leaves out those of a repo where git can't tell them. */
export function listSpaces(): SpaceListing[] {
  const all = path.join(homedir(), ".hive/spaces");
  const names = (ifThere(() => readdirSync(all)) ?? []).filter((name) => !name.startsWith(".") && ifThere(() => statSync(path.join(all, name)).isDirectory()) === true).sort();
  const kept = keptNewest();
  return names.map((name) => {
    const space = path.join(all, name);
    const held = mainsOf(space).filter(({ main, opens }, i, all) => opens && all.findIndex((one) => one.main === main) === i).map(({ name, main }) => asLastFetched(name, main!));
    const { own, byFactory } = ofFactory(space, held);
    const named = own.listing;
    const byRepo = repoFactories(space);
    const repos = [...byRepo.map(({ name, listing }): RepoListing => ({ name, ...listing })), ...byFactory.map(({ name, listing }): RepoListing => ({ name, byFactory: true, ...listing }))];
    const { notFor, ...wrong } = whichNotFor(space, own, [...byRepo, ...byFactory]);
    const shared = sharedOf({ ...(named.uses === undefined ? {} : { uses: named.uses }), repos }, kept);
    const listing = (name: string, whose: Whose, folder: string, more: Pick<FactoryListing, "repo" | "problems"> = {}): FactoryListing => {
      const entry: FactoryListing = { name, whose, ...more, folder, called: whoseFactory(folder), used: [own, ...byFactory].some((one) => one.listing.uses?.folder === folder) };
      if (entry.problems !== undefined) return entry;
      // Not read again, since a fetch of what it imports can go another way the next time, and the two would then not agree.
      const failed = [own, ...byRepo, ...byFactory].find((one) => one.problems !== undefined && one.listing.uses?.folder === folder);
      if (failed !== undefined) return { ...entry, problems: failed.problems };
      try {
        entry.graph = graphOf(readForCards(folder).factory);
      } catch (error) {
        if (!(error instanceof FactoryError)) throw error;
        entry.problems = error.problems;
      }
      return entry;
    };
    return {
      name,
      folder: space,
      claudeMd: spaceClaudeMd(space) !== null,
      ...named,
      ...wrong,
      ...(repos.length === 0 ? {} : { repos }),
      ...(notFor.length === 0 ? {} : { notFor }),
      ...(shared.length === 0 ? {} : { shared }),
      factories: [
        ...ownFactories(space).map((one) => listing(one, "space", path.join(space, "factories", one))),
        ...held.flatMap((repo) => heldBy(repo).map(({ name, folder, problems }) => listing(name, "repo", folder, { repo: repo.name, ...(problems === undefined ? {} : { problems }) }))),
      ],
    };
  });
}

/** Each factory that `repo` holds, or none when git can't tell, as with no origin or a default branch that was never fetched, so that this keeps no space from being listed. What is wrong is said of a repo whose factory is named. */
function heldBy(repo: RepoAt): (HeldFactory & { name: string })[] {
  try {
    return repo.names().map((name) => ({ name, ...repo.held(name)! }));
  } catch {
    return []; // Any error, as one from git, which isn't a HiveError.
  }
}

/** What `factory` of the hive.yaml of the space in `space` names, as `own`. When that is one that each repo holds itself, it is that of the one repo of `held` that goes by it, and with several, `own` has nothing and `byFactory` has that of each, by the repo's name. */
function ofFactory(space: string, held: RepoAt[]): { own: FoundFactory; byFactory: (FoundFactory & { name: string })[] } {
  const named = (of: () => ResolvedFactory) => ({ own: namedFactory(of), byFactory: [] });
  let factory: unknown;
  let byRepo: WrittenFactories["byRepo"];
  try {
    ({ factory, byRepo } = writtenFactories(space));
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return named(() => {
      throw error;
    });
  }
  if (!isHeld(factory)) return named(() => factoryNamed(space, factory));
  const going = held.filter(({ main }) => !isNamedIn(space, byRepo, main));
  if (going.length < 2) return named(() => factoryNamed(space, factory, going[0] === undefined ? {} : { own: going[0] }));
  return { own: { listing: {} }, byFactory: going.map((own) => ({ name: own.name, ...namedFactory(() => factoryNamed(space, factory, { own })) })) };
}

/** What `find` gives as `hive factories` lists it, with why no card goes through it when it throws a HiveError or what it gives can't be used. */
function namedFactory(find: () => ResolvedFactory): FoundFactory {
  const listing: NamedFactory = {};
  try {
    const resolved = find();
    const { written, name, folder, whose, holder } = resolved;
    listing.uses = { written, name, whose, ...(holder === undefined ? {} : { repo: holder.name }), folder, called: whoseFactory(folder) };
    return { listing, found: usable(resolved) };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    listing.problem = error.message;
    if (error instanceof AsFetched || (error instanceof UnusableFactory && error.isLastFetched)) listing.lastFetched = true;
    if (error instanceof Untold || error instanceof SpacesUnread || listing.lastFetched) listing.unsure = true;
    return { listing, ...(error instanceof UnusableFactory && { problems: error.problems }) };
  }
}

/**
 * The `notFor` of the SpaceListing of the space in `space`, and its `problem` when
 * its factory `own` is for none of the repos that go by it. `byRepo` is what
 * repoFactories gives. A repo whose factory can't be used has that as its problem
 * already. One that can't be read is left out, but `own` may be for it, so there is
 * then no such `problem`. A link by which no card goes, as mainsOf leaves out,
 * doesn't keep it back. None is told when the space's links can't be read. So
 * nothing here keeps the spaces from being listed. The links are followed only
 * when a factory is for some repos alone. What is said of a factory that a repo
 * holds is so as origin was last fetched, and says that.
 */
function whichNotFor(space: string, own: FoundFactory, byRepo: (FoundFactory & { name: string })[]): { notFor: NotFor[] } & Pick<NamedFactory, "problem" | "unsure" | "lastFetched"> {
  if (![own, ...byRepo].some(({ found }) => found !== undefined && found.repos.length > 0)) return { notFor: [] };
  const mains = mainsOf(space);
  /** Each link whose repo goes by a factory that can be used, with why that isn't for the repo, or null when it is, or undefined when that can't be read. */
  const told = mains.flatMap(({ name, main, opens }): { name: string; by: FoundFactory; why?: string | null }[] => {
    // As namedLink has it: the first link to the repo that `repo-factories` names, whichever link this is.
    const link = mains.find((one) => (one.name === name || (main !== null && one.main === main)) && byRepo.some((repo) => repo.name === one.name))?.name;
    const by = byRepo.find((repo) => repo.name === link) ?? own;
    if (by.found === undefined) return [];
    if (!opens) return [{ name, by }];
    try {
      const why = whyNotFor(by.found.folder, by.found.repos, main);
      return [{ name, by, why: why !== null && isStale(by) ? `${why}, as last fetched` : why }];
    } catch {
      return [{ name, by }]; // git can't read its remotes.
    }
  });
  const byOwn = told.filter(({ by }) => by === own);
  const forNone = byOwn.length > 0 && byOwn.every(({ why }) => typeof why === "string");
  const notFor = told.flatMap(({ name, by, why }) => (typeof why !== "string" || (forNone && by === own) ? [] : [{ name, why, ...(isStale(by) && { lastFetched: true as const }) }]));
  if (!forNone) return { notFor };
  return { notFor, problem: [...new Set(byOwn.map(({ why }) => why))].join("\n"), ...(isStale(own) && { unsure: true as const, lastFetched: true as const }) };
}

/** Whether a factory that is listed is one that a repo holds, so that origin may have a newer one. */
const isStale = ({ found }: FoundFactory): boolean => found !== undefined && heldIn(found.folder) !== null;

/** A link in a space's repos/, by name, with the main folder of its repo. `opens` is false when there may be a repo there that hive can't read, with the folder that the link leads to, or null when it can't be followed. */
type MainLink = { name: string; main: string; opens: true } | { name: string; main: string | null; opens: false };

/** Each link in the repos/ of the space in `space`, in order. One by which no card goes is left out: one to another folder of a repo, such as a worktree, or to a folder or file that is no git checkout. So is one to such a folder in which git fails or hive runs none, but not one to what may be a repo's main folder there, as mayBeMain tells them apart. None when repos/ can't be read. */
function mainsOf(space: string): MainLink[] {
  let links: LinkOrWhy[];
  try {
    links = eachLink(space);
  } catch (error) {
    if (error instanceof SpacesUnread) return [];
    throw error;
  }
  return links.flatMap((link): MainLink[] => {
    const { name, main } = link;
    if (link.why !== null) return link.mayBeRepo ? [{ name, main, opens: false }] : [];
    try {
      return mainOf(link.main) === main ? [{ name, main: link.main, opens: true }] : [];
    } catch (error) {
      return mayBeMain(link.main, error) ? [{ name, main, opens: false }] : []; // git can't use its own .git, or can't list its worktrees.
    }
  });
}

/** The main folder of the repo that `folder`, which git opens, is in. It throws, as git does, when `folder` has a .git that git can't use. Git passes over such a one, and may have taken a repo further up in its place. */
function mainOf(folder: string): string {
  const own = path.join(folder, ".git");
  if (lstatSync(own, { throwIfNoEntry: false }) !== undefined) git(folder, "rev-parse", "--resolve-git-dir", own);
  return realpathSync.native(worktreesOf(folder).repo);
}

/** How a problem with a name itself under `repo-factories` starts, and not one with the repo or the factory. */
const namesFor = (name: string) => `Its hive.yaml names a factory for the repo ${name}, `;

/** That `name`, under `repo-factories` of a space's hive.yaml, is no repo of the space. */
const noSuchRepo = (name: string) => `${namesFor(name)}which the space doesn't have`;

/** Whether the problem of a RepoListing is that its name is no link to a repo's main folder. It is then a sentence of its own about the space's hive.yaml. */
export const isMisnamed = ({ name, problem }: RepoListing) => problem?.startsWith(namesFor(name)) === true;

/** Each name under `repo-factories` of the hive.yaml of the space in `space`, with the factory that is named for the cards of that repo. That of a repo that is named by several of its links is the same for each, as factoryOf has it. None when the file can't be used, which the space's own problem says. Only the links that are named are followed, so that no other one keeps the space from being listed. */
function repoFactories(space: string): (FoundFactory & { name: string })[] {
  let byRepo: WrittenFactories["byRepo"];
  try {
    ({ byRepo } = writtenFactories(space));
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return [];
  }
  return Object.keys(byRepo).map((name) => ({
    name,
    ...namedFactory(() => {
      const main = mainNamed(space, name);
      const link = namedLink(space, byRepo, main) ?? name;
      return factoryNamed(space, byRepo[link], { own: asLastFetched(firstLink(space, main), main), repo: link });
    }),
  }));
}

/** The main folder of the repo that the link `name` in the space's repos/ leads to, or the worktree that it leads to when hive refuses to run git there. It throws a HiveError with the problem of a RepoListing when the space has no such link, when it leads to no checkout or to another folder of one, by which no card goes, and when there is a repo that git can't open. */
function mainNamed(space: string, name: string): string {
  const leads = linkNames(space).includes(name) ? ifThere(() => realpathSync.native(path.join(space, "repos", name))) : null;
  if (leads === null) throw new HiveError(noSuchRepo(name));
  let main: string;
  try {
    git(leads, "rev-parse", "--show-toplevel");
    main = mainOf(leads);
  } catch (error) {
    if (error instanceof HiveError && !isOfNoCheckout(leads, error)) return leads;
    const closed = whyClosed(leads, error);
    throw closed === null ? new HiveError(noSuchRepo(name)) : new Untold(`hive can't open this repo: ${closed}`);
  }
  if (main !== leads) throw new HiveError(`${namesFor(name)}but its link leads to ${leads}, and not to the repo's main folder, which is ${main}. So no card goes by what is named there`);
  return main;
}

/** The names of the space's own factories, the folders in its factories/ but those whose names start with a dot. None when it has no factories/. */
export function ownFactories(space: string): string[] {
  const folder = path.join(space, "factories");
  return (ifThere(() => readdirSync(folder)) ?? [])
    .filter((name) => !name.startsWith(".") && ifThere(() => statSync(path.join(folder, name)).isDirectory()) === true)
    .sort();
}

/** The factories that `repo` holds, when it is given, and then the space's own when `space` is. */
export function listed(space?: string, repo?: RepoAt): string {
  const all = (names: string[]) => (names.length > 0 ? names.join(", ") : "none");
  return [
    ...(repo === undefined ? [] : [`The repo ${repo.name}'s own factories, in ${HOLDS}/ on ${repo.branch}: ${all(repo.names())}`]),
    ...(space === undefined ? [] : [`The space's own factories, in ${path.join(space, "factories")}: ${all(ownFactories(space))}`]),
  ].join("\n");
}

/** The folder of each space in `all` that has a link to the repo whose main folder is `repo`. The space whose folder is `but`, when it is given, is left out, and nothing in it is read. So is each folder whose name starts with a dot, which is no space, such as one that a killed hive left half-made or half-removed. */
export function spacesWith(repo: string, all: string, but?: string): string[] {
  const main = realpathSync.native(repo); // The native one gives a folder's name in its own capitals, however a link has them.
  return (ifThere(() => readdirSync(all)) ?? [])
    .filter((name) => !name.startsWith("."))
    .sort()
    .map((name) => path.join(all, name))
    .filter((space) => {
      if (space === but) return false;
      const repos = path.join(space, "repos");
      const links = ifThere(() => readdirSync(repos)) ?? []; // It may be a stray file.
      return links.some((link) => ifThere(() => realpathSync.native(path.join(repos, link))) === main);
    });
}

/** That the spaces can't be read, with why the file system gave, as `why`. */
export class SpacesUnread extends HiveError {
  readonly why: string;
  constructor(why: string) {
    super(`hive can't read your spaces, so it can't tell which factory this repo's cards go through: ${why}`);
    this.why = why;
  }
}

/** That hive can't tell which factory a space's hive.yaml names, for the space or for one of its repos, since the file can't be used or the repo can't be opened. That the file isn't there, or names none that there is, is no such error. */
class Untold extends HiveError {}

/** That a repo lacks the factory that is named for it, or that hive can't read it, as origin was last fetched. */
class AsFetched extends HiveError {}

/** What `read` gives, or null when what it reads isn't there. Any other failure is told, since a space that can't be read isn't one that is missing. */
function ifThere<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw new SpacesUnread(message);
  }
}

/** The designs on claude.ai that the hive.yaml of the space in `space` names under `design`, for all of the cards of its repos, by the same rules as a repo's. None when it isn't there, or names none. It throws a HiveError that names the file and says what is wrong when it isn't YAML or its `design` can't be taken. It is read each time, so a change to it counts for the next card or step. */
export function spaceDesigns(space: string): Designs {
  const file = path.join(space, "hive.yaml");
  const text = ifThere(() => readFileSync(file, "utf8"));
  if (text === null) return {};
  const unusable = (problems: string[]) => new HiveError(`${file} can't be used:\n${problems.map((problem) => `- ${problem}`).join("\n")}\nPut it right there. hive reads it again each time.`);
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    throw unusable([`it isn't YAML: ${(error as Error).message.split("\n")[0]}`]);
  }
  const problems: string[] = [];
  const designs = parseDesigns((Object(data) as Record<string, unknown>).design, problems);
  if (problems.length > 0) throw unusable(problems);
  return designs;
}

/** What the hive.yaml of a space says of factories, as written: `factory`, and `repo-factories`, by the name of a repo's link, as `byRepo`, which is empty when it has none. */
interface WrittenFactories {
  factory: unknown;
  byRepo: Record<string, unknown>;
}

/** What the hive.yaml of the space in `space` says of factories. It throws a HiveError that says what to do when the file isn't there, isn't YAML, or has a `repo-factories` that isn't a mapping. Its designs are read by spaceDesigns, and its other keys are no concern of hive's yet. */
function writtenFactories(space: string): WrittenFactories {
  const text = ifThere(() => readFileSync(path.join(space, "hive.yaml"), "utf8"));
  if (text === null) throw unusableFactory(space, { why: "isn't there" });
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    throw new Untold(unusableFactory(space, { why: `isn't YAML: ${(error as Error).message.split("\n")[0]!.replace(/[.:]$/, "")}` }).message);
  }
  const { factory, "repo-factories": byRepo } = Object(data) as Record<string, unknown>;
  if (byRepo === undefined || byRepo === null) return { factory, byRepo: {} };
  if (typeof byRepo !== "object" || Array.isArray(byRepo)) {
    throw new Untold(`${path.join(space, "hive.yaml")} has a repo-factories that isn't a mapping. It has to give each repo that it names, by its link in the space's repos/, a factory, in lines such as:\n  repo-factories:\n    <repo>: <factory>\n${listed(space)}`);
  }
  return { factory, byRepo: byRepo as Record<string, unknown> };
}

/** What writtenFactories gives, or that no factory is named when the space has no hive.yaml. */
function writtenOrNone(space: string): WrittenFactories {
  return ifThere(() => lstatSync(path.join(space, "hive.yaml"))) === null ? { factory: undefined, byRepo: {} } : writtenFactories(space);
}

/** That the hive.yaml of the space in `space` can't be used for the factory of its repos, or of only the one that `repo` names under `repo-factories`, with `why`, as words that follow the file's name, and the lines to write there. The factories that `holder` holds are listed too, when it is given, and `instead`, when it is, comes last, as NoFactory has it. */
function unusableFactory(space: string, { why, instead }: NoFactory, repo?: string, holder?: RepoAt): HiveError {
  const [whose, lines] = repo === undefined ? ["the space's repos", "a line such as:\n  factory: <factory>"] : [`the repo ${repo}`, `lines such as:\n  repo-factories:\n    ${repo}: <factory>`];
  return new HiveError([`${path.join(space, "hive.yaml")} ${why}. It has to name the factory that the cards of ${whose} go through, in ${lines}`, listed(space, holder), ...(instead ?? [])].join("\n"));
}

/** The factory that `written` names in the hive.yaml of the space in `space`, for all of its repos, or for only `repo`, as unusableFactory has it: its name with no prefix, its folder, and whose it is. A prefix before the first colon, space or repo, says that. `own` is the repo whose cards are to go through it, among whose factories repo:<name> is looked up. When that is as last fetched, what it throws is an AsFetched, but for a NoOrigin. */
function factoryNamed(space: string, written: unknown, { own, repo }: { own?: RepoAt; repo?: string } = {}): ResolvedFactory {
  try {
    const found = typeof written === "string" ? resolveFactory(space, written, { own, repo }) : { why: "names no factory" };
    if ("why" in found) throw unusableFactory(space, found, repo, isHeld(written) ? own : undefined);
    return found;
  } catch (error) {
    if (!isHeld(written) || !own?.isLastFetched || !(error instanceof HiveError) || error instanceof NoOrigin) throw error;
    throw new AsFetched(error.message);
  }
}

/** The first by name of the links in the space's repos/ that `byRepo` names and that lead to the repo whose main folder is `main`, with no link in its path, or undefined when none does. Only the names of links are looked at, so that no path is one. */
function namedLink(space: string, byRepo: WrittenFactories["byRepo"], main: string): string | undefined {
  const named = linkNames(space).filter((link) => Object.hasOwn(byRepo, link));
  return named.find((link) => ifThere(() => realpathSync.native(path.join(space, "repos", link))) === main);
}

/** The names in `byRepo` that cards of the space in `space` go by: for each repo that hive can open, the first of its links that is named, as namedLink has it. So a name that is no repo of the space isn't there, nor a later link to a repo whose first is named too, nor a link by which no card goes, as mainsOf leaves out. It throws a SpacesUnread when it can't read the links. */
export function namesCardsGoBy(space: string, byRepo: WrittenFactories["byRepo"]): string[] {
  linkNames(space); // It throws, where mainsOf would give none.
  const named = mainsOf(space).filter(({ name, opens }) => opens && Object.hasOwn(byRepo, name));
  return named.filter(({ main }, i) => named.findIndex((one) => one.main === main) === i).map(({ name }) => name);
}

/** A factory that a space's hive.yaml names, as resolveFactory finds it. */
interface ResolvedFactory {
  written: string;
  name: string;
  folder: string;
  whose: Whose;
  /** The repo that holds it, when one does. */
  holder?: RepoAt;
  /** Why hive has written no such folder, for one that a repo holds, as HeldFactory has it, and `isUnkept` too. */
  problems?: string[];
  isUnkept?: true;
}

/** Why what a hive.yaml names is no factory, as words that follow the file's name, such as "names no factory". */
export interface NoFactory {
  why: string;
  /** The lines that say how to give the space one of that name, as insteadOf has them, when there is such a way. They go at the end of what is said, since hive remote gives only the first sentence. */
  instead?: string[];
}

/** The factory that `written` would name in the hive.yaml of the space in `space`, which need not be there yet, or why it names none. It reads only which factories there are, and not whether they can be used. `own` is the repo among whose own factories repo:<name> is looked up, or not given when there is none, and it throws as that does when it can't read these. `repo` is the name of a link, when it is for only that repo. */
export function resolveFactory(space: string, written: string, { own, repo }: { own?: RepoAt | undefined; repo?: string | undefined } = {}): ResolvedFactory | NoFactory {
  if (written.trim() === "") return { why: "names no factory" };
  // Only a name in the list will do, so that no path is one.
  const ofSpace = (name: string): ResolvedFactory | null => (ownFactories(space).includes(name) ? { written, name, folder: path.join(space, "factories", name), whose: "space" } : null);
  const colon = written.indexOf(":");
  if (colon === -1) return ofSpace(written) ?? { why: `names the factory ${written}, which the space doesn't have`, ...insteadOf(space, written, repo) };
  const [prefix, name] = [written.slice(0, colon), written.slice(colon + 1)];
  if (name.trim() === "") return { why: "names no factory" };
  if (prefix === "space") return ofSpace(name) ?? { why: `names the factory ${written}, but the space has no factory ${name}` };
  if (prefix === "hive") return { why: `names the factory ${written}, but hive ships no factories`, ...insteadOf(space, name, repo) };
  if (isHeld(written)) {
    if (own === undefined) return { why: `names the factory ${written}, but the space has no repo that hive can open and that goes by factory` };
    const held = own.held(name);
    if (held === null) return { why: `names the factory ${written}, but the repo ${own.name} has no folder ${pathOf(name)} on ${own.branch}` };
    return { written, name, whose: "repo", holder: own, ...held };
  }
  return { why: `names the factory ${written}, but ${prefix}: is no prefix that hive knows. space:<name> names one of the space's own factories, and repo:<name> one that the repo holds` };
}

/** The `instead` of a NoFactory: the command that gives the space in `space`, or only its repo `repo`, a factory `name` of its own, which extends the shared one. It isn't checked here that there is a shared one, since only GitHub can tell, and --extend does. When the space has one of that name already, which --extend would refuse, it is the command that names that one. There is none for a name that no shared factory can have. */
function insteadOf(space: string, name: string, repo?: string): Pick<NoFactory, "instead"> {
  if (!ONE_FOLDER.test(name)) return {};
  const set = `hive space factory ${asWord(path.basename(space))}`;
  const flag = repo === undefined ? "" : ` --repo ${asWord(repo)}`;
  if (ownFactories(space).includes(name)) return { instead: [`The space has a factory ${name} of its own. To use it:`, `  ${set} space:${name}${flag}`] };
  return { instead: [`To give the space one of its own, if ${USUAL_SOURCE} has a factory ${name} for it to extend:`, `  ${set} --extend ${name}${flag}`] };
}

function noSpace(repo: string, all: string): string {
  return `${repo} is in no space, so hive can't tell which factory its cards go through. To make a space for it, with a name of your choice:
  hive space new <name> --repo "${repo}"
Its cards then go through a factory of the space's own, which extends factories/default of ${USUAL_SOURCE}. To extend another one there, add --factory <name>.
To put the repo in a space that you have already, link to it from the space's repos:
  ln -s "${repo}" "${path.join(all, "<name>")}/repos/"
The space gets the label Space/<name> in the Linear team that the repo's hive.yaml names in issues, as the watch makes it. A card in Todo needs that label to start.`;
}
