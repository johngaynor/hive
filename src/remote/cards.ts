// Reads the cards of every space, or of one, for the tools of hive remote, those that
// need the human first, and what couldn't be read, and has what the tool list_cards
// gives of them. Each field is picked by itself, since a card of overview.ts also has
// folders, commands and process ids.
//
// The cards are read one repo at a time, and not by the space's folder: of a space
// with several repos, cardsOf doesn't say which repo a worktree is of that can't be
// opened, and of a space whose folder is in a checkout, it gives that one's cards.

import path from "node:path";
import { byNeed, cardsOf } from "../card/overview.ts";
import type { Card } from "../card/overview.ts";
import { unprovenRun } from "../card/run-file.ts";
import type { Handoff, Run } from "../card/run-types.ts";
import { readRepos } from "./repos.ts";
import type { Names, Unread } from "./repos.ts";
import { firstLine, ownLine, reason, shown, shownOrNull } from "./texts.ts";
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

/** A card with the names of its repo and space, none of it fit to give yet. */
export interface FoundCard extends Names {
  card: Card;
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
  const found: FoundCard[] = [];
  /** The folder of each worktree of a card. One in two spaces counts for the first, and so does one that a link leads to beside its repo. */
  const listed = new Set<string>();
  const isNew = (folder: string) => !listed.has(folder) && listed.add(folder) !== undefined;
  const { unread, hidden } = readRepos(asked, (main, names, miss) => {
    const runs = new Map<string, Run>();
    const its = cardsOf([main], runs);
    if (its.repo === null) return miss(its.noRepo ?? "git finds no checkout there any more"); // It has changed since the link was looked at.
    found.push(...its.cards.filter((card) => isNew(card.folder)).map((card) => ({ card, ...names, last: runs.get(card.folder)?.handoffs.at(-1) ?? null, run: runs.get(card.folder) ?? unprovenRun(card.folder) })));
    for (const worktree of its.closed) if (isNew(worktree)) miss("its worktree can't be opened", path.basename(worktree));
  });
  return { found: found.sort((a, b) => byNeed(a.card, b.card)), unread, hidden };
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
