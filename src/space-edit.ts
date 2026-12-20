// Makes and changes spaces, as the hive space commands do. Each command checks
// all that it can before it writes anything, and refuses with a HiveError that
// says why what it was asked would leave a space that starts no card. Each gives
// back the change: the lines of the space's hive.yaml that went and came, the
// links made and removed, and what it left alone that the person may expect it
// to have changed. With dryRun, it checks the same and writes nothing.

import { lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseDocument } from "yaml";
import { readRepo } from "./commands.ts";
import { HiveError } from "./error.ts";
import { FactoryError, readFactory } from "./factory.ts";
import { checkoutOf } from "./git.ts";
import { readRun } from "./run-file.ts";
import { listed, resolveFactory, spacesWith, whoseFactory } from "./space.ts";
import { linear, openIssues } from "./trackers/linear.ts";
import { watchOf } from "./watch-file.ts";
import { worktreesOf } from "./worktree.ts";

/** What a hive space command changed, or would change with dryRun. */
export interface SpaceChange {
  /** The space's name. */
  space: string;
  /** The space's folder. */
  folder: string;
  /** Whether it was written, which it isn't with dryRun. */
  written: boolean;
  /** The lines of the space's hive.yaml that went and that came. */
  hiveYaml: { removed: string[]; added: string[] };
  /** The links in the space's repos, each by its path in the space, and where it leads. */
  links: { made: { link: string; to: string }[]; removed: { link: string; to: string }[] };
  /** What it left as it was, that the person may expect it to have changed. */
  untouched: string[];
  /** The space's folder before and after, when it was renamed. */
  renamed?: { from: string; to: string };
}

/** The factory that a new space names when it is given none. */
export const NEW_FACTORY = "hive:default";

/** Makes the space `name` in ~/.hive/spaces, with a hive.yaml that names `factory` and a link in its repos to the repo whose main folder is `repo`. It refuses a name that is taken or that is no folder's name, a folder that is no repo's main folder, a repo that another space has, and a factory that hive has none of or that can't be used. */
export function newSpace({ name, repo, factory = NEW_FACTORY, dryRun = false }: { name: string; repo: string; factory?: string; dryRun?: boolean }): SpaceChange {
  const all = path.join(homedir(), ".hive/spaces");
  const folder = path.join(all, name);
  const refuse = (why: string) => new HiveError(`The space ${name === "" ? "with no name" : name} can't be made, since ${why}`);
  checkName(name, all, refuse);

  if (repo === "") throw refuse("--repo names no folder.");
  const main = mainFolder(path.resolve(repo), refuse);
  const others = spacesWith(main, all);
  if (others.length > 0) throw refuse(`the repo ${main} is in the space ${others.map((one) => path.basename(one)).join(" and ")} already, and no card starts in a repo that is in more than one:\n${others.map((one) => `  ${one}`).join("\n")}`);

  const found = resolveFactory(folder, factory);
  if ("why" in found) throw refuse(`--factory ${factory} is no factory that it can name: a hive.yaml that says factory: ${factory} ${found.why}.\n${listed()}`);
  try {
    readFactory(found.folder);
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    throw refuse(`${whoseFactory(found.folder)}, which --factory names, can't be used:\n${error.problems.map((problem) => `- ${problem}`).join("\n")}`);
  }

  const yaml = parseDocument("");
  yaml.set("factory", factory);
  const text = String(yaml);
  const link = path.join("repos", path.basename(path.resolve(repo)));
  const change: SpaceChange = {
    space: name,
    folder,
    written: !dryRun,
    hiveYaml: lineDiff("", text),
    links: { made: [{ link, to: main }], removed: [] },
    untouched: [`The label Space/${name} isn't made in Linear here. A hive watch of the repo makes it, in the team that the repo's hive.yaml names in issues, and an issue in Todo needs it to start.`],
  };
  if (dryRun) return change;

  // Made in a folder that every listing skips, and then put in place, so that no half-made space is ever seen.
  mkdirSync(all, { recursive: true });
  const making = path.join(all, `.${name}.new-${process.pid}`);
  try {
    mkdirSync(path.join(making, "repos"), { recursive: true });
    writeFileSync(path.join(making, "hive.yaml"), text);
    symlinkSync(main, path.join(making, link));
    if (taken(folder)) throw refuse(`${folder} is there already. Give it another name.`); // Made while this one was.
    renameSync(making, folder);
  } finally {
    rmSync(making, { recursive: true, force: true });
  }
  return change;
}

/**
 * Renames the space `space` in ~/.hive/spaces to `to`. It refuses a space that
 * isn't there, a new name that is taken or that is no folder's name, and a
 * space with cards under way through its own factories, which would lose them.
 * It says what it leaves as it was: the open issues that still have the old
 * label in Linear, and a watch to start again.
 */
export async function renameSpace({ space, to, dryRun = false }: { space: string; to: string; dryRun?: boolean }): Promise<SpaceChange> {
  const all = path.join(homedir(), ".hive/spaces");
  const [from, folder] = [path.join(all, space), path.join(all, to)];
  const refuse = (why: string) => new HiveError(`The space ${space === "" ? "with no name" : space} can't be renamed${to === "" ? "" : ` to ${to}`}, since ${why}`);
  if (space === "" || space.includes("/") || space.includes("\0") || space.startsWith(".") || !isFolder(from)) throw refuse(`there is no space ${space === "" ? "with no name" : space} in ${all}.\n${spacesList(all)}`);
  checkName(to, all, refuse);
  const cards = cardsUnderWay(from);
  if (cards.length > 0) {
    throw refuse(`these cards are under way through the space's own factories, and would lose them:\n${cards.map((one) => `  ${one}`).join("\n")}\nFinish or stop those cards first.`);
  }

  const untouched: string[] = [];
  for (const repo of reposOf(from)) untouched.push(...(await leftFor(repo, space, to)));
  const change: SpaceChange = { space, folder, written: !dryRun, hiveYaml: { removed: [], added: [] }, links: { made: [], removed: [] }, untouched, renamed: { from, to: folder } };
  if (dryRun) return change;
  if (taken(folder)) throw refuse(`${folder} is there already. Give it another name.`); // Made while this one was checked.
  renameSync(from, folder);
  return change;
}

/**
 * The worktree of each card under way through one of the factories of the
 * space whose folder is `space`, in any of its repos: those whose run names a
 * factory in the space's `factories/`, whatever step it is at, since the watch
 * may send back a card that has reached the end.
 */
export function cardsUnderWay(space: string): string[] {
  const factories = real(path.join(real(space), "factories"));
  return reposOf(space).flatMap((repo) =>
    worktreesOf(repo).worktrees.flatMap(({ folder }) => {
      const run = readRun(folder);
      if (run === null) return [];
      // Only the folder that holds the factory is resolved, since a factory of the space's may be a link to one outside it, and the run names it by the link.
      const inside = path.relative(factories, path.join(real(path.dirname(run.factory)), path.basename(run.factory)));
      return inside !== "" && !inside.startsWith("..") && !path.isAbsolute(inside) ? [folder] : [];
    }),
  );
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

/** The main folder of each repo that the space whose folder is `space` links to in its `repos`, also when it has none or more than one. A link that leads to no git checkout is left out. */
function reposOf(space: string): string[] {
  const repos = path.join(space, "repos");
  const links = isFolder(repos) ? readdirSync(repos).filter((name) => !name.startsWith(".")) : []; // Such as a stray .DS_Store.
  const mains = links.flatMap((link) => {
    const main = real(path.join(repos, link));
    return isFolder(main) && checkoutOf(main) !== null ? [real(worktreesOf(main).repo)] : [];
  });
  return [...new Set(mains)].sort();
}

/** What renaming the space `space` to `to` leaves as it was for the repo whose main folder is `repo`: the open issues of its Linear team that keep the old label, and a watch that runs for it. */
async function leftFor(repo: string, space: string, to: string): Promise<string[]> {
  const notes: string[] = [];
  const [old, now] = [`Space/${space}`, `Space/${to}`];
  let team: string | null = null;
  try {
    team = readRepo(repo).issues;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    notes.push(`The hive.yaml of ${repo} on origin couldn't be read, so hive can't tell whether open issues in Linear still have the label ${old}, which the watch of ${repo} won't start from Todo until they have ${now}: ${error.message}`);
  }
  if (team !== null && linear.isPlace(team)) {
    try {
      const count = (await openIssues(team)).filter(({ labels }) => labels.includes(old)).length;
      const one = count === 1;
      notes.push(`${count} open ${one ? "issue" : "issues"} of the Linear team ${team} still ${one ? "has" : "have"} the label ${old}, so the watch of ${repo} won't start ${one ? "it" : "them"} from Todo until ${one ? "it has" : "they have"} ${now}.`);
    } catch (error) {
      if (!(error instanceof HiveError)) throw error;
      notes.push(`How many open issues of the Linear team ${team} still have the label ${old} couldn't be read, and the watch of ${repo} starts none of them from Todo until they have ${now}: ${error.message}`);
    }
  }
  if (watchOf(repo) !== null) notes.push(`A hive watch runs for ${repo}. Start it again, so that it goes by the space's new name.`);
  return notes;
}

/** The real path of `file`, or the path itself when it isn't there. */
function real(file: string): string {
  try {
    return realpathSync.native(file);
  } catch {
    return path.resolve(file);
  }
}

/** Whether `folder` is a folder, or a link to one. */
function isFolder(folder: string): boolean {
  return statSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/** The lines of `before` that aren't in `after`, and those of `after` that aren't in `before`, each as often as it is more in the one than in the other, in the order of its file. */
export function lineDiff(before: string, after: string): { removed: string[]; added: string[] } {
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

/** The real path of `folder` when it is a git checkout's main folder, or else it throws what `refuse` makes of why it isn't. */
function mainFolder(folder: string, refuse: (why: string) => HiveError): string {
  let real: string;
  try {
    real = realpathSync.native(folder);
  } catch {
    throw refuse(`${folder}, which --repo names, isn't there.`);
  }
  if (!statSync(real).isDirectory()) throw refuse(`${folder}, which --repo names, is no folder.`);
  const top = checkoutOf(real);
  const needs = "--repo has to name the main folder of a git checkout";
  if (top === null) throw refuse(`${folder} is in no git checkout, and ${needs}.`);
  if (realpathSync.native(top) !== real) throw refuse(`${folder} is a folder inside the checkout ${top}, and ${needs}.`);
  const { repo } = worktreesOf(real);
  if (realpathSync.native(repo) !== real) throw refuse(`${folder} is a worktree of the repo whose main folder is ${repo}, and ${needs}. Name that one.`);
  return real;
}
