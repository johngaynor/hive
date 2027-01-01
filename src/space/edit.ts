// Makes and changes spaces, as the hive space commands do: hive space new makes
// one, with a factory of its own that extends a shared one, hive space factory
// sets the factory that it names, or with --repo sets or takes out the one that it
// names for a repo, and with --extend first gives the space such a factory of its
// own, hive space update moves those of its own to the newest commit of what they
// import, hive space design sets or takes out the link of a design that it names,
// and hive space remove deletes it. Each command checks all that it can before it
// writes anything, and refuses with a HiveError that says why what it was asked
// would leave a space that starts no card. Each gives back the change: new, factory
// and design, the lines of the space's hive.yaml that went and came and the links
// made and removed, and new, and factory with --extend, the files of the new
// factory too; update, the lines of each import file that went and came; remove,
// the links and own factories that went. Factory, and new for a factory that the
// repos hold, also say which of the space's repos the factory isn't for, and set it
// all the same, since a space can get its repos later. Each says what it left alone
// that the person may expect it to have changed. With dryRun, it checks the same
// and writes nothing.

import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isCollection, isMap, isNode, isPair, isScalar, isSeq, parse, parseDocument } from "yaml";
import { readRepo } from "../repo/commands.ts";
import { DESIGN_KINDS, parseDesigns } from "../repo/design.ts";
import { HiveError, saidBy } from "../error.ts";
import { hiveFolder } from "../files.ts";
import { filesIn } from "../factory/expand.ts";
import { asWord, inOneLine, plain, quoted } from "../plain.ts";
import { FactoryError, SPEC, readScorers, readSpec } from "../factory/factory.ts";
import { HOST, canBeRepo, fetchImport, folderOf, isOnlySettings, linkTo, readImports, withBundles } from "../factory/imports.ts";
import type { Import } from "../factory/imports.ts";
import { isThere, namesIn, readFile } from "../factory/read.ts";
import { SCHEMA_VERSION, mapping } from "../factory/schema.ts";
import { checkoutOf, git, whyHidden } from "../git/git.ts";
import { signed, worktreesIn } from "../git/place.ts";
import { readRun } from "../card/run-file.ts";
import { asOnOrigin } from "./repo-factory.ts";
import type { RepoAt } from "./repo-factory.ts";
import { USUAL_SOURCE, askNewest } from "./shared.ts";
import { ONE_FOLDER, SpacesUnread, eachLink, factoryOfSpace, followedRepos, goingByFactory, isHeld, isOfBare, isOfNoCheckout, linkedCheckout, linkedRepos, listed, namesCardsGoBy, ownFactories, repoCalled, reposFor, resolveFactory, spacesWith, whoseFactory, whyNotFor, whyUnopened } from "./space.ts";
import { linear, openIssues } from "../trackers/linear.ts";
import { watchOf } from "../watch/file.ts";
import { isWorktree, worktreesOf } from "../git/worktree.ts";

/** What a hive space command changed, or would change with dryRun. */
export interface SpaceChange {
  /** The space's name. */
  space: string;
  /** The space's folder. */
  folder: string;
  /** Whether it was written, which it isn't with dryRun. */
  written: boolean;
  /** With hive space new, but for a factory that the repos hold, and with hive space factory --extend, each file of the factory that the space got, by its path in the space. */
  files?: { file: string; text: string }[];
  /** With hive space update, each import file that moved to another commit, and none when there was nothing to move. */
  imports?: MovedImport[];
  /** The lines of the space's hive.yaml that went and that came. */
  hiveYaml: { removed: string[]; added: string[] };
  /** The links in the space's repos, each by its path in the space, and where it leads. */
  links: { made: { link: string; to: string }[]; removed: { link: string; to: string }[] };
  /** What it left as it was, that the person may expect it to have changed. */
  untouched: string[];
  /** With hive space factory, and with hive space new for a factory that the repos hold, why no card starts through the factory in each repo that it isn't for, as whyNotFor says it. It isn't there when hive found no such repo. A repo for which hive can't tell has a note in `untouched`. */
  notFor?: string[];
  /** The space's folder before and after, when it was renamed. */
  renamed?: { from: string; to: string };
  /** With hive space rename --label, the label in Linear before and after, or null when no team of the space's repos had one to rename. */
  label?: { from: string; to: string } | null;
  /** With hive space repo --add or --remove, the label in Linear of each repo, by name, such as Repo/web, when the space then has several and their issues need it. */
  repoLabels?: string[];
  /** With hive space repo --remove, when no link that is left leads to a repo, or may lead to one, so that no card of the space starts until it has a repo again. */
  noRepoLeft?: true;
}

/**
 * Makes the space `name` in ~/.hive/spaces, with a factory of its own, a hive.yaml
 * that names it, and a link in its repos to each repo whose main folder is in
 * `repos`, named after its folder. The factory is called `factory`, and extends the
 * one in factories/<factory> of the shared repo that `source` names, as
 * extendFactory says. It refuses a name that is taken or that is no folder's name, a
 * folder that is no repo's main folder, a repo that is named twice, one that
 * another space has, two whose folders have one name, and what extendFactory
 * refuses of `factory` and `source`. What needs no network is checked first, and
 * that the name is free, that each repo is there and that no other space has it also
 * right before the space is put in place. With several repos, it notes the label
 * that an issue of each needs to start from Todo or by a merge.
 *
 * With repo:<name> as `factory`, the space names that one, which each of the repos
 * is to hold itself, and gets none of its own. It refuses one that any of them
 * doesn't hold or can't use, and a `source` beside it. It names each repo that the
 * factory isn't for in `notFor`, notes each for which it can't tell, and makes the
 * space all the same. A factory of the space's own is for any repo.
 */
export function newSpace({ name, repos, factory = "default", source, dryRun = false }: { name: string; repos: string[]; factory?: string; source?: string; dryRun?: boolean }): SpaceChange {
  const all = path.join(homedir(), ".hive/spaces");
  const folder = path.join(all, name);
  const refuse = (why: string) => new HiveError(`The space ${name === "" ? "with no name" : name} can't be made, since ${why}`);
  checkName(name, all, refuse);
  const held = isHeld(factory);
  if (held && source !== undefined) throw refuse(`--source names the repo of a shared factory to extend, and --factory ${factory} names one that the repo holds itself, which extends nothing from there. Leave out --source.`);
  const bare = factory.slice(factory.indexOf(":") + 1);
  if (!held && bare !== factory && ONE_FOLDER.test(bare)) throw refuse(`--factory names a folder in the shared repo's factories/, with no prefix, and not "${factory}". Write --factory ${bare}.`);
  const shared = held ? null : sharedFactory("--factory", factory, source, refuse);

  const checkFreeRepo = (main: string) => {
    const others = spacesWith(main, all);
    if (others.length > 0) throw refuse(`the repo ${main} is in the space ${others.map((one) => path.basename(one)).join(" and ")} already, and no card starts in a repo that is in more than one:\n${others.map((one) => `  ${one}`).join("\n")}`);
  };
  const linked: { name: string; folder: string }[] = []; // Each repo by the name of its link, and its main folder.
  for (const repo of repos) {
    if (repo === "") throw refuse("--repo names no folder.");
    const main = mainFolder(path.resolve(repo), refuse, "--repo");
    if (linked.some((one) => one.folder === main)) throw refuse(`the repo ${main} is named twice`);
    checkFreeRepo(main);
    const called = path.basename(path.resolve(repo));
    const same = linked.find((one) => one.name === called);
    if (same !== undefined) throw refuse(repoNameTaken(name, called, same.folder));
    linked.push({ name: called, folder: main });
  }

  const named = held ? factory : `space:${factory}`;
  const how = { given: "--factory", list: (repo?: RepoAt) => listed(undefined, repo) };
  const factoryMade = shared === null ? undefined : withMade(shared, refuse, (made) => {
    checkFactory(folder, named, refuse, { ...how, made });
    return made;
  });
  const { unsure, ...told }: Told = held ? checkInEach(folder, named, refuse, how, linked.map((one) => asOnOrigin(one.name, one.folder))) : { unsure: [] };

  const yaml = parseDocument("");
  yaml.set("factory", named);
  const text = String(yaml);
  const several = linked.length > 1;
  const made = linked.map((one) => ({ link: path.join("repos", one.name), to: one.folder }));
  const change: SpaceChange = {
    space: name,
    folder,
    written: !dryRun,
    ...(factoryMade === undefined ? {} : { files: factoryMade.files }),
    hiveYaml: lineDiff("", text),
    links: { made, removed: [] },
    untouched: [
      `The label Space/${name} isn't made in Linear here. A hive watch of ${several ? "each" : "the"} repo makes it, in the team that the repo's hive.yaml names in issues, and an issue in Todo needs it to start.`,
      ...(several ? [repoLabelsNeeded(name, linked)] : []),
      ...unsure,
    ],
    ...told,
  };
  if (dryRun) return change;

  // Made in a folder that every listing skips, and then put in place, so that no half-made space is ever seen.
  mkdirSync(all, { recursive: true });
  const making = path.join(all, `.${name}.new-${process.pid}`);
  try {
    mkdirSync(path.join(making, "repos"), { recursive: true });
    if (factoryMade !== undefined) writeMade(path.join(making, "factories", factory), factoryMade);
    writeFileSync(path.join(making, "hive.yaml"), text);
    for (const one of linked) {
      const link = path.join(making, "repos", one.name);
      if (taken(link)) throw refuse(repoNameTaken(name, one.name, readlinkSync(link))); // The disk takes two different names for one, such as Api and api on most Macs.
      symlinkSync(one.folder, link);
    }
    for (const one of linked) checkFreeRepo(mainFolder(one.folder, refuse, "--repo")); // Once more, since the fetch can take long.
    if (taken(folder)) throw refuse(`${folder} is there already. Give it another name.`); // Made while this one was.
    renameSync(making, folder);
  } finally {
    rmSync(making, { recursive: true, force: true });
  }
  return change;
}

/** Why the space `space` can't have a repo whose folder is called `called`: its link to `other` has that name. */
function repoNameTaken(space: string, called: string, other: string): string {
  return `the space ${space} has a repo named ${called} already, which is ${other}. A repo is named after its folder, so rename one of the two folders.`;
}

/** The note on the labels of the space `space`, which has several `repos`: an issue needs that of its repo to start from Todo or by a merge. It gives the label of each repo, by name. */
function repoLabelsNeeded(space: string, repos: { name: string; folder: string }[]): string {
  return `The space ${space} now has several repos, so each of its issues needs the label of its repo to start: ${labelled(repos).map((one) => `${one.label} for ${one.folder}`).join(", ")}`;
}

/** The label in Linear of each of a space's several `repos`, with its main folder, by name. */
function labelled(repos: { name: string; folder: string }[]): { label: string; folder: string }[] {
  return [...repos].sort((one, other) => (one.name < other.name ? -1 : 1)).map(({ name, folder }) => ({ label: `Repo/${name}`, folder }));
}

/**
 * Renames the space `space` in ~/.hive/spaces to `to`. It refuses a space that
 * isn't there, a new name that is taken or that is no folder's name, a space
 * with a repo that it may not read, and a space with cards under way through
 * its own factories, which would lose them.
 * It says what it leaves as it was: the open issues that still have the old
 * label in Linear, and a watch to start again. With `label`, it renames the
 * label Space/<space> to Space/<to> first, in each Linear team that a repo of
 * the space names in its hive.yaml, and the folder only once that is done. It
 * asks every team before it renames in any, and renames back what it renamed
 * when a later one fails, so that a refusal or failure in Linear leaves the
 * labels and the folder as they were. `teams` has the teams that it asked, by
 * key, or none without `label`.
 */
export async function renameSpace({ space, to, dryRun = false, label = false }: { space: string; to: string; dryRun?: boolean; label?: boolean }): Promise<{ change: SpaceChange; teams: string[] }> {
  const all = path.join(homedir(), ".hive/spaces");
  const [from, folder] = [path.join(all, space), path.join(all, to)];
  const refuse = (why: string) => new HiveError(`The space ${space === "" ? "with no name" : space} can't be renamed${to === "" ? "" : ` to ${to}`}, since ${why}`);
  if (space === "" || space.includes("/") || space.includes("\0") || space.startsWith(".") || !isFolder(from)) throw refuse(`there is no space ${space === "" ? "with no name" : space} in ${all}.\n${spacesList(all)}`);
  checkName(to, all, refuse);
  const { repos, bare } = reposOf(from, refuse);
  const cards = cardsUnderWay(from, [...repos, ...bare], refuse);
  if (cards.length > 0) {
    throw refuse(`these cards are under way through the space's own factories, and would lose them:\n${cards.map((one) => `  ${one}`).join("\n")}\nFinish or stop those cards first.`);
  }

  const teams = label ? teamsToRename(repos, refuse) : [];
  const [old, now] = [`Space/${space}`, `Space/${to}`];

  const untouched = await leftFor(repos, space, to, label);
  const change: SpaceChange = { space, folder, written: !dryRun, hiveYaml: { removed: [], added: [] }, links: { made: [], removed: [] }, untouched, renamed: { from, to: folder } };
  if (!dryRun && taken(folder)) throw refuse(`${folder} is there already. Give it another name.`); // Made while this one was checked.

  // Linear is asked first, and the folder is renamed only once the labels are. One team is asked and renamed in at once, since there is no other to refuse after it.
  let having = teams;
  if (dryRun || teams.length > 1) {
    having = [];
    for (const team of teams) if ((await linearOrRefuse(() => linear.renameLabel!(team, old, now, true), refuse)) === "renamed") having.push(team);
  }
  const renamed: string[] = [];
  const putBack = () => labelsBack(renamed, { now, old, several: teams.length > 1 });
  for (const team of dryRun ? [] : having) {
    try {
      // "none" is a label of the whole workspace that the rename in a team before this one renamed for both.
      if ((await linearOrRefuse(() => linear.renameLabel!(team, old, now), refuse)) === "renamed") renamed.push(team);
    } catch (error) {
      if (!(error instanceof HiveError) || renamed.length === 0) throw error;
      throw new HiveError(`${error.message}\n${await putBack()}`);
    }
  }
  if (label) {
    const found = (dryRun ? having : renamed).length > 0;
    change.label = found ? { from: old, to: now } : null;
    if (found) untouched.unshift(...teams.filter((team) => !having.includes(team)).map((team) => `The Linear team ${team} has no label ${old} to rename.`));
  }
  if (dryRun) return { change, teams };
  try {
    renameSync(from, folder);
  } catch (error) {
    if (renamed.length === 0) throw error;
    throw refuse(`the folder couldn't be renamed: ${error instanceof Error ? error.message : String(error)}\n${await putBack()}`);
  }
  return { change, teams };
}

/** Renames the label `now` back to `old` in each of `teams`, and says for each that it did, or why it couldn't. It names the team when the space has `several`. It goes in the order that they were renamed in: the other way round, a label of the whole workspace that has its old name again would keep a team's own from getting its. */
async function labelsBack(teams: string[], { now, old, several }: { now: string; old: string; several: boolean }): Promise<string> {
  const said: string[] = [];
  for (const team of teams) {
    const where = several ? ` in the team ${team}` : "";
    try {
      await linear.renameLabel!(team, now, old);
      said.push(`The label ${now} in Linear was renamed back to ${old}${where}.`);
    } catch (error) {
      said.push(`The label in Linear is ${now} now${where}, and couldn't be renamed back to ${old}: ${error instanceof Error ? error.message : String(error)}\nRename it back by hand in Linear.`);
    }
  }
  return said.join("\n");
}

/** The Linear teams whose label hive space rename --label renames: each that the hive.yaml of one of the space's `repos` names in issues, once, in order. A repo that names none is passed over when another names one. It refuses, as `refuse` makes it, a space with no repo, one whose repos name no Linear team, and a repo whose hive.yaml can't be read, since its team can't be told. */
function teamsToRename(repos: string[], refuse: (why: string) => HiveError): string[] {
  if (repos.length === 0) throw refuse("the space has no repo, so hive can't tell which Linear team's label to rename. Give it one with hive space repo, or rename it without --label.");
  const named = repos.map((repo) => {
    try {
      return { repo, issues: readRepo(repo).issues };
    } catch (error) {
      if (!(error instanceof HiveError)) throw error;
      throw refuse(`the hive.yaml of ${repo} on origin couldn't be read, so hive can't tell which Linear team's label to rename: ${error.message}`);
    }
  });
  const teams = named.flatMap(({ issues }) => (issues !== null && linear.isPlace(issues) ? [issues] : []));
  if (teams.length > 0) return [...new Set(teams)].sort();
  if (named.length > 1) throw refuse(`none of the space's repos names a Linear team in issues, in its hive.yaml on origin, so there is no label in Linear to rename:\n${named.map(({ repo, issues }) => `  ${repo}: ${issues ?? "none"}`).join("\n")}\nRename it without --label.`);
  const { repo, issues } = named[0]!;
  throw refuse(`the hive.yaml of ${repo} on origin names no Linear team in issues${issues === null ? "" : `, but ${issues}`}, so there is no label in Linear to rename. Rename it without --label.`);
}

/** What `asked` gives from Linear, or a refusal, as `refuse` makes it, that says why Linear couldn't be asked. */
async function linearOrRefuse<T>(asked: () => Promise<T>, refuse: (why: string) => HiveError): Promise<T> {
  try {
    return await asked();
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    throw refuse(`the label in Linear couldn't be renamed: ${error.message}`);
  }
}

/**
 * The worktree of each card under way through one of the factories of the
 * space whose folder is `space`, in any of the repos at `folders`: those whose run
 * names a factory in the space's `factories/`, whatever step it is at, since the
 * watch may send back a card that has reached the end. It refuses as runIn does.
 */
function cardsUnderWay(space: string, folders: string[], refuse: (why: string) => HiveError): string[] {
  const factories = real(path.join(real(space), "factories"));
  const worktrees = new Set(folders.flatMap(worktreesAt)); // Two links may lead to one bare repo by two folders.
  return [...worktrees].filter((folder) => {
    const run = runIn(folder, refuse);
    if (run === null) return false;
    // Only the folder that holds the factory is resolved, since a factory of the space's may be a link to one outside it, and the run names it by the link.
    const inside = path.relative(factories, path.join(real(path.dirname(run.factory)), path.basename(run.factory)));
    return inside !== "" && !inside.startsWith("..") && !path.isAbsolute(inside);
  });
}

/** The folder of each worktree of the repo that `folder` is in. Where that has no checkout, as a bare repo, hive reads them from its git folder while hive runs no git there, since that has a commondir. */
function worktreesAt(folder: string): string[] {
  try {
    return worktreesOf(folder).worktrees.map((worktree) => worktree.folder);
  } catch (error) {
    if (!isOfNoCheckout(folder, error)) throw error;
    return worktreesIn(error.gitDir).map((worktree) => worktree.folder).filter(isWorktree);
  }
}

/** The run in the worktree `folder`, as readRun gives it. It refuses, as `refuse` makes it, when git can't use the worktree, such as one whose .git leads to where the repo was before. */
function runIn(folder: string, refuse: (why: string) => HiveError): ReturnType<typeof readRun> {
  try {
    return readRun(folder);
  } catch (error) {
    if (error instanceof HiveError) throw error;
    throw refuse(`git can't use the worktree ${signed(folder)}, so hive can't tell whether a card is under way there: ${saidBy(error)}\nPut that right first, or remove the worktree if you need nothing in it.`);
  }
}

/** Why git can't open the repo that `folder` is in, or null when it can. Where hive runs no git, it is null when the repo has no checkout there, since worktreesAt can tell its worktrees. */
function whyNoRepo(folder: string): string | null {
  try {
    git(folder, "rev-parse", "--git-dir");
    return null;
  } catch (error) {
    return isOfNoCheckout(folder, error) ? null : saidBy(error);
  }
}

/** Refuses `name` with what `refuse` makes of why, when it is empty, isn't the name of one folder in `all`, starts with a dot, or is taken there. */
function checkName(name: string, all: string, refuse: (why: string) => HiveError): void {
  if (name === "") throw refuse("a space needs a name.");
  if (name.includes("/") || name.includes("\0")) throw refuse(`its name has to be the name of one folder in ${all}, with no /.`);
  if (name.startsWith(".")) throw refuse(`hive skips the folders in ${all} whose names start with a dot, so its name can't.`);
  const folder = path.join(all, name);
  if (taken(folder)) throw refuse(`${folder} is there already. Give it another name.`);
}

/** The spaces there are, for one who named one that isn't there. */
function spacesList(all: string): string {
  const names = (isFolder(all) ? readdirSync(all) : []).filter((name) => !name.startsWith(".") && isFolder(path.join(all, name))).sort();
  return names.length === 0 ? "There are no spaces." : `The spaces are: ${names.join(", ")}`;
}

/** The main folder of each repo that the space whose folder is `space` links to in its `repos`, once each, in order, also when it has none or more than one. What leads to no git checkout is left out, such as a stray .DS_Store, a bare repo or a link that leads nowhere or to itself, but not a repo whose link starts with a dot, as .dotfiles. `bare` has each folder where a link leads to a repo that is left out so, a bare one or the .git of another, since a card may be under way in a worktree of it. It refuses, as `refuse` makes it, when it may not read the `repos` or what a link leads to, and when git can't open the git folder of a repo that is there. */
function reposOf(space: string, refuse: (why: string) => HiveError): { repos: string[]; bare: string[] } {
  const repos = path.join(space, "repos");
  const bare: string[] = [];
  const unread = (file: string, what: string, error: unknown) => refuse(`${file} can't be read, so hive can't tell ${what}: ${error instanceof Error ? error.message : String(error)}`);
  let links: string[];
  try {
    links = isFolder(repos) ? readdirSync(repos) : [];
  } catch (error) {
    throw unread(repos, "which repos the space has", error);
  }
  const mains = links.flatMap((link) => {
    const refused = (error: unknown) => unread(path.join(repos, link), "which repo it leads to", error);
    let main: string;
    let holds: string | null;
    try {
      main = realpathSync.native(path.join(repos, link));
      if (!isFolder(main)) return [];
      accessSync(main, constants.X_OK);
      holds = gitAbove(main);
    } catch (error) {
      if (["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "")) return []; // It leads nowhere, or to itself.
      throw refused(error);
    }
    if (holds === null) return []; // It is in no checkout.
    try {
      git(main, "rev-parse", "--resolve-git-dir", holds); // Git passes over a .git that it can't open, and may take a repo further up in its place.
      if (git(main, "rev-parse", "--is-inside-work-tree") !== "true" && checkoutOf(main) === null && whyHidden(main) === null) {
        bare.push(main); // It is a bare repo, or a repo's own .git, and not a repo whose core.worktree is another folder or that has files with core.bare on.
        return [];
      }
      return [real(worktreesOf(main).repo)];
    } catch (error) {
      if (isOfBare(main, holds, error)) {
        bare.push(main); // It is such a one, and has a commondir.
        return [];
      }
      throw refused(new Error(`git can't open ${holds}: ${saidBy(error)}`));
    }
  });
  return { repos: [...new Set(mains)].sort(), bare };
}

/** The git folder nearest to `folder`, whether or not git can open it, or null when there is none: a .git in it or in a folder above it, or one of those folders itself, which git knows by what it holds, as with a bare repo or a repo whose files are in another folder. One that lacks some of that still counts when a worktree of it is there. */
function gitAbove(folder: string): string | null {
  const own = path.join(folder, ".git");
  if (taken(own)) return own;
  if (["HEAD", "objects", "refs"].every((name) => taken(path.join(folder, name))) || worktreesIn(folder).some((worktree) => isWorktree(worktree.folder))) return folder;
  const above = path.dirname(folder);
  return above === folder ? null : gitAbove(above);
}

/** What renaming the space `space` to `to` leaves as it was for its `repos`, by their main folders: the open issues that keep the old label, once for each Linear team that they name, unless `labelled`, when the label is renamed too, and each watch that runs for one. */
async function leftFor(repos: string[], space: string, to: string, labelled: boolean): Promise<string[]> {
  const watches = repos.filter((repo) => watchOf(repo) !== null).map((repo) => `A hive watch runs for ${repo}. Start it again, so that it goes by the space's new name.`);
  if (labelled) return watches;

  const notes: string[] = [];
  const [old, now] = [`Space/${space}`, `Space/${to}`];
  const teams = new Map<string, string[]>(); // The repos that name each.
  for (const repo of repos) {
    try {
      const { issues } = readRepo(repo);
      if (issues !== null && linear.isPlace(issues)) teams.set(issues, [...(teams.get(issues) ?? []), repo]);
    } catch (error) {
      if (!(error instanceof HiveError)) throw error;
      notes.push(`The hive.yaml of ${repo} on origin couldn't be read, so hive can't tell whether open issues in Linear still have the label ${old}, which the watch of ${repo} won't start from Todo until they have ${now}: ${error.message}`);
    }
  }
  for (const team of [...teams.keys()].sort()) {
    const of = teams.get(team)!;
    const its = of.length === 1 ? `the watch of ${of[0]}` : `the watches of ${of.slice(0, -1).join(", ")} and ${of.at(-1)}`;
    try {
      const count = (await openIssues(team)).filter(({ labels }) => labels.includes(old)).length;
      const one = count === 1;
      notes.push(`${count} open ${one ? "issue" : "issues"} of the Linear team ${team} still ${one ? "has" : "have"} the label ${old}, so ${its} won't start ${one ? "it" : "them"} from Todo until ${one ? "it has" : "they have"} ${now}.`);
    } catch (error) {
      if (!(error instanceof HiveError)) throw error;
      notes.push(`How many open issues of the Linear team ${team} still have the label ${old} couldn't be read, and ${its} ${of.length === 1 ? "starts" : "start"} none of them from Todo until they have ${now}: ${error.message}`);
    }
  }
  return [...notes, ...watches];
}

/** The real path of `file`, or the path itself when it isn't there. */
function real(file: string): string {
  try {
    return realpathSync.native(file);
  } catch {
    return path.resolve(file);
  }
}

/** What hive space remove removed, or would remove with dryRun. */
export interface SpaceRemoval {
  /** The space's name. */
  space: string;
  /** The space's folder. */
  folder: string;
  /** Whether it was removed, which it isn't with dryRun. */
  removed: boolean;
  /** The links in the space's repos, each by its path in the space, and where it led. Only the links went, and never what they led to. */
  links: { removed: { link: string; to: string }[] };
  /** The names of the space's own factories, which went with it. */
  factories: string[];
  /** What it left as it was, that the person may expect it to have changed. */
  untouched: string[];
}

/** Deletes the space `name` in ~/.hive/spaces: its folder, the links in its repos and its own factories, and never a repo that a link leads to. It refuses a space that isn't there, one whose repos holds anything but links, one whose own factory a card under way in its repo goes through, and one with a factory of its own while git can't open one of its repos. */
export function removeSpace({ name, dryRun = false }: { name: string; dryRun?: boolean }): SpaceRemoval {
  const all = path.join(homedir(), ".hive/spaces");
  const folder = path.join(all, name);
  const refuse = (why: string) => new HiveError(`The space ${name === "" ? "with no name" : name} can't be removed, since ${why}`);
  if (name === "") throw refuse("a space needs a name.");
  if (name.includes("/") || name.includes("\0")) throw refuse(`a space's name is the name of one folder in ${all}, with no /.`);
  if (name.startsWith(".")) throw refuse(`hive skips the folders in ${all} whose names start with a dot, so no space's name does.`);
  const kind = lstatIn(folder);
  if (kind === null) throw refuse(`there is no space ${folder}.`);
  if (!kind.isDirectory()) throw refuse(`${folder} is no folder, so it is no space.`);

  // Each entry is looked at before anything goes, so that nothing but a link is ever deleted from repos.
  const repos = path.join(folder, "repos");
  const entries = lstatIn(repos)?.isDirectory() ? readdirSync(repos).sort() : [];
  const notLinks = entries.filter((entry) => !lstatSync(path.join(repos, entry)).isSymbolicLink()).map((entry) => `  ${path.join(repos, entry)}`);
  if (notLinks.length > 0) throw refuse(`what is in its repos has to be links to repos, and this is no link, which hive doesn't delete:\n${notLinks.join("\n")}\nMove it out of the space first.`);
  const own = ownFactories(folder);
  const links = entries.map((entry) => {
    const to = readlinkSync(path.join(repos, entry));
    let repo: string | null = null;
    let bare: string | null = null; // Where the link leads when that is a repo with no checkout there, whose cards may be under way all the same.
    try {
      const real = realpathSync.native(path.join(repos, entry));
      if (linkedCheckout(real) !== null || whyHidden(real) !== null) repo = worktreesOf(real).repo; // In the second, git goes on in the worktrees, so a card may be under way.
      let why = repo === null && own.length > 0 ? whyUnopened(real) : null; // Git may go on in the worktrees of such a repo too, but hive can't list them.
      if (repo === null && own.length > 0 && why === null && isFolder(real) && gitAbove(real) !== null) {
        bare = real;
        why = whyNoRepo(real); // Of one with no checkout, whyUnopened doesn't say it.
      }
      if (why !== null) throw refuse(`hive can't open the repo that repos/${entry} leads to, so it can't tell whether a card is under way there through the space's own factories, which would go with it: ${why}\nPut that right, or take that link out first: ${removeCommand(name, entry)}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; // A link that leads nowhere is removed all the same.
    }
    return { link: path.join("repos", entry), to, repo, at: repo ?? bare };
  });

  const underWay = [...new Set(links.flatMap(({ at }) => (at === null ? [] : underWayThrough(at, folder, refuse))))];
  if (underWay.length > 0) {
    throw refuse(`each of these cards is under way through the space's own factories, which would go with it:\n${underWay.map((one) => `  ${one}`).join("\n")}\nFinish each card first, or stop it with hive stop in its worktree.`);
  }

  const untouched: string[] = [];
  for (const { link, to, repo } of links) {
    if (repo === null) continue;
    untouched.push(`${to}, which ${link} led to, is still there, as it was.`);
    if (watchOf(repo) !== null) untouched.push(`A hive watch runs for ${repo}, and starts no card until the repo is in a space again.`);
  }
  untouched.push(`The label Space/${name} is left in Linear, on the issues that have it.`);
  const removal: SpaceRemoval = { space: name, folder, removed: !dryRun, links: { removed: links.map(({ link, to }) => ({ link, to })) }, factories: own, untouched };
  if (dryRun) return removal;

  // Taken out of the listings first, under a name that every listing skips, so that no half-removed space is ever seen. rmSync removes a link and never follows it.
  const removing = path.join(all, `.${name}.removing-${process.pid}`);
  renameSync(folder, removing);
  rmSync(removing, { recursive: true, force: true });
  return removal;
}

/** The worktree of each card of the repo that `at` is in that is under way through one of the own factories of the space in `space`. It refuses as runIn does. */
export function underWayThrough(at: string, space: string, refuse = (why: string) => new HiveError(why)): string[] {
  const own = [space, ifReal(space)].map((one) => path.join(one, "factories") + path.sep);
  return worktreesAt(at).filter((folder) => {
    const run = runIn(folder, refuse);
    return run !== null && own.some((factories) => path.resolve(run.factory).startsWith(factories));
  });
}

/** The real path of `folder`, or `folder` as it is when it can't be had. */
function ifReal(folder: string): string {
  try {
    return realpathSync.native(folder);
  } catch {
    return folder;
  }
}

/** What lstat says of `file`, or null when there is nothing there. */
function lstatIn(file: string): Stats | null {
  try {
    return lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** What `read` gives, or when the file system won't let it, it throws what `refuse` makes of why. */
function readOr<T>(read: () => T, refuse: (why: string) => HiveError): T {
  try {
    return read();
  } catch (error) {
    throw refuse(error instanceof SpacesUnread ? error.why : (error as Error).message);
  }
}

/** The real path of the git checkout that `link` leads to, or null when it leads nowhere, or to something else. It throws an error that says why when it can't tell: the link can't be followed, as when it leads to itself, or git finds no checkout, or only one further up, though there is a .git in the folder or above it, which git may only have no permission to read. */
function checkoutAt(link: string): string | null {
  let real: string;
  try {
    real = realpathSync.native(link);
    if (!statSync(real).isDirectory()) return null;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
  const top = linkedCheckout(real);
  for (let folder = real; ; folder = path.dirname(folder)) {
    const dotGit = path.join(folder, ".git");
    if (lstatSync(dotGit, { throwIfNoEntry: false }) !== undefined) {
      if (top === null) throw new Error(whyHidden(real) ?? `git finds no checkout there, though there is a ${dotGit}`);
      if (realpathSync.native(top) !== folder) throw new Error(`git finds the checkout ${top} there, and not one of ${dotGit}`); // It passes over a .git that it can't use.
      return real;
    }
    if (folder === path.dirname(folder)) return null;
  }
}

/** The command that takes the link `link` out of the space `space`, to copy into a shell. A name that starts with a dash would be read as a flag, so then both names come after a --. */
function removeCommand(space: string, link: string): string {
  return link.startsWith("-") || space.startsWith("-") ? `hive space repo --remove -- ${quoted(space)} ${quoted(link)}` : `hive space repo ${quoted(space)} --remove ${quoted(link)}`;
}

/** Makes the repo whose main folder is `repo` the one repo of the space `space`, in place of the links that its repos has, or with `repo` null takes them all out, or only the one named `only` when that is given, also when it is empty. With `add`, it keeps those links and makes one more. It refuses a space that isn't there, anything in its repos that is no link, which it won't remove, a folder that is no repo's main folder, and a repo that another space has, and with `add` also a repo that the space has and one whose name a link there has. With `only`, it refuses a name that is no link in its repos, and leaves everything else there alone, link or not. It refuses too when it can't read the space or its repos, or can't write to them, and when it can't read the other spaces to tell whether one has the repo. With `add`, it refuses a link there that it can't follow, and otherwise only notes that, for a link that goes and for one that stays. It notes each watch that runs for a repo that the space had or that it puts in, since that watch has to be started again, and with `add` the label that an issue of each repo needs to start from Todo or by a merge, once the space has several. Without a repo to put in, it gives those labels only as `repoLabels`, when several repos are left, and says when none is. */
export function changeRepo({ space: name, repo: given, only, add = false, dryRun = false }: { space: string; repo: string; only?: undefined; add?: boolean; dryRun?: boolean } | { space: string; repo: null; only?: string; add?: false; dryRun?: boolean }): SpaceChange {
  const all = path.join(homedir(), ".hive/spaces");
  const folder = path.join(all, name);
  const refuse = (why: string) => new HiveError(`The repo of the space ${name === "" ? "with no name" : name} can't be ${given === null ? "taken out" : "changed"}, since ${why}`);
  const isSpace = name !== "" && !name.includes("/") && !name.includes("\0") && !name.startsWith(".") && readOr(() => statSync(folder, { throwIfNoEntry: false }), (why) => refuse(`hive can't read ${folder}: ${why}`))?.isDirectory() === true;
  if (!isSpace) throw refuse(`there is no such space in ${all}. hive factories lists the spaces there are.`);

  const repos = path.join(folder, "repos");
  const unread = (why: string) => refuse(`hive can't read ${repos}: ${why}`);
  const there = readOr(() => lstatSync(repos, { throwIfNoEntry: false }), unread);
  if (there !== undefined && !there.isDirectory()) throw refuse(`${repos} is no folder. Move it out of the way, and run this again.`);
  const entries = there === undefined ? [] : readOr(() => readdirSync(repos).sort(), unread);
  const links = readOr(() => entries.filter((one) => lstatSync(path.join(repos, one)).isSymbolicLink()), unread);
  const linkTo = (one: string) => ({ link: path.join("repos", one), to: readOr(() => readlinkSync(path.join(repos, one)), unread) });
  if (only === undefined) {
    const notLinks = entries.filter((one) => !links.includes(one));
    if (notLinks.length > 0) throw refuse(`these in ${repos} are no links, and hive removes only links:\n${notLinks.map((one) => `  ${path.join(repos, one)}`).join("\n")}\nMove them out of repos, and run this again.`);
  } else if (!links.includes(only)) {
    // Only a name in the list will do, so that no path is one.
    const list = links.map(linkTo).map(({ link, to }) => `  ${link} → ${to}`);
    throw refuse(`"${only}" is the name of no link in its repos.\n${list.length === 0 ? "There are no links in it." : `The links in it:\n${list.join("\n")}`}`);
  }
  const going = add ? [] : only === undefined ? links : [only];
  const removed = going.map(linkTo);

  const touched = new Set<string>();
  const unfollowed: { one: string; why: string }[] = []; // The links that may lead to a repo, though hive can't tell.
  let hasRepo = given !== null;
  for (const one of links) {
    try {
      const checkout = checkoutAt(path.join(repos, one));
      if (checkout === null) continue; // It leads to no repo, so no watch runs for it.
      touched.add(checkout);
      if (!going.includes(one)) hasRepo = true;
    } catch (error) {
      unfollowed.push({ one, why: (error as Error).message });
    }
  }

  const untouched: string[] = [];
  let made: { link: string; to: string } | null = null;
  let repoLabels: string[] | null = null;
  if (given !== null) {
    if (given === "") throw refuse("it names no folder.");
    const main = mainFolder(path.resolve(given), refuse, "hive space repo");
    const others = readOr(() => spacesWith(main, all, folder), (why) => refuse(`hive can't read the other spaces, so it can't tell whether one of them has the repo already: ${why}`));
    if (others.length > 0) throw refuse(`the repo ${main} is in the space ${others.map((one) => path.basename(one)).join(" and ")} already, and no card starts in a repo that is in more than one:\n${others.map((one) => `  ${one}`).join("\n")}`);
    const called = path.basename(path.resolve(given));
    made = { link: path.join("repos", called), to: main };
    if (add) {
      const [closed] = unfollowed;
      if (closed !== undefined) throw refuse(`hive can't read where repos/${closed.one} leads, so it can't tell which repos the space would have: ${closed.why}\nLet hive read it, or take that link out first: ${removeCommand(name, closed.one)}`);
      const had = linkedRepos(folder); // It can follow each link, since checkoutAt could.
      const same = had.find((one) => one.folder === main);
      if (same !== undefined) throw refuse(`the space ${name} has the repo ${main} already, as repos/${same.name}`);
      const link = path.join(repos, called);
      if (taken(link)) {
        const leads = real(link);
        const other = had.some((one) => one.folder === leads) ? leads : readlinkSync(link);
        throw refuse(repoNameTaken(name, called, other));
      }
      const now = [...had, { name: called, folder: main }];
      if (now.length > 1) {
        untouched.push(repoLabelsNeeded(name, now));
        repoLabels = labelled(now).map(({ label }) => label);
      }
    }
  } else {
    const left = followedRepos(folder, going); // Not linkedRepos, which throws on a link that leads to itself, and would so stop the change.
    if (left.length > 1) repoLabels = labelled(left).map(({ label }) => label);
  }

  if (going.length > 0 || made !== null) {
    const changes = there === undefined ? folder : repos;
    readOr(() => accessSync(changes, constants.W_OK | constants.X_OK), (why) => refuse(`hive can't write to ${changes}: ${why}`));
  }

  for (const { one, why } of unfollowed) {
    const [leads, unsure] = going.includes(one) ? ["led", ""] : ["leads", "whether the space has a repo there, or "];
    untouched.push(`hive can't read where repos/${one} ${leads}, so it can't tell ${unsure}whether a hive watch runs there that has to be started again: ${why}`);
  }
  if (made !== null) touched.add(made.to);
  for (const checkout of touched) {
    const watch = watchOf(checkout);
    if (watch !== null) untouched.push(`A hive watch runs for ${checkout} (pid ${watch.pid}), started before this change: stop it and start it again, so that it watches the space as it is now.`);
  }
  const mayHaveRepo = hasRepo || unfollowed.some(({ one }) => !going.includes(one));
  if (!mayHaveRepo) untouched.push(`No card starts in the space ${name} until it has a repo again. To add one: hive space repo "${name}" "<repo's main folder>"`);

  const change: SpaceChange = { space: name, folder, written: !dryRun, hiveYaml: { removed: [], added: [] }, links: { made: made === null ? [] : [made], removed }, untouched, ...(repoLabels === null ? {} : { repoLabels }), ...(mayHaveRepo ? {} : { noRepoLeft: true as const }) };
  if (dryRun) return change;
  for (const one of going) unlinkSync(path.join(repos, one)); // Only the link, never what it leads to.
  if (made !== null) {
    mkdirSync(repos, { recursive: true });
    symlinkSync(made.to, path.join(folder, made.link));
  }
  return change;
}

/** Sets the factory that the hive.yaml of the space `space` in ~/.hive/spaces names to `factory`, as it is written: a bare name, space:<name> or repo:<name>. That last one is looked up in each repo that goes by it, and refused when one of them doesn't hold it or can't use it, or when there is none that hive can open. The file's comments and other keys stay as they were, and a space with no hive.yaml gets one. It refuses a space that isn't there, a hive.yaml that hive can't edit, and a factory that isn't there or that can't be used. Cards under way keep the factory that they started with, since each run keeps its factory's folder. It names each repo of the space that the factory isn't for in `notFor`, also one that `repo-factories` names another for, notes each for which it can't tell, and sets it all the same. */
export function setFactory({ space, factory, dryRun = false }: { space: string; factory: string; dryRun?: boolean }): SpaceChange {
  return setFactoryTo({ space, factory, dryRun });
}

/** Does what setFactory says, also for a factory that is only `made` yet, which it then puts in the space too. */
function setFactoryTo({ space, factory, dryRun, made }: { space: string; factory: string; dryRun: boolean; made?: Made }): SpaceChange {
  const refuse = refusal(space);
  const { folder, file, before, doc } = spaceYaml(space, refuse);
  const how = { given: null, list: (repo?: RepoAt) => listed(folder, repo), made };
  const { unsure, ...told } = isHeld(factory) ? checkInAll(folder, factory, refuse, how) : notForAnyIn(folder, checkFactory(folder, factory, refuse, how));

  doc.set("factory", factory);
  const after = String(doc);
  const change: SpaceChange = {
    space,
    folder,
    written: !dryRun,
    ...(made === undefined ? {} : { files: made.files }),
    hiveYaml: lineDiff(before, after),
    links: { made: [], removed: [] },
    untouched: [`Cards under way keep the factory that they started with. Only the cards that start from now on go through ${factory}.`, ...takenOver(doc, made), ...unsure],
    ...told,
  };
  if (!dryRun) write({ folder, file, before }, after, refuse, made);
  return change;
}

/** Sets the factory that the hive.yaml of the space `space` in ~/.hive/spaces names under repo-factories for its repo `repo`, by the name of any of the repo's links, to `factory`, as setFactory does, or with a null factory takes the repo out, and repo-factories with it when it is left empty. A repo that is named there already, also by another of its links, has that entry changed, the first by name when there are several, since hive goes by that one. Taking it out takes out all of them, so that none takes its place, and says why no card of the repo starts then when the space's own factory is missing or can't be used. It refuses what setFactory does, a name that is no repo of the space or whose link can't be used, as repoCalled says, and a repo-factories that isn't a mapping. Taking out a repo that isn't named there writes nothing, and says so. When the factory that the repo's cards then go by isn't for the repo, `notFor` says so, a note says when hive can't tell, and the change is made all the same. */
export function setRepoFactory({ space, repo, factory, dryRun = false }: { space: string; repo: string; factory: string | null; dryRun?: boolean }): SpaceChange {
  return setRepoFactoryTo({ space, repo, factory, dryRun });
}

/** Does what setRepoFactory says, also for a factory that is only `made` yet, which it then puts in the space too. */
function setRepoFactoryTo({ space, repo, factory, dryRun, made }: { space: string; repo: string; factory: string | null; dryRun: boolean; made?: Made }): SpaceChange {
  const refuse = refusal(space, repo, factory === null ? "taken out" : "set");
  const { folder, file, before, doc } = spaceYaml(space, refuse);
  const { links, folder: main } = repoCalled(folder, repo);
  const own = asOnOrigin(links[0]!, main);
  let told: Told = factory === null ? { unsure: [] } : notForAny(checkFactory(folder, factory, refuse, { given: null, list: (held) => listed(folder, held), made, repo }, own), [main]);

  const named = doc.get("repo-factories", true);
  const blank = named === undefined || named === null || (isScalar(named) && named.value === null) || (isMap(named) && named.items.length === 0);
  if (!blank && !isMap(named)) throw refuse(`repo-factories in ${file} isn't a mapping of the space's repos to their factories. ${BY_HAND}`);
  // The keys as the file has them, in the order of the repo's links. One may be a number, such as 123, which hive reads as the link of that name.
  const keys = isMap(named) ? named.items.map(({ key }) => key) : [];
  const entries = links.flatMap((link) => keys.filter((key) => isScalar(key) && key.value !== null && String(key.value) === link));

  let next = `Only the cards of the repo ${repo} that start from now on go through ${factory}.`;
  if (factory === null) {
    if (!isMap(named) || entries.length === 0) {
      return { space, folder, written: false, hiveYaml: { removed: [], added: [] }, links: { made: [], removed: [] }, untouched: [`The space ${space} names no factory for the repo ${repo}, so nothing was written.`] };
    }
    for (const key of entries) named.delete(key);
    if (named.items.length === 0) doc.delete("repo-factories");
    const back = factoryOrWhy(folder, own);
    if ("why" in back) next = `No card of the repo ${repo} starts from now on, until the space's factory can be used:\n${back.why}`;
    else {
      told = notForAny(back, [main]);
      if (told.notFor !== undefined) next = `No card of the repo ${repo} starts from now on, since the space's factory isn't for it.`;
      else if (told.unsure.length > 0) next = `The cards of the repo ${repo} that start from now on go by the space's factory again, if that is for the repo.`;
      else next = `The cards of the repo ${repo} that start from now on go through the space's factory again.`;
    }
  } else if (blank || !isMap(named)) {
    // A new mapping, since a key with no value takes no entry, and {} would stay on one line. It keeps the comments of what was there.
    const fresh = doc.createNode({ [repo]: factory });
    if (isNode(named)) fresh.commentBefore = [named.commentBefore, named.comment].filter((comment) => typeof comment === "string").join("\n") || null;
    doc.set("repo-factories", fresh);
  } else named.set(entries[0] ?? repo, factory);
  const after = String(doc);
  const { unsure, ...rest } = told;
  const others = takenOver(doc, made);
  if (others.length > 0) next = `The cards of the repo ${repo} that start from now on go through ${factory}.`; // And so do others.
  const change: SpaceChange = {
    space,
    folder,
    written: !dryRun,
    ...(made === undefined ? {} : { files: made.files }),
    hiveYaml: lineDiff(before, after),
    links: { made: [], removed: [] },
    untouched: [`Cards under way keep the factory that they started with. ${next}`, ...others, ...unsure],
    ...rest,
  };
  if (!dryRun) write({ folder, file, before }, after, refuse, made);
  return change;
}

/** Makes the HiveError that says why the factory of the space `space`, or of only its repo `repo`, can't be `verb`, which is set or taken out. */
function refusal(space: string, repo?: string, verb = "set"): (why: string) => HiveError {
  const whose = `${repo === undefined ? "" : `the repo ${repo} of `}the space ${space === "" ? "with no name" : space}`;
  return (why) => new HiveError(`The factory of ${whose} can't be ${verb}, since ${why}`);
}

/** The import file of a factory that withMade makes. */
const BASE = "imports/base.yaml";

/** A factory in factories/<name> of a shared repo, at `commit`, or else at the newest of its default branch. */
interface SharedFactory {
  name: string;
  owner: string;
  repo: string;
  commit?: string | undefined;
}

/** A factory of a space's own that is made and checked, and not in the space yet: its name there, the folder that it is in until then, and its files as a change has them. */
interface Made {
  name: string;
  folder: string;
  files: NonNullable<SpaceChange["files"]>;
}

/**
 * Gives the space `space` in ~/.hive/spaces a factory `extend` of its own, which
 * extends the one in factories/<extend> of a shared repo, and has the space's
 * hive.yaml name it, as setFactory does, or with `repo` for only that repo, as
 * setRepoFactory does. `source` is <owner>/<repo>, with @<sha> for another commit
 * than the newest of its default branch. The factory selects the bundle of that
 * name and each automation and scorer that the shared one has in its own folder at
 * the commit, and none that it imports itself. Of the shared factory.yaml it takes
 * only the name and the workerDefaults, and those of no settings block. It refuses
 * what those two do, a name that is taken or that can't be one folder's, a source
 * that is no such thing, and a commit that GitHub can't be asked for. What needs no
 * network is checked first. The factory is made outside the space, and put there
 * only once it is known that a card can go through it.
 */
export function extendFactory({ space, extend, source, repo, dryRun = false }: { space: string; extend: string; source?: string; repo?: string; dryRun?: boolean }): SpaceChange {
  const refuse = refusal(space, repo);
  const { folder } = spaceYaml(space, refuse);
  if (repo !== undefined) repoCalled(folder, repo);
  const shared = sharedFactory("--extend", extend, source, refuse);
  checkFree(folder, extend, space, refuse, repo);

  const factory = `space:${extend}`;
  return withMade(shared, refuse, (made) => (repo === undefined ? setFactoryTo({ space, factory, dryRun, made }) : setRepoFactoryTo({ space, repo, factory, dryRun, made })));
}

/** The shared factory that `name`, which `flag` gave, and `source` name, as extendFactory takes them. It throws what `refuse` makes of why they name none. It asks no network. */
function sharedFactory(flag: string, name: string, source = USUAL_SOURCE, refuse: (why: string) => HiveError): SharedFactory {
  if (!ONE_FOLDER.test(name)) throw refuse(`${flag} has to give the name of one folder in the shared repo's factories/, such as default, and not "${name}".`);
  const [, owner = "", repo = "", commit] = /^([^/@]+)\/([^/@]+)(?:@([0-9a-f]{40}))?$/.exec(source) ?? [];
  if (!canBeRepo(owner, repo)) throw refuse(`--source has to be <owner>/<repo> on ${HOST}, or <owner>/<repo>@<the commit's 40-character SHA>, and not "${source}".`);
  return { name, owner, repo, commit };
}

/** What `use` gives for a factory that extends the shared one, which it is given made, in a folder that is there only until it returns. It throws what `refuse` makes of why the factory can't be made, such as that GitHub can't be asked. Whether a card can go through it is for `use` to check. */
function withMade<T>({ name, owner, repo, commit: given }: SharedFactory, refuse: (why: string) => HiveError, use: (made: Made) => T): T {
  const making = folderToMakeIn(refuse);
  try {
    const newest = given === undefined ? askNewest()(owner, repo) : { commit: given };
    if ("why" in newest) throw refuse(newest.why);
    const { commit } = newest;
    const at = `factories/${name}`;
    const fetched = fetchImport({ file: BASE, host: HOST, owner, repo, commit, path: at });
    if ("problem" in fetched) throw refuse(fetched.problem);
    const texts = textsOf(fetched.folder, name, { owner, repo, commit }, refuse);
    const made: Made = { name, folder: path.join(making, name), files: Object.entries(texts).map(([file, text]) => ({ file: `${at}/${file}`, text })) };
    writeMade(made.folder, made);
    return use(made);
  } finally {
    rmSync(making, { recursive: true, force: true });
  }
}

/** Makes an empty folder for withMade to make a factory in. It is in ~/.hive, since the tests' sandbox lets them write in the temporary folders, and so put a link there that hive would write through, or change the factory once it is checked. It throws what `refuse` makes of why it can't. */
function folderToMakeIn(refuse: (why: string) => HiveError): string {
  try {
    return mkdtempSync(path.join(hiveFolder("extending"), "factory-"));
  } catch (error) {
    throw refuse(`hive can't make the factory in ${path.join(homedir(), ".hive/extending")} first: ${saidBy(error)}`);
  }
}

/** Throws what `refuse` makes of why the space `space`, whose folder is `folder`, has no room for a factory `name` of its own, such as that it has one already. */
function checkFree(folder: string, name: string, space: string, refuse: (why: string) => HiveError, repo?: string): void {
  const all = path.join(folder, "factories");
  if (!taken(all)) return;
  if (!isFolder(all)) throw refuse(`${all} is no folder.`);
  const own = path.join(all, name);
  if (ownFactories(folder).includes(name)) throw refuse(`the space has a factory ${name} already, in ${own}. To use it: hive space factory ${asWord(space)} space:${name}${repo === undefined ? "" : ` --repo ${asWord(repo)}`}`);
  if (taken(own)) throw refuse(`${own} is there already, and hive finds no factory of that name there. Rename it or move it away, and then run this again.`); // Such as a file, or on most Macs a folder Default for the name default.
}

/** The files of a factory that extends factories/<name> of a shared repo at a commit, whose files are in `root`, each by its path in the factory. It throws what `refuse` makes of a link there, which could lead out of the commit, and of an automation or a scorer that can't be selected. What else is wrong with the shared factory shows once the new one is read. */
function textsOf(root: string, name: string, { owner, repo, commit }: { owner: string; repo: string; commit: string }, refuse: (why: string) => HiveError): Record<string, string> {
  const at = `factories/${name}`;
  const folder = path.join(root, at);
  const where = `of ${owner}/${repo} at ${commit}`;
  const link = linkTo(root, `${at}/${SPEC}`);
  if (link !== null) throw refuse(isLinkThere(link, where));
  const { automations, scorers } = partsOf(root, at, where, refuse);

  const spec = mapping(readSpec(folder).data) ?? {};
  const defaults = Object.entries(mapping(spec.workerDefaults) ?? {});
  const lines = (...all: string[]) => `${all.join("\n")}\n`;
  const selecting = (kind: string, names: string[]) => (names.length === 0 ? [] : [`${kind}: { include: ${inFlow(names)} }`]);
  return {
    [SPEC]: lines(
      `schemaVersion: "${SCHEMA_VERSION}"`,
      `name: ${inFlow(typeof spec.name === "string" ? spec.name : name)}`,
      "repositories: []",
      "workerDefaults:",
      ...(defaults.length === 0 ? [["harness", { type: "claude-code", model: "" }] as const] : defaults).map(([key, value]) => `  ${inFlow(key)}: ${inFlow(value)}`),
      "blueprint:",
      `  extends: base/${name}`,
    ),
    [BASE]: lines(`source: ${owner}/${repo}@${commit}`, `path: ${at}`, `bundles: ${inFlow([name])}`, ...selecting("automations", automations), ...selecting("scorers", scorers)),
  };
}

/** Why hive doesn't read `link`, a file of a shared repo `where` says. */
const isLinkThere = (link: string, where: string) => `${inOneLine(link)} ${where} is a link, and hive takes only files.`;

/** The names that an import file can select an automation or a scorer by. */
interface Parts {
  automations: string[];
  scorers: string[];
}

/** Whether an import file can select a part by `name`, as the schema of import files has it in componentSelectorEntry. */
const canBeSelected = (name: string) => /\S/.test(name) && !/[/\\:]|^\.\.?$/.test(name);

/** The automations and scorers in the folder `at` itself of a commit of a shared repo, whose files are in `root`, in the order of their folders. `where` says which commit that is. It throws what `refuse` makes of a link there, which could lead out of the commit, and of one that can't be selected. With a null `refuse`, these are left out. It never reads behind a link. */
function partsOf(root: string, at: string, where: string, refuse: ((why: string) => HiveError) | null): Parts {
  const folder = path.join(root, at);
  const isLink = (file: string): boolean => {
    const link = linkTo(root, path.join(at, file));
    if (link !== null && refuse !== null) throw refuse(isLinkThere(link, where));
    return link !== null;
  };
  /** The folders in the folder `kind` that have `file`, in order. */
  const having = (kind: string, file: string): string[] => {
    if (isLink(kind)) return [];
    const names = namesIn(path.join(folder, kind));
    if (!Array.isArray(names)) {
      if (refuse === null) return [];
      throw refuse(`${path.join(at, kind)} ${where} can't be read: ${names.why}`);
    }
    return names.filter((one) => !isLink(`${kind}/${one}/${file}`) && isThere(path.join(folder, kind, one, file)));
  };

  const automations = having("automations", "automation.md");
  const slugs = having("scorers", "scorer.md");
  if (slugs.length === 0) return { automations, scorers: [] };
  const read = readScorers(folder, (file) => (slugs.includes(path.basename(path.dirname(file))) ? readFile(file) : null)).scorers;
  const scorers = read.flatMap(({ slug, settings, problems }) => {
    const called = mapping(settings)?.name;
    if (typeof called === "string" && called !== "") return [called];
    if (refuse === null) return [];
    if (settings === undefined) throw refuse(`the scorers ${where} can't be read:\n${problems.map((problem) => `- ${inOneLine(problem)}`).join("\n")}`);
    throw refuse(`scorers/${inOneLine(slug)}/scorer.md ${where} has no name to select it by.`);
  });
  return { automations, scorers };
}

/** `value`, as YAML gave it, as YAML on one line, with a text in quotes only where it may need them. */
function inFlow(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inFlow).join(", ")}]`;
  const entries = mapping(value);
  if (entries !== null) return Object.keys(entries).length === 0 ? "{}" : `{ ${Object.entries(entries).map(([key, one]) => `${inFlow(key)}: ${inFlow(one)}`).join(", ")} }`;
  const isPlain = typeof value === "string" && /^[A-Za-z][\w ./-]*$/.test(value) && parse(value) === value; // YAML takes some words for no text, such as true.
  return isPlain ? value : JSON.stringify(value);
}

/** Writes the files of `made` in `folder`, which is then that factory. */
function writeMade(folder: string, made: Made): void {
  for (const { file, text } of made.files) {
    const to = path.join(folder, path.relative(`factories/${made.name}`, file));
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, text);
  }
}

/** A note for each line of the space's hive.yaml, which `doc` has as it is to be, that names the factory `made` by its bare name, and so leads to it without being changed. */
function takenOver(doc: ReturnType<typeof parseDocument>, made: Made | undefined): string[] {
  if (made === undefined) return [];
  const named = mapping(doc.toJS()) ?? {};
  const lines = [
    ...(named.factory === made.name ? [`factory: ${made.name}`] : []),
    ...Object.entries(mapping(named["repo-factories"]) ?? {}).flatMap(([repo, factory]) => (factory === made.name ? [`${repo}: ${made.name} under repo-factories`] : [])),
  ];
  return lines.map((line) => `${line} in hive.yaml leads to this factory from now on.`);
}

/** Writes `text` as the hive.yaml `file` of the space in `folder`, and before it the factory `made`, when there is one, in the space's factories/. That is made in a folder that every listing skips, and then put in place. When it or hive.yaml can't be written, what was made goes again, and it throws what `refuse` makes of why. So it does when hive.yaml has another text than `before` by then, since checking the factory can take a fetch. */
function write({ folder, file, before }: { folder: string; file: string; before: string }, text: string, refuse: (why: string) => HiveError, made?: Made): void {
  if (made === undefined) return writeSpaceYaml(folder, file, text);
  const all = path.join(folder, "factories");
  const own = path.join(all, made.name);
  const making = path.join(all, `.${made.name}.new-${process.pid}`);
  let isNew = false; // Whether factories/ is.
  let isPlaced = false;
  try {
    isNew = mkdirSync(all, { recursive: true }) !== undefined;
    writeMade(making, made);
    if (taken(own)) throw refuse(`${own} is there now, which it wasn't before. Run this again.`); // Made while this one was.
    if ((existsSync(file) ? readFileSync(file, "utf8") : "") !== before) throw refuse(`${file} was changed while this ran. Run this again.`);
    renameSync(making, own);
    isPlaced = true;
    writeSpaceYaml(folder, file, text);
  } catch (error) {
    if (isPlaced) rmSync(own, { recursive: true, force: true });
    rmSync(making, { recursive: true, force: true });
    if (isNew && readdirSync(all).length === 0) rmdirSync(all);
    throw error instanceof HiveError ? error : refuse(`hive can't write it in ${folder}: ${(error as Error).message}`);
  }
}

/** An import file of a space's own factory that hive space update moves to another commit. */
export interface MovedImport {
  /** Its path in the space. */
  file: string;
  /** The shared repo, as <owner>/<repo>. */
  repo: string;
  /** The folder in the repo that it is about, which isn't there for the whole repo. */
  path?: string;
  /** The commit that it named, and the one that it names now. */
  from: string;
  to: string;
  /** The lines of the file that went and that came. */
  removed: string[];
  added: string[];
  /** Whether anything in that folder of the repo differs between the two commits. */
  differs: boolean;
}

/** An import file to write: its real path, as `link` is, the file as the space has it, led there when it was read, and its text before and after. */
interface Rewritten {
  link: string;
  file: string;
  before: string;
  after: string;
}

/**
 * Moves the space `space` in ~/.hive/spaces to the newest commit of each shared repo
 * that its own factories import: of those, the ones that its hive.yaml names in
 * `factory` or `repo-factories`. Each import file gets the newest commit of the
 * repo's default branch in place of the one that it names. Each automation and
 * scorer that the shared folder has only at the new commit is added to what the file
 * selects, and each that it has no more is taken out. All else in the file stays as
 * it was. It refuses a space that isn't there, a hive.yaml that names a factory that
 * there isn't, a commit that GitHub can't be asked for, and a factory that can't be
 * used at the new commit, and then changes no file. A name under `repo-factories` that
 * leads to no factory and that no card goes by has only a note. A space that has
 * nothing to move is told why.
 *
 * With `shown`, the `imports` that a dry run gave, as `plain` prints them, GitHub isn't
 * asked which commit is the newest. Only the import files there move, each to the
 * commit that it has there, and when that would change any other lines than those, it
 * refuses. So the tile Space writes what it showed, and nothing else.
 */
export function updateSpace({ space, shown, dryRun = false }: { space: string; shown?: Pick<MovedImport, "file" | "to">[]; dryRun?: boolean }): SpaceChange {
  const refuse = (why: string) => new HiveError(`The space ${space === "" ? "with no name" : space} can't be updated, since ${why}`);
  const { folder, file, doc } = spaceYaml(space, refuse);
  const ask = askNewest();
  const asPrinted = (value: unknown) => JSON.stringify(value, (_key, each) => (typeof each === "string" ? plain(each) : each));
  const imports: MovedImport[] = [];
  const writes: Rewritten[] = [];
  const still: string[] = [];
  const named = ownNamed(folder, file, doc, refuse);
  for (const own of named.own) {
    const at = path.join("factories", own);
    const newest: Newest = ({ owner, repo, file, commit }) => (shown === undefined ? ask(owner, repo) : { commit: shown.find((one) => one.file === plain(path.join(at, file)))?.to ?? commit });
    const moved = movedFactory(path.join(folder, at), newest, refuse);
    if (moved.rewritten.length === 0) still.push(moved.imports === 0 ? `Its factory ${own} imports nothing.` : `Its factory ${own} is at the newest commit of all that it imports.`);
    for (const { link, before, after, ...one } of moved.rewritten) {
      imports.push({ ...one, file: path.relative(folder, link), ...lineDiff(before, after) });
      const real = realpathSync.native(link);
      const same = writes.find((write) => write.file === real); // Two files may be links to one.
      if (same === undefined) writes.push({ link, file: real, before, after });
      else if (same.after !== after) throw refuse(`${same.link} and ${link} lead to one file, and each needs other lines there. ${BY_HAND}`);
    }
  }
  if (shown !== undefined && asPrinted(imports) !== asPrinted(shown)) throw refuse("its hive.yaml or its import files aren't as they were when these lines were shown. Look at the update again.");
  const isMoved = imports.length > 0;
  const none = still.length > 0 ? still : [`The space ${space} names no factory of its own, so nothing was written.`];
  const change: SpaceChange = {
    space,
    folder,
    written: isMoved && !dryRun,
    imports,
    hiveYaml: { removed: [], added: [] },
    links: { made: [], removed: [] },
    untouched: [...(isMoved ? ["Cards under way keep the factory that they started with. Only the cards that start from now on go by the new commit."] : none), ...named.passed],
  };
  if (change.written) writeImports(writes, refuse);
  return change;
}

/** The names of the space's own factories that its hive.yaml `file`, which `doc` has, names for the space or for one of its repos, each once, as `own`. It throws what `refuse` makes of a name of a factory that there isn't, and of a repo-factories that isn't a mapping. Under repo-factories, such a name is passed over when no card goes by it, as namesCardsGoBy tells, and has a note in `passed`: it keeps no card from starting, and a command that sets the repo's factory would be refused or change the entry that cards do go by. */
function ownNamed(folder: string, file: string, doc: ReturnType<typeof parseDocument>, refuse: (why: string) => HiveError): { own: string[]; passed: string[] } {
  let named: Record<string, unknown>;
  try {
    named = mapping(doc.toJS()) ?? {};
  } catch (error) {
    throw refuse(`${file} isn't YAML: ${(error as Error).message}. ${BY_HAND}`); // Such as one with an alias to nothing.
  }
  const byRepo = mapping(named["repo-factories"] ?? {});
  if (byRepo === null) throw refuse(`repo-factories in ${file} isn't a mapping of the space's repos to their factories. ${BY_HAND}`);
  const all = [...(named.factory === undefined || named.factory === null ? [] : [{ written: named.factory, where: "factory", repo: undefined }]), ...Object.entries(byRepo).map(([repo, written]) => ({ written, where: `${repo} under repo-factories`, repo }))];
  const passed: string[] = [];
  const own = all.flatMap(({ written, where, repo }) => {
    if (isHeld(written)) return []; // Its import files change in the repo that holds it.
    const found: ReturnType<typeof resolveFactory> = typeof written === "string" ? resolveFactory(folder, written, { repo }) : { why: "names no factory" };
    if (!("why" in found)) return [found.name];
    if (repo !== undefined && !readOr(() => namesCardsGoBy(folder, byRepo), (why) => refuse(`${where} leads to no factory, and hive can't tell whether cards go by it: ${why}`)).includes(repo)) {
      passed.push(`${where} leads to no factory, and no card goes by it as the space is now, so hive passed over it.`);
      return [];
    }
    throw refuse([`${where} leads to no factory: ${file} ${found.why}.`, listed(folder), ...(found.instead ?? [])].join("\n"));
  });
  return { own: [...new Set(own)], passed };
}

/** An import file of a factory as movedFactory gives it: what MovedImport has of it, its path, and its text before and after. */
interface MovedText extends Pick<MovedImport, "repo" | "path" | "from" | "to" | "differs"> {
  link: string;
  before: string;
  after: string;
}

/** The commit that an import file is to name, or why there is none to give. */
type Newest = (one: Import) => { commit: string } | { why: string };

/** How many import files the space's own factory in `own` has, and each that names another commit than the one that `newest` gives for it, with its text at that one. It writes nothing there, and throws what `refuse` makes of why the factory can't be used so. */
function movedFactory(own: string, newest: Newest, refuse: (why: string) => HiveError): { imports: number; rewritten: MovedText[] } {
  const unusable = (problems: string[]) => refuse(`${whoseFactory(own)}, which it names, can't be used:\n${problems.map((problem) => `- ${inOneLine(problem)}`).join("\n")}`);
  const { imports, problems } = readImports(own);
  if (problems.length > 0) throw unusable(problems);
  // Before GitHub is asked, which can take long, so that writeImports sees each change that is made from here on.
  const texts = new Map(imports.map(({ file }) => [file, readOr(() => readFileSync(path.join(own, file), "utf8"), refuse)]));
  const behind = imports.flatMap((one) => {
    const now = newest(one);
    if ("why" in now) throw refuse(now.why);
    return now.commit === one.commit ? [] : [{ one, to: now.commit }];
  });
  const isSame = (one: Import, other: Import) => `${one.owner}/${one.repo}`.toLowerCase() === `${other.owner}/${other.repo}`.toLowerCase() && folderOf(one) === folderOf(other);
  const given: Import[] = []; // Those that got what is new in their folder.
  const rewritten = behind.map(({ one, to }): MovedText => {
    const link = path.join(own, one.file);
    const [old, now] = [fetchImport(one), fetchImport({ ...one, commit: to })];
    if ("problem" in old) throw unusable([old.problem]);
    if ("problem" in now) throw unusable([now.problem]);
    const at = folderOf(one);
    const repo = `${one.owner}/${one.repo}`;
    const had = partsOf(old.folder, at, `of ${repo} at ${one.commit}`, null);
    const has = partsOf(now.folder, at, `of ${repo} at ${to}`, null);
    // One that the file selects and that isn't there may be one that can't be selected any more, such as a scorer that lost its name, which hive can't tell from one that is gone. So each such one is refused then.
    if ((["automations", "scorers"] as const).some((kind) => one[kind].some((name) => !has[kind].includes(name)))) partsOf(now.folder, at, `of ${repo} at ${to}`, refuse);

    const bundled = withBundles({ imports: [{ ...one, commit: to }], problems: [] });
    if (bundled.problems.length > 0) throw unusable(bundled.problems);
    // One that gives only settings would come to give a factory too, and of two files on one folder only one can select a part.
    const gets = !isOnlySettings(bundled.imports[0]!) && !given.some((other) => isSame(one, other));
    if (gets) given.push(one);
    const others = imports.filter((other) => other !== one && isSame(one, other));
    const changed = (kind: keyof Parts) => ({
      gone: had[kind].filter((name) => !has[kind].includes(name)),
      added: gets ? has[kind].filter((name) => canBeSelected(name) && !had[kind].includes(name) && !others.some((other) => other[kind].includes(name))) : [],
    });

    const before = texts.get(one.file)!;
    const after = atCommit(before, one.commit, to, { automations: changed("automations"), scorers: changed("scorers") });
    if (after === null) throw refuse(`hive can't tell how to change ${link} for ${repo} at ${to}. ${BY_HAND}`);
    return { link, before, after, repo, ...(one.path === undefined ? {} : { path: one.path }), from: one.commit, to, differs: differs(path.join(old.folder, at), path.join(now.folder, at)) };
  });
  if (rewritten.length === 0) return { imports: imports.length, rewritten };

  const making = folderToMakeIn(refuse);
  try {
    const name = path.basename(own);
    const copy = path.join(making, name);
    try {
      copyInto(own, copy);
      for (const { link, after } of rewritten) writeFileSync(path.join(copy, path.relative(own, link)), after);
    } catch (error) {
      throw refuse(`hive can't make a copy of ${own} to check: ${saidBy(error)}`);
    }
    checkFactory(path.dirname(path.dirname(own)), `space:${name}`, refuse, { given: null, list: () => "", made: { name, folder: copy, files: [] } });
  } finally {
    rmSync(making, { recursive: true, force: true });
  }
  return { imports: imports.length, rewritten };
}

/** Copies the folder or file `from` to `to`, where nothing is yet. What a link leads to is copied in its place, so that nothing written in the copy can change what it was made of. `above` are the real paths of the folders that `from` is in. */
function copyInto(from: string, to: string, above: string[] = []): void {
  if (!statSync(from).isDirectory()) return writeFileSync(to, readFileSync(from));
  const real = realpathSync.native(from);
  if (above.includes(real)) throw new Error(`${from} is a link to a folder that it is in`);
  mkdirSync(to);
  for (const name of readdirSync(from)) copyInto(path.join(from, name), path.join(to, name), [...above, real]);
}

/** Whether anything differs between the folders `one` and `other`, each of a commit that hive has fetched: which files there are, what is in one, whether it can be run, or where a link leads. */
function differs(one: string, other: string): boolean {
  const files = filesIn(one);
  if (files.join("\0") !== filesIn(other).join("\0")) return true;
  return files.some((file) => {
    const [here, there] = [path.join(one, file), path.join(other, file)];
    const [its, others] = [lstatSync(here), lstatSync(there)];
    if (its.isSymbolicLink() || others.isSymbolicLink()) return !(its.isSymbolicLink() && others.isSymbolicLink() && readlinkSync(here) === readlinkSync(there));
    return (its.mode & 0o100) !== (others.mode & 0o100) || !readFileSync(here).equals(readFileSync(there));
  });
}

/** A piece of a text, from `start` to before `end`, and what to put in its place. */
interface Splice {
  start: number;
  end: number;
  put: string;
}

/** The names of one kind that an import file is to select no more, and those that it is to select too. */
interface PartsChange {
  gone: string[];
  added: string[];
}

/** The text of an import file that names the commit `from`, with `to` in its place, and with each of `parts` changed in what it selects. One that it excludes isn't added. Only the pieces that change are replaced, so that every comment and all else stays as it was: written out from what YAML reads, a line such as `bundles: [default]` would change too. It is null when the text can't be changed so, such as where it has an alias. */
function atCommit(text: string, from: string, to: string, parts: Record<keyof Parts, PartsChange>): string | null {
  const whole = text.endsWith("\n") ? text : `${text}\n`;
  const doc = parseDocument(whole);
  if (doc.errors.length > 0 || !isMap(doc.contents)) return null;
  const splices: Splice[] = [];

  let wanted: Record<string, unknown>;
  try {
    wanted = mapping(doc.toJS()) ?? {};
  } catch {
    return null;
  }
  const source = doc.contents.get("source", true);
  const ref = isMap(source) ? source.get("ref", true) : source;
  if (!isScalar(ref) || !ref.range) return null;
  const at = whole.slice(ref.range[0], ref.range[1]).lastIndexOf(from);
  if (at === -1) return null;
  splices.push({ start: ref.range[0] + at, end: ref.range[0] + at + from.length, put: to });
  wanted.source = typeof wanted.source === "string" ? wanted.source.slice(0, -from.length) + to : { ...mapping(wanted.source), ref: to };

  let atEnd = "";
  for (const kind of ["automations", "scorers"] as const) {
    const selector = mapping(wanted[kind]);
    const [include, exclude] = [selector?.include, selector?.exclude].map((names) => (Array.isArray(names) ? (names as unknown[]) : [])) as [unknown[], unknown[]];
    const { gone } = parts[kind];
    const added = parts[kind].added.filter((name) => !include.includes(name) && !exclude.includes(name));
    if (added.length === 0 && !include.some((name) => gone.includes(name as string))) continue;
    if (selector === null) {
      atEnd += `${kind}: { include: ${inFlow(added)} }\n`;
      wanted[kind] = { include: added };
      continue;
    }
    const left = [...include.filter((name) => !gone.includes(name as string)), ...added];
    const pair = doc.contents.items.find(({ key }) => isScalar(key) && key.value === kind);
    const spliced = left.length === 0 ? withoutKey(whole, pair) : withNames(whole, pair?.value, gone, added);
    if (spliced === null) return null;
    splices.push(...spliced);
    if (left.length === 0) delete wanted[kind];
    else wanted[kind] = { ...selector, include: left };
  }
  if (atEnd !== "") splices.push({ start: whole.length, end: whole.length, put: atEnd });

  // From the last one on, so that those before it stay where they are. Of two at one place, the one that takes something out goes first, and then the later one.
  const after = splices.reverse().sort((one, other) => other.start - one.start || other.end - one.end).reduce((so, { start, end, put }) => so.slice(0, start) + put + so.slice(end), whole);
  try {
    if (!isDeepStrictEqual(parse(after), wanted)) return null;
  } catch {
    return null;
  }
  return text === whole || atEnd !== "" ? after : after.slice(0, -1);
}

/** Where the line that `at` is in ends, after its line break. */
const lineEnd = (text: string, at: number) => text.indexOf("\n", at) + 1;

/** Where the line that `at` is in starts. */
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;

/** Takes the lines of `pair`, a key with its value, out of `text`, with the comments in them, or null when it has no lines of its own. */
function withoutKey(text: string, pair: unknown): Splice[] | null {
  const { key, value } = pair as { key?: unknown; value?: unknown };
  const end = lastOf(value);
  if (!isScalar(key) || !key.range || end === null) return null;
  return [{ start: lineStart(text, key.range[0]), end: lineEnd(text, end), put: "" }];
}

/** Where the last thing in `node` ends, before any comment after it, or null when it can't be told. */
function lastOf(node: unknown): number | null {
  if (isCollection(node) && node.flow !== true) {
    const last = node.items.at(-1);
    return lastOf(isPair(last) ? last.value : last);
  }
  return (isScalar(node) || isCollection(node)) && node.range ? node.range[1] : null;
}

/** Takes the names `gone` out of the list `include` of `selector`, and puts `added` at its end, in the form that the list has, on one line or with one for each name. It is null when the list can't be changed so. */
function withNames(text: string, selector: unknown, gone: string[], added: string[]): Splice[] | null {
  const list = isMap(selector) ? selector.get("include", true) : undefined;
  if (!isSeq(list) || !list.range) return null;
  const items: { name: unknown; start: number; end: number }[] = [];
  for (const item of list.items) {
    if (!isScalar(item) || !item.range) return null;
    items.push({ name: item.value, start: item.range[0], end: item.range[1] });
  }
  const isGone = ({ name }: { name: unknown }) => gone.includes(name as string);
  const names = added.map(inFlow);

  if (list.flow === true) {
    const [start, end] = list.range;
    const kept = items.filter((item) => !isGone(item));
    if (!/[#\n]/.test(text.slice(start, end))) return [{ start, end, put: `[${[...kept.map((item) => text.slice(item.start, item.end)), ...names].join(", ")}]` }];
    // Over several lines, which may have comments, each name goes by itself with its comma. YAML takes a comma after the last one.
    const taken = items.filter(isGone).map((item) => ({ start: item.start, end: item.end + (/^\s*,/.exec(text.slice(item.end, end))?.[0].length ?? 0), put: "" }));
    const last = kept.at(-1);
    if (names.length === 0) return taken;
    return [...taken, last === undefined ? { start: start + 1, end: start + 1, put: names.join(", ") } : { start: last.end, end: last.end, put: `, ${names.join(", ")}` }];
  }

  const lines = items.map((item) => ({ ...item, from: lineStart(text, item.start), to: lineEnd(text, item.end) }));
  const dashes = lines.map(({ from, start }) => text.slice(from, start));
  if (!dashes.every((dash) => /^ *- +$/.test(dash))) return null;
  const end = lines.at(-1)!.to;
  return [...lines.filter(isGone).map(({ from, to }) => ({ start: from, end: to, put: "" })), ...(names.length === 0 ? [] : [{ start: end, end, put: names.map((name) => `${dashes[0]}${name}\n`).join("") }])];
}

/** Why a change couldn't be made whole, when a file that it had changed by then couldn't be put back either. After any other HiveError of a change, nothing was changed. */
export class HalfWritten extends HiveError {}

/** Writes each of `writes`, all or none, but for a HalfWritten: each beside the file, under a name that hive reads no import by, and all of them in their places only then. It throws what `refuse` makes of why it can't, and of a file that has another text by then, or that its link no longer leads to, since checking a factory can take a fetch. */
function writeImports(writes: Rewritten[], refuse: (why: string) => HiveError): void {
  const beside = (file: string) => path.join(path.dirname(file), `.${path.basename(file)}.new-${process.pid}`);
  const placed: Rewritten[] = [];
  const write = (file: string, text: string) => writeFileSync(beside(file), text, { mode: statSync(file).mode & 0o777 });
  try {
    for (const { file, after } of writes) write(file, after);
    for (const { link, file, before } of writes) if (real(link) !== file || readFileSync(file, "utf8") !== before) throw refuse(`${link} was changed while this ran. Run this again.`);
    for (const one of writes) {
      renameSync(beside(one.file), one.file);
      placed.push(one);
    }
  } catch (error) {
    const stuck = placed.filter(({ file, before }) => {
      try {
        write(file, before);
        renameSync(beside(file), file);
        return false;
      } catch {
        return true;
      }
    });
    const left = stuck.map(({ link, before, after }) => `\n${link} was changed already, and couldn't be put back. Put these lines there again:\n${lineDiff(before, after).removed.map((line) => `  ${line}`).join("\n")}`).join("");
    if (error instanceof HiveError) throw error; // Nothing was in its place yet.
    const why = refuse(`hive can't write its import files: ${(error as Error).message}${left}`);
    throw stuck.length === 0 ? why : new HalfWritten(why.message);
  } finally {
    for (const { file } of writes) rmSync(beside(file), { force: true });
  }
}

/** A factory that can be used: its own folder, and not the one that it was expanded into, and the repos that it is for, as whyNotFor takes them. */
interface UsableFactory {
  folder: string;
  repos: string[];
}

/** Which repos a factory isn't for, as a change has it in `notFor`, and a note for each repo or link for which hive can't tell. */
interface Told extends Pick<SpaceChange, "notFor"> {
  unsure: string[];
}

/** What a change that has the repos whose main folders are in `mains` go by the factory says of them: why no card starts through it in each that it isn't for, with no `notFor` when there is none. Two checkouts of one repo on GitHub give one reason. A repo whose remotes git can't list stops nothing, and gets a note. */
function notForAny({ folder, repos }: UsableFactory, mains: string[]): Told {
  const whys = new Set<string>();
  const unsure: string[] = [];
  for (const main of new Set(mains)) {
    try {
      const why = whyNotFor(folder, repos, main);
      if (why !== null) whys.add(why);
    } catch (error) {
      unsure.push(`hive can't tell whether the factory is for the repo in ${main}: ${saidBy(error)}`);
    }
  }
  return { ...(whys.size === 0 ? {} : { notFor: [...whys] }), unsure };
}

/** What notForAny gives for all the repos of the space in `space`. A link that can't be used stops nothing, and gets a note, and so does `repos` when it can't be read. For a factory that is for any repo, nothing is looked at. */
function notForAnyIn(space: string, factory: UsableFactory): Told {
  if (factory.repos.length === 0) return { unsure: [] };
  let links;
  try {
    links = eachLink(space);
  } catch (error) {
    if (!(error instanceof SpacesUnread)) throw error;
    return { unsure: [`hive can't read ${path.join(space, "repos")}, so it can't tell which of the space's repos the factory isn't for: ${error.why}`] };
  }
  const { unsure, ...told } = notForAny(factory, links.flatMap((link) => (link.why === null ? [link.main] : [])));
  const unused = links.flatMap(({ name, why }) => (why === null ? [] : [`hive can't use repos/${name}, so it doesn't say whether the factory is for it: ${why}`]));
  return { ...told, unsure: [...unsure, ...unused] };
}

/** Checks `factory`, one that each of `repos` is to hold itself, in each of them, and gives what notForAny does for each with its own. It throws as checkFactory does for the first that doesn't hold it or can't use it. */
function checkInEach(space: string, factory: string, refuse: (why: string) => HiveError, how: HowChecked, repos: RepoAt[]): Told {
  const each = repos.map((repo) => notForAny(checkFactory(space, factory, refuse, how, repo), [repo.main]));
  const notFor = [...new Set(each.flatMap((told) => told.notFor ?? []))];
  return { ...(notFor.length === 0 ? {} : { notFor }), unsure: each.flatMap((told) => told.unsure) };
}

/** What checkInEach gives for the repos of the space in `space` that go by its `factory`. A link that can't be used stops nothing, and gets a note. It throws what `refuse` makes of a space with no such repo that hive can open, since the factory can't be looked up then. */
function checkInAll(space: string, factory: string, refuse: (why: string) => HiveError, how: HowChecked): Told {
  const repos = goingByFactory(space);
  if (repos.length === 0) throw refuse(`${factory} is looked up in each repo that goes by factory, and the space has none that hive can open`);
  const { unsure, ...told } = checkInEach(space, factory, refuse, how, repos);
  const unused = eachLink(space).flatMap(({ name, why }) => (why === null ? [] : [`hive can't use repos/${name}, so it doesn't say whether that repo has the factory: ${why}`]));
  return { ...told, unsure: [...unsure, ...unused] };
}

/** The factory that `factory` of the space in `space` names for the repo `own`, or why no card can go through it, in the words that hive run gives. */
function factoryOrWhy(space: string, own: RepoAt): UsableFactory | { why: string } {
  try {
    return factoryOfSpace(space, own);
  } catch (error) {
    if (error instanceof HiveError) return { why: error.message };
    throw error;
  }
}

/** Sets the link of the design of `kind` that the hive.yaml of the space `space` in ~/.hive/spaces names under design to `link`, or with a null link takes that kind out, and design with it when it is left empty. The file's comments and other keys stay as they were, and a space with no hive.yaml gets one. It refuses a kind that hive doesn't know, a link that isn't one artifact on claude.ai, by the same check as the design key, a space that isn't there, and a hive.yaml, or a design in it, that hive can't edit. Taking out a kind that the space doesn't name writes nothing, and says so. Cards under way keep the copy of the design that they have. */
export function setDesign({ space, kind, link, dryRun = false }: { space: string; kind: string; link: string | null; dryRun?: boolean }): SpaceChange {
  const verb = link === null ? "taken out" : "set";
  const refuse = (why: string) => new HiveError(`The ${kind} design of the space ${space === "" ? "with no name" : space} can't be ${verb}, since ${why}`);
  if (!(DESIGN_KINDS as readonly string[]).includes(kind)) throw refuse(`hive doesn't know the design ${kind}, only ${DESIGN_KINDS.join(" and ")}.`);
  if (link !== null) {
    const problems: string[] = [];
    parseDesigns({ [kind]: link }, problems);
    if (problems.length > 0) throw refuse(`${problems[0]}.`);
  }
  const { folder, file, before, doc } = spaceYaml(space, refuse);
  const named = doc.get("design", true);
  if (named !== undefined && !isMap(named)) throw refuse(`design in ${file} isn't a mapping of system and prototypes to their links. ${BY_HAND}`);

  const kept = `Cards under way keep the copy of the ${kind} design that they have.`;
  if (link === null) {
    if (!isMap(named) || !named.has(kind)) {
      return { space, folder, written: false, hiveYaml: { removed: [], added: [] }, links: { made: [], removed: [] }, untouched: [`The space ${space} names no ${kind} design, so nothing was written.`] };
    }
    named.delete(kind);
    if (named.items.length === 0) doc.delete("design");
  } else doc.setIn(["design", kind], link);
  const after = String(doc);
  const untouched = link === null ? [kept] : [kept, `New worktrees get no copy of it until a chat saves the design and runs hive design saved ${kind}.`];
  const change: SpaceChange = { space, folder, written: !dryRun, hiveYaml: lineDiff(before, after), links: { made: [], removed: [] }, untouched };
  if (!dryRun) writeSpaceYaml(folder, file, after);
  return change;
}

const BY_HAND = "Put it right by hand, and then run this again.";

/** The folder of the space `space` in ~/.hive/spaces, its hive.yaml, the text of it, empty when it isn't there, and the document to change. It throws what `refuse` makes of a name that is no space's, and of a hive.yaml that isn't YAML or isn't a mapping, and says which spaces there are when it isn't there. */
function spaceYaml(space: string, refuse: (why: string) => HiveError): { folder: string; file: string; before: string; doc: ReturnType<typeof parseDocument> } {
  const all = path.join(homedir(), ".hive/spaces");
  const folder = path.join(all, space);
  if (space === "") throw refuse("no space is named.");
  if (space.includes("/") || space.includes("\0")) throw refuse(`a space's name is the name of one folder in ${all}, with no /.`);
  if (space.startsWith(".")) throw refuse(`hive skips the folders in ${all} whose names start with a dot, so no space's name does.`);
  if (!isFolder(folder)) {
    const names = existsSync(all) ? readdirSync(all).filter((name) => !name.startsWith(".") && isFolder(path.join(all, name))).sort() : [];
    throw new HiveError(`The space ${space} isn't there: ${folder} is no folder.\n${names.length > 0 ? `The spaces there are: ${names.join(", ")}` : `There are no spaces in ${all}.`}`);
  }

  const file = path.join(folder, "hive.yaml");
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const doc = parseDocument(before);
  if (doc.errors.length > 0) throw refuse(`${file} isn't YAML: ${doc.errors[0]!.message.split("\n")[0]!.replace(/[.:]$/, "")}. ${BY_HAND}`);
  if (doc.contents !== null && !isMap(doc.contents)) throw refuse(`${file} isn't a mapping of keys to values, such as factory: <factory>. ${BY_HAND}`);
  return { folder, file, before, doc };
}

/** Writes `text` as the hive.yaml `file` of the space in `folder`: beside it, and then put in its place, so that no half-written hive.yaml is ever read. */
function writeSpaceYaml(folder: string, file: string, text: string): void {
  const writing = path.join(folder, `.hive.yaml.new-${process.pid}`);
  try {
    writeFileSync(writing, text);
    renameSync(writing, file);
  } finally {
    rmSync(writing, { force: true });
  }
}

/** How a factory that was asked for is checked: `given` is the flag that named it, when one did, and `list` says which factories there are, with those that a repo holds when it is given one. With `made`, it is that factory, which is read where it is, and told of by the folder that it is to have in the space. `repo` is the one of the space's repos that it is asked for alone, as it was named. */
interface HowChecked {
  given: string | null;
  list: (repo?: RepoAt) => string;
  made?: Made | undefined;
  repo?: string;
}

/** The factory that `factory` names in the hive.yaml of the space in `space`, which need not be there yet, for `own` when it is one that a repo is to hold itself. It throws what `refuse` makes of why it can't be named there: that its source doesn't have it, listing what `list` says there is, that hive can't read those that the repo holds, or that it can't be used, with each of its problems as `hive factories` gives them. */
function checkFactory(space: string, factory: string, refuse: (why: string) => HiveError, { given, list, made, repo }: HowChecked, own?: RepoAt): UsableFactory {
  let found: ReturnType<typeof resolveFactory> | { folder: string };
  try {
    found = made === undefined ? resolveFactory(space, factory, { own, repo }) : { folder: path.join(space, "factories", made.name) };
  } catch (error) {
    if (!isHeld(factory) || own === undefined || !(error instanceof HiveError)) throw error;
    throw refuse(`hive can't read the factories of the repo ${own.name}: ${error.message}`);
  }
  if ("why" in found) throw refuse([`${given === null ? "" : `${given} `}${factory} is no factory that it can name: a hive.yaml that says factory: ${factory} ${found.why}.`, list(isHeld(factory) ? own : undefined), ...(found.instead ?? [])].join("\n"));
  try {
    return { folder: found.folder, repos: reposFor(made ?? found) };
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    throw refuse(`${whoseFactory(found.folder)}, which it names, can't be used:\n${error.problems.map((problem) => `- ${problem}`).join("\n")}`);
  }
}

/** Whether `folder` is a folder, or a link to one. */
function isFolder(folder: string): boolean {
  try {
    return statSync(folder).isDirectory();
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw error;
  }
}

/** The lines of `before` that aren't in `after`, and those of `after` that aren't in `before`, each as often as it is more in the one than in the other, in the order of its file. */
function lineDiff(before: string, after: string): { removed: string[]; added: string[] } {
  const lines = (text: string) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));
  const minus = (from: string[], take: string[]) => {
    const left = [...take];
    return from.filter((line) => {
      const at = left.indexOf(line);
      if (at === -1) return true;
      left.splice(at, 1);
      return false;
    });
  };
  const [old, now] = [lines(before), lines(after)];
  return { removed: minus(old, now), added: minus(now, old) };
}

/** Whether there is anything at `folder`, also a link that leads nowhere. */
function taken(folder: string): boolean {
  try {
    lstatSync(folder);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** The real path of `folder` when it is a git checkout's main folder, or else it throws what `refuse` makes of why it isn't. `given` is what the folder was given as, such as --repo. */
function mainFolder(folder: string, refuse: (why: string) => HiveError, given: string): string {
  let real: string;
  try {
    real = realpathSync.native(folder);
  } catch {
    throw refuse(`${folder}, which ${given} names, isn't there.`);
  }
  if (!statSync(real).isDirectory()) throw refuse(`${folder}, which ${given} names, is no folder.`);
  const top = checkoutOf(real);
  const needs = `${given} has to name the main folder of a git checkout`;
  if (top === null) throw refuse(`${folder} is in no git checkout, and ${needs}.`);
  if (realpathSync.native(top) !== real) throw refuse(`${folder} is a folder inside the checkout ${top}, and ${needs}.`);
  const { repo } = worktreesOf(real);
  if (realpathSync.native(repo) !== real) throw refuse(`${folder} is a worktree of the repo whose main folder is ${repo}, and ${needs}. Name that one.`);
  return real;
}
