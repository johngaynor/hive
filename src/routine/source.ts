// Finds the routines that hive has. Its own are the folders at one path of a git
// repo at one commit, which routines/source.yaml names, and a folder in routines/
// of hive's checkout is one too. These are for every repo. A factory can hold
// routines as well, in its own routines/, for the repos whose cards go through it,
// and it gets those of the factory in a git repo whose blueprint it extends.
// What is here only says which folders they are. routine.ts reads the routine in one.

import { existsSync, lstatSync, readdirSync } from "node:fs";
import path from "node:path";
import { SPEC, readSpec } from "../factory/factory.ts";
import { HOST, canBeRepo, fetchImport, folderOf, importLinks, isNotFetched, leadTo, linkProblems, linkTo, loopsOf, readImports, unreadable, whereOf } from "../factory/imports.ts";
import type { Fetchable, Import } from "../factory/imports.ts";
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

/** The folder of a factory with the routines that it holds itself. */
const HELD = "routines";

/** The routines that a factory has: those that it holds itself, and those of the factories that it extends. */
export interface OfFactory {
  /** The folder of each, by name, whether or not it can be used, with the repo, as in `acme/parts`, and the commit of the import that it is from, or null for one that the factory holds itself. */
  routines: { folder: string; from: { repo: string; commit: string } | null }[];
  /** Why some can't be read, or null when all can. Only those of the factories before the one that it is about are in `routines` then, since that one may have a routine that takes the place of a farther one. */
  problem: string | null;
  /** Whether that is only since an import isn't fetched yet. */
  unfetched: boolean;
}

/**
 * The routines of the factory in the folder `factory`: those in its own routines/, then those in the folder of the
 * import whose blueprint it extends, and on along the chain, where a nearer one is there in place of a farther one of
 * its name. An import that it takes only workers from, or the steps inside one of its steps, brings none. Each import
 * is fetched when it isn't there yet, unless `fetch` is false. None of this is part of what the factory expands to, so
 * nothing wrong here keeps a card from starting.
 */
export function routinesOfFactory(factory: string, { fetch = true }: { fetch?: boolean } = {}): OfFactory {
  const found = new Map<string, OfFactory["routines"][number]>();
  const chain: Import[] = [];
  let root: string | null = factory;
  let why: string | null = null;
  while (root !== null && why === null) {
    const last = chain.at(-1);
    const held = last === undefined ? heldIn(root) : sharedIn(root, last);
    if ("why" in held) {
      why = leads(chain.slice(0, -1)) + held.why;
      break;
    }
    const from = last === undefined ? null : { repo: `${last.owner}/${last.repo}`, commit: last.commit };
    for (const folder of held.folders) if (!found.has(path.basename(folder))) found.set(path.basename(folder), { folder, from });
    const next = extendedBy(root, chain, fetch);
    if (next !== null && "why" in next) why = next.why;
    else if (next !== null) chain.push(next.from);
    root = next !== null && "root" in next ? next.root : null;
  }
  return {
    routines: [...found.values()].sort((one, other) => byName(one.folder, other.folder)),
    problem: why === null ? null : inOneLine(`The routines of the factory ${path.basename(path.resolve(factory))} can't be read: ${why}`),
    unfetched: why !== null && isNotFetched(why),
  };
}

/** The repo and commit of `one`, as a person is told. */
const repoOf = ({ owner, repo, commit }: Import) => `${owner}/${repo} at ${commit}`;

/** What a problem of the factory that the imports of `chain` led to starts with. */
const leads = (chain: Import[]) => chain.map(leadTo).join("");

/**
 * The folder of each routine that the factory in `root` holds itself, or why they can't be read, as when their folder is closed or is a link to nothing.
 * Unlike ownRoutines, it gives one whose factory.yaml can't be looked at too, as in a closed folder or behind a link to nothing, so that another of that name isn't used without a word.
 */
function heldIn(root: string): { folders: string[] } | { why: string } {
  const all = path.join(root, HELD);
  const names = namesIn(all);
  return "why" in names ? names : { folders: names.map((name) => path.join(all, name)).filter((folder) => isThere(path.join(folder, "factory.yaml"))) };
}

/** The same for the factory in `root` that `one` leads to. A link there is none, since it could lead out of the commit, and a link in the place of them all is why they can't be read. */
function sharedIn(root: string, one: Import): { folders: string[] } | { why: string } {
  const unread = (why: string) => ({ why: `${one.file}: ${HELD} in ${whereOf(one)} of ${repoOf(one)} can't be read: ${why}` });
  try {
    if (linkTo(root, HELD) !== null) return { why: linkProblems(one, [HELD])[0]! };
    const held = heldIn(root);
    return "why" in held ? unread(held.why) : { folders: held.folders.filter((folder) => lstatSync(folder).isDirectory()) };
  } catch (error) {
    return unread((error as Error).message);
  }
}

/**
 * The import whose blueprint the factory in `root` extends, with the folder of the factory that it leads to, or null when
 * its blueprint extends none, or why that one can't be read. `chain` is the imports that led to `root`. hive can't use a
 * factory for which this finds anything wrong but a fetch, so the rest only keeps this from going on past it.
 */
function extendedBy(root: string, chain: Import[], fetch: boolean): { from: Import; root: string } | { why: string } | null {
  const last = chain.at(-1);
  try {
    // Before any of these files is read, since a link could lead to one of the user's.
    const links = last === undefined ? [] : [linkTo(root, SPEC) ?? [], importLinks(root)].flat();
    if (links.length > 0) return { why: leads(chain.slice(0, -1)) + linkProblems(last!, links)[0]! };
  } catch (error) {
    return { why: leads(chain.slice(0, -1)) + unreadable(last!, error as Error) };
  }
  const wrong = (problem: string) => ({ why: leads(chain) + problem });
  const { data, problems: ofSpec } = readSpec(root);
  if (ofSpec.length > 0) return wrong(ofSpec[0]!);
  const written = mapping(mapping(data)?.blueprint)?.extends;
  if (written === undefined) return null;
  const { imports, problems: ofFiles } = readImports(root);
  const problem = [...ofFiles, ...loopsOf(imports, chain)][0];
  if (problem !== undefined) return wrong(problem);
  const [alias] = String(written).split("/");
  const from = imports.find((one) => one.alias === alias);
  if (from === undefined) return wrong(`${SPEC} blueprint: it extends ${written}, and there is no imports/${alias}.yaml`);
  const fetched = fetchImport(from, fetch);
  return "problem" in fetched ? wrong(fetched.problem) : { from, root: path.join(fetched.folder, folderOf(from)) };
}

/** What findRoutines `found`, with the routines `ofFactory`, by name. One of these is there in place of one in `found` of the same name, also when it can't be used. With null, as when the repo's factory can't be told, it is `found` as it is. */
export function withFactory<T extends Pick<Found, "folders">>(found: T, ofFactory: OfFactory | null): T {
  return { ...found, folders: placedOver((ofFactory?.routines ?? []).map(({ folder }) => folder), found.folders) };
}

/** Where a routine that a repo is offered comes from: the repo's factory itself, the import of `repo`, as in `acme/parts`, that the factory gets it from, or hive, which has it for every repo. */
export type RoutineFrom = { what: "factory" } | { what: "import"; repo: string } | { what: "hive" };

/** Where the routine in `folder` comes from, which is one of those that withFactory gives with the same `ofFactory`. */
export function fromOf(folder: string, ofFactory: OfFactory | null): RoutineFrom {
  const its = ofFactory?.routines.find((one) => one.folder === folder);
  if (its === undefined) return { what: "hive" };
  return its.from === null ? { what: "factory" } : { what: "import", repo: its.from.repo };
}

/** The folders of `own` and those of `others`, by name, but for each of `others` that has the name of one of `own`. */
function placedOver(own: string[], others: string[]): string[] {
  const names = new Set(own.map((folder) => path.basename(folder)));
  const left = others.filter((folder) => !names.has(path.basename(folder)));
  return [...own, ...left].sort(byName);
}

/** Orders two folders by their names. */
const byName = (one: string, other: string) => (path.basename(one) < path.basename(other) ? -1 : 1);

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
