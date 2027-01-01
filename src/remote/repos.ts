// Goes through the repos of every space, or of one, for the tools of hive remote that
// read something of each, and keeps what couldn't be read and what is to be kept out
// of the answer.

import { oneRepoOf } from "../card/overview.ts";
import { saidBy } from "../error.ts";
import { SpacesUnread, eachLink } from "../space/space.ts";
import { foldersAt, foldersOf, linksOf, refuseOther, spacesOrFail } from "./spaces.ts";
import { hiding, ownTokens, reason, shown, shownOrNull } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** What couldn't be read: a space, a repo of it or a card's worktree, by the names down to it. */
export interface Unread {
  space: string;
  repo: string | null;
  card: string | null;
  why: string;
}

/** The names of a repo and of the space that it is in, which aren't fit to give yet. */
export interface Names {
  space: string;
  repo: string;
}

/**
 * Has `read` read each repo of all spaces, or of the one that is called `asked` when it is given, one at a time, by where its link leads. A folder that two links lead to is read once, for the first.
 * `miss` is for what `read` can't read of the repo, or of the worktree of one of its cards. What `read` throws counts as that too, for the repo.
 * Gives back what couldn't be read, in texts that are fit to give, and what is to be kept out of those that `read` found. Throws a ToolFailed when there is no telling which spaces there are, or what is to be kept out of the answer, and when `asked` is no name of a space.
 */
export function readRepos(asked: unknown, read: (main: string, names: Names, miss: (why: string, card?: string) => void) => void): { unread: Unread[]; hidden: Hidden } {
  const tokens = ownTokens();
  const spaces = spacesOrFail(tokens);
  if (asked !== undefined) refuseOther(asked, spaces, tokens);
  const isAskedFor = ({ name }: { name: string }) => asked === undefined || name === asked;
  /** Those that are to be kept out of the texts. A text can name one of another space than its own, so these are there for each space. */
  const folders = spaces.flatMap(({ folder }) => foldersAt(folder));
  for (const { folder } of spaces.filter((space) => !isAskedFor(space) && space.why === null)) folders.push(...linksOf(folder).links.flatMap((link) => foldersOf(folder, link)));
  const unread: Unread[] = [];
  /** Where each link that was read leads. */
  const seen = new Set<string>();
  for (const { name: space, folder, why } of spaces.filter(isAskedFor)) {
    const miss = (why: string, repo: string | null = null, card: string | null = null) => unread.push({ space, repo, card, why });
    if (why !== null) {
      miss(why);
      continue;
    }
    try {
      const links = eachLink(folder);
      if (links.length === 0) miss(oneRepoOf(folder)?.noRepo ?? "it isn't there any more");
      for (const link of links) {
        const { name: repo } = link;
        folders.push(...foldersOf(folder, link));
        if (link.why !== null) {
          miss(link.why, repo);
          continue;
        }
        if (seen.has(link.main)) continue;
        seen.add(link.main);
        try {
          read(link.main, { space, repo }, (why, card) => miss(why, repo, card));
        } catch (error) {
          miss(saidBy(error), repo); // Any error, as one from git, which isn't a HiveError.
        }
      }
    } catch (error) {
      miss(error instanceof SpacesUnread ? error.why : saidBy(error));
    }
  }
  const hidden = hiding(tokens, folders); // Only here are all of them known.
  return { unread: unread.map(({ space, repo, card, why }) => ({ space: shown(space, hidden), repo: shownOrNull(repo, hidden), card: shownOrNull(card, hidden), why: reason(why, hidden) })), hidden };
}
