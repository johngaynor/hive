// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Card } from "../../herdr/mods/hive/cards.ts";
import { briefOf, cardsOfRepos, isBrief } from "../../src/notify/brief.ts";
import { HiveError } from "../../src/error.ts";

type Brief = Parameters<typeof briefOf>[0][number];

/** A card at `status`, called `name`, since `since`. */
const card = (status: Card["status"], name = "lab-1-a-card", since = 0, id: string | null = null): Brief => ({ id, name, title: `Title of ${name}`, status, since });

/** The line of Agents with these counts. */
const agents = (working: number, waiting: number, stuck: number) => `Agents: ${working} working, ${waiting} wait for you, ${stuck} stuck or failed`;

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
    assert.equal(briefOf([card(status)]), [agents(working, waiting, stuck), "", "Needs you:", ...lines].join("\n"), status);
  }
});

test("Needs you lists the cards by status as the Dashboard does, then the newest first, by the issue's name where the card has one", () => {
  const cards = [card("See PR", "e", 5), card("Asking", "d", 1), card("Working", "w", 9), card("Asking", "c", 3), card("Stuck", "a", 1, "LAB-7"), card("Approve?", "b", 2), card("No PR", "n", 2)];
  assert.deepEqual(briefOf(cards).split("\n"), [
    agents(1, 4, 2),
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
  const lines = briefOf(cards).split("\n");
  assert.equal(lines[0], agents(0, 12, 0));
  assert.deepEqual(lines.slice(3), [...Array.from({ length: 10 }, (_, i) => `card-${11 - i}: Title of card-${11 - i}, asks a question`), "and 2 more"]);
});

test("with no cards, the brief counts none and says that nothing needs you", () => {
  assert.equal(briefOf([]), `${agents(0, 0, 0)}\n\nNeeds you:\nNothing needs you.`);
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
