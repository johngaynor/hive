// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Card } from "../../herdr/mods/hive/cards.ts";
import type { Account } from "../../herdr/mods/hive/limits.ts";
import { accountsOf, briefOf, cardsOfRepos, isBrief, usageLine } from "../../src/notify/brief.ts";
import { HiveError } from "../../src/error.ts";

type Brief = Parameters<typeof briefOf>[0][number];

/** A card at `status`, called `name`, since `since`. */
const card = (status: Card["status"], name = "lab-1-a-card", since = 0, id: string | null = null): Brief => ({ id, name, title: `Title of ${name}`, status, since });

/** The line of Agents with these counts. */
const agents = (working: number, waiting: number, stuck: number) => `Agents: ${working} working, ${waiting} wait for you, ${stuck} stuck or failed`;

const NOW = new Date(2026, 11, 14, 9, 30).getTime();

/** An account called `name`, whose weekly limit is `used` and resets at `resetsAt`, said as `resets`. */
const account = (name: string | null, weekly: { used: number; resetsAt: number; resets: string } | null, problem: string | null = null): Account => ({
  name,
  folders: [null],
  limits: problem === null ? { asOf: NOW, weekly } : null,
  problem,
});
const ONE = [account("me@acme.test", { used: 56, resetsAt: NOW + 3_600_000, resets: "Mon 6am" })];
/** The section of Usage that ONE gives. */
const USAGE = ["", "Usage:", "me@acme.test: Weekly 56% · Mon 6am"];

test("isBrief takes both names of the command, with the bot's name after it or spaces around it, and nothing else", () => {
  for (const text of ["/brief", "/executive_brief", "/brief@hive_bot", " /executive_brief@hive_bot \n"]) assert.equal(isBrief(text), true, text);
  for (const text of ["brief", "/brief now", "/executive-brief", "/briefs", "/brief@", "/cards", ""]) assert.equal(isBrief(text), false, text);
});

/** Each row is a status, the counts that one card at it gives, and what its line says it waits for, or null for no line. */
const STATUSES: [status: Card["status"], counts: [number, number, number], what: string | null][] = [
  ["Stuck", [0, 0, 1], "is stuck"],
  ["No PR", [0, 0, 1], "is stuck"],
  ["Approve?", [0, 1, 0], "waits at a gate to approve"],
  ["Asking", [0, 1, 0], "asks a question"],
  ["See PR", [0, 1, 0], "has a pull request to merge"],
  ["Working", [1, 0, 0], null],
  ["On PR", [0, 0, 0], null],
  ["Finished", [0, 0, 0], null],
];
test("the brief of one card counts it by its status, and has a line for it only when it needs the human", () => {
  for (const [status, [working, waiting, stuck], what] of STATUSES) {
    const lines = what === null ? ["Nothing needs you."] : [`lab-1-a-card: Title of lab-1-a-card, ${what}`];
    assert.equal(briefOf([card(status)], ONE, NOW), [agents(working, waiting, stuck), ...USAGE, "", "Needs you:", ...lines].join("\n"), status);
  }
});

test("Needs you lists the cards by status as the Dashboard does, then the newest first, by the issue's name where the card has one", () => {
  const cards = [card("See PR", "e", 5), card("Asking", "d", 1), card("Working", "w", 9), card("Asking", "c", 3), card("Stuck", "a", 1, "LAB-7"), card("Approve?", "b", 2), card("No PR", "n", 2)];
  assert.deepEqual(briefOf(cards, ONE, NOW).split("\n"), [
    agents(1, 4, 2),
    ...USAGE,
    "",
    "Needs you:",
    "LAB-7: Title of a, is stuck",
    "n: Title of n, is stuck",
    "b: Title of b, waits at a gate to approve",
    "c: Title of c, asks a question",
    "d: Title of d, asks a question",
    "e: Title of e, has a pull request to merge",
  ]);
});

test("Needs you shows 10 lines at most, and then how many more there are", () => {
  const cards = Array.from({ length: 12 }, (_, i) => card("Asking", `card-${i}`, i));
  const lines = briefOf(cards, ONE, NOW).split("\n");
  assert.equal(lines[0], agents(0, 12, 0));
  assert.deepEqual(lines.slice(3 + USAGE.length), [...Array.from({ length: 10 }, (_, i) => `card-${11 - i}: Title of card-${11 - i}, asks a question`), "and 2 more"]);
});

test("with no cards, the brief counts none and says that nothing needs you", () => {
  assert.equal(briefOf([], ONE, NOW), [agents(0, 0, 0), ...USAGE, "", "Needs you:", "Nothing needs you."].join("\n"));
});

/** Each row is an account, and its line in Usage. */
const LINES: [Account, string][] = [
  [account("me@acme.test", { used: 56.4, resetsAt: NOW + 1, resets: "Mon 6am" }), "me@acme.test: Weekly 56% · Mon 6am"],
  [account("me@acme.test", { used: 103, resetsAt: NOW + 1, resets: "3pm" }), "me@acme.test: Weekly 100% · 3pm"],
  [account("me@acme.test", null), "me@acme.test: Weekly –"],
  [account("me@acme.test", { used: 90, resetsAt: NOW, resets: "9:30am" }), "me@acme.test: Weekly –"],
  [account(null, { used: 20, resetsAt: NOW + 1, resets: "Tue 6am" }), "The account claude is signed in to: Weekly 20% · Tue 6am"],
  [account("broken", null, "Claude Code can't say how much is used: no answer"), "broken: Claude Code can't say how much is used: no answer"],
  [{ name: "out", folders: ["out"], limits: null, problem: null }, "out: None: signed out, or on an API key."],
];
test("an account's line in Usage has its weekly figure as the Usage widget has it, or why it has none", () => {
  for (const [one, line] of LINES) assert.equal(usageLine(one, NOW), line, JSON.stringify(one));
});

test("Usage has a line for each account, in their order, between Agents and Needs you", () => {
  const two = [...ONE, account("b@acme.test", { used: 7, resetsAt: NOW + 1, resets: "Fri 1pm" })];
  assert.deepEqual(briefOf([], two, NOW).split("\n"), [agents(0, 0, 0), "", "Usage:", "me@acme.test: Weekly 56% · Mon 6am", "b@acme.test: Weekly 7% · Fri 1pm", "", "Needs you:", "Nothing needs you."]);
});

test("when the accounts can't be read, Usage says why in one line, and the rest of the brief is as it was", async () => {
  const usage = await accountsOf(() => Promise.reject(new Error("limits.ts broke\n")));
  assert.deepEqual(briefOf([card("Asking")], usage, NOW).split("\n"), [
    agents(0, 1, 0),
    "",
    "Usage:",
    "The accounts' usage can't be read: limits.ts broke",
    "",
    "Needs you:",
    "lab-1-a-card: Title of lab-1-a-card, asks a question",
  ]);
  assert.deepEqual(await accountsOf(() => Promise.resolve(ONE)), ONE);
});

test("cardsOfRepos leaves out a repo whose cards can't be read, says why, and gives the others' cards", async () => {
  const said: string[] = [];
  const read = (folders: string[]) => {
    if (folders[0] === "/broken") throw new HiveError("it is no git checkout");
    return { cards: [card("Asking", `in-${folders[0]}`) as Card] };
  };
  const cards = await cardsOfRepos(["/broken", "/fine"], (line) => said.push(line), read);
  assert.deepEqual(cards.map(({ name }) => name), ["in-/fine"]);
  assert.deepEqual(said, ["Left /broken out of the brief: it is no git checkout"]);
});
