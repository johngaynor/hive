// Finds the space of a repo, without which none of its cards starts, and the
// factory that the space has its cards go through. A space is a folder in
// ~/.hive/spaces for repos that belong together. Its repos/ has a link to the
// main folder of each, and its hive.yaml names the factory. A bare name is looked
// up first among the space's own factories, the folders in its factories/, and
// only then among those that hive ships, so the space's wins. hive:<name> is
// looked up only among hive's, and space:<name> only among the space's. It is outside
// every worktree, so no card's agent has it in its checkout, and it is read
// again each time. A space's folder is also the place to run hive from: when the
// space has one repo, hive there acts on that repo.

import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { HiveError } from "./error.ts";
import { FactoryError, readFactory } from "./factory.ts";
import { checkoutOf } from "./store.ts";
import { worktreesOf } from "./worktree.ts";

const FACTORIES = path.join(import.meta.dirname, "../factories");

/** The folder of the space of the repo that `checkout` is of. It throws a HiveError that says what to do when the repo isn't in exactly one. Whether that space names a factory that hive has isn't looked at. */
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

/** The main folder of the one repo of the space whose folder is `folder`, or null when `folder` is no space's folder. It throws a HiveError that says what to do when the space has more than one repo, or none, as when its links all lead to no git checkout. */
export function repoOfSpace(folder: string): string | null {
  const all = ifThere(() => realpathSync.native(path.join(homedir(), ".hive/spaces")));
  if (all === null || ifThere(() => realpathSync.native(path.dirname(path.resolve(folder)))) !== all) return null;
  const space = path.join(all, path.basename(path.resolve(folder)));
  const repos = path.join(space, "repos");
  const links = (ifThere(() => readdirSync(repos)) ?? []).filter((name) => !name.startsWith(".")).sort(); // Such as a stray .DS_Store.
  const found = links.map((link) => ({ link, main: ifThere(() => realpathSync.native(path.join(repos, link))) }));
  const checkouts = found.filter(({ main }) => main !== null && checkoutOf(main) !== null);
  if (checkouts.length === 1) return checkouts[0]!.main!;
  if (checkouts.length > 1) {
    const list = checkouts.map(({ link, main }) => `  ${link} → ${main}`).join("\n");
    throw new HiveError(`The space ${space} has more than one repo, so hive can't tell which one this is for:\n${list}\nhive works from a space's folder only when the space has one repo. Run this from the main folder of the repo that you mean.`);
  }
  const broken = found.map(({ link }) => `  ${path.join(repos, link)}`);
  const leads = broken.length === 0 ? "" : `\nThese links in it lead to no git checkout:\n${broken.join("\n")}`;
  throw new HiveError(`The space ${space} has no repo, so hive can't tell which one this is for.${leads}\nTo add one, link to the repo's main folder:\n  ln -s "<repo's main folder>" "${space}/repos/"`);
}

/** The label in Linear that an issue in Todo needs for the watch to start it in the repo that `checkout` is of, as `Space/<name>` after the folder of the repo's space. It throws as spaceOf does. */
export function spaceLabel(checkout: string): string {
  return `Space/${path.basename(spaceOf(checkout))}`;
}

/** The folder of the factory that the space of the repo that `checkout` is of names: for a bare name, the space's own when it has one of the name, or else one that hive ships, and for hive:<name> or space:<name>, only that source's. It throws a HiveError that says what to do when spaceOf does, when the space names no factory that either has, or when the space's own can't be used, in whose place hive uses none of its own. */
export function factoryOf(checkout: string): string {
  const space = spaceOf(checkout);
  const { name, folder, own } = factoryIn(space);
  try {
    readFactory(folder);
  } catch (error) {
    if (own && error instanceof FactoryError) throw new HiveError(`The factory ${name} that the space names is the space's own, and hive uses none of its own in its place.\n${error.message}`);
    throw error;
  }
  return folder;
}

/** What to call the factory in `folder`, with whose it is, as in "the space acme's factory small" or "hive's factory default". One that is neither a space's nor hive's is called by its folder. It goes by the folder alone and reads nothing, so it also works for a run whose factory or space is gone. */
export function whoseFactory(folder: string): string {
  const full = path.resolve(folder);
  const [parent, name] = [path.dirname(full), path.basename(full)];
  if (parent === path.resolve(FACTORIES)) return `hive's factory ${name}`;
  const space = path.dirname(parent);
  if (path.basename(parent) === "factories" && path.dirname(space) === path.join(homedir(), ".hive/spaces")) return `the space ${path.basename(space)}'s factory ${name}`;
  return `the factory in ${full}`;
}

/** The names of the factories that hive ships. */
function factories(): string[] {
  return readdirSync(FACTORIES).filter((name) => existsSync(path.join(FACTORIES, name, "factory.yaml"))).sort();
}

/** The names of the space's own factories, the folders in its factories/ but those whose names start with a dot. None when it has no factories/. */
function ownFactories(space: string): string[] {
  const folder = path.join(space, "factories");
  return (ifThere(() => readdirSync(folder)) ?? [])
    .filter((name) => !name.startsWith(".") && ifThere(() => statSync(path.join(folder, name)).isDirectory()) === true)
    .sort();
}

/** The factories that hive ships, and before them the space's own when `space` is given. */
function listed(space?: string): string {
  const shipped = `The factories that hive ships: ${factories().join(", ")}`;
  if (space === undefined) return shipped;
  const own = ownFactories(space);
  return `The space's own factories, in ${path.join(space, "factories")}: ${own.length > 0 ? own.join(", ") : "none"}\n${shipped}`;
}

/** The folder of each space in `all` that has a link to the repo whose main folder is `repo`. */
function spacesWith(repo: string, all: string): string[] {
  const main = realpathSync.native(repo); // The native one gives a folder's name in its own capitals, however a link has them.
  return (ifThere(() => readdirSync(all)) ?? [])
    .sort()
    .map((name) => path.join(all, name))
    .filter((space) => {
      const repos = path.join(space, "repos");
      const links = ifThere(() => readdirSync(repos)) ?? []; // It may be a stray file, such as .DS_Store.
      return links.some((link) => ifThere(() => realpathSync.native(path.join(repos, link))) === main);
    });
}

/** What `read` gives, or null when what it reads isn't there. Any other failure is told, since a space that can't be read isn't one that is missing. */
function ifThere<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw new HiveError(`hive can't read your spaces, so it can't tell which factory this repo's cards go through: ${message}`);
  }
}

/** The factory that the hive.yaml of the space in `space` names: its name with no prefix, its folder, and whether it is the space's own. A prefix before the first colon, hive or space, says whose it is. Its other keys are no concern of hive's yet. */
function factoryIn(space: string): { name: string; folder: string; own: boolean } {
  const file = path.join(space, "hive.yaml");
  const unusable = (why: string) => new HiveError(`${file} ${why}. It has to name the factory that the cards of the space's repos go through, in a line such as:\n  factory: <factory>\n${listed(space)}`);
  const text = ifThere(() => readFileSync(file, "utf8"));
  if (text === null) throw unusable("isn't there");
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    throw unusable(`isn't YAML: ${(error as Error).message.split("\n")[0]!.replace(/[.:]$/, "")}`);
  }
  const { factory } = Object(data) as Record<string, unknown>;
  if (typeof factory !== "string" || factory.trim() === "") throw unusable("names no factory");
  // Only a name in one of the lists will do, so that no path is one.
  const own = (name: string) => ({ name, folder: path.join(space, "factories", name), own: true });
  const shipped = (name: string) => ({ name, folder: path.join(FACTORIES, name), own: false });
  const colon = factory.indexOf(":");
  if (colon === -1) {
    if (ownFactories(space).includes(factory)) return own(factory);
    if (factories().includes(factory)) return shipped(factory);
    throw unusable(`names the factory ${factory}, which neither the space nor hive has`);
  }
  const [prefix, name] = [factory.slice(0, colon), factory.slice(colon + 1)];
  if (name.trim() === "") throw unusable("names no factory");
  if (prefix === "space") {
    if (ownFactories(space).includes(name)) return own(name);
    const other = factories().includes(name) ? ` hive ships one of that name, which hive:${name} names.` : "";
    throw unusable(`names the factory ${factory}, but the space has no factory ${name}.${other}`.replace(/\.$/, ""));
  }
  if (prefix === "hive") {
    if (factories().includes(name)) return shipped(name);
    const other = ownFactories(space).includes(name) ? ` The space has one of that name, which space:${name} names.` : "";
    throw unusable(`names the factory ${factory}, but hive ships no factory ${name}.${other}`.replace(/\.$/, ""));
  }
  throw unusable(`names the factory ${factory}, but ${prefix}: is no prefix that hive knows. hive:<name> names a factory that hive ships, and space:<name> one of the space's own`);
}

function noSpace(repo: string, all: string): string {
  const space = path.join(all, "<name>");
  return `${repo} is in no space, so hive can't tell which factory its cards go through. To make a space, with a name and a factory of your choice:
  mkdir -p "${space}/repos"
  echo "factory: <factory>" > "${space}/hive.yaml"
  ln -s "${repo}" "${space}/repos/"
${listed()}
To put the repo in a space that you have already, make only the link.
The space gets the label Space/<name> in the Linear team that the repo's hive.yaml names in issues, as the watch makes it. A card in Todo needs that label to start.`;
}
