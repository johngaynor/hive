// Reads the skills in the own folder of a factory or a routine, and those of a shared
// one that an import file selects, by name or with a worker, and says what is wrong
// with each. In OFS a skill is a folder with a SKILL.md, at any depth in skills/ for
// all workers, or in workers/<name>/skills/ for one. hive holds each to the Agent
// Skills format and to what an agent of hive's may do, since Claude Code skips or
// misnames a malformed skill without a word, and ignores a key that it doesn't know.
// expand.ts puts the skills of a factory, and those that it takes from an import, in
// what it expands to, and plugin.ts gives them to its workers from there. hive gives
// the agent of a routine none yet, so each in a routine's own folder is a problem by
// itself too. Of a shared factory only a skill in skills/ can be selected by itself,
// by the name of its folder, and any other there is let be. No link in that skills/ is
// followed, not even to see what it leads to, since that can be a file of the user's.

import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import type { Dirent } from "node:fs";
import path from "node:path";
import { splitTop } from "./factory.ts";
import { isMissing, readFile } from "./read.ts";
import type { Reader } from "./read.ts";
import { mapping, parseYaml } from "./schema.ts";

/** A skill whose name is one that a skill can have, whatever else is wrong with it. */
export interface Skill {
  name: string;
  /** Its folder, by its path from the factory's, such as skills/tidy. */
  at: string;
}

/** What the skills are read of, and how. */
interface Source {
  /** The folder of the factory or the routine. */
  folder: string;
  /** The folder in it that the skills are read of, skills or workers/<name>/skills. */
  level: string;
  /** Whether it is a routine, of which each skill is a problem by itself. */
  ofRoutine: boolean;
  /** Whether these are the factory-wide skills of a shared factory, where no link is followed. It is false for those of a worker there. Among these, expand.ts refuses each link before it reads them, but doesn't look for one in a folder that hive expanded. */
  isShared: boolean;
  reader: Reader;
}

/** A folder with a SKILL.md in the `skills` of a factory. */
interface Place {
  /** The name of the folder, which is what an import file selects it by. */
  name: string;
  /** Its path from the factory's folder. */
  at: string;
  /** The folder of the nearest skill that it is in, or null. */
  outer: string | null;
}

/** What hive doesn't look into for the skills in the `skills` of a factory, so that it can hide one: a link that is in no skill's folder, `skills` too, or a folder that can't be read. */
interface Unseen {
  /** Its path from the factory's folder. */
  at: string;
  problem: string;
}

/** What a folder and all below it has. */
interface Found {
  skills: Skill[];
  /** Each file in the folder of a skill, at any depth, but for a SKILL.md and what a link leads to, by its path from the factory's folder. */
  beside: string[];
  problems: string[];
  /** Whether there is a SKILL.md, also one that makes none of `skills`. */
  hasAny: boolean;
}

/** How a folder was come to. */
interface Way {
  /** The real paths of the folders that it is in, from that of the level on, which has none. */
  above: string[];
  /** The folder of the nearest skill that it is in, or null. */
  outer: string | null;
  /** Whether a link led there, so that its skills aren't checked, nor the links in their folders told. */
  isBehindLink: boolean;
}

const SKILL = "SKILL.md";

/** The level of the factory-wide skills. */
const FACTORY_WIDE = "skills";

/** The greatest number of characters in a skill's name, and in its description. */
const NAME_MOST = 64;
const DESCRIPTION_MOST = 1024;

/** The keys of the Agent Skills format that grant an agent nothing. */
const TAKEN = ["name", "description", "license", "compatibility", "metadata"];

const SUBAGENT = "which would start a subagent";
/** The keys that Claude Code would go by and that would let an agent do more than hive allows, with what each would do. */
const REFUSED = new Map([
  ["allowed-tools", "which would let the agent use tools that hive doesn't allow"],
  ["hooks", "which would run commands outside the sandbox"],
  ["context", SUBAGENT],
  ["agent", SUBAGENT],
]);

/** The skills that the worker called `worker` would see of those in the factory or routine in `folder`, by name: its own, and each factory-wide one that has none of its own in its place, but for those that readSkills leaves out. A worker with no folder there, such as one from an import, has the factory-wide ones. `problems` is what is wrong with both levels. */
export function skillsOf(folder: string, worker: string, reader: Reader = readFile): { skills: Skill[]; problems: string[] } {
  const levels = [FACTORY_WIDE, `workers/${worker}/skills`].map((at) => readSkills(folder, at, { reader }));
  const set = new Map(levels.flatMap(({ skills }) => skills).map((skill) => [skill.name, skill])); // The worker's own come last, so they win.
  return { skills: [...set.values()].sort((one, other) => (one.name < other.name ? -1 : 1)), problems: levels.flatMap(({ problems }) => problems) };
}

/**
 * Every file of the skills that readSkills finds at `at`, at any depth, hidden ones
 * too, by its path from there in the spec's layout, as tidy/notes.md for the one that
 * is in code/tidy/, and what is wrong there, with a problem for each file in the
 * folder of a skill that can't be read, and for each link that has come on the way to
 * one of the files by the time that all are read. With any problem, `files` can lack
 * some. `skills` are those that readSkills finds.
 */
export function filesOfSkills(folder: string, at: string, { ofRoutine, reader }: Pick<Source, "ofRoutine" | "reader">): { files: Map<string, Buffer>; skills: Skill[]; problems: string[] } {
  const found = readSkills(folder, at, { ofRoutine, reader });
  return { ...filesOf({ folder, level: at, reader }, found), skills: found.skills };
}

/** What filesOfSkills gives for the skills of `found`, which is of the level of `from`, but for the list of them. */
function filesOf({ folder, level, reader }: Pick<Source, "folder" | "level" | "reader">, { skills, beside, problems: ofFound }: Pick<Found, "skills" | "beside" | "problems">): { files: Map<string, Buffer>; problems: string[] } {
  const files = new Map<string, Buffer>();
  const problems = [...ofFound];
  const all = [...skills.map((skill) => `${skill.at}/${SKILL}`), ...beside];
  for (const file of all) {
    const bytes = reader(path.join(folder, file));
    if (bytes === null || "why" in bytes) {
      problems.push(unreadable({ folder, level }, file, bytes));
      continue;
    }
    const its = skills.find((skill) => file.startsWith(`${skill.at}/`));
    if (its !== undefined) files.set(`${its.name}/${file.slice(its.at.length + 1)}`, bytes); // Otherwise something is wrong with the skill, which is told already.
  }
  // Once more now that all is read, since any of these can have become a link after it was looked at, and the read followed that.
  const links = all.flatMap((file) => linksTo({ folder, level }, file)).map(linkProblem);
  return { files, problems: [...new Set([...problems, ...links])] }; // One link can be on the way to several files.
}

/**
 * Every file of the factory-wide skills called `names` of the shared factory in
 * `folder`, as filesOfSkills has them, and what is wrong with these skills, in the
 * same words. A name is that of a skill's folder, in those very capitals. A folder
 * inside another skill's counts only when no other has the name, and is refused then
 * as inside that one. Any other skill there is let be, whatever is wrong with it, but
 * for one inside the folder of a skill of `names`. `missing` has each of `names` that
 * no folder has, and `unseen` what can have hidden one.
 */
export function sharedSkills(folder: string, names: string[]): { files: Map<string, Buffer>; problems: string[]; missing: string[]; unseen: Unseen[] } {
  const from: Source = { folder, level: FACTORY_WIDE, ofRoutine: false, isShared: true, reader: readFile };
  const { places, unseen } = placesIn(folder, true);
  const missing: string[] = [];
  const found = names.flatMap((name): Found[] => {
    const all = places.filter((place) => place.name === name);
    if (all.length === 0) missing.push(name);
    const tops = all.filter(({ outer }) => outer === null);
    const above = [path.join(folder, FACTORY_WIDE)]; // Not empty, since none of these is the folder of the level.
    return (tops.length > 0 ? tops : all).map(({ at, outer }) => walked(from, at, { above, outer, isBehindLink: false }));
  });
  const its = { skills: found.flatMap(({ skills }) => skills), beside: found.flatMap(({ beside }) => beside), problems: found.flatMap(({ problems }) => problems) };
  return { ...filesOf(from, onePerName(its)), missing, unseen };
}

/** The folders of the factory-wide skills of the factory in `folder`, by their paths from there, but for a skill inside another, and for one that is a link or behind one. `isShared` is as in Source. A `skills` that is a link or can't be read has none. */
export function foldersOfSkills(folder: string, isShared: boolean): string[] {
  return placesIn(folder, isShared).places.filter(({ outer }) => outer === null).map(({ at }) => at);
}

/** Each folder of a skill, as isOfSkill has it, at any depth in the `skills` of the factory in `folder`, but for `skills` itself. It looks into no folder that is a link. */
function placesIn(folder: string, isShared: boolean): { places: Place[]; unseen: Unseen[] } {
  const places: Place[] = [];
  const unseen: Unseen[] = [];
  const look = (at: string, outer: string | null): void => {
    let inside: Dirent[];
    try {
      inside = readdirSync(path.join(folder, at), { withFileTypes: true }).sort((one, other) => (one.name < other.name ? -1 : 1));
    } catch (error) {
      unseen.push(...unread(folder, at, error).map((problem) => ({ at, problem })));
      return;
    }
    const isSkill = at !== FACTORY_WIDE && isOfSkill(path.join(folder, at), inside.map(({ name }) => name), isShared);
    if (isSkill) places.push({ name: path.basename(at), at, outer });
    const nearest = isSkill ? at : outer;
    for (const entry of inside) {
      const below = `${at}/${entry.name}`;
      if (entry.isDirectory()) look(below, nearest);
      else if (entry.isSymbolicLink() && nearest === null) unseen.push({ at: below, problem: linkProblem(below) });
    }
  };
  if (isLink(path.join(folder, FACTORY_WIDE))) unseen.push({ at: FACTORY_WIDE, problem: linkProblem(FACTORY_WIDE) });
  else look(FACTORY_WIDE, null);
  return { places, unseen };
}

/** Whether the folder `here`, with `names` in it, is one of a skill: it has a SKILL.md that is no folder, also when that can't be read. A link to a folder is one too when `isShared`, as in Source, since it isn't followed there. */
function isOfSkill(here: string, names: string[], isShared: boolean): boolean {
  const file = path.join(here, SKILL);
  return names.includes(SKILL) && ((isShared && isLink(file)) || !isFolder(file));
}

/** The problem of `other`, which has the name of `first` and is for the same workers. */
export const sameName = (first: Skill, other: Skill) => `${first.at} and ${other.at}: two skills have the name ${other.name}`;

/** Each link on the way from the folder of the level to `file`, which is in it, those two too, by their paths, the outermost first. */
function linksTo({ folder, level }: Pick<Source, "folder" | "level">, file: string): string[] {
  const names = file.slice(level.length + 1).split("/");
  const ways = [level, ...names.map((_, i) => `${level}/${names.slice(0, i + 1).join("/")}`)];
  return ways.filter((each) => isLink(path.join(folder, each)));
}

/**
 * The skills of one level of the factory or routine in `folder`, where `at` is
 * `skills` or `workers/<name>/skills`, with the files `beside` their SKILL.md, as
 * Found has them, and what is wrong there. There is a problem for each folder that
 * can't be read, `at` too, for each other thing that can't be looked at, such as a
 * link to nothing, and with `ofRoutine`, for each skill at any depth. A link in
 * the folder of a skill isn't followed. It is a problem by itself, wherever it leads,
 * but passed over when the skill is itself behind a link. A SKILL.md right in `at`
 * makes `at` no such folder, unless `at` is a link. Not in `skills` is a skill that
 * is right in `at`, one with no name that a skill can have, one that is inside
 * another, one that has a SKILL.md or a folder that is a link, one that a link at
 * `at` or below leads to, and one whose name another of `skills` before it has. Each
 * of these has a problem.
 */
function readSkills(folder: string, at: string, { ofRoutine = false, reader = readFile }: Partial<Pick<Source, "ofRoutine" | "reader">> = {}): Pick<Found, "skills" | "beside" | "problems"> {
  const from: Source = { folder, level: at, ofRoutine, isShared: false, reader };
  return onePerName(isLink(path.join(folder, at)) ? followed(from, at, []) : walked(from, at, { above: [], outer: null, isBehindLink: false }));
}

/** `found` with only the first of its skills that have one name, and a problem for each other. */
function onePerName({ skills: all, beside, problems: ofFound }: Pick<Found, "skills" | "beside" | "problems">): Pick<Found, "skills" | "beside" | "problems"> {
  const skills: Skill[] = [];
  const problems = [...ofFound];
  for (const skill of all) {
    const first = skills.find(({ name }) => name === skill.name);
    if (first === undefined) skills.push(skill);
    else problems.push(sameName(first, skill));
  }
  return { skills, beside, problems };
}

/** What is behind the link at `at`, which is in no skill's folder. The link is a problem only when it leads to a skill. */
function followed(from: Source, at: string, above: string[]): Found {
  const found = walked(from, at, { above, outer: null, isBehindLink: true });
  return found.hasAny ? { ...found, problems: [linkProblem(at), ...found.problems] } : found;
}

/** What is in the folder at `at`. It follows a link that is in no skill's folder, but for one that leads back to a folder that it is in. With `isShared`, as in Source, it follows none, and each is a problem. */
function walked(from: Source, at: string, { above, outer, isBehindLink }: Way): Found {
  const { folder } = from;
  const here = path.join(folder, at);
  let names: string[];
  let real: string;
  try {
    names = readdirSync(here).sort();
    real = realpathSync(here);
  } catch (error) {
    return { skills: [], beside: [], problems: unread(folder, at, error), hasAny: false };
  }
  if (above.includes(real)) return { skills: [], beside: [], problems: [], hasAny: false };
  const isSkill = isOfSkill(here, names, from.isShared);
  const own = isSkill ? ownOf(from, at, { above, outer, isBehindLink }) : { skills: [], problems: [] };
  const found: Found = { ...own, beside: [], hasAny: isSkill };
  const isSkillsOwn = isSkill && (above.length > 0 || isBehindLink); // The folder of the level is no skill's own, unless it is a link to one.
  const way: Way = { above: [...above, real], outer: isSkillsOwn ? at : outer, isBehindLink };
  for (const name of names) {
    if (isSkill && name === SKILL) continue;
    const below = `${at}/${name}`;
    const file = path.join(folder, below);
    const isLinked = isLink(file);
    if (isLinked && (way.outer !== null || from.isShared)) {
      if (!isBehindLink) found.problems.push(linkProblem(below));
      continue;
    }
    try {
      if (!statSync(file).isDirectory()) {
        if (way.outer !== null && !isBehindLink) found.beside.push(below);
        continue;
      }
    } catch (error) {
      found.problems.push(...unread(folder, below, error));
      continue;
    }
    const inner = isLinked ? followed(from, below, way.above) : walked(from, below, way);
    found.skills.push(...inner.skills);
    found.beside.push(...inner.beside);
    found.problems.push(...inner.problems);
    found.hasAny ||= inner.hasAny;
  }
  return found;
}

/** The skill in the folder at `at`, which has a SKILL.md, unless it can't be in a worker's set, and what is wrong with it but for what is beside its SKILL.md. */
function ownOf(from: Source, at: string, { above, outer, isBehindLink }: Way): { skills: Skill[]; problems: string[] } {
  const { folder, ofRoutine } = from;
  const problems = ofRoutine ? [`${at}: hive gives no agent a skill yet in a routine`] : [];
  if (isBehindLink) return { skills: [], problems };
  const file = `${at}/${SKILL}`;
  if (above.length === 0) return { skills: [], problems: [...problems, `${file}: a skill is a folder in ${at}/`] };
  if (outer !== null) problems.push(`${file}: it is inside the skill ${outer}`);
  if (isLink(path.join(folder, file))) return { skills: [], problems: [...problems, linkProblem(file)] };
  const { name, problems: ofTop } = readTop(from, file);
  return { skills: name === null || outer !== null ? [] : [{ name, at }], problems: [...problems, ...ofTop] };
}

/** The name in the frontmatter of `file`, a SKILL.md, or null when it has none that a skill can have, and what is wrong with the frontmatter. */
function readTop(from: Source, file: string): { name: string | null; problems: string[] } {
  const bytes = from.reader(path.join(from.folder, file));
  if (bytes === null || "why" in bytes) return { name: null, problems: [unreadable(from, file, bytes)] };
  const parts = splitTop(bytes.toString());
  const { data, problems: ofYaml } = parts === null ? { data: null, problems: [] } : parseYaml(`\n${parts.top}`, file); // With a line in the place of the first ---, so that a line that a problem names is that of the file.
  if (ofYaml.length > 0) return { name: null, problems: ofYaml };
  const top = mapping(data);
  if (top === null) return { name: null, problems: [`${file}: it has no frontmatter`] };
  const { name = null, description = null } = top;
  const isName = typeof name === "string" && name.length <= NAME_MOST && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name);
  const problems = [
    ...nameProblems(name, isName, path.basename(path.dirname(file))),
    ...descriptionProblems(description),
    ...Object.keys(top).filter((key) => !TAKEN.includes(key)).map((key) => `it has ${key}, ${REFUSED.get(key) ?? "which hive takes in no skill"}`),
  ];
  return { name: isName ? name : null, problems: problems.map((problem) => `${file}: ${problem}`) };
}

/** What is wrong with `name`, that of the skill in a folder called `folder`. `isName` is whether it keeps the rules for one. */
function nameProblems(name: unknown, isName: boolean, folder: string): string[] {
  if (name === null) return ["it has no name"];
  if (typeof name !== "string") return [notText("name", name)];
  const its = `its name ${JSON.stringify(name)}`;
  return [
    ...(isName ? [] : [`${its} is no skill's name, which has 1 to ${NAME_MOST} of a-z, 0-9 and -, with no - first, last or twice in a row`]),
    ...(name === folder ? [] : [`${its} is not its folder's, ${JSON.stringify(folder)}`]),
  ];
}

function descriptionProblems(description: unknown): string[] {
  if (description === null) return ["it has no description"];
  if (typeof description !== "string") return [notText("description", description)];
  if (description.trim() === "") return ["it has no description"];
  const characters = [...description].length;
  return characters <= DESCRIPTION_MOST ? [] : [`its description has ${characters} characters, and a skill's has at most ${DESCRIPTION_MOST}`];
}

/** The problem of the key `key` for its `value`, which YAML reads as something else than text, as it does a 404 or a true that isn't in quotes. A list, a mapping and what a tag such as !!timestamp makes aren't shown, and quotes wouldn't put them right. */
function notText(key: string, value: unknown): string {
  if (typeof value === "object") return `YAML doesn't read its ${key} as text`;
  return `YAML reads its ${key} as ${String(value)}, and not as text: put it in quotes`;
}

/** The problem of the link at `at`. */
const linkProblem = (at: string) => `${at}: it is a link`;

/** The problem of `file`, which was listed with no link on the way to it, for what reading it gave in place of its bytes. When there is a link by now, that is the problem, since it can lead to where there is no such file. */
function unreadable(from: Pick<Source, "folder" | "level">, file: string, read: { why: string } | null): string {
  const [link] = linksTo(from, file);
  if (link !== undefined) return linkProblem(link);
  return `${file}: it can't be read: ${read === null ? "it was just deleted" : read.why}`;
}

/** The problem of `file`, a path from `folder`, that `error` keeps hive from looking at, or none when there is no such thing. */
function unread(folder: string, file: string, error: unknown): string[] {
  return isMissing(path.join(folder, file), error) ? [] : [`${file}: it can't be read: ${(error as Error).message}`];
}

/** Whether `file` itself is a link, wherever it leads. One that can't be looked at isn't known as one. */
function isLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Whether `file` is a folder, or a link to one. */
function isFolder(file: string): boolean {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}
