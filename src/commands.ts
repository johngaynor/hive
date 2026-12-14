// Reads which commands a repo lets its cards' agents run, beside those that
// hive always allows. They are in a file at the repo's root, and only the one
// on origin's default branch counts. A card's agent can change the one in its
// own worktree, and could otherwise allow itself anything before a human saw it.

import { parse } from "yaml";
import { HiveError } from "./error.ts";
import { git } from "./store.ts";

/** The file, at the root of the repo. */
export const COMMANDS_FILE = "hive.yaml";

/** Origin's default branch, as git last fetched it. */
const DEFAULT_BRANCH = "refs/remotes/origin/HEAD";

/** The commands that the repo `checkout` is of allows, or none when it has no such file. */
export function readCommands(checkout: string): string[] {
  let text: string;
  try {
    if (git(checkout, "for-each-ref", DEFAULT_BRANCH) === "") return []; // No run starts in a repo like that.
    if (git(checkout, "ls-tree", DEFAULT_BRANCH, "--", COMMANDS_FILE) === "") return [];
    text = git(checkout, "show", `${DEFAULT_BRANCH}:${COMMANDS_FILE}`);
  } catch (error) {
    const { stderr, message } = error as Error & { stderr?: string };
    throw unusable([`git can't read it: ${stderr?.trim() || message}`]);
  }
  return parseCommands(text);
}

/** Words that mean nothing to the shell or to Claude Code's rules, so that an entry allows itself and no more. The first has no `=`, as it would set a variable. */
const PLAIN = /^[\w@%+:,./-]+( [\w@%+=:,./-]+)*$/;

/** The commands in the file's text, or a HiveError that lists everything wrong with it. */
export function parseCommands(text: string): string[] {
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    throw unusable([`it isn't YAML: ${(error as Error).message.split("\n")[0]}`]);
  }
  const { commands, ...others } = Object(data) as Record<string, unknown>;
  const problems = Array.isArray(data) ? [] : Object.keys(others).map((key) => `hive doesn't know the key ${key}`);
  if (!Array.isArray(commands)) throw unusable([...problems, "it needs a list called commands"]);
  for (const entry of commands as unknown[]) {
    if (typeof entry !== "string" || !PLAIN.test(entry)) problems.push(`${JSON.stringify(entry)} has to be one exact command, in plain words with one space between them`);
  }
  if (problems.length > 0) throw unusable(problems);
  return commands as string[];
}

function unusable(problems: string[]): HiveError {
  const list = problems.map((problem) => `- ${problem}`).join("\n");
  return new HiveError(`${COMMANDS_FILE} on origin's default branch can't be used:\n${list}\nPut it right there, then run git fetch here.`);
}
