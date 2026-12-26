// What src/cli.ts and the files of its command groups share: how hive prints,
// how it fails, and the checkout or the space that it is run in.

import path from "node:path";
import { copy } from "../card/copy.ts";
import { HiveError } from "../error.ts";
import { checkoutOf } from "../git/git.ts";
import { plain, quoted } from "../plain.ts";
import { linkedRepos, pickRepo, repoOfSpace, spaceOfRepos } from "../space/space.ts";
import type { LabelledIssue, PickedFor, SpaceOfRepos } from "../space/space.ts";

/** How to call this hive, for commands the person can copy. */
export const HIVE = path.basename(process.argv[1]!) === "hive" ? "hive" : `node ${process.argv[1]}`;

/** Prints it on stdout, and in the copy for hive follow when this hive keeps one. All that hive says goes through this or complain, since it may hold what others wrote, which must not act on the terminal. */
export function say(text: string): void {
  console.log(plain(text));
  copy(text);
}

/** Prints it on stderr, as say does on stdout. */
export function complain(text: string): void {
  console.error(plain(text));
  copy(text);
}

export function fail(message: string, code = 1): void {
  complain(message);
  process.exitCode = code;
}

/** A name, or a word of a command, in quotes when a shell would take it for more or for less than the one word that it is. */
export const asWord = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : quoted(word));

let toWatch:(why: string) => void = () => {};

/** Says why this hive ends to the watch that started it for a card, if one did. */
export function tellWatch(why: string): void {
  toWatch(why);
}

/** Sets what tellWatch does, as hive carry-on does while it runs a card's steps for a watch. */
export function setTellWatch(tell: (why: string) => void): void {
  toWatch = tell;
}

/** The checkout that hive is run in, or the main folder of the one repo of the space whose folder it is run in. */
export function checkout(): string {
  return found(checkoutOf(process.cwd()) ?? repoOfSpace(process.cwd()));
}

/** What checkout gives, for a command that works only in a card's own worktree. So in the folder of a space with several repos, it says to go there, and not to the main folder of one of them. */
export function cardCheckout(): string {
  const several = severalHere();
  if (several !== null && linkedRepos(several.space).length > 1) throw new HiveError(`This is the folder of the space ${path.basename(several.space)}, and a card's run is in the card's own worktree. Go there first.`);
  return checkout(); // One repo that is linked twice is refused there.
}

/** What checkout gives, but also in the folder of a space with several repos, where `name` says which one is meant, by its link in the space's repos/, or else the label of the card's issue that `readIssue` gives. Anywhere else, `name` has to be that of the repo that hive is run in, and no issue is read. */
export async function pickedRepo(what: PickedFor, name?: string, readIssue?: () => Promise<LabelledIssue | null>): Promise<string> {
  return found(await pickRepo(process.cwd(), what, name, readIssue));
}

/** Whether hive went to the repo that was picked, so that the person may be in another folder than hive is. */
let hasGone = false;

/** Has hive go to the folder of the repo that was picked, since gh works on the repo of the folder that hive is in, both to read an issue such as #12 and to put a card in one. */
export function goToPicked(folder: string): void {
  process.chdir(folder);
  hasGone = true;
}

function found(folder: string | null): string {
  if (folder === null) throw new HiveError("Run this from a checkout of the card's repo. This folder isn't in one.");
  return folder;
}

/** What checkout gives, or null where it would throw. */
function checkoutHere(): string | null {
  try {
    return checkout();
  } catch (error) {
    if (error instanceof HiveError) return null;
    throw error;
  }
}

/** The space whose folder hive is run in, when it has more than one repo, or null where hive is in a checkout or anywhere else. */
export function severalHere(): SpaceOfRepos | null {
  return checkoutOf(process.cwd()) === null ? spaceOfRepos(process.cwd()) : null;
}

/** The commands that carry on the run in `folder`, to copy. They work only in the card's worktree, so from elsewhere they start by going there. So they do after goToPicked went to a repo, since the person may have stayed elsewhere. */
export function commands(folder: string, ...own: string[]): string {
  const there = !hasGone && checkoutHere() === folder ? [] : [`cd "${folder}"`];
  return [...there, ...own.map((command) => `${HIVE} ${command}`)].map((line) => `  ${line}`).join("\n");
}
