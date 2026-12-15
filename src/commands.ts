// Reads what a repo says of its cards: the commands that it lets their agents
// run, beside those that hive always allows, its settings for Claude Code, and
// whether their pull requests merge by themselves.
// Only the files on origin's default branch count. A card's agent can change
// those in its own worktree, and could otherwise allow itself anything before a
// human saw it.

import { parse } from "yaml";
import { HiveError, saidBy } from "./error.ts";
import { hasOrigin, latestOf, readAt } from "./origin.ts";
import type { Latest } from "./origin.ts";

/** The file with the commands and with automerge, at the root of the repo. */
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
}

/** What the repo `checkout` is of says in the newest commit on origin's default branch, which is asked for unless it is given. */
export function readRepo(checkout: string, latest?: Latest): Rules {
  if (!hasOrigin(checkout)) return { commands: [], settings: {} }; // No run starts in a repo like that.
  const from = latest ?? latestOf(checkout);
  const [file, settings] = [read(checkout, from, COMMANDS_FILE), read(checkout, from, SETTINGS_FILE)];
  return { commands: file === null ? [] : parseHiveFile(file).commands, settings: settings === null ? {} : parseSettings(settings) };
}

/** Whether the repo `checkout` is of says in `latest`, the newest commit on origin's default branch, that its cards' pull requests merge by themselves. */
export function readAutomerge(checkout: string, latest: Latest): boolean {
  const file = read(checkout, latest, COMMANDS_FILE);
  return file !== null && parseHiveFile(file).automerge;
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

/** What hive.yaml says, by its text, or a HiveError that lists everything wrong with it. */
export function parseHiveFile(text: string): { commands: string[]; automerge: boolean } {
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    throw unusable(COMMANDS_FILE, [`it isn't YAML: ${(error as Error).message.split("\n")[0]}`]);
  }
  const { automerge, ...rest } = Object(data) as Record<string, unknown>;
  const { commands = automerge === undefined ? undefined : [], ...others } = rest;
  const problems = Array.isArray(data) ? [] : Object.keys(others).map((key) => `hive doesn't know the key ${key}`);
  if (automerge !== undefined && typeof automerge !== "boolean") problems.push(`automerge has to be true or false, not ${JSON.stringify(automerge)}`);
  if (!Array.isArray(commands)) throw unusable(COMMANDS_FILE, [...problems, "it needs a list called commands"]);
  for (const entry of commands as unknown[]) {
    if (typeof entry !== "string" || !PLAIN.test(entry)) problems.push(`${JSON.stringify(entry)} has to be one exact command, in plain words with one space between them`);
  }
  if (problems.length > 0) throw unusable(COMMANDS_FILE, problems);
  return { commands: commands as string[], automerge: automerge === true };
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
