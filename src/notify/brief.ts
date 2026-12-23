// The brief that the paired chat gets when it sends /brief or /executive_brief:
// how many cards of every space work, wait for the human, or are stuck, how much
// of each Claude account's weekly limit is used, how the machines that run the
// tests stand, and a line for each card that needs the human. The cards are read
// as the Dashboard reads them, the accounts as Herdr's Usage widget reads them,
// the machines as this computer's dispatcher has them, and no Claude is behind it:
// each account's claude is only asked how much is used, as for /usage. It is plain
// lines, to read at a glance on a phone.

import type { Card } from "../../herdr/mods/hive/cards.ts";
import type { Account } from "../../herdr/mods/hive/limits.ts";
import { useNow } from "../runner/in-use.ts";
import { standsHere } from "../runner/stands.ts";
import type { Stands } from "../runner/stands.ts";

/** The most cards that the brief has a line for. The rest are counted in one line after them. */
const MOST_LINES = 10;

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

/** The line of Agents of `cards`: how many work, wait for the human, or are stuck or failed. The brief starts with it, and so does Herdr's All spaces tab. */
export function agentsLine(cards: Pick<Card, "status">[]): string {
  const count = (kind: string) => cards.filter(({ status }) => COUNTS[status] === kind).length;
  return `Agents: ${count("working")} working, ${count("waiting")} wait for you, ${count("stuck")} stuck or failed`;
}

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

/** The Claude accounts, as `read` gives them, which is limits.ts's `accounts` by default, or why they can't be read. Each account that fails says so itself, so this is only for when none can be. */
export async function accountsOf(read?: () => Promise<Account[]>): Promise<Account[] | string> {
  try {
    return await (read ?? (await import("../../herdr/mods/hive/limits.ts")).accounts)();
  } catch (error) {
    // Any error: the accounts that can't be read leave the rest of the brief as it is.
    return `The accounts' usage can't be read: ${error instanceof Error ? error.message.trim() : String(error)}`;
  }
}

// What follows says of an account what the bar's Usage widget says of one that it leaves out, by the rules of `row` and
// `noteOf` in herdr/mods/hive/usage.js, which node can't load, since it imports Herdr's own module. Keep the two alike,
// but for the name of claude's own account with no email, which the bar has little room for and calls "claude's account".

/** What is said in place of the figures when an account has none and no problem, as usage.js's NO_LIMITS. */
const NO_LIMITS = "None: signed out, or on an API key.";
/** What an account is called when Claude Code gives no email for it, as the settings call it. */
const UNNAMED = "The account claude is signed in to";

/** The line of `account` in Usage, such as `me@acme.test: Weekly 56% · Mon 6am`: its weekly figure, or `–` for one that isn't known or has started again since, or why it has no figures. */
export function usageLine({ name, limits, problem }: Pick<Account, "name" | "limits" | "problem">, now = Date.now()): string {
  const note = problem ?? (limits === null ? NO_LIMITS : null);
  if (note !== null) return `${name ?? UNNAMED}: ${note}`;
  const weekly = limits?.weekly;
  const figure = !weekly || weekly.resetsAt <= now ? "–" : `${Math.min(100, Math.round(weekly.used))}% · ${weekly.resets}`;
  return `${name ?? UNNAMED}: Weekly ${figure}`;
}

/**
 * How the machines of this computer's dispatcher stand, as `read` gives them, which is standsHere by default, null when
 * none runs, or why the dispatcher can't say. As in Herdr's Tests section, by `stateIn` in herdr/mods/hive/tests.ts,
 * this computer is busy too with the tests of a routine that began before the dispatcher did, which it doesn't know of.
 */
export async function testsOf(read: () => Promise<Stands | null> = () => standsHere()): Promise<Stands | string | null> {
  try {
    const stands = await read();
    if (stands === null) return null;
    return { ...stands, machines: stands.machines.map((stand) => (stand.isOwn && stand.state === "idle" && useNow().taken ? { ...stand, state: "busy" } : stand)) };
  } catch (error) {
    // Any error: the dispatcher that can't say leaves the rest of the brief as it is.
    return error instanceof Error ? error.message.trim() : String(error);
  }
}

/** The line of Tests, of what testsOf gives: how many of the machines are busy, but for those that are switched off and have no run, how many runs wait, and how many rented machines are connected, as Herdr's Tests section and Rented tab count them. */
function testsLine(tests: Stands | string | null): string {
  if (tests === null) return "Tests: no dispatcher runs.";
  if (typeof tests === "string") return `Tests: ${tests}`;
  const on = tests.machines.filter(({ state }) => state !== "off");
  const busy = on.filter(({ state }) => state === "busy").length;
  const rented = tests.machines.filter((stand) => stand.rented !== undefined).length;
  return `Tests: ${busy} of ${on.length} busy, ${tests.waiting} in queue, ${rented} rented up`;
}

/** The text of the brief of `cards`, `usage` and `tests`: the counts of Agents, then the line of each account, or why they can't be read, then the line of Tests, then the line of each card that needs the human, by status as the Dashboard puts them and then the newest first, at most MOST_LINES of them. */
export function briefOf(cards: Pick<Card, "id" | "name" | "title" | "status" | "since">[], usage: Account[] | string, tests: Stands | string | null, now = Date.now()): string {
  const agents = agentsLine(cards);
  const accounts = typeof usage === "string" ? [usage] : usage.map((account) => usageLine(account, now));
  const needs = needsOf(cards);
  const lines = neededOf(cards).map((card) => `${card.id ?? card.name}: ${card.title}, ${NEEDS[card.status]}`);
  if (needs.length > MOST_LINES) lines.push(`and ${needs.length - MOST_LINES} more`);
  return [agents, "", "Usage:", ...accounts, "", testsLine(tests), "", "Needs you:", ...(lines.length > 0 ? lines : ["Nothing needs you."])].join("\n");
}
