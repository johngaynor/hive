// What the tool list_cards of hive remote gives: the cards of every space, those
// that need the human first, and what couldn't be read. Each field is picked by
// itself, since a card of overview.ts also has folders, commands and process ids.
//
// The cards are read one repo at a time, and not by the space's folder: of a space
// with several repos, cardsOf doesn't say which repo a worktree is of that can't be
// opened, and of a space whose folder is in a checkout, it gives that one's cards.

import { homedir } from "node:os";
import path from "node:path";
import { byNeed, cardsOf, oneRepoOf } from "../card/overview.ts";
import type { Card } from "../card/overview.ts";
import { readRun } from "../card/run-file.ts";
import { saidBy } from "../error.ts";
import { besides } from "../git/worktree.ts";
import { SpacesUnread, eachLink, eachSpace, missingFrom } from "../space/space.ts";
import { ToolFailed, firstLine, hiding, ownLine, ownTokens, reason, shown } from "./texts.ts";

/** A card, as the tool gives it. */
interface ListedCard {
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

/** The cards of all spaces, and what couldn't be read. Throws a ToolFailed when there is no telling which spaces there are, or what is to be kept out of the answer. */
export function listCards(): { cards: ListedCard[]; unread: Unread[] } {
  const tokens = ownTokens();
  /** Those that are to be kept out of the texts. */
  const folders: string[] = [];
  const found: { card: Card; repo: string; space: string }[] = [];
  const unread: Unread[] = [];
  /** Where each link that was read leads, and the folder of each worktree of a card. One in two spaces counts for the first. They are apart, since a link can lead to a card's worktree. */
  const [read, listed] = [new Set<string>(), new Set<string>()];
  const isNewTo = (seen: Set<string>, folder: string) => !seen.has(folder) && seen.add(folder) !== undefined;
  for (const { name: space, folder, why } of spacesOrFail(tokens)) {
    folders.push(folder);
    const miss = (why: string, repo: string | null = null, card: string | null = null) => unread.push({ space, repo, card, why });
    if (why !== null) {
      const missing = missingFrom(folder);
      if (missing !== null) folders.push(missing);
      miss(why);
      continue;
    }
    try {
      const links = eachLink(folder);
      if (links.length === 0) miss(oneRepoOf(folder)?.noRepo ?? "it isn't there any more");
      for (const link of links) {
        const { name } = link;
        const leadsTo = link.main ?? missingFrom(path.join(folder, "repos", name));
        if (leadsTo !== null) folders.push(leadsTo, besides(leadsTo));
        if (link.why !== null) {
          miss(link.why, name);
          continue;
        }
        const { main } = link;
        if (!isNewTo(read, main)) continue;
        try {
          const its = cardsOf([main]);
          if (its.repo === null) {
            miss(its.noRepo ?? "git finds no checkout there any more", name); // It has changed since eachLink looked.
            continue;
          }
          // The link may lead to another folder of the repo.
          folders.push(its.repo, besides(its.repo), ...its.cards.map((card) => card.folder), ...its.closed);
          found.push(...its.cards.filter((card) => isNewTo(listed, card.folder)).map((card) => ({ card, repo: name, space })));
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
  const text = (given: string) => shown(given, hidden);
  const orNull = (given: string | null) => (given === null ? null : text(given));
  return {
    cards: found.sort((a, b) => byNeed(a.card, b.card)).map(({ card, repo, space }) => ({
      issue: orNull(card.id),
      name: text(card.name),
      title: text(card.title),
      repo: text(repo),
      space: text(space),
      status: card.status,
      line: isUnread(card) ? reason(card.text, hidden) : isAsked(card) ? firstLine(card.text, hidden) : ownLine(card.text, saidIn(card), hidden),
    })),
    unread: unread.map(({ space, repo, card, why }) => ({ space: text(space), repo: orNull(repo), card: orNull(card), why: reason(why, hidden) })),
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

/** The part of the card's text, which is otherwise in hive's own words, that its last step said, or null when there is none, or its run can't be read now. */
function saidIn({ folder, text }: Card): string | null {
  try {
    const last = readRun(folder)?.handoffs.at(-1);
    if (last === undefined) return null;
    const line = last.text.split("\n", 1)[0]!;
    return ["failed", "said"].map((way) => `${last.step} ${way}: ${line}`).find((said) => text.includes(said)) ?? null;
  } catch {
    return null; // It changed since the card was read.
  }
}

/** What eachSpace gives. */
function spacesOrFail(tokens: string[]): ReturnType<typeof eachSpace> {
  try {
    return eachSpace();
  } catch (error) {
    if (!(error instanceof SpacesUnread)) throw error;
    const missing = [".hive", ".hive/spaces"].flatMap((name) => missingFrom(path.join(homedir(), name)) ?? []);
    throw new ToolFailed(`hive can't read your spaces: ${reason(error.why, hiding(tokens, missing))}`);
  }
}
