// The brief that the paired chat gets when it sends /brief or /executive_brief:
// how many cards of every space work, wait for the human, or are stuck, and a
// line for each that needs the human. The cards are read as the Dashboard reads
// them, and no Claude is behind it. It is plain lines, to read at a glance on a
// phone.

import type { Card } from "../../herdr/mods/hive/cards.ts";

/** The most cards that the brief has a line for. The rest are counted in one line after them. */
export const MOST_LINES = 10;

/** Whether `text` is the command for the brief, by either name, and with the bot's name after it, as Telegram adds in a group. */
export const isBrief = (text: string): boolean => /^\/(brief|executive_brief)(@\w+)?$/.test(text.trim());

/** What each status that needs the human waits for, in the order that the Dashboard's cardsOf puts them. */
const NEEDS: Partial<Record<Card["status"], string>> = {
  Stuck: "is stuck",
  "No PR": "is stuck",
  "Approve?": "waits at a gate to approve",
  Asking: "asks a question",
  "See PR": "has a pull request to merge",
};
const ORDER = Object.keys(NEEDS);

/** What each status counts as, in the line of Agents. The others aren't counted. */
const COUNTS: Partial<Record<Card["status"], "working" | "waiting" | "stuck">> = {
  Working: "working",
  Asking: "waiting",
  "Approve?": "waiting",
  "See PR": "waiting",
  Stuck: "stuck",
  "No PR": "stuck",
};

/** The cards of each of `repos`, as `read` gives them, which is the Dashboard's cardsOf by default. A repo whose cards can't be read is left out, and `says` is told why. */
export async function cardsOfRepos(repos: string[], says: (line: string) => void, read?: (folders: string[]) => { cards: Card[] }): Promise<Card[]> {
  const cardsOf = read ?? (await import("../../herdr/mods/hive/cards.ts")).cardsOf;
  return repos.flatMap((repo) => {
    try {
      return cardsOf([repo]).cards;
    } catch (error) {
      // Any error, as one from git, which isn't a HiveError: one repo that can't be read leaves the others' brief as it is.
      says(`Left ${repo} out of the brief: ${error instanceof Error ? error.message.trim() : String(error)}`);
      return [];
    }
  });
}

/** The cards of `cards` that need the human, by status as the Dashboard puts them and then the newest first. */
const needsOf = <T extends Pick<Card, "status" | "since">>(cards: T[]): T[] => cards.filter(({ status }) => NEEDS[status] !== undefined).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || b.since - a.since);

/** The cards that the brief of `cards` has a line for, in its order: at most MOST_LINES of those that need the human. */
export const neededOf = <T extends Pick<Card, "status" | "since">>(cards: T[]): T[] => needsOf(cards).slice(0, MOST_LINES);

/** The text of the brief of `cards`: the counts of Agents, then the line of each card that needs the human, by status as the Dashboard puts them and then the newest first, at most MOST_LINES of them. */
export function briefOf(cards: Pick<Card, "id" | "name" | "title" | "status" | "since">[]): string {
  const count = (kind: string) => cards.filter(({ status }) => COUNTS[status] === kind).length;
  const agents = `Agents: ${count("working")} working, ${count("waiting")} wait for you, ${count("stuck")} stuck or failed`;
  const needs = needsOf(cards);
  const lines = neededOf(cards).map((card) => `${card.id ?? card.name}: ${card.title}, ${NEEDS[card.status]}`);
  if (needs.length > MOST_LINES) lines.push(`and ${needs.length - MOST_LINES} more`);
  return [agents, "", "Needs you:", ...(lines.length > 0 ? lines : ["Nothing needs you."])].join("\n");
}
