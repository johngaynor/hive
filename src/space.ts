// Finds the space of a repo, without which none of its cards starts, and the
// factory that the space has its cards go through. A space is a folder in
// ~/.hive/spaces for repos that belong together. Its repos/ has a link to the
// main folder of each, and its hive.yaml names the factory. That name is looked
// up first among the space's own factories, the folders in its factories/, and
// only then among those that hive ships, so the space's wins. It is outside
// every worktree, so no card's agent has it in its checkout, and it is read
// again each time.

import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { HiveError } from "./error.ts";
import { FactoryError, readFactory } from "./factory.ts";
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

/** The label in Linear that an issue in Todo needs for the watch to start it in the repo that `checkout` is of, as `Space/<name>` after the folder of the repo's space. It throws as spaceOf does. */
export function spaceLabel(checkout: string): string {
  return `Space/${path.basename(spaceOf(checkout))}`;
}

/** The folder of the factory that the space of the repo that `checkout` is of names, the space's own when it has one of the name, or else one that hive ships. It throws a HiveError that says what to do when spaceOf does, when the space names no factory that either has, or when the space's own can't be used, in whose place hive uses none of its own. */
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

/** The factory that the hive.yaml of the space in `space` names: its name, its folder, and whether it is the space's own. Its other keys are no concern of hive's yet. */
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
  if (ownFactories(space).includes(factory)) return { name: factory, folder: path.join(space, "factories", factory), own: true };
  if (factories().includes(factory)) return { name: factory, folder: path.join(FACTORIES, factory), own: false };
  throw unusable(`names the factory ${factory}, which neither the space nor hive has`);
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
