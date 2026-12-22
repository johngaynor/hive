// Reads the import files of a factory, or of a routine, which each name shared
// parts in a git repo, and fetches the repo of one at its commit into ~/.hive,
// where no agent can write. expand.ts makes a plain factory of what is fetched.

import { lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { saidBy } from "../error.ts";
import { hiveFolder } from "../files.ts";
import { git, gitUnasked } from "../git/git.ts";
import { patiently } from "../git/origin.ts";
import { isMissing, readFile } from "./read.ts";
import type { Reader } from "./read.ts";
import { mapping, readYaml } from "./schema.ts";

/** What one import file names. */
export interface Import {
  /** The name of the file without its ending. */
  alias: string;
  /** The file, from the factory's folder, as problems name it, such as imports/base.yaml. */
  file: string;
  host: string;
  owner: string;
  repo: string;
  /** The SHA of the commit, in full. */
  commit: string;
  /** The folder in the repo that it is about, from the repo's root. It is the whole repo when this isn't there. */
  path?: string;
  /** The names of the blueprints that it selects, those that `exclude` takes out left out. */
  blueprints: string[];
  /** The same for workers. */
  workers: string[];
}

const FOLDER = "imports";

/** The one host that hive fetches from. */
const HOST = "github.com";

/** The folder in ~/.hive/sources for commits whose files have the commit's own bytes. An older hive put them right in sources, where git's settings and filters may have changed them, so what is there isn't used. */
const EXACT = "exact";

/** The aliases that OFS keeps for itself. */
const KEPT = ["warp", "team"];

/** The kinds of part that an import can select, and that hive can't read yet. */
const UNREAD = ["settings", "runners", "automations", "scorers", "routers", "skills"];

/** Reads the import files of the factory or routine in `folder`, by alias, each once, with `read`. `imports` has each with nothing wrong, and `problems` all that is wrong with the others. */
export function readImports(folder: string, read: Reader = readFile): { imports: Import[]; problems: string[] } {
  let names: string[];
  try {
    names = readdirSync(path.join(folder, FOLDER));
  } catch (error) {
    if (isMissing(path.join(folder, FOLDER), error)) return { imports: [], problems: [] };
    return { imports: [], problems: [`${FOLDER}: it can't be read: ${(error as Error).message}`] };
  }
  const files = names
    .flatMap((name) => {
      const alias = /^(.+)\.ya?ml$/s.exec(name)?.[1];
      return alias === undefined ? [] : [{ name, alias }];
    })
    .sort((one, other) => (one.alias === other.alias ? (one.name < other.name ? -1 : 1) : one.alias < other.alias ? -1 : 1));
  const imports: Import[] = [];
  const problems: string[] = [];
  for (const { name, alias } of files) {
    const one = readImport(folder, `${FOLDER}/${name}`, alias, read);
    if (name.endsWith(".yml") && names.includes(`${alias}.yaml`)) one.problems.unshift(`${FOLDER}/${name}: ${FOLDER}/${alias}.yaml is the same import`);
    if (one.problems.length === 0) imports.push(one.found!);
    problems.push(...one.problems);
  }
  return { imports, problems };
}

/** What is wrong with a routine for its import files: their problems, and that it can't use any of the others yet. */
export function routineImportProblems(folder: string): string[] {
  const { imports, problems } = readImports(folder);
  return [...problems, ...imports.map(({ file }) => `${file}: a routine can't use what it imports yet`)];
}

/** Reads one import file. `found` is there when there are no problems. */
function readImport(folder: string, file: string, alias: string, reader: Reader): { found?: Import; problems: string[] } {
  const problems: string[] = [];
  if (KEPT.includes(alias)) problems.push(`${file}: an import can't be named ${KEPT.join(" or ")}`);
  if (/\s/.test(alias)) problems.push(`${file}: the name of an import can't have a space in it`);
  const bytes = reader(path.join(folder, file));
  if (bytes === null) return { problems: [...problems, `${file}: it can't be read: it was just deleted`] };
  if ("why" in bytes) return { problems: [...problems, `${file}: it can't be read: ${bytes.why}`] };
  const read = readYaml(bytes.toString(), file, "import.schema.json");
  problems.push(...read.problems);
  const spec = mapping(read.data) ?? {};
  // Only a source that the schema has passed can be taken apart.
  const source = read.problems.length === 0 ? sourceOf(spec.source as OfsSource) : null;
  if (source !== null) {
    const { host, owner, repo, ref } = source;
    if (source.codeForge) problems.push(`${file}: its source names a codeForge, which hive can't read yet`);
    else if (host !== HOST) problems.push(`${file}: its source is on ${host}, and hive can only fetch from ${HOST}`);
    // They become folders of hive's, so a .. in them could lead out of ~/.hive.
    else if (!/^[A-Za-z0-9_-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo) || repo === "." || repo === "..") {
      problems.push(`${file}: its source names ${JSON.stringify(`${owner}/${repo}`)}, which can't be a repo of ${HOST}`);
    }
    const only = "and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>";
    if (ref === null) problems.push(`${file}: its source names no commit, ${only}`);
    else if (!/^[0-9a-f]{40}$/.test(ref)) problems.push(`${file}: its source names ${JSON.stringify(ref)}, ${only}`);
  }
  if (Object.hasOwn(spec, "bundles")) problems.push(`${file}: it has bundles, which hive can't read yet`);
  for (const kind of UNREAD) if (Object.hasOwn(spec, kind)) problems.push(`${file}: it selects ${kind}, which hive can't read yet`);
  if (source === null || problems.length > 0) return { problems };
  const { host, owner, repo, ref } = source;
  const [blueprints, workers] = [selected(spec.blueprints), selected(spec.workers)];
  return { found: { alias, file, host, owner, repo, commit: ref!, ...(spec.path === undefined ? {} : { path: spec.path as string }), blueprints, workers }, problems };
}

/** The names that one kind of part's selector, once its schema has passed it, includes and doesn't exclude, each once. */
function selected(selector: unknown): string[] {
  const { include = [], exclude = [] } = (selector ?? {}) as { include?: string[]; exclude?: string[] };
  return [...new Set(include)].filter((name) => !exclude.includes(name));
}

/** The source of an import file, once its schema has passed it. */
type OfsSource = string | { owner: string; repo: string; codeForge?: string | null; ref?: string | null };

/** The parts of a source. The text form is `[<host>:]<owner>/<repo>[@<ref>]`, where the schema allows spaces around the host. */
function sourceOf(source: OfsSource): { host: string; owner: string; repo: string; ref: string | null; codeForge: boolean } {
  if (typeof source !== "string") return { host: HOST, owner: source.owner, repo: source.repo, ref: source.ref ?? null, codeForge: source.codeForge != null };
  const at = source.lastIndexOf("@");
  const named = at === -1 ? source : source.slice(0, at);
  const colon = named.indexOf(":");
  const slash = named.lastIndexOf("/");
  return {
    host: colon === -1 ? HOST : named.slice(0, colon).trim(),
    owner: named.slice(colon + 1, slash).trim(),
    repo: named.slice(slash + 1),
    ref: at === -1 ? null : source.slice(at + 1),
    codeForge: false,
  };
}

/** Gives the folder with the files of the import's commit, which it fetches when it isn't there yet, unless `fetch` is false, or the problem that keeps it from that. */
export function fetchImport({ file, host, owner, repo, commit, path: wanted }: Import, fetch = true): { folder: string } | { problem: string } {
  try {
    const all = hiveFolder("sources", EXACT, host, owner, repo);
    const folder = path.join(all, commit);
    if (!isFolder(folder)) {
      if (!fetch) return { problem: `${file}: ${commit} of ${owner}/${repo} isn't fetched yet` };
      const why = fetchInto(all, commit, `https://${host}/${owner}/${repo}.git`);
      if (why !== null) return { problem: `${file}: git couldn't fetch ${commit} of ${owner}/${repo}: ${why}` };
    }
    if (wanted !== undefined && !hasFolder(folder, wanted)) return { problem: `${file}: ${owner}/${repo} at ${commit} has no folder ${wanted}` };
    return { folder };
  } catch (error) {
    // Not git's doing: a folder of hive's can't be made, read or written, such as with a file in its place or on a full disk.
    return { problem: `${file}: hive can't keep ${owner}/${repo} in ~/.hive/sources: ${(error as Error).message}` };
  }
}

/** Puts the files of `commit` in the folder of that name in `all`, whole or not at all. Gives the last line that git said when it failed, or that GitHub gave no answer, or else null. */
function fetchInto(all: string, commit: string, url: string): string | null {
  const partial = mkdtempSync(path.join(all, `${commit}.`));
  const noHooks = ["-c", "core.hooksPath=/dev/null"]; // The user's own git settings may name some.
  try {
    try {
      git(partial, "init", "--quiet", "--template=");
      const fetched = patiently((timeout) => gitUnasked(partial, timeout, ...noHooks, "fetch", "--quiet", "--depth=1", "--no-tags", "--no-recurse-submodules", "--no-auto-maintenance", url, commit));
      if ("why" in fetched) return lastLine(fetched.why);
      // The repo's .gitattributes can name a filter that the user has, such as git-lfs, which then asks whatever host the repo names. They and the user's settings can also have the checkout change line ends, $Id$ and the encoding. This file counts before those. git takes no "-" for the last, only that it is unset.
      mkdirSync(path.join(partial, ".git/info"), { recursive: true });
      writeFileSync(path.join(partial, ".git/info/attributes"), "* -filter -text -ident !working-tree-encoding\n");
      git(partial, ...noHooks, "checkout", "--quiet", "--detach", "--no-recurse-submodules", "FETCH_HEAD");
    } catch (error) {
      return lastLine(saidBy(error));
    }
    rmSync(path.join(partial, ".git"), { recursive: true });
    const folder = path.join(all, commit);
    try {
      renameSync(partial, folder);
    } catch (error) {
      if (!isFolder(folder)) throw error; // Otherwise another hive has just fetched the same commit.
    }
    return null;
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
}

const lastLine = (text: string) => text.trimEnd().split("\n").at(-1)!.trim();

function isFolder(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isDirectory() === true;
}

/** Whether `wanted` is a folder in `folder`. A link on the way there doesn't count, since it can lead out of the commit. */
function hasFolder(folder: string, wanted: string): boolean {
  let at = folder;
  for (const part of wanted.split("/")) {
    at = path.join(at, part);
    // Looked at one by one, so what is above each is a folder.
    if (!lstatSync(at, { throwIfNoEntry: false })?.isDirectory()) return false;
  }
  return true;
}
