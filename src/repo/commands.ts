// Reads what a repo says of its cards: the commands that it lets their agents
// run, beside those that hive always allows, its settings for Claude Code,
// whether their pull requests merge by themselves, which paths keep one from
// that, where a routine's card is made an issue, whether completed issues are
// archived without waiting for a day, the designs on claude.ai that are its
// cards' to read, whether a run of its tests is split into shards, and into how
// many at most, which test areas run on one machine only, and which apt packages
// a rented machine installs for its tests.
// Only the files on origin's default branch count. A card's agent can change
// those in its own worktree, and could otherwise allow itself anything before a
// human saw it.

import { parse } from "yaml";
import { parseDesigns } from "./design.ts";
import type { Designs } from "./design.ts";
import { HiveError, saidBy } from "../error.ts";
import { hasOrigin, latestOf, readAt, readCheckedAt } from "../git/origin.ts";
import type { Latest } from "../git/origin.ts";
import { AREA, MOST_PACKAGES, OWN, PACKAGE, isName } from "../runner/reach.ts";
import { TRACKERS } from "../trackers/index.ts";

/** The file with the commands, automerge, automerge-except, issues, archive-done, design, test-shards, test-on and test-packages, and the dev that dev.ts reads, at the root of the repo. */
export const COMMANDS_FILE = "hive.yaml";

/** The file with the settings, by its path from there. */
const SETTINGS_FILE = ".claude/settings.json";

/** Claude Code's settings. hive passes most of them on as they are. */
export type Settings = Record<string, unknown>;

interface Rules {
  /** The commands that its agents may run, or none when it names none. */
  commands: string[];
  /** Its settings for Claude Code, empty when it has none. */
  settings: Settings;
  /** Where a routine's card is made an issue, such as `github` or the key of a team, or null when it names no place. */
  issues: string | null;
  /** The designs on claude.ai that it names for all of its cards, by their kind, each an artifact's link. */
  design: Designs;
  /** By its test-shards, the most shards that src/runner/tests.ts splits a run of its tests through the dispatcher into: Infinity for true, which sets no most, or null for false or no key, when no run is split. */
  shards: number | null;
  /** The machine that a run of that test area goes to through the dispatcher, also as part of a wider run, by the area, each as it names them, or none when it pins none. */
  testOn: Record<string, string>;
}

interface Packages {
  /** The apt packages that a rented machine installs for the tests, by its test-packages, or none when it names none. */
  packages: string[];
}

export interface Automerge {
  /** Whether its cards' pull requests merge by themselves. */
  automerge: boolean;
  /** The files and folders that keep a pull request that changes them from it, by their paths from the repo's root, or from any folder for one that starts with ANY_DEPTH, with no slash at the end. */
  except: string[];
}

/** What the repo `checkout` is of says in the newest commit on origin's default branch, which is asked for unless it is given. */
export function readRepo(checkout: string, latest?: Latest): Rules {
  if (!hasOrigin(checkout)) return { commands: [], settings: {}, issues: null, design: {}, shards: null, testOn: {} }; // No run starts in a repo like that.
  const from = latest ?? latestOf(checkout);
  const [file, settings] = [read(checkout, from, COMMANDS_FILE), read(checkout, from, SETTINGS_FILE)];
  const { commands, issues, design, shards, testOn } = file === null ? { commands: [], issues: null, design: {}, shards: null, testOn: {} } : parseHiveFile(file);
  return { commands, settings: settings === null ? {} : parseSettings(settings), issues, design, shards, testOn };
}

/** How the tests of the repo `checkout` is of run through the dispatcher, by its hive.yaml in the newest commit on origin's default branch: its test-shards, which areas are pinned to a machine, and its test-packages. It reads no other file, and gives no rules but throws when git's objects don't match their hashes, since an agent can write those. */
export function readTestRules(checkout: string): Pick<Rules, "shards" | "testOn"> & Packages {
  const file = hasOrigin(checkout) ? readChecked(checkout, latestOf(checkout), COMMANDS_FILE) : null;
  if (file === null) return { shards: null, testOn: {}, packages: [] };
  const { shards, testOn, packages } = parseHiveFile(file);
  return { shards, testOn, packages };
}

/** What the repo `checkout` is of says in `latest`, the newest commit on origin's default branch, of which of its cards' pull requests merge by themselves. */
export function readAutomerge(checkout: string, latest: Latest): Automerge {
  const file = read(checkout, latest, COMMANDS_FILE);
  if (file === null) return { automerge: false, except: [] };
  const { automerge, except } = parseHiveFile(file);
  return { automerge, except };
}

/** What an entry of automerge-except starts with when it covers its path under the repo's root and under every folder. */
const ANY_DEPTH = "**/";

/**
 * The files among `changed` that keep a pull request from merging by itself, in
 * their order: those that `except` names, by themselves or as a folder that
 * holds them, and hive.yaml. An entry names a path from the repo's root, or at
 * any depth when it starts with ANY_DEPTH. hive itself protects only the file
 * that holds that list, whatever the list names, since a change to it could
 * take everything else off. A listed folder can also be a link, with no path
 * under it. Case is ignored, since `.Claude` is `.claude` on a Mac's usual disk.
 */
export function heldBackOf(changed: string[], except: string[]): string[] {
  const listed = [COMMANDS_FILE, ...except].map(withoutCase);
  // With a slash at both ends of each, only whole parts of a path match.
  const isHeld = (name: string) => listed.some((entry) => (entry.startsWith(ANY_DEPTH) ? `/${name}/`.includes(`/${entry.slice(ANY_DEPTH.length)}/`) : `${name}/`.startsWith(`${entry}/`)));
  return changed.filter((name) => isHeld(withoutCase(name)));
}

/**
 * A path in the one form that all its spellings share on a disk that ignores
 * case. Lower case alone would miss `ſ`, which such a disk takes for `s`, and
 * upper case alone `ẞ`, which it takes for `ss`.
 */
function withoutCase(name: string): string {
  return name.normalize("NFD").toLowerCase().toUpperCase().normalize("NFD");
}

/** The text of one of the files in the commit, or null when it has no such file. */
function read(checkout: string, { commit }: Latest, file: string): string | null {
  try {
    return readAt(checkout, commit, file);
  } catch (error) {
    throw unusable(file, [`git can't read it: ${saidBy(error)}`]);
  }
}

/** As read, for a file at the repo's root, but only what matches the hashes that git has it by. What doesn't, or what git can't read, is put right here and not on origin, so that error is given as it is. */
function readChecked(checkout: string, { commit }: Latest, file: string): string | null {
  try {
    return readCheckedAt(checkout, commit, file);
  } catch (error) {
    throw error instanceof HiveError ? error : unusable(file, [`git can't read it: ${saidBy(error)}`]);
  }
}

/** Words that mean nothing to the shell or to Claude Code's rules, so that an entry allows itself and no more. The first has no `=`, as it would set a variable. */
const PLAIN = /^[\w@%+:,./-]+( [\w@%+=:,./-]+)*$/;

/** The path that an entry of automerge-except names, with the ANY_DEPTH that it may start with and without the slash that a folder may end in, or null when it isn't one that hive can take. */
function pathOf(entry: unknown): string | null {
  if (typeof entry !== "string") return null;
  const start = entry.startsWith(ANY_DEPTH) ? ANY_DEPTH : "";
  const name = entry.slice(start.length).replace(/\/$/, "");
  return name.includes("*") || name.split("/").some((part) => ["", ".", ".."].includes(part)) ? null : `${start}${name}`;
}

/** Whether that is a map from test areas to the names of machines, each as hive test and hive machine off take it. */
function isTestOn(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.entries(value).every(([area, machine]) => AREA.test(area) && typeof machine === "string" && (machine === OWN || isName(machine)));
}

/** The packages that test-packages names, or none when hive can't take it, with why among the `problems`. */
function parsePackages(value: unknown, problems: string[]): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length === 0) {
    problems.push(`test-packages has to be a list of at least one apt package, such as [zip], not ${JSON.stringify(value)}`);
    return [];
  }
  const packages = (value as unknown[]).filter((entry): entry is string => typeof entry === "string" && PACKAGE.test(entry));
  for (const entry of value as unknown[]) {
    if (typeof entry !== "string" || !PACKAGE.test(entry)) problems.push(`${JSON.stringify(entry)} in test-packages has to be the name of an apt package: 2 characters or more, only a to z, digits, +, - and ., with a letter or digit first and no - last`);
  }
  const { length } = packages.join(" ");
  if (length > MOST_PACKAGES) problems.push(`test-packages has to have at most ${MOST_PACKAGES.toLocaleString("en")} characters in all, with a space between two names, not ${length}`);
  return packages;
}

interface Archiving {
  /** Whether the watch archives a completed issue however recently it was completed, rather than once a day has gone by. */
  archiveDone: boolean;
}

/** What hive.yaml says, by its text, or a HiveError that lists everything wrong with it. */
export function parseHiveFile(text: string): Automerge & Archiving & Packages & Pick<Rules, "commands" | "issues" | "design" | "shards" | "testOn"> {
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    throw unusable(COMMANDS_FILE, [`it isn't YAML: ${(error as Error).message.split("\n")[0]}`]);
  }
  // services named what an older hive brought up for a card. It is passed over, whatever it has, so that a repo that still has it goes on. So is dev, which dev.ts reads for the panel from the main folder, so that one that can't be used there stops nothing here.
  const { automerge, "automerge-except": listed, issues, "archive-done": archiveDone, design: named, services: retired, dev, "test-shards": split, "test-on": pins, "test-packages": needed, ...rest } = Object(data) as Record<string, unknown>;
  const { commands = [automerge, listed, issues, archiveDone, named, retired, dev, split, pins, needed].every((value) => value === undefined) ? undefined : [], ...others } = rest;
  const problems = Array.isArray(data) ? [] : Object.keys(others).map((key) => `hive doesn't know the key ${key}`);
  if (automerge !== undefined && typeof automerge !== "boolean") problems.push(`automerge has to be true or false, not ${JSON.stringify(automerge)}`);
  if (listed !== undefined && !Array.isArray(listed)) problems.push(`automerge-except has to be a list, not ${JSON.stringify(listed)}`);
  const except: string[] = [];
  for (const entry of Array.isArray(listed) ? (listed as unknown[]) : []) {
    const name = pathOf(entry);
    if (name !== null) except.push(name);
    else problems.push(`${JSON.stringify(entry)} in automerge-except has to be the path of a file or folder from the repo's root, with no * other than a **/ at its start, no / at its start and no empty, . or .. part`);
  }
  const place = typeof issues === "string" && TRACKERS.some((tracker) => tracker.isPlace(issues)) ? issues : null;
  if (issues !== undefined && place === null) problems.push(`issues has to be github, or a team's key, in capitals and digits, such as LAB, not ${JSON.stringify(issues)}`);
  if (archiveDone !== undefined && typeof archiveDone !== "boolean") problems.push(`archive-done has to be true or false, not ${JSON.stringify(archiveDone)}`);
  const design = parseDesigns(named, problems);
  const most = typeof split === "number" && Number.isInteger(split) && split >= 2 ? split : null;
  const shards = split === true ? Infinity : most;
  if (split !== undefined && split !== false && shards === null) problems.push(`test-shards has to be true, false or a whole number of 2 or more, not ${JSON.stringify(split)}`);
  const testOn = isTestOn(pins) ? pins : {};
  if (pins !== undefined && !isTestOn(pins)) problems.push(`test-on has to be a map from a test area to a machine's name, such as herdr/mod-check: this Mac, not ${JSON.stringify(pins)}`);
  const packages = parsePackages(needed, problems);
  if (!Array.isArray(commands)) throw unusable(COMMANDS_FILE, [...problems, "it needs a list called commands"]);
  for (const entry of commands as unknown[]) {
    if (typeof entry !== "string" || !PLAIN.test(entry)) problems.push(`${JSON.stringify(entry)} has to be one exact command, in plain words with one space between them`);
  }
  if (problems.length > 0) throw unusable(COMMANDS_FILE, problems);
  return { commands: commands as string[], automerge: automerge === true, except, issues: place, archiveDone: archiveDone !== false, design, shards, testOn, packages };
}

/** The settings in the file's text. Going on without those that can't be read would leave out what they refuse. */
function parseSettings(text: string): Settings {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw unusable(SETTINGS_FILE, [`it isn't JSON: ${(error as Error).message.split("\n")[0]}`]);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw unusable(SETTINGS_FILE, ["it needs to be a JSON object"]);
  return data as Settings;
}

function unusable(file: string, problems: string[]): HiveError {
  const list = problems.map((problem) => `- ${problem}`).join("\n");
  return new HiveError(`${file} on origin's default branch can't be used:\n${list}\nPut it right there. hive reads it again each time.`);
}
