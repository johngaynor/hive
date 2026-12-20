// Makes and changes spaces, as the hive space commands do: hive space new makes
// one, and hive space factory sets the factory that it names. Each command checks
// all that it can before it writes anything, and refuses with a HiveError that
// says why what it was asked would leave a space that starts no card. Each gives
// back the change: the lines of the space's hive.yaml that went and came, the
// links made and removed, and what it left alone that the person may expect it
// to have changed. With dryRun, it checks the same and writes nothing.

import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { isMap, parseDocument } from "yaml";
import { HiveError } from "./error.ts";
import { FactoryError, readFactory } from "./factory.ts";
import { checkoutOf } from "./git.ts";
import { listed, resolveFactory, spacesWith, whoseFactory } from "./space.ts";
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
}

/** The factory that a new space names when it is given none. */
export const NEW_FACTORY = "hive:default";

/** Makes the space `name` in ~/.hive/spaces, with a hive.yaml that names `factory` and a link in its repos to the repo whose main folder is `repo`. It refuses a name that is taken or that is no folder's name, a folder that is no repo's main folder, a repo that another space has, and a factory that hive has none of or that can't be used. */
export function newSpace({ name, repo, factory = NEW_FACTORY, dryRun = false }: { name: string; repo: string; factory?: string; dryRun?: boolean }): SpaceChange {
  const all = path.join(homedir(), ".hive/spaces");
  const folder = path.join(all, name);
  const refuse = (why: string) => new HiveError(`The space ${name === "" ? "with no name" : name} can't be made, since ${why}`);
  if (name === "") throw refuse("a space needs a name.");
  if (name.includes("/") || name.includes("\0")) throw refuse(`its name has to be the name of one folder in ${all}, with no /.`);
  if (name.startsWith(".")) throw refuse(`hive skips the folders in ${all} whose names start with a dot, so its name can't.`);
  if (taken(folder)) throw refuse(`${folder} is there already. Give it another name.`);

  if (repo === "") throw refuse("--repo names no folder.");
  const main = mainFolder(path.resolve(repo), refuse);
  const others = spacesWith(main, all);
  if (others.length > 0) throw refuse(`the repo ${main} is in the space ${others.map((one) => path.basename(one)).join(" and ")} already, and no card starts in a repo that is in more than one:\n${others.map((one) => `  ${one}`).join("\n")}`);

  checkFactory(folder, factory, refuse, { given: "--factory", list: listed() });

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

/** Sets the factory that the hive.yaml of the space `space` in ~/.hive/spaces names to `factory`, as it is written: a bare name, hive:<name> or space:<name>. The file's comments and other keys stay as they were, and a space with no hive.yaml gets one. It refuses a space that isn't there, a hive.yaml that hive can't edit, and a factory that neither the space nor hive has or that can't be used. Cards under way keep the factory that they started with, since each run keeps its factory's folder. */
export function setFactory({ space, factory, dryRun = false }: { space: string; factory: string; dryRun?: boolean }): SpaceChange {
  const all = path.join(homedir(), ".hive/spaces");
  const folder = path.join(all, space);
  const refuse = (why: string) => new HiveError(`The factory of the space ${space === "" ? "with no name" : space} can't be set, since ${why}`);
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
  const byHand = "Put it right by hand, and then run this again.";
  if (doc.errors.length > 0) throw refuse(`${file} isn't YAML: ${doc.errors[0]!.message.split("\n")[0]!.replace(/[.:]$/, "")}. ${byHand}`);
  if (doc.contents !== null && !isMap(doc.contents)) throw refuse(`${file} isn't a mapping of keys to values, such as factory: <factory>. ${byHand}`);

  checkFactory(folder, factory, refuse, { given: null, list: listed(folder) });

  doc.set("factory", factory);
  const after = String(doc);
  const change: SpaceChange = {
    space,
    folder,
    written: !dryRun,
    hiveYaml: lineDiff(before, after),
    links: { made: [], removed: [] },
    untouched: [`Cards under way keep the factory that they started with. Only the cards that start from now on go through ${factory}.`],
  };
  if (dryRun) return change;

  // Written beside it and then put in its place, so that no half-written hive.yaml is ever read.
  const writing = path.join(folder, `.hive.yaml.new-${process.pid}`);
  try {
    writeFileSync(writing, after);
    renameSync(writing, file);
  } finally {
    rmSync(writing, { force: true });
  }
  return change;
}

/** Throws what `refuse` makes of why the hive.yaml of the space in `space`, which need not be there yet, can't name `factory`: that neither the space nor hive has it, listing what `list` says there is, or that it can't be used, with each of its problems as `hive factories` gives them. `given` is the flag that named it, when one did. */
function checkFactory(space: string, factory: string, refuse: (why: string) => HiveError, { given, list }: { given: string | null; list: string }): void {
  const found = resolveFactory(space, factory);
  if ("why" in found) throw refuse(`${given === null ? "" : `${given} `}${factory} is no factory that it can name: a hive.yaml that says factory: ${factory} ${found.why}.\n${list}`);
  try {
    readFactory(found.folder);
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    throw refuse(`${whoseFactory(found.folder)}, which ${given ?? "it"} names, can't be used:\n${error.problems.map((problem) => `- ${problem}`).join("\n")}`);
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
