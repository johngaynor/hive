// The one thing that the chat can do that the Dashboard can't: merge a card's
// pull request that waits for the human. A message of one that waits offers it
// only when it could merge now, and says which held-back paths it changes. The
// press that merges reads it again first, and merges only that same commit, as
// a squash with the human's gh sign-in, as the watch merges.

import type { Card } from "../../herdr/mods/hive/cards.ts";
import { heldBackOf, readAutomerge } from "../spec/commands.ts";
import type { Event } from "../card/events.ts";
import { git } from "../git/git.ts";
import { mergePull, readPull } from "../git/pulls.ts";
import type { Pull } from "../git/pulls.ts";
import { filesChanged, latestOf } from "../git/origin.ts";
import { readRun } from "../card/run-file.ts";
import { isWorktree, wrongWith } from "../git/worktree.ts";

/** What a message offers to merge: the pull request, its newest commit when the message was sent, the branch it goes into, the name of the card's issue or else of the card, and the held-back files that it changes. */
export interface Offer {
  url: string;
  commit: string;
  base: string;
  name: string;
  held: string[];
}

/** Why the pull request can't be merged now, or null when it can: it is open, every check on it passed, at least one ran, and GitHub says that nothing holds it back. */
export function whyUnmergeable({ state, checks, failed, conflicts, held, base }: Pull): string | null {
  if (state === "MERGED") return "it has merged already";
  if (state === "CLOSED") return "it is closed";
  if (checks === "failed") return `its check ${failed.join(", ")} failed`;
  if (checks === "running") return "its checks are running";
  if (checks === "none") return "no check has run on it";
  if (conflicts === true) return `it conflicts with ${base}`;
  if (conflicts === null) return `GitHub doesn't know yet whether it conflicts with ${base}`;
  if (held === "blocked") return "GitHub's rules block it";
  if (held === "behind") return `its branch is behind ${base}`;
  return null;
}

/** The pull request of the card in `folder` as it is now, or null when the folder is no worktree on a branch, or the card has none. Throws a HiveError when GitHub can't be asked. */
async function pullIn(folder: string): Promise<Pull | null> {
  if (!isWorktree(folder)) return null;
  const branch = git(folder, "branch", "--show-current");
  if (branch === "") return null;
  return readPull({ folder, branch }, readRun(folder)?.started ?? "");
}

/** What a message of `event` offers to merge, or null when it offers nothing: when it isn't of a pull request that waits for the human, or that can't be merged now. Throws when GitHub or git can't be asked. */
export async function offerOf(event: Event, card: Card | null): Promise<Offer | null> {
  if (event.event !== "waiting-on-you" || event.worktree === undefined || event.pull === undefined) return null;
  const pull = await pullIn(event.worktree);
  if (pull === null || whyUnmergeable(pull) !== null) return null;
  const latest = latestOf(event.repo);
  const { except } = readAutomerge(event.repo, latest);
  const held = heldBackOf(filesChanged(event.repo, latest, pull.commit), except);
  return { url: pull.url, commit: pull.commit, base: pull.base, name: card?.id ?? event.card ?? "it", held };
}

/** How many held-back files a message names, before it says how many more there are. */
const MOST_NAMED = 10;

/** The lines that a message that offers `offer` has above its buttons: the held-back files, and the link to the diff. */
export function heldLines({ url, held }: Offer): string {
  const named = held.slice(0, MOST_NAMED);
  const more = held.length - named.length;
  const list = held.length === 0 ? "Changes no held-back path." : ["Changes these held-back paths:", ...named, ...(more > 0 ? [`and ${more} more`] : [])].join("\n");
  return `${list}\nDiff: ${url}/files`;
}

/** What the confirmation asks. */
export const confirmOf = ({ name, base }: Pick<Offer, "name" | "base">) => `Merge ${name} into ${base}?`;

/**
 * Reads the pull request of the card in `folder` again, and merges it as a
 * squash, with the human's gh sign-in, only when it is still the one that was
 * offered, could still merge, and has the same newest commit. Gives back what
 * the message is to say of it.
 */
export async function mergeOffered(folder: string, offered: Pick<Offer, "url" | "commit">): Promise<{ merged: boolean; outcome: string }> {
  const not = (why: string) => ({ merged: false, outcome: `Not merged: ${why}.` });
  let pull: Pull | null;
  try {
    if (!isWorktree(folder)) return not("the card's worktree is gone");
    pull = await pullIn(folder);
  } catch (error) {
    return not(wrongWith(error).replace(/\.$/, ""));
  }
  if (pull === null || pull.url !== offered.url) return not("it is no longer the card's pull request");
  const why = whyUnmergeable(pull);
  if (why !== null) return not(why);
  if (pull.commit !== offered.commit) return not(`its newest commit is now ${pull.commit.slice(0, 7)}, not ${offered.commit.slice(0, 7)} as this message showed`);
  try {
    await mergePull({ folder }, { url: offered.url, commit: offered.commit }, "hive");
  } catch (error) {
    return not(wrongWith(error).trim().replace(/\.$/, ""));
  }
  return { merged: true, outcome: `Merged into ${pull.base}.` };
}
