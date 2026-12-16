// Reads what a repo says of its cards: the commands that it lets their agents
// run, beside those that hive always allows, its settings for Claude Code,
// whether their pull requests merge by themselves, which paths keep one from
// that, and where a routine's card is made an issue.
// Only the files on origin's default branch count. A card's agent can change
// those in its own worktree, and could otherwise allow itself anything before a
// human saw it.

import { parse } from "yaml";
import { HiveError, saidBy } from "./error.ts";
import { hasOrigin, latestOf, readAt } from "./origin.ts";
import type { Latest } from "./origin.ts";
import { TRACKERS } from "./trackers/index.ts";

/** The file with the commands, automerge, automerge-except and issues, at the root of the repo. */
export const COMMANDS_FILE = "hive.yaml";

/** The file with the settings, by its path from there. */
const SETTINGS_FILE = ".claude/settings.json";

/** Claude Code's settings. hive passes most of them on as they are. */
export type Settings = Record<string, unknown>;

export interface Rules {
  /** The commands that its agents may run, or none when it names none. */
  commands: string[];
  /** Its settings for Claude Code, empty when it has none. */
  settings: Settings;
  /** Where a routine's card is made an issue, such as `github` or the key of a team, or null when it names no place. */
  issues: string | null;
}

export interface Automerge {
  /** Whether its cards' pull requests merge by themselves. */
  automerge: boolean;
  /** The files and folders that keep a pull request that changes them from it, by their paths from the repo's root, with no slash at the end. */
  except: string[];
}

/** What the repo `checkout` is of says in the newest commit on origin's default branch, which is asked for unless it is given. */
export function readRepo(checkout: string, latest?: Latest): Rules {
  if (!hasOrigin(checkout)) return { commands: [], settings: {}, issues: null }; // No run starts in a repo like that.
  const from = latest ?? latestOf(checkout);
  const [file, settings] = [read(checkout, from, COMMANDS_FILE), read(checkout, from, SETTINGS_FILE)];
  const { commands, issues } = file === null ? { commands: [], issues: null } : parseHiveFile(file);
  return { commands, settings: settings === null ? {} : parseSettings(settings), issues };
}

/** What the repo `checkout` is of says in `latest`, the newest commit on origin's default branch, of which of its cards' pull requests merge by themselves. */
export function readAutomerge(checkout: string, latest: Latest): Automerge {
  const file = read(checkout, latest, COMMANDS_FILE);
  if (file === null) return { automerge: false, except: [] };
  const { automerge, except } = parseHiveFile(file);
  return { automerge, except };
}

/** The text of one of the files in the commit, or null when it has no such file. */
function read(checkout: string, { commit }: Latest, file: string): string | null {
  try {
    return readAt(checkout, commit, file);
  } catch (error) {
    throw unusable(file, [`git can't read it: ${saidBy(error)}`]);
  }
}

/** Words that mean nothing to the shell or to Claude Code's rules, so that an entry allows itself and no more. The first has no `=`, as it would set a variable. */
const PLAIN = /^[\w@%+:,./-]+( [\w@%+=:,./-]+)*$/;

/** The path that an entry of automerge-except names, without the slash that a folder may end in, or null when it isn't one that hive can take. */
function pathOf(entry: unknown): string | null {
  if (typeof entry !== "string" || entry.includes("*")) return null;
  const name = entry.replace(/\/$/, "");
  return name.split("/").some((part) => ["", ".", ".."].includes(part)) ? null : name;
}

/** What hive.yaml says, by its text, or a HiveError that lists everything wrong with it. */
export function parseHiveFile(text: string): Automerge & Pick<Rules, "commands" | "issues"> {
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    throw unusable(COMMANDS_FILE, [`it isn't YAML: ${(error as Error).message.split("\n")[0]}`]);
  }
  const { automerge, "automerge-except": listed, issues, ...rest } = Object(data) as Record<string, unknown>;
  const { commands = [automerge, listed, issues].every((value) => value === undefined) ? undefined : [], ...others } = rest;
  const problems = Array.isArray(data) ? [] : Object.keys(others).map((key) => `hive doesn't know the key ${key}`);
  if (automerge !== undefined && typeof automerge !== "boolean") problems.push(`automerge has to be true or false, not ${JSON.stringify(automerge)}`);
  if (listed !== undefined && !Array.isArray(listed)) problems.push(`automerge-except has to be a list, not ${JSON.stringify(listed)}`);
  const except: string[] = [];
  for (const entry of Array.isArray(listed) ? (listed as unknown[]) : []) {
    const name = pathOf(entry);
    if (name !== null) except.push(name);
    else problems.push(`${JSON.stringify(entry)} in automerge-except has to be the path of a file or folder from the repo's root, with no *, no / at its start and no empty, . or .. part`);
  }
  const place = typeof issues === "string" && TRACKERS.some((tracker) => tracker.isPlace(issues)) ? issues : null;
  if (issues !== undefined && place === null) problems.push(`issues has to be github, or a team's key, in capitals and digits, such as LAB, not ${JSON.stringify(issues)}`);
  if (!Array.isArray(commands)) throw unusable(COMMANDS_FILE, [...problems, "it needs a list called commands"]);
  for (const entry of commands as unknown[]) {
    if (typeof entry !== "string" || !PLAIN.test(entry)) problems.push(`${JSON.stringify(entry)} has to be one exact command, in plain words with one space between them`);
  }
  if (problems.length > 0) throw unusable(COMMANDS_FILE, problems);
  return { commands: commands as string[], automerge: automerge === true, except, issues: place };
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
