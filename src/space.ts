// Finds the space of a repo, without which none of its cards starts, and the
// factory that the space has its cards go through. A space is a folder in
// ~/.hive/spaces for repos that belong together. Its repos/ has a link to the
// main folder of each, and its hive.yaml names the factory, as one of those that
// hive has. It is outside every worktree, so no card's agent has it in its
// checkout, and it is read again each time.

import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { HiveError } from "./error.ts";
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

/** The folder of the factory that the space of the repo that `checkout` is of names. It throws a HiveError that says what to do when spaceOf does, or when that space names no factory that hive has. */
export function factoryOf(checkout: string): string {
  return path.join(FACTORIES, factoryIn(path.join(spaceOf(checkout), "hive.yaml")));
}

/** The names of the factories that hive has. */
function factories(): string[] {
  return readdirSync(FACTORIES).filter((name) => existsSync(path.join(FACTORIES, name, "factory.yaml"))).sort();
}

function listed(): string {
  return `The factories there are: ${factories().join(", ")}`;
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

/** The name of the factory that a space's hive.yaml, in `file`, names. Its other keys are no concern of hive's yet. */
function factoryIn(file: string): string {
  const unusable = (why: string) => new HiveError(`${file} ${why}. It has to name the factory that the cards of the space's repos go through, in a line such as:\n  factory: <factory>\n${listed()}`);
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
  if (!factories().includes(factory)) throw unusable(`names the factory ${factory}, which hive doesn't have`); // Only a name in the list will do, so that no path is one.
  return factory;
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
