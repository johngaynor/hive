import assert from "node:assert/strict";
import { test } from "node:test";
import { maySend, shownAs, whyNot, whyNotTaken } from "../herdr/mods/hive/answers.js";

const asks = (key = "q1") => ({ key, text: "Should it have a header line?\nI recommend yes.", quick: "yes", command: ["node", "cli.ts", "answer"] });
/** A card that asks something, as cards.ts gives it. */
const card = (more: object = {}) => ({ name: "export-orders", folder: "/code/export-orders", status: "Asking", text: "plan asks: Should it have a header line?", asks: asks(), ...more });
const RUNS = { status: "Working", text: "plan", asks: null };

/** Each row is a card as it is read, after an answer to q1 was sent or not. */
const SHOWN: [what: string, read: object, sent: string[], status: string, canAnswer: boolean][] = [
  ["that asks something", {}, [], "Asking", true],
  ["whose answer is on its way", {}, ["q1"], "Working", false],
  ["that runs again after an answer", RUNS, ["q1"], "Working", false],
  ["that asks the next thing after an answer", { asks: asks("q2") }, ["q1"], "Asking", true],
  ["that has ended since an answer", { status: "Finished", asks: null }, ["q1"], "Finished", false],
];
for (const [what, read, sent, status, canAnswer] of SHOWN) {
  test(`a card ${what} shows as ${status}, and ${canAnswer ? "can" : "can't"} be answered`, () => {
    const shown = shownAs(card(read), new Set(sent));
    assert.deepEqual([shown.status, shown.asks !== null], [status, canAnswer]);
    assert.equal(maySend(card(read), new Set(sent), "yes"), canAnswer);
  });
}

test("an answer with nothing in it isn't sent", () => {
  assert.equal(maySend(card(), new Set(), " \n"), false);
});

/** Each row is what a fresh look finds, what it says against sending an answer, and what it says of one that was sent a while ago. */
const LOOKS: [what: string, read: any, whyNot: RegExp | null, whyNotTaken: RegExp | null][] = [
  ["still asks the same", { cards: [card()] }, null, /^hive hasn't taken the answer.*hive: export-orders/],
  ["is gone", { cards: [] }, /is gone/, null],
  ["is running", { cards: [card(RUNS)] }, /is running already/, null],
  ["is stuck", { cards: [card({ status: "Stuck", text: "plan failed: No.", asks: null })] }, /no longer waits for an answer.*Stuck: plan failed: No\./, null],
  ["asks something else", { cards: [card({ asks: asks("q2") })] }, /asks something else now/, null],
  ["can't be read", { cards: [], problem: "node ended with 1" }, /^Couldn't read the card: node ended with 1/, /^Couldn't see whether hive took the answer: node ended with 1/],
];
for (const [what, read, before, after] of LOOKS) {
  test(`the panel says why an answer isn't sent, or wasn't taken, when its card ${what}`, () => {
    for (const [said, expected] of [[whyNot(read, card()), before], [whyNotTaken(read, card()), after]] as const) {
      if (expected === null) assert.equal(said, null);
      else assert.match(said!, expected);
    }
  });
}
