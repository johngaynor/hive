// Finds the routines that a repo is offered: those of the factory that its cards go
// through. A factory holds them in its own routines/, and it gets those of the factory
// in a git repo whose blueprint it extends.
// What is here only says which folders they are. routine.ts reads the routine in one.

import { lstatSync } from "node:fs";
import path from "node:path";
import { SPEC, readSpec } from "../factory/factory.ts";
import { fetchImport, folderOf, importLinks, isNotFetched, leadTo, linkProblems, linkTo, loopsOf, readImports, unreadable, whereOf } from "../factory/imports.ts";
import type { Import } from "../factory/imports.ts";
import { isThere, namesIn } from "../factory/read.ts";
import { mapping } from "../factory/schema.ts";
import { inOneLine } from "../plain.ts";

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
 * It gives one whose factory.yaml can't be looked at too, as in a closed folder or behind a link to nothing, so that another of that name isn't used without a word.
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

/** Where a routine that a repo is offered comes from: the repo's factory itself, or the import of `repo`, as in `acme/parts`, that the factory gets it from. */
export type RoutineFrom = { what: "factory" } | { what: "import"; repo: string };

/** Where a routine that routinesOfFactory gives comes from. */
export const fromOf = ({ from }: OfFactory["routines"][number]): RoutineFrom => (from === null ? { what: "factory" } : { what: "import", repo: from.repo });

/** Orders two folders by their names. */
const byName = (one: string, other: string) => (path.basename(one) < path.basename(other) ? -1 : 1);
