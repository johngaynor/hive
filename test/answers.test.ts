import assert from "node:assert/strict";
import { test } from "node:test";
import { maySend, mayResume, needing, shownAs, whyNot, whyNotResumed, whyNotResumedYet, whyNotTaken } from "../herdr/mods/hive/answers.js";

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

const resumes = (key = "r1") => ({ key, command: ["node", "cli.ts", "resume"] });
/** A card that is stuck, as cards.ts gives it. */
const stuck = (more: object = {}) => ({ name: "sort", folder: "/code/sort", status: "Stuck", text: "build failed: No.", asks: null, resume: resumes(), ...more });

/** Each row is a stuck card as it is read, after a resume of r1 was sent or not. */
const RESUMED: [what: string, read: object, sent: string[], status: string, canResume: boolean][] = [
  ["that is stuck", {}, [], "Stuck", true],
  ["whose resume is on its way", {}, ["r1"], "Working", false],
  ["that gets stuck again after a resume", { resume: resumes("r2") }, ["r1"], "Stuck", true],
  ["that no resume goes on with", { resume: null }, [], "Stuck", false],
  ["that an older panel read, with no resume", { resume: undefined }, [], "Stuck", false],
];
for (const [what, read, sent, status, canResume] of RESUMED) {
  test(`a card ${what} shows as ${status}, and ${canResume ? "can" : "can't"} be resumed`, () => {
    assert.equal(shownAs(stuck(read), new Set(sent)).status, status);
    assert.equal(mayResume(stuck(read), new Set(sent)), canResume);
  });
}

/** Each row is what a fresh look finds of a card that was stuck as r1, what it says against sending a resume, and what it says of one that was sent a while ago. */
const RESUME_LOOKS: [what: string, read: any, whyNot: RegExp | null, whyNotYet: RegExp | null][] = [
  ["is stuck the same", { cards: [stuck()] }, null, /^hive hasn't resumed the card.*hive: sort/],
  ["is gone", { cards: [] }, /is gone/, null],
  ["is running", { cards: [stuck({ status: "Working", text: "build", resume: null })] }, /is running already/, null],
  ["can't be resumed any more", { cards: [stuck({ status: "See PR", text: "ready to merge", resume: null })] }, /can't be resumed now.*See PR: ready to merge/, null],
  ["is stuck anew", { cards: [stuck({ resume: resumes("r2") })] }, /has run since/, null],
  ["can't be read", { cards: [], problem: "node ended with 1" }, /^Couldn't read the card: node ended with 1/, /^Couldn't see whether hive resumed the card: node ended with 1/],
];
for (const [what, read, before, after] of RESUME_LOOKS) {
  test(`the panel says why a resume isn't sent, or wasn't taken, when its card ${what}`, () => {
    for (const [said, expected] of [[whyNotResumed(read, stuck()), before], [whyNotResumedYet(read, stuck()), after]] as const) {
      if (expected === null) assert.equal(said, null);
      else assert.match(said!, expected);
    }
  });
}

const other = (status: string, more: object = {}) => ({ name: status, folder: `/code/${status}`, status, text: "", asks: null, resume: null, ...more });

const MACHINE = { kind: "machine", name: "mini", text: "Operation timed out" };
const REPO = { kind: "repo", name: "api", text: "main isn't up to date, since the checkout is on mine" };

/** Each row is the cards of a repo, the keys of what is on its way, the questions and other cards that need you, by status, how many the tab counts, and what its watch says needs you that isn't a card. */
const NEEDING: [what: string, cards: object[], sent: string[], questions: string[], also: string[], count: number, needs?: object[]][] = [
  ["no cards", [], [], [], [], 0],
  ["only cards that are in hand", [other("Working"), other("On PR"), other("Finished")], [], [], [], 0],
  ["a question", [card()], [], ["Asking"], [], 1],
  ["a question and each kind of card with nothing to answer", [card(), other("See PR"), other("No PR"), stuck()], [], ["Asking"], ["See PR", "No PR", "Stuck"], 4],
  ["a question and a resume that are on their way", [card(), stuck(), other("No PR")], ["q1", "r1"], ["Asking"], ["Stuck", "No PR"], 1],
  ["cards with no resume or link, as an older panel gave them", [{ ...stuck(), resume: undefined }, { ...other("See PR"), link: undefined }], [], [], ["Stuck", "See PR"], 2],
  ["only a machine and the main folder", [], [], [], [], 2, [REPO, MACHINE]],
  ["a question, one that is on its way, and a machine", [card(), card({ asks: asks("q2") })], ["q1"], ["Asking", "Asking"], [], 2, [MACHINE]],
];
for (const [what, cards, sent, questions, also, count, needs] of NEEDING) {
  test(`the Dashboard lists and counts, with ${what}`, () => {
    const got = needing(cards as any[], new Set(sent), needs as any[] | undefined);
    assert.deepEqual([got.questions.map(({ status }: any) => status), got.also.map(({ status }: any) => status), got.count], [questions, also, count]);
    assert.deepEqual(got.needs, needs ?? []);
  });
}
