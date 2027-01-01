// Starts hive: remote
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there.

import assert from "node:assert/strict";
import { appendFileSync, rmSync } from "node:fs";
import type { Handoff } from "../../src/card/run-types.ts";
import { cardsShown } from "../../src/card/step.ts";
import { END } from "../../src/factory/factory.ts";
import { fileOf } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { test } from "../dispatching.ts";
import { inSpace } from "../fake-claude.ts";
import { aRepo, change, getCard, getCardHandoffs, handedOff, newCard, startRemote } from "./remote-shared.ts";

const SENT_BACK = "A check failed on the pull request https://github.com/acme/api/pull/1, at its newest commit, abc: npm test.";

/** Each row is a hand-off of a run, and all that is given of it. */
const RUN: [handoff: Handoff, given: object][] = [
  [{ ...handedOff("plan", "As a CSV, or as JSON?", null), needsHuman: true, answers: ["As a CSV."] }, { step: "plan", text: "As a CSV, or as JSON?", next: null, asked_you: true, answers: ["As a CSV."], note: null }],
  [{ ...handedOff("plan", "The plan.\nIn two parts.", "build"), needsHuman: false, answers: ["Leave out the dates.", "approve"] }, { step: "plan", text: "The plan.\nIn two parts.", next: "build", asked_you: false, answers: ["Leave out the dates.", "approve"], note: null }],
  // What is said of a breakdown that isn't finished is kept as an answer, though the step asked nothing.
  [
    { ...handedOff("plan", "In parts.", END), slices: [{ title: "First part", text: "Do it.", needs: [] }], answers: ["Build it as one card."] },
    { step: "plan", text: "In parts.", next: "end", asked_you: false, answers: ["Build it as one card."], note: null },
  ],
  [{ step: "qa", text: "hive skipped qa.", next: "build", skipped: true, answers: [] }, { step: "qa", text: "hive skipped qa.", next: "build", asked_you: false, answers: [], note: null }],
  [handedOff("build", "The tests fail.", null), { step: "build", text: "The tests fail.", next: null, asked_you: false, answers: [], note: null }],
  [handedOff("build", "Built.", "review"), { step: "build", text: "Built.", next: "review", asked_you: false, answers: [], note: null }],
  [handedOff("review", "All is met.", "pr"), { step: "review", text: "All is met.", next: "pr", asked_you: false, answers: [], note: null }],
  [
    { ...handedOff("pr", "Opened.", END), note: { problem: "a check failed", commit: "abc", text: SENT_BACK }, settled: true },
    { step: "pr", text: "Opened.", next: "end", asked_you: false, answers: [], note: SENT_BACK },
  ],
  [handedOff("pr", "Fixed.", END), { step: "pr", text: "Fixed.", next: "end", asked_you: false, answers: [], note: null }],
];

test("get_card_handoffs gives the last hand-offs of a card's run, the oldest first, 5 or as many as it is asked for, and how many there are", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  newCard(checkout, "LAB-12 Export orders", "LAB-12 Export orders\n\nLink: https://linear.app/acme/issue/LAB-12", RUN.map(([handoff]) => handoff));
  newCard(checkout, "Another card", "Another card", [handedOff("plan", "Another plan.", "build")]);
  newCard(checkout, "Just begun");
  const remote = await startRemote(t);
  for (const card of ["LAB-12", "lab-12-export-orders"]) {
    for (const [last, given] of [[undefined, 5], [1, 1], [3, 3], [20, 9]] as const) {
      const { isError, found } = await getCardHandoffs(remote, { card, ...(last !== undefined && { last }) });
      assert.deepEqual([isError, found], [false, { handoffs: RUN.slice(-given).map(([, one]) => one), of: 9 }], `the last ${last} of ${card}`);
    }
  }
  assert.deepEqual(await getCardHandoffs(remote, { card: "just-begun" }), { isError: false, text: '{"handoffs":[],"of":0}', found: { handoffs: [], of: 0 } });
});

const NO_COUNT = "get_card_handoffs needs last as a whole number from 1 to 20.";
const NO_TEXT = "get_card_handoffs needs card as text: an issue such as LAB-123 or #12, or the name of a card's worktree.";

/** Each row is what get_card_handoffs is given that it can't take, and what it says. */
const REFUSED: [given: unknown, says: string][] = [
  ...[0, -1, 21, 1.5, "5", null].map((last): [unknown, string] => [{ card: "a-card", last }, NO_COUNT]),
  [{ card: "LAB-13" }, "No card has that issue or worktree name."],
  [{ last: 5 }, NO_TEXT],
  [{ card: 12 }, NO_TEXT],
  [{ card: "a-card", lines: 5 }, "get_card_handoffs takes only card and last, and was given lines."],
];

test("get_card_handoffs says so as its own failure when it is given a card or a number of hand-offs that it can't take", async (t) => {
  const [one, two] = [aRepo(t), aRepo(t)];
  inSpace(t, one.checkout, { name: "acme" });
  inSpace(t, two.checkout, { name: "beta" });
  newCard(one.checkout, "A card");
  newCard(one.checkout, "Twice");
  newCard(two.checkout, "Twice");
  const remote = await startRemote(t);
  for (const [given, text] of REFUSED) assert.deepEqual(await getCardHandoffs(remote, given), { isError: true, text, found: null }, JSON.stringify(given));
  const twice = await getCard(remote, { card: "twice" });
  assert.match(twice.text, /^2 cards have that issue or worktree name:\n/);
  assert.deepEqual(await getCardHandoffs(remote, { card: "twice" }), twice);
});

/** Each row is why there is no run of a card to go by, what makes a card of that name so, and what get_card_handoffs says after that it can't read the run. */
const UNREAD: [why: string, make: (checkout: string, name: string) => void, says: string][] = [
  ["is gone", (checkout, name) => rmSync(fileOf(newCard(checkout, name))), "The run that hive saved in <path> is gone, so this card can't go on."],
  ["was changed by something other than hive", (checkout, name) => appendFileSync(fileOf(newCard(checkout, name, name, [handedOff("plan", "The plan.", "build")])), "\n"), "The run in <path> was changed by something other than hive, so this card can't go on."],
  ["was never there", (checkout, name) => makeWorktree(checkout, name), "there is none, as when its start was cut off."],
];

test("get_card_handoffs says why when it can't read the run of a card, or there is none", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  for (const [i, [, make]] of UNREAD.entries()) make(checkout, `Card ${i}`);
  const remote = await startRemote(t);
  for (const [i, [why, , says]] of UNREAD.entries()) assert.deepEqual(await getCardHandoffs(remote, { card: `card-${i}` }), { isError: true, text: `hive can't read the card's run: ${says}`, found: null }, `a run that ${why}`);
});

test("get_card_handoffs gives only some fields of a hand-off, hides each path and token in its texts, cuts them, and leaves out the commands that hive adds", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const remote = await startRemote(t);
  const folder = newCard(checkout, "A card");
  const long = (start: string) => `${start} in ${folder}/src with ${remote.token} and ${remote.act} ${"x".repeat(5000)}`;
  const cut = (start: string) => {
    const whole = `${start} in <path> with <token> and <token> ${"x".repeat(5000)}`;
    return `${whole.slice(0, 4000)} … (cut, ${whole.length.toLocaleString("en-US")} characters in all)`;
  };
  /** One with every field but those of a hand-off that gave cards, which the other one has. */
  const full: Required<Omit<Handoff, "cards" | "blocking" | "waited">> = {
    step: "plan", text: long("Planned"), next: "build", needsHuman: false, answers: [long("Answered"), "approve"], note: { problem: "a check failed", commit: "a-commit", text: long("Failed"), review: "a-review" },
    brief: "A brief.", slices: [{ title: "A slice", text: "Do it.", needs: [] }], findings: [{ grade: "Minor", class: "a finding" }], skipped: true, unscored: true, session: "a-session", sessionCost: 1.25, heard: "plan", commit: "a-commit",
    settled: true, resumed: true, question: { comment: "a-comment", answers: 0 }, recommends: true, noted: 1,
  };
  const issue = { id: "id-21", name: "LAB-21", title: "Fix the timer", link: "https://linear.app/acme/issue/LAB-21" };
  const cards: Handoff["cards"] = [{ title: "Fix the timer", text: "It never ends.", case: "test/timer.test.ts > it ends", put: { issue, how: "made", labelled: true, readsLabels: true } }];
  const text = `Is it the timer?${cardsShown(cards, "Flow/fast")}`;
  assert.match(text, /hive run/, "hive adds a command there");
  change(folder, { handoffs: [full, { ...handedOff("pr", text, null), needsHuman: true, cards, waited: { closed: [] } }] });

  const { asks } = (await getCard(remote, { card: "a-card" })).found;
  assert.equal(asks, "Is it the timer?\n\nThe card, Fix the timer:\nhive made it an issue: LAB-21 Fix the timer, https://linear.app/acme/issue/LAB-21");
  const { isError, found } = await getCardHandoffs(remote, { card: "a-card" });
  assert.deepEqual([isError, found], [false, {
    handoffs: [
      { step: "plan", text: cut("Planned"), next: "build", asked_you: false, answers: [cut("Answered"), "approve"], note: cut("Failed") },
      { step: "pr", text: asks, next: null, asked_you: true, answers: [], note: null },
    ],
    of: 2,
  }]);
});
