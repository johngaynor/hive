// The commands that a chat in Telegram runs outside the sandbox with no tap: a few
// of hive, git and gh that only look at cards and pull requests. Each counts only
// as a whole, in the forms that are here, and in a folder whose git folder is the
// one that it should be, since git and gh obey the settings there. Whatever isn't
// surely one of these waits for the user's tap, as chat-guard.ts has it.
//
// A file in a main folder that the user let the chat change can run with one of
// these, such as a hook of git's, or hive's own code where its checkout is a repo
// of the space. That isn't looked at here, and the chats' doc says so.

import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { IS_STEERED } from "./steered.ts"; // Before ./hooks.ts, as it says.
import { checkPlace, gitFoldersOf, leadsAstray, wentPast, worktreesIn } from "../git/place.ts";
import { isGhPullLook, plainCommands } from "./guard.ts";
import type { PlainCommand } from "./guard.ts";
import { hasOpenHooks } from "./hooks.ts";
import type { Writable } from "./hooks.ts";

/** Where a chat works: the folder of its space, and the main folders of the space's repos. */
export interface ChatPlace {
  space: string;
  repos: string[];
}

/** Those that count on their own and in a repo's main folder, beside `hive log --repo <name>` and those of gh. */
const IN_MAIN = ["hive log", "hive watching", "hive factories", "hive factories --json", "git fetch origin"];

/** Those that count in the worktree of a card, beside those of gh. */
const IN_WORKTREE = [
  "git branch --show-current",
  "git rev-parse --path-format=absolute --git-path hive-run.json",
  "git rev-parse --path-format=absolute --git-path hive-pull.json",
  "git rev-parse --path-format=absolute --git-common-dir",
];

/** Whether all that `command` does is to look at cards or pull requests, in one of the forms that need no tap, when it is run from `cwd`. */
export function onlyLooks(command: string, cwd: unknown, place: ChatPlace): boolean {
  try {
    const commands = plainCommands(command);
    if (commands === null) return false;
    const [first, second, third, ...more] = commands as [PlainCommand, ...PlainCommand[]];
    if (more.length > 0) return false;
    if (second === undefined) {
      if (typeof cwd !== "string") return false;
      const main = place.repos.find((folder) => isSame(folder, cwd));
      if (main !== undefined) return looksInMain(first, main, place.repos);
      // Where no repo is around the space's folder, git and gh only fail there.
      return isSame(place.space, cwd) && isSound(cwd) && looks(first) && (isHive(first) || (!IS_STEERED && gitFoldersOf(cwd).length === 0));
    }
    const folder = folderOf(first);
    if (folder === null) return false;
    if (third === undefined) return place.repos.includes(folder) && looksInMain(second, folder, place.repos);
    // hive log looks once more, right before the third runs, whether a worktree that hive has a note of still leads to its git folder.
    return is(second, ["hive log"], true) && (is(third, IN_WORKTREE) || looksAtPull(third)) && !IS_STEERED && place.repos.some((main) => isWorktreeOf(main, folder)) && isSound(folder);
  } catch {
    return false; // It can't be told, so the user is asked.
  }
}

/** Whether the command is just one of `lines`, with no quotes, and with its output to /dev/null only when `silent` says so. */
const is = (command: PlainCommand, lines: string[], silent = false) => command.silent === silent && !command.quoted.includes(true) && lines.includes(command.words.join(" "));

/** Whether it is `gh pr view` or `gh pr checks`, with only what the guard takes for them. */
const looksAtPull = ({ words, quoted, silent }: PlainCommand) => !silent && words[0] === "gh" && !quoted.slice(0, 3).includes(true) && isGhPullLook(words.slice(1));

/** Whether it needs no tap in the main folder `main`, of a space whose repos have theirs in `repos`. git and gh are to go by that repo there, as they do unless the chat's commands, which get the same environment from claude as this hook, are steered. hive sees to that itself. */
function looksInMain(command: PlainCommand, main: string, repos: string[]): boolean {
  if (!looks(command) || !isSound(main)) return false;
  if (isHive(command)) return true;
  const shared = gitFolderOf(main);
  return !IS_STEERED && shared !== null && (!isFetch(command) || !hasOpenHooks(main, shared, process.env, writableIn(repos)));
}

const isHive = ({ words }: PlainCommand) => words[0] === "hive";

/** Whether it is the one command here that runs the repo's hooks. */
const isFetch = ({ words }: PlainCommand) => words[1] === "fetch";

/** Where the agents of the cards in these repos can write. */
function writableIn(repos: string[]): Writable {
  const shared = repos.flatMap((main) => gitFolderOf(main) ?? []);
  return { shared, worktrees: shared.flatMap(worktreesIn).map(({ folder }) => folder) };
}

/** Whether it is one of the commands that need no tap on their own and in a repo's main folder. hive refuses a `--repo` with a name that it doesn't know. */
function looks(command: PlainCommand): boolean {
  if (is(command, IN_MAIN) || looksAtPull(command)) return true;
  const { words, quoted, silent } = command;
  const name = words[3];
  return !silent && words.length === 4 && words.slice(0, 3).join(" ") === "hive log --repo" && !quoted.slice(0, 3).includes(true) && name !== "" && !name!.startsWith("-");
}

/** The folder that the command goes to, when it is a plain `cd <folder>`. */
const folderOf = ({ words, quoted, silent }: PlainCommand): string | null => (!silent && words.length === 2 && words[0] === "cd" && !quoted[0] ? words[1]! : null);

/** Whether hive itself would run git in `folder`. */
function isSound(folder: string): boolean {
  checkPlace(folder); // It throws when hive wouldn't.
  return true;
}

/** Whether both are the same folder, by their real paths. */
function isSame(one: string, other: string): boolean {
  try {
    return realpathSync.native(one) === realpathSync.native(other);
  } catch {
    return false;
  }
}

/** The git folder that git goes by in a repo's main folder, or null when that isn't the repo's own, since git can't use it and may go by that of a repo further up. */
function gitFolderOf(main: string): string | null {
  const [found, ...others] = gitFoldersOf(main);
  if (found === undefined || others.length > 0 || wentPast(main, found)) return null;
  return existsSync(path.join(main, ".git")) || isSame(found, main) ? found : null;
}

/** Whether git lists `folder`, written just so, as a worktree of the repo with its main folder in `main`, and it leads to that repo's git folder, also when hive has no note of it. */
function isWorktreeOf(main: string, folder: string): boolean {
  const shared = gitFolderOf(main);
  return shared !== null && worktreesIn(shared).some((worktree) => worktree.folder === folder && leadsAstray({ folder, gitDir: worktree.gitDir, commonDir: shared }) === null);
}
