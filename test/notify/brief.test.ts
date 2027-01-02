// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Account } from "../../src/agent/limits.ts";
import type { Card } from "../../src/card/overview.ts";
import { accountsOf, briefOf, cardsOfRepos, isBrief, testsOf, usageLine } from "../../src/notify/brief.ts";
import { HiveError } from "../../src/error.ts";
import { noteInUse } from "../../src/runner/in-use.ts";
import { OWN } from "../../src/runner/reach.ts";
import type { Stand, Stands } from "../../src/runner/stands.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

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
/** The block of Tests while no dispatcher runs, for which the brief is given null. */
const TESTS = ["", "Tests: no dispatcher runs."];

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
    assert.equal(briefOf([card(status)], ONE, null, NOW), [agents(working, waiting, stuck), ...USAGE, ...TESTS, "", "Needs you:", ...lines].join("\n"), status);
  }
});

test("Needs you lists the cards by status as the panel does, then the newest first, by the issue's name where the card has one", () => {
  const cards = [card("See PR", "e", 5), card("Asking", "d", 1), card("Working", "w", 9), card("Asking", "c", 3), card("Stuck", "a", 1, "LAB-7"), card("Approve?", "b", 2), card("No PR", "n", 2)];
  assert.deepEqual(briefOf(cards, ONE, null, NOW).split("\n"), [
    agents(1, 4, 2),
    ...USAGE,
    ...TESTS,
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
  const lines = briefOf(cards, ONE, null, NOW).split("\n");
  assert.equal(lines[0], agents(0, 12, 0));
  assert.deepEqual(lines.slice(3 + USAGE.length + TESTS.length), [...Array.from({ length: 10 }, (_, i) => `card-${11 - i}: Title of card-${11 - i}, asks a question`), "and 2 more"]);
});

test("with no cards, the brief counts none and says that nothing needs you", () => {
  assert.equal(briefOf([], ONE, null, NOW), [agents(0, 0, 0), ...USAGE, ...TESTS, "", "Needs you:", "Nothing needs you."].join("\n"));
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

test("Usage has a line for each account, in their order, between Agents and Tests", () => {
  const two = [...ONE, account("b@acme.test", { used: 7, resetsAt: NOW + 1, resets: "Fri 1pm" })];
  assert.deepEqual(briefOf([], two, null, NOW).split("\n"), [agents(0, 0, 0), "", "Usage:", "me@acme.test: Weekly 56% · Mon 6am", "b@acme.test: Weekly 7% · Fri 1pm", ...TESTS, "", "Needs you:", "Nothing needs you."]);
});

test("when the accounts can't be read, Usage says why in one line, and the rest of the brief is as it was", async () => {
  const usage = await accountsOf(() => Promise.reject(new Error("limits.ts broke\n")));
  assert.deepEqual(briefOf([card("Asking")], usage, null, NOW).split("\n"), [
    agents(0, 1, 0),
    "",
    "Usage:",
    "The accounts' usage can't be read: limits.ts broke",
    ...TESTS,
    "",
    "Needs you:",
    "lab-1-a-card: Title of lab-1-a-card, asks a question",
  ]);
  assert.deepEqual(await accountsOf(() => Promise.resolve(ONE)), ONE);
});

/** How a machine called `name` stands at `state`, as the dispatcher says it. */
const stand = (name: string, state: Stand["state"], more: Partial<Stand> = {}): Stand => ({ name, state, why: null, since: 5, checkout: state === "busy" ? `/code/${name}` : null, isOwn: name === OWN, ...more });

/** Each row is how the machines stand, and the line of Tests then. */
const STANDS: [what: string, stands: Stands, line: string][] = [
  [
    "one machine is off, one busy, one idle and one rented, and AWS has more rented than are connected",
    {
      machines: [stand(OWN, "busy"), stand("mini-1", "off", { isOff: true }), stand("mini-2", "idle"), stand("rent-1", "idle", { rented: { price: 1, since: 5, cost: 2 } })],
      running: [`/code/${OWN}`],
      waiting: 2,
      queued: ["/code/a", "/code/b"],
      rentedCost: { today: 2, week: 2 },
      renting: { rented: 3, why: null },
    },
    "Tests: 1 of 3 busy, 2 in queue, 1 rented up",
  ],
  [
    "one machine is idle, one unreachable, one switched off with a run that goes on, and one rented and switched off, but connected",
    {
      machines: [stand(OWN, "idle"), stand("mini-1", "unreachable", { why: "it has gone" }), stand("mini-2", "busy", { isOff: true }), stand("rent-1", "off", { isOff: true, rented: { price: 1, since: 5, cost: 2 } })],
      running: ["/code/mini-2"],
      waiting: 0,
      queued: [],
      rentedCost: { today: 2, week: 2 },
      renting: { rented: 1, why: null },
    },
    "Tests: 1 of 3 busy, 0 in queue, 1 rented up",
  ],
  ["the one machine is busy, and the dispatcher is of an older hive", { machines: [stand(OWN, "busy")], running: [`/code/${OWN}`], waiting: 0, queued: [], rentedCost: undefined }, "Tests: 1 of 1 busy, 0 in queue, 0 rented up"],
];
for (const [what, stands, line] of STANDS) {
  test(`Tests counts the machines, the queue and the rented machines that are up when ${what}`, () => {
    assert.deepEqual(briefOf([], ONE, stands, NOW).split("\n"), [agents(0, 0, 0), ...USAGE, "", line, "", "Needs you:", "Nothing needs you."]);
  });
}

/** Each row is how the dispatcher has this computer, beside another machine that is idle, and how many are busy while a run that it doesn't know of goes on here, and once that has ended. */
const UNKNOWN_RUN: [state: Stand["state"], during: string, after: string][] = [
  ["idle", "1 of 2 busy", "0 of 2 busy"],
  ["off", "0 of 1 busy", "0 of 1 busy"],
  ["unreachable", "0 of 2 busy", "0 of 2 busy"],
];
for (const [state, during, after] of UNKNOWN_RUN) {
  test(`Tests has ${during} while this computer, which the dispatcher has as ${state}, has a run that it doesn't know of, as the Test runs tile does`, async (t) => {
    const workers = [{ name: OWN, state, why: null, since: 5, checkout: null }, { name: "mini", state: "idle", why: null, since: 5, checkout: null }];
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers, waiting: [] })));
    const line = async () => briefOf([], ONE, await testsOf(), NOW).split("\n").find((one) => one.startsWith("Tests: "));
    const free = noteInUse("/code/routine")!;
    assert.equal(await line(), `Tests: ${during}, 0 in queue, 0 rented up`);
    free();
    assert.equal(await line(), `Tests: ${after}, 0 in queue, 0 rented up`);
  });
}

test("when the dispatcher can't say how its machines stand, Tests says why, whatever the error, and the rest of the brief is as it was", async () => {
  for (const error of [new HiveError("The dispatcher gave no answer in 5 seconds."), new Error("stands.ts broke\n")]) {
    const tests = await testsOf(() => Promise.reject(error));
    assert.deepEqual(briefOf([card("Asking")], ONE, tests, NOW).split("\n"), [
      agents(0, 1, 0),
      ...USAGE,
      "",
      `Tests: ${error.message.trim()}`,
      "",
      "Needs you:",
      "lab-1-a-card: Title of lab-1-a-card, asks a question",
    ]);
  }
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
