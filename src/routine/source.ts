// Finds the routines that hive has. Its own are the folders at one path of a git
// repo at one commit, which routines/source.yaml names, and a folder in routines/
// of hive's checkout is one too. These are for every repo. A factory can hold
// routines as well, in its own routines/, for the repos whose cards go through it.
// What is here only says which folders they are. routine.ts reads the routine in one.

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { HOST, canBeRepo, fetchImport, isNotFetched } from "../factory/imports.ts";
import type { Fetchable } from "../factory/imports.ts";
import { isThere, namesIn, readFile } from "../factory/read.ts";
import { mapping, parseYaml } from "../factory/schema.ts";
import { inOneLine } from "../plain.ts";

/** The folder of hive's checkout with SOURCE, and with a folder for each routine that isn't at the commit there. */
const ROUTINES = path.join(import.meta.dirname, "../../routines");

/** The file in ROUTINES that names the commit. */
const SOURCE = "source.yaml";

/** SOURCE as problems name it. */
const FILE = `routines/${SOURCE}`;

const KEYS = ["source", "path"];

/** The routines that hive has. */
export interface Found {
  /** The folder of each, by name. */
  folders: string[];
  /** Why those that SOURCE names can't be used, or null when they can. None of them is in `folders` then. */
  problem: string | null;
  /** Whether that is only since their commit isn't fetched yet. */
  unfetched: boolean;
}

/**
 * The routines that hive has for every repo: those that ownRoutines gives, and those that SOURCE
 * in `root` names, but for one that has the name of one of the others. Their commit
 * is fetched when it isn't there yet, unless `fetch` is false.
 */
export function findRoutines({ fetch = true, root = ROUTINES }: { fetch?: boolean; root?: string } = {}): Found {
  const own = ownRoutines(root);
  const pinned = pinnedRoutines(root, fetch);
  if ("problems" in pinned) {
    const { problems } = pinned;
    const problem = [`The routines that ${FILE} names can't be used:`, ...problems.map((one) => `- ${inOneLine(one)}`)].join("\n");
    return { folders: own, problem, unfetched: problems.every(isNotFetched) };
  }
  return { folders: placedOver(own, pinned.folders), problem: null, unfetched: false };
}

/** The folder of each routine that is in `root` itself, by name, whether or not it can be used. */
export function ownRoutines(root = ROUTINES): string[] {
  const names = namesIn(root);
  return "why" in names ? [] : names.map((name) => path.join(root, name)).filter(isRoutine);
}

/** The folder with the routines that the factory in the folder `factory` holds itself. */
const routinesIn = (factory: string) => path.join(factory, "routines");

/**
 * The folder of each routine that the factory in the folder `factory` holds itself, by name, whether or not it can be used. None when they can't be read, which whyUnread tells.
 * Unlike ownRoutines, it gives one whose factory.yaml can't be looked at too, as in a closed folder or behind a link to nothing, so that hive's own of that name isn't used without a word.
 */
export function factoryRoutines(factory: string): string[] {
  const names = namesIn(routinesIn(factory));
  return "why" in names ? [] : names.map((name) => path.join(routinesIn(factory), name)).filter((folder) => isThere(path.join(folder, "factory.yaml")));
}

/** Why the routines that the factory in the folder `factory` holds itself can't be read, as when their folder is closed or is a link to nothing, or null when they can, or it holds none. */
export function whyUnread(factory: string): string | null {
  const names = namesIn(routinesIn(factory));
  return "why" in names ? `The routines of the factory ${inOneLine(path.basename(factory))} can't be read: ${inOneLine(names.why)}` : null;
}

/** What findRoutines `found`, with the routines that the factory in the folder `factory` holds itself, by name. One of these is there in place of one in `found` of the same name, also when it can't be used. With null, as when the repo's factory can't be told, it is `found` as it is. */
export function withFactory<T extends Pick<Found, "folders">>(found: T, factory: string | null): T {
  const own = factory === null ? [] : factoryRoutines(factory);
  return own.length === 0 ? found : { ...found, folders: placedOver(own, found.folders) };
}

/** The folders of `own` and those of `others`, by name, but for each of `others` that has the name of one of `own`. */
function placedOver(own: string[], others: string[]): string[] {
  const names = new Set(own.map((folder) => path.basename(folder)));
  const left = others.filter((folder) => !names.has(path.basename(folder)));
  return [...own, ...left].sort((one, other) => (path.basename(one) < path.basename(other) ? -1 : 1));
}

const isRoutine = (folder: string) => existsSync(path.join(folder, "factory.yaml"));

/** The folder of each routine at the commit that SOURCE in `root` names, or all that keeps hive from them. A link there is none, since it could lead out of the commit. */
function pinnedRoutines(root: string, fetch: boolean): { folders: string[] } | { problems: string[] } {
  const read = readSource(root);
  if ("problems" in read) return read;
  const { source } = read;
  const fetched = fetchImport(source, fetch);
  if ("problem" in fetched) return { problems: [fetched.problem] };
  const all = path.join(fetched.folder, source.path);
  try {
    return { folders: readdirSync(all, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => path.join(all, name)).filter(isRoutine) };
  } catch (error) {
    return { problems: [`${FILE}: ${source.path} of ${source.owner}/${source.repo} at ${source.commit} can't be read: ${(error as Error).message}`] };
  }
}

/** What SOURCE in `root` names, or all that is wrong with it. It isn't read as an import file, which can have more keys and more forms of a source. */
export function readSource(root = ROUTINES): { source: Fetchable & { path: string } } | { problems: string[] } {
  const bytes = readFile(path.join(root, SOURCE));
  if (bytes === null) return { problems: [`${FILE}: there is no such file`] };
  if ("why" in bytes) return { problems: [`${FILE}: it can't be read: ${bytes.why}`] };
  const { data, problems: ofYaml } = parseYaml(bytes.toString(), FILE);
  if (ofYaml.length > 0) return { problems: ofYaml };
  const spec = mapping(data);
  if (spec === null) return { problems: [`${FILE}: it must have the keys ${KEYS.join(" and ")}`] };

  const problems = Object.keys(spec).filter((key) => !KEYS.includes(key)).map((key) => `${FILE}: it has the key ${key}, and it can have only ${KEYS.join(" and ")}`);
  const { source, path: at } = spec;
  const [, owner, repo, commit] = (typeof source === "string" && /^([^/]+)\/([^/]+)@([0-9a-f]{40})$/.exec(source)) || [];
  const isSource = owner !== undefined && repo !== undefined && commit !== undefined && canBeRepo(owner, repo);
  if (!Object.hasOwn(spec, "source")) problems.push(`${FILE}: it has no source`);
  else if (!isSource) problems.push(`${FILE}: its source is ${JSON.stringify(source)}, and it must be <owner>/<repo>@<40-character SHA>`);
  // As sourcePath in import.schema.json has it.
  const isPath = typeof at === "string" && at !== "" && !/^\/|\\|:|(^|\/)\.\.(\/|$)/.test(at);
  if (!Object.hasOwn(spec, "path")) problems.push(`${FILE}: it has no path`);
  else if (!isPath) problems.push(`${FILE}: its path is ${JSON.stringify(at)}, and it must be a folder of that repo, by its path from the root`);
  if (!isSource || !isPath || problems.length > 0) return { problems };
  return { source: { file: FILE, host: HOST, owner, repo, commit, path: at } };
}
