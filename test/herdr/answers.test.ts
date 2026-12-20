import assert from "node:assert/strict";
import { test } from "node:test";
import { maySend, mayResume, mayTell, needing, shownAs, whyNot, whyNotResumed, whyNotResumedYet, whyNotTaken, withFirst } from "../../herdr/mods/hive/answers.js";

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
    const shown = shownAs(card(read), new Map(sent.map((key) => [key, "yes"])));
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
const tells = (key = "r1") => ({ key, command: ["node", "cli.ts", "answer"] });
/** A card that is stuck, as cards.ts gives it. */
const stuck = (more: object = {}) => ({ name: "sort", folder: "/code/sort", status: "Stuck", text: "build failed: No.", asks: null, resume: resumes(), answer: tells(), ...more });

/** Each row is a stuck card as it is read, what was sent to it with the key r1, if anything, where null is a resume, how it shows, and whether it can be resumed, and told what to do differently. */
const RESUMED: [what: string, read: object, sent: (string | null)[], status: string, text: string, canResume: boolean, canTell: boolean][] = [
  ["that is stuck", {}, [], "Stuck", "build failed: No.", true, true],
  ["whose resume is on its way", {}, [null], "Working", "hive resume is on its way", false, false],
  ["whose answer is on its way", {}, ["resume"], "Working", "your answer is on its way", false, false],
  ["that gets stuck again after one was sent", { resume: resumes("r2"), answer: tells("r2") }, ["Sort by date"], "Stuck", "build failed: No.", true, true],
  ["that only a resume goes on with", { answer: null }, [], "Stuck", "build failed: No.", true, false],
  ["that no resume goes on with", { resume: null, answer: null }, [], "Stuck", "build failed: No.", false, false],
  ["that an older panel read, with neither", { resume: undefined, answer: undefined }, [], "Stuck", "build failed: No.", false, false],
];
for (const [what, read, sent, status, text, canResume, canTell] of RESUMED) {
  test(`a card ${what} shows as ${status}, and ${canResume ? "can" : "can't"} be resumed, and ${canTell ? "can" : "can't"} be told what to do differently`, () => {
    const keys = new Map(sent.map((said) => ["r1", said]));
    const shown = shownAs(stuck(read), keys);
    assert.deepEqual([shown.status, shown.text], [status, text]);
    assert.equal(mayResume(stuck(read), keys), canResume);
    assert.equal(mayTell(stuck(read), keys, "Sort by date"), canTell);
    assert.equal(mayTell(stuck(read), keys, " \n"), false, "nothing was typed");
  });
}

/** Each row is what a fresh look finds of a card that was stuck as r1, and what it says against sending a resume, or an answer, and of one that was sent a while ago. */
const RESUME_LOOKS: [what: string, read: any, of: "resume" | "answer", whyNot: RegExp | null, whyNotYet: RegExp | null][] = [
  ["is stuck the same", { cards: [stuck()] }, "resume", null, /^hive hasn't resumed the card.*hive: sort/],
  ["is stuck the same", { cards: [stuck()] }, "answer", null, /^hive hasn't taken the answer.*hive: sort/],
  ["is gone", { cards: [] }, "resume", /is gone/, null],
  ["is running", { cards: [stuck({ status: "Working", text: "build", resume: null })] }, "resume", /is running already/, null],
  ["can't be resumed any more", { cards: [stuck({ status: "See PR", text: "ready to merge", resume: null })] }, "resume", /can't be resumed now.*See PR: ready to merge/, null],
  ["can only be resumed", { cards: [stuck({ text: "broken down", answer: null })] }, "answer", /can't be answered now.*Stuck: broken down/, null],
  ["is stuck anew", { cards: [stuck({ resume: resumes("r2") })] }, "resume", /has run since/, null],
  ["can't be read", { cards: [], problem: "node ended with 1" }, "resume", /^Couldn't read the card: node ended with 1/, /^Couldn't see whether hive resumed the card: node ended with 1/],
  ["can't be read", { cards: [], problem: "node ended with 1" }, "answer", /^Couldn't read the card: node ended with 1/, /^Couldn't see whether hive took the answer: node ended with 1/],
];
for (const [what, read, of, before, after] of RESUME_LOOKS) {
  test(`the panel says why ${of === "resume" ? "a resume" : "what to do differently"} isn't sent, or wasn't taken, when its stuck card ${what}`, () => {
    for (const [said, expected] of [[whyNotResumed(read, stuck(), of), before], [whyNotResumedYet(read, stuck(), of), after]] as const) {
      if (expected === null) assert.equal(said, null);
      else assert.match(said!, expected);
    }
  });
}

const other = (status: string, more: object = {}) => ({ name: status, folder: `/code/${status}`, status, text: "", asks: null, resume: null, ...more });

/** Each row is the folder of the card that was picked, if any, and the names of the one that shows first, the questions below it, and the other cards. */
const PICKED: [what: string, folder: string | null, first: string | null, questions: string[], also: string[]][] = [
  ["no card", null, null, ["export-orders", "q"], ["See PR", "sort"]],
  ["a card that asks", "/code/q", "q", ["export-orders"], ["See PR", "sort"]],
  ["a stuck card", "/code/sort", "sort", ["export-orders", "q"], ["See PR"]],
  ["a card that needs nothing any more", "/code/gone", null, ["export-orders", "q"], ["See PR", "sort"]],
];
for (const [what, folder, first, questions, also] of PICKED) {
  test(`the Dashboard lists each card once, with the one that was picked first, when that is ${what}`, () => {
    const cards = [card(), card({ name: "q", folder: "/code/q", asks: asks("q2") }), other("See PR"), stuck()];
    const got = withFirst(needing(cards as any[], new Set()), folder);
    const names = (cards: any[]) => cards.map(({ name }) => name);
    assert.deepEqual([got.first?.name ?? null, names(got.questions), names(got.also)], [first, questions, also]);
  });
}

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
