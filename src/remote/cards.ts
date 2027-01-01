// Reads the cards of every space, or of one, for the tools of hive remote, those that
// need the human first, and what couldn't be read, and has what the tool list_cards
// gives of them. Each field is picked by itself, since a card of overview.ts also has
// folders, commands and process ids.
//
// The cards are read one repo at a time, and not by the space's folder: of a space
// with several repos, cardsOf doesn't say which repo a worktree is of that can't be
// opened, and of a space whose folder is in a checkout, it gives that one's cards.

import path from "node:path";
import { byNeed, cardsOf, oneRepoOf } from "../card/overview.ts";
import type { Card } from "../card/overview.ts";
import { unprovenRun } from "../card/run-file.ts";
import type { Handoff, Run } from "../card/run-types.ts";
import { saidBy } from "../error.ts";
import { SpacesUnread, eachLink } from "../space/space.ts";
import { foldersAt, foldersOf, linksOf, spacesOrFail } from "./spaces.ts";
import { ToolFailed, firstLine, hiding, ownLine, ownTokens, reason, shown } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** A card, as the tools give it. */
export interface ListedCard {
  /** Such as LAB-123, or null when it came from no issue. */
  issue: string | null;
  /** Its worktree's name. */
  name: string;
  title: string;
  repo: string;
  space: string;
  status: Card["status"];
  /** How it stands. */
  line: string;
}

/** What couldn't be read: a space, a repo of it or a card's worktree, by the names down to it. */
interface Unread {
  space: string;
  repo: string | null;
  card: string | null;
  why: string;
}

/** A card with the names of its repo and space, none of it fit to give yet. */
export interface FoundCard {
  card: Card;
  repo: string;
  space: string;
  /** The last hand-off of its run, from the same reading as the card, or null when it has none, or its run couldn't be read. */
  last: Handoff | null;
  /** What its run says of where it is, from that reading too. One that hive couldn't read as it saved it, but that is there, is read right after it. Null when that can't be read either, or there is none. */
  run: Pick<Run, "started" | "handoffs"> | null;
}

/** The cards of all spaces, or of the one that is called `asked` when it is given, and what couldn't be read, as list_cards gives them. Throws as readCards does. */
export function listCards(asked?: unknown): { cards: ListedCard[]; unread: Unread[] } {
  const { found, unread, hidden } = readCards(asked);
  return { cards: found.map((one) => asListed(one, hidden)), unread };
}

/** The cards of all spaces, or of the one that is called `asked` when it is given, those that need the human first, what couldn't be read, in texts that are fit to give, and what is to be kept out of those of the cards. Throws a ToolFailed when there is no telling which spaces there are, or what is to be kept out of the answer, and when `asked` is no name of a space. */
export function readCards(asked?: unknown): { found: FoundCard[]; unread: Unread[]; hidden: Hidden } {
  const tokens = ownTokens();
  const spaces = spacesOrFail(tokens);
  if (asked !== undefined) refuseOther(asked, spaces, tokens);
  const isAskedFor = ({ name }: { name: string }) => asked === undefined || name === asked;
  /** Those that are to be kept out of the texts. A card can name one of another space than its own, so these are there for each space. */
  const folders = spaces.flatMap(({ folder }) => foldersAt(folder));
  for (const { folder } of spaces.filter((space) => !isAskedFor(space) && space.why === null)) folders.push(...linksOf(folder).links.flatMap((link) => foldersOf(folder, link)));
  const found: FoundCard[] = [];
  const unread: Unread[] = [];
  /** Where each link that was read leads, and the folder of each worktree of a card. One in two spaces counts for the first. They are apart, since a link can lead to a card's worktree. */
  const [read, listed] = [new Set<string>(), new Set<string>()];
  const isNewTo = (seen: Set<string>, folder: string) => !seen.has(folder) && seen.add(folder) !== undefined;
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
        const { name } = link;
        folders.push(...foldersOf(folder, link));
        if (link.why !== null) {
          miss(link.why, name);
          continue;
        }
        const { main } = link;
        if (!isNewTo(read, main)) continue;
        try {
          const runs = new Map<string, Run>();
          const its = cardsOf([main], runs);
          if (its.repo === null) {
            miss(its.noRepo ?? "git finds no checkout there any more", name); // It has changed since eachLink looked.
            continue;
          }
          found.push(...its.cards.filter((card) => isNewTo(listed, card.folder)).map((card) => ({ card, repo: name, space, last: runs.get(card.folder)?.handoffs.at(-1) ?? null, run: runs.get(card.folder) ?? unprovenRun(card.folder) })));
          for (const worktree of its.closed) if (isNewTo(listed, worktree)) miss("its worktree can't be opened", name, path.basename(worktree));
        } catch (error) {
          miss(saidBy(error), name); // Any error, as one from git, which isn't a HiveError.
        }
      }
    } catch (error) {
      miss(error instanceof SpacesUnread ? error.why : saidBy(error));
    }
  }
  const hidden = hiding(tokens, folders); // Only here are all of them known.
  return {
    found: found.sort((a, b) => byNeed(a.card, b.card)),
    unread: unread.map(({ space, repo, card, why }) => ({ space: shown(space, hidden), repo: shownOrNull(repo, hidden), card: shownOrNull(card, hidden), why: reason(why, hidden) })),
    hidden,
  };
}

/** The card as list_cards gives it. */
export function asListed(one: FoundCard, hidden: Hidden): ListedCard {
  const { card, repo, space } = one;
  return {
    issue: shownOrNull(card.id, hidden),
    name: shown(card.name, hidden),
    title: shown(card.title, hidden),
    repo: shown(repo, hidden),
    space: shown(space, hidden),
    status: card.status,
    line: isUnread(card) ? reason(card.text, hidden) : isAsked(card) ? firstLine(card.text, hidden) : ownLine(card.text, saidIn(one), hidden),
  };
}

export const shownOrNull = (text: string | null, hidden: Hidden) => (text === null ? null : shown(text, hidden));

/** Whether the card's text is hive's own reason why it couldn't be read, and not how it stands. A card that was read has its steps, and one that is stuck a way to resume it, or to clear it away. One on no branch has neither, and counts too, as its text is one sentence. */
function isUnread({ status, steps, resume, clear }: Card): boolean {
  return clear === null && (steps.length === 0 || (status === "Stuck" && resume === null));
}

/** Whether the card's text is what a step or a gate of the factory asks, which is passed on as it is but for its paths and tokens. */
function isAsked({ status }: Card): boolean {
  return status === "Asking" || status === "Approve?";
}

/** The part of `text`, which is the card's own unless another is given and is otherwise in hive's own words, that its last step said, or null when there is none. */
export function saidIn({ card, last }: FoundCard, text = card.text): string | null {
  if (last === null) return null;
  const line = last.text.split("\n", 1)[0]!;
  return ["failed", "said"].map((way) => `${last.step} ${way}: ${line}`).find((said) => text.includes(said)) ?? null;
}

/** Throws a ToolFailed that names the spaces when `asked` is no name of one of them. */
export function refuseOther(asked: unknown, spaces: ReturnType<typeof spacesOrFail>, tokens: string[]): void {
  if (spaces.some(({ name }) => name === asked)) return;
  const hidden = hiding(tokens, spaces.map(({ folder }) => folder));
  const wrong = typeof asked === "string" ? `There is no space "${shown(asked, hidden)}".` : "space is to be the name of a space, as text.";
  throw new ToolFailed(`${wrong} ${spaces.length === 0 ? "There are no spaces." : `The spaces are: ${spaces.map(({ name }) => shown(name, hidden)).join(", ")}.`}`);
}
