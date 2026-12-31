// Reads the import files of a factory, or of a routine, which each name shared
// parts in a git repo, and fetches the repo of one at its commit into ~/.hive,
// where no agent can write. expand.ts makes a plain factory of what is fetched.
// What is fetched can be a factory with import files of its own, so here is also
// what keeps such a chain safe to follow: that it doesn't come back to where it
// has been, and that no import file in it is a link. fetchAll follows one to its
// end, only to fetch it and say what is in it, and expand.ts to expand it. An
// import can also select by bundles, which the source's export manifest names, so
// what it selects then is known only once it is fetched. withBundles sees to that.

import { lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Dirent } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { saidBy } from "../error.ts";
import { hiveFolder } from "../files.ts";
import { git, gitUnasked } from "../git/git.ts";
import { patiently } from "../git/origin.ts";
import { inOneLine } from "../plain.ts";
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
  /** The same for settings blocks. */
  settings: string[];
  /** The same for automations, which no bundle brings. */
  automations: string[];
  /** The same for scorers, which no bundle brings either. Each is the `name` in a scorer's settings, and not that of its folder. */
  scorers: string[];
  /** The same for factory-wide skills. Each is the name of a skill's folder, which hive has be the skill's own name too. */
  skills: string[];
  /** The bundles that it selects by too, when it does. What these name is in the lists above only once withBundles has taken it from the source's manifest. */
  bundles?: Bundles;
}

/** What fetchImport needs to know of a commit, and of the file that names it. */
export type Fetchable = Pick<Import, "file" | "host" | "owner" | "repo" | "commit" | "path">;

/** The lists of an Import that a bundle can add to, which are the kinds of part that hive takes from one. */
type Listed = "blueprints" | "workers" | "settings" | "skills";

interface Bundles {
  names: string[];
  /** What each kind's own `exclude` takes out, also of what the bundles name. */
  exclude: Record<Listed, string[]>;
  /** What the bundles brought of these, less what is excluded, once it is taken. */
  brought?: { blueprints: string[]; workers: string[]; skills: string[] };
}

const FOLDER = "imports";

/** The export manifest of a shared source, in the folder that an import is about. */
export const MANIFEST = "warp-factory-component-exports.yaml";

/** The one host that hive fetches from. */
export const HOST = "github.com";

/** The folder in ~/.hive/sources for commits whose files have the commit's own bytes. An older hive put them right in sources, where git's settings and filters may have changed them, so what is there isn't used. */
const EXACT = "exact";

/** The aliases that OFS keeps for itself. */
const KEPT = ["warp", "team"];

/** The kinds of part that a bundle can name, and that hive can't read from one yet. */
const UNREAD = ["runners", "automations", "scorers", "routers"];

/** Those of UNREAD that an import file of a factory can select by name all the same, and that of a routine can't. */
const FOR_CARDS = ["automations", "scorers"];

/** UNREAD, with the skills for a routine, whose agent gets none, neither by name nor by a bundle. */
const unreadIn = (ofRoutine: boolean) => (ofRoutine ? [...UNREAD, "skills"] : UNREAD);

/** Why hive takes none of `kind`, one of those of unreadIn, as the end of a problem. Skills it can read, only not for a routine. */
const whyNot = (kind: string) => (kind === "skills" ? "and hive gives no agent a skill yet in a routine" : "which hive can't read yet");

/** Reads the import files of the factory or routine in `folder`, by alias, each once, with `read`. `imports` has each with nothing wrong, and `problems` all that is wrong with the others. It fetches nothing, so what bundles name is still missing, as withBundles puts it there. With `ofRoutine`, one that selects automations, scorers or skills is a problem, since a routine is started by its own name, hive grades none, and its agent gets no skill. */
export function readImports(folder: string, read: Reader = readFile, ofRoutine = false): { imports: Import[]; problems: string[] } {
  let names: string[];
  try {
    names = readdirSync(path.join(folder, FOLDER));
  } catch (error) {
    if (isMissing(path.join(folder, FOLDER), error)) return { imports: [], problems: [] };
    return { imports: [], problems: [`${FOLDER}: it can't be read: ${(error as Error).message}`] };
  }
  const files = names
    .flatMap((name) => {
      const alias = aliasOf(name);
      return alias === null ? [] : [{ name, alias }];
    })
    .sort((one, other) => (one.alias === other.alias ? (one.name < other.name ? -1 : 1) : one.alias < other.alias ? -1 : 1));
  const imports: Import[] = [];
  const problems: string[] = [];
  for (const { name, alias } of files) {
    const one = readImport(folder, `${FOLDER}/${name}`, alias, read, ofRoutine);
    if (name.endsWith(".yml") && names.includes(`${alias}.yaml`)) one.problems.unshift(`${FOLDER}/${name}: ${FOLDER}/${alias}.yaml is the same import`);
    if (one.problems.length === 0) imports.push(one.found!);
    problems.push(...one.problems);
  }
  return { imports, problems };
}

/**
 * `read`, what readImports gives, with what the bundles of each import name in its
 * lists. It fetches each import that has some and isn't fetched yet, unless `fetch`
 * is false, and touches no other. One whose bundles can't be taken is left out of
 * `imports`, with why in `problems`. With `ofRoutine`, one with a bundle that has
 * skills is such a one.
 */
export function withBundles(read: { imports: Import[]; problems: string[] }, fetch = true, ofRoutine = false): { imports: Import[]; problems: string[] } {
  const imports: Import[] = [];
  const problems = [...read.problems];
  for (const one of read.imports) {
    if (one.bundles === undefined) {
      imports.push(one);
      continue;
    }
    const fetched = fetchImport(one, fetch);
    const taken = "problem" in fetched ? { problems: [fetched.problem] } : unbundled(one, fetched.folder, ofRoutine);
    if ("problems" in taken) problems.push(...taken.problems);
    else imports.push(taken);
  }
  return { imports, problems };
}

/** Whether `one` selects by bundles that withBundles hasn't taken yet, so that its lists may lack names. */
export function isBundled(one: Import): boolean {
  return one.bundles !== undefined && one.bundles.brought === undefined;
}

/** `one` with what its bundles name in its lists, by the manifest in `folder`, that of its commit, or all that is wrong with these. It gives back `one` itself when it has no bundles. `ofRoutine` is whether it is an import of a routine. */
function unbundled(one: Import, folder: string, ofRoutine: boolean): Import | { problems: string[] } {
  const { file, bundles } = one;
  if (bundles === undefined) return one;
  const repo = `${one.owner}/${one.repo} at ${one.commit}`;
  const ofManifest = `${file}: the manifest of ${repo}`;
  const root = path.join(folder, folderOf(one));
  try {
    // By the names in the folder, since a Mac finds a file by its name in other capitals too.
    if (!readdirSync(root).includes(MANIFEST)) return { problems: [`${file}: ${repo} has no ${MANIFEST}, and it selects the ${counted("bundle", bundles.names)}`] };
    const link = linkTo(root, MANIFEST);
    if (link !== null) return { problems: linkProblems(one, [link]) };
  } catch (error) {
    return { problems: [`${ofManifest}: ${MANIFEST}: it can't be read: ${(error as Error).message}`] }; // Such as when its folder was closed since it was fetched.
  }
  const bytes = readFile(path.join(root, MANIFEST));
  if (bytes === null || "why" in bytes) return { problems: [`${ofManifest}: ${MANIFEST}: it can't be read: ${bytes === null ? "it was just deleted" : bytes.why}`] };
  const { data, problems: ofFile } = readYaml(bytes.toString(), MANIFEST, "component-exports.schema.json");
  if (ofFile.length > 0) return { problems: ofFile.map((problem) => `${ofManifest}: ${problem}`) };

  const all = mapping(mapping(data)?.bundles) ?? {};
  const problems: string[] = [];
  const named: Record<string, string[]>[] = [];
  for (const name of bundles.names) {
    if (!Object.hasOwn(all, name)) {
      problems.push(`${ofManifest} has no bundle ${name}`);
      continue;
    }
    const bundle = all[name] as Record<string, string[]>;
    problems.push(...unreadIn(ofRoutine).filter((kind) => (bundle[kind] ?? []).length > 0).map((kind) => `${file}: its bundle ${name} has ${kind}, ${whyNot(kind)}`));
    if (!ofRoutine) problems.push(...notByName(bundle.skills ?? []).map((skill) => `${file}: its bundle ${name} names the skill ${skill}`));
    named.push(bundle);
  }
  if (problems.length > 0) return { problems };
  const brought = (kind: Listed) => [...new Set(named.flatMap((bundle) => bundle[kind] ?? []))].filter((name) => !bundles.exclude[kind].includes(name));
  const [blueprints, workers, settings, skills] = [brought("blueprints"), brought("workers"), brought("settings"), brought("skills")];
  const both = (theirs: string[], own: string[]) => [...new Set([...theirs, ...own])];
  return {
    ...one,
    blueprints: both(blueprints, one.blueprints),
    workers: both(workers, one.workers),
    settings: both(settings, one.settings),
    skills: both(skills, one.skills),
    bundles: { ...bundles, brought: { blueprints, workers, skills } },
  };
}

/** Each of `names`, the skills that an import file or a bundle names, that isn't a skill's name, once, as the end of a problem. OFS lets one be a path or a glob there too, and a skill's name has no character of either. */
function notByName(names: string[]): string[] {
  return [...new Set(names)].flatMap((name) => {
    const what = /[*?[]/.test(name) ? "a glob" : name.includes("/") ? "a path" : null;
    return what === null ? [] : [`${name}, ${what}, which hive can't read yet`];
  });
}

/** What the line of an import says of its bundles, once they are taken: their names, and the blueprints, workers and skills that they brought. The settings that they brought are told with the import's others. */
function saidOfBundles({ bundles }: Import): string {
  if (bundles?.brought === undefined) return "";
  const { blueprints, workers, skills } = bundles.brought;
  const parts = ([["blueprint", blueprints], ["worker", workers], ["skill", skills]] as const).flatMap(([what, names]) => (names.length === 0 ? [] : [`the ${counted(what, names)}`]));
  const brings = parts.length === 0 ? "" : `, which ${bundles.names.length === 1 ? "brings" : "bring"} ${listed(parts)}`;
  return `, with the ${counted("bundle", bundles.names)}${brings}`;
}

/** `names` after what each is, such as `workers foreman and reviewer`. */
function counted(what: string, names: string[]): string {
  return `${what}${names.length === 1 ? "" : "s"} ${listed(names)}`;
}

/** `names`, of which there is at least one, as a problem lists them: `a`, `a and b`, or `a, b and c`. */
export function listed(names: string[]): string {
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The alias of the import file called `name` in imports/, or null for a file that is none. */
function aliasOf(name: string): string | null {
  return /^(.+)\.ya?ml$/s.exec(name)?.[1] ?? null;
}

/** The links among the import files of the factory in `root`, or `imports` itself when that is one, by their paths from `root`. It reads none of them, so that a shared repo can't have hive read a file of the user's. */
export function importLinks(root: string): string[] {
  const link = linkTo(root, FOLDER);
  if (link !== null) return [link];
  const all = path.join(root, FOLDER);
  if (!isFolder(all)) return [];
  return readdirSync(all).filter((name) => aliasOf(name) !== null).flatMap((name) => linkTo(root, `${FOLDER}/${name}`) ?? []).sort();
}

/** The first link on the way from `root` to `file`, or `file` itself when that is one, by its path from `root`, as `file` is, or null when there is none. */
export function linkTo(root: string, file: string): string | null {
  const parts = file.split("/");
  for (let to = 1; to <= parts.length; to++) {
    const at = parts.slice(0, to).join("/");
    const found = lstatSync(path.join(root, at), { throwIfNoEntry: false });
    if (found?.isSymbolicLink()) return at;
    if (!found?.isDirectory()) return null;
  }
  return null;
}

/** The link on the way from `root` to the folder `at`, as linkTo has it, or else each at any depth in that folder, by its path from `root`, in order. It never looks behind one. A folder that can't be listed is passed over, so what reads its files has to tell why. */
export function linksIn(root: string, at: string): string[] {
  const link = linkTo(root, at);
  if (link !== null) return [link];
  const below = (folder: string): string[] => {
    let entries: Dirent[];
    try {
      entries = readdirSync(path.join(root, folder), { withFileTypes: true });
    } catch {
      return [];
    }
    return entries.flatMap((entry) => {
      const file = `${folder}/${entry.name}`;
      return entry.isSymbolicLink() ? [file] : entry.isDirectory() ? below(file) : [];
    });
  };
  return below(at).sort();
}

/** What each problem of the factory that `one` leads to starts with, as a problem of the factory that has `one`, when that inner factory imports or extends something itself. */
export function leadTo({ file, owner, repo, commit }: Import): string {
  return `${file}: ${owner}/${repo} at ${commit}: `;
}

/** A problem for each of `imports`, those of the last factory of `chain`, that leads back to a factory of `chain`, which has the import that led to each factory so far, from the outermost on. */
export function loopsOf(imports: Import[], chain: Import[]): string[] {
  const been = new Set(chain.map(placeOf));
  return imports
    .filter((one) => been.has(placeOf(one)))
    .map((one) => `${one.file}: it comes back to a factory that it has already been through: ${[...chain, one].map(said).join(", then ")}`);
}

/** The repo and commit of an import, and its folder there when it names one, for a person. */
function said({ owner, repo, commit, path: at }: Import): string {
  return `${owner}/${repo} at ${commit}${at === undefined ? "" : `, its folder ${at}`}`;
}

/** What problems call the folder in the repo that `one` is about. */
export function whereOf(one: Import): string {
  return folderOf(one) === "." ? "the root" : one.path!;
}

/** A problem for each of `links`, by its path from the folder that `one` is about. */
export function linkProblems(one: Import, links: Iterable<string>): string[] {
  return [...links].map((link) => `${one.file}: ${link} in ${whereOf(one)} is a link, and hive takes only files`);
}

/** The problem of a factory that `one` leads to and that `error` keeps hive from reading, such as one whose folder was closed since it was fetched. */
export function unreadable(one: Import, error: Error): string {
  return `${one.file}: the factory in ${whereOf(one)} of ${one.owner}/${one.repo} at ${one.commit} can't be read: ${error.message}`;
}

/**
 * Fetches each import of the factory or routine in `folder` that isn't fetched
 * yet, and those of the factories that they lead to, at any depth. An import that
 * selects only settings leads to none. `lines` says where each is, by which bundles
 * it selects and which settings, with those of an inner factory right after the
 * import that leads to it, and `problems` is all that is wrong. Each of both is one
 * line, whatever is in a name from a shared repo. It fetches none of
 * the imports of a factory with a problem in its own import files, or with one that
 * comes back to a factory of `chain`, the imports that led to `folder`, from the
 * outermost on. It reads nothing but import files, and the manifest of an import
 * that selects by bundles.
 */
export function fetchAll(folder: string, chain: Import[] = []): { lines: string[]; problems: string[] } {
  const { imports, problems: ofFiles } = readImports(folder);
  const problems = [...ofFiles, ...loopsOf(imports, chain)];
  const lines: string[] = [];
  if (problems.length > 0) return { lines, problems: problems.map(inOneLine) };
  for (const read of imports) {
    const fetched = fetchImport(read);
    if ("problem" in fetched) {
      problems.push(fetched.problem);
      continue;
    }
    const one = unbundled(read, fetched.folder, false); // Also for a routine, as readImports above. What only a routine can't take, `expanded` tells.
    if ("problems" in one) {
      problems.push(...one.problems);
      continue;
    }
    const settings = one.settings.length === 0 ? "" : `, with the settings ${one.settings.join(" and ")}`;
    lines.push(inOneLine(`${one.file}: ${said(one)}${saidOfBundles(one)}${settings}, in ${fetched.folder}`));
    if (isOnlySettings(one)) continue; // Before the links, since none of the import files there is read.
    const root = path.join(fetched.folder, folderOf(one));
    let links: string[];
    try {
      links = importLinks(root);
    } catch (error) {
      problems.push(unreadable(one, error as Error));
      continue;
    }
    if (links.length > 0) {
      problems.push(...linkProblems(one, links));
      continue;
    }
    const inner = fetchAll(root, [...chain, one]);
    lines.push(...inner.lines.map((line) => `${leadTo(one)}${line}`));
    problems.push(...inner.problems.map((problem) => `${leadTo(one)}${problem}`));
  }
  return { lines, problems: problems.map(inOneLine) };
}

/** Whether `one` selects settings and neither blueprints, workers, automations, scorers nor skills, so that hive reads no factory in its folder. */
export function isOnlySettings(one: Import): boolean {
  return one.settings.length > 0 && [one.blueprints, one.workers, one.automations, one.scorers, one.skills].every((names) => names.length === 0);
}

/** The folder in the repo that `one` is about, in one form however it is written, and "." for the whole repo. */
export function folderOf(one: Import): string {
  return path.normalize(one.path ?? ".").replace(/\/$/, "");
}

/** Which factory `one` leads to, the same for two imports of the same one. GitHub takes an owner and a repo in any capitals. */
function placeOf(one: Import): string {
  return JSON.stringify([one.host, one.owner.toLowerCase(), one.repo.toLowerCase(), one.commit, folderOf(one)]);
}

/** Reads one import file, that of a routine with `ofRoutine`. `found` is there when there are no problems. */
function readImport(folder: string, file: string, alias: string, reader: Reader, ofRoutine: boolean): { found?: Import; problems: string[] } {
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
    else if (!canBeRepo(owner, repo)) problems.push(`${file}: its source names ${JSON.stringify(`${owner}/${repo}`)}, which can't be a repo of ${HOST}`);
    const only = "and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>";
    if (ref === null) problems.push(`${file}: its source names no commit, ${only}`);
    else if (!/^[0-9a-f]{40}$/.test(ref)) problems.push(`${file}: its source names ${JSON.stringify(ref)}, ${only}`);
  }
  for (const kind of unreadIn(ofRoutine)) if (Object.hasOwn(spec, kind) && (ofRoutine || !FOR_CARDS.includes(kind))) problems.push(`${file}: it selects ${kind}, ${whyNot(kind)}`);
  if (read.problems.length === 0 && !ofRoutine) problems.push(...notByName([...included(spec.skills), ...excluded(spec.skills)]).map((skill) => `${file}: its skills names ${skill}`));
  if (source === null || problems.length > 0) return { problems };
  const { host, owner, repo, ref } = source;
  const [blueprints, workers, settings, skills] = [selected(spec.blueprints), selected(spec.workers), selected(spec.settings), selected(spec.skills)];
  const exclude = { blueprints: excluded(spec.blueprints), workers: excluded(spec.workers), settings: excluded(spec.settings), skills: excluded(spec.skills) };
  const bundles = spec.bundles === undefined ? {} : { bundles: { names: spec.bundles as string[], exclude } };
  return { found: { alias, file, host, owner, repo, commit: ref!, ...(spec.path === undefined ? {} : { path: spec.path as string }), blueprints, workers, settings, automations: selected(spec.automations), scorers: selected(spec.scorers), skills, ...bundles }, problems };
}

/** Whether HOST can have a repo `owner`/`repo`. They become folders of hive's, so a .. in them could lead out of ~/.hive. */
export function canBeRepo(owner: string, repo: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(owner) && /^[A-Za-z0-9._-]+$/.test(repo) && repo !== "." && repo !== "..";
}

/** The names that one kind of part's selector, once its schema has passed it, includes, also those that it excludes. */
function included(selector: unknown): string[] {
  return (selector as { include?: string[] } | undefined)?.include ?? [];
}

/** The names that one kind of part's selector, once its schema has passed it, excludes. */
function excluded(selector: unknown): string[] {
  return (selector as { exclude?: string[] } | undefined)?.exclude ?? [];
}

/** The names that one kind of part's selector, once its schema has passed it, includes and doesn't exclude, each once. */
function selected(selector: unknown): string[] {
  const exclude = excluded(selector);
  return [...new Set(included(selector))].filter((name) => !exclude.includes(name));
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
export function fetchImport({ file, host, owner, repo, commit, path: wanted }: Fetchable, fetch = true): { folder: string } | { problem: string } {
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

/** Whether `folder` is in a commit that fetchImport has fetched, and so is from a shared repo. */
export function isFetched(folder: string): boolean {
  return path.resolve(folder).startsWith(path.join(homedir(), ".hive/sources", EXACT) + path.sep);
}

/** Whether `problem`, one of a factory or a routine, is only that an import isn't fetched yet, as fetchImport words it without a fetch. It goes by the end, since that of an import's own import has the chain that leads to it first. */
export function isNotFetched(problem: string): boolean {
  return / [0-9a-f]{40} of [A-Za-z0-9_-]+\/[A-Za-z0-9._-]+ isn't fetched yet$/.test(problem);
}

/** Puts the files of `commit` in the folder of that name in `all`, whole or not at all. Gives the last line that git said when it failed, or that GitHub gave no answer, or else null. */
function fetchInto(all: string, commit: string, url: string): string | null {
  const partial = mkdtempSync(path.join(all, `${commit}.`));
  try {
    try {
      git(partial, "init", "--quiet", "--template=");
      const fetched = patiently((timeout) => gitUnasked(partial, timeout, "fetch", "--quiet", "--depth=1", "--no-tags", "--no-recurse-submodules", "--no-auto-maintenance", url, commit));
      if ("why" in fetched) return lastLine(fetched.why);
      // The repo's .gitattributes can name a filter that the user has, such as git-lfs, which then asks whatever host the repo names. They and the user's settings can also have the checkout change line ends, $Id$ and the encoding. This file counts before those. git takes no "-" for the last, only that it is unset.
      mkdirSync(path.join(partial, ".git/info"), { recursive: true });
      writeFileSync(path.join(partial, ".git/info/attributes"), "* -filter -text -ident !working-tree-encoding\n");
      git(partial, "checkout", "--quiet", "--detach", "--no-recurse-submodules", "FETCH_HEAD");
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
