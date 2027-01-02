import assert from "node:assert/strict";
import { test } from "node:test";
import { hasGoneOn, hasReadOf, maySend, mayResume, mayTell, shownAs, whyNot, whyNotResumed, whyNotResumedYet, whyNotTaken } from "../../herdr/mods/hive/answers.js";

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

/** Each row is what a fresh look finds, what it says against sending an answer, what it says of one that was sent a while ago, and whether an ordinary read of the panel's that finds the same shows that hive has gone on with the card. */
const LOOKS: [what: string, read: any, whyNot: RegExp | null, whyNotTaken: RegExp | null, goneOn: boolean][] = [
  ["still asks the same", { cards: [card()] }, null, /^hive hasn't taken the answer.*hive: export-orders/, false],
  ["is gone", { cards: [] }, /is gone/, null, true],
  ["is running", { cards: [card(RUNS)] }, /is running already/, null, true],
  ["is stuck", { cards: [card({ status: "Stuck", text: "plan failed: No.", asks: null, resume: { key: "r1" } })] }, /no longer waits for an answer.*Stuck: plan failed: No\./, null, true],
  ["asks something else", { cards: [card({ asks: asks("q2") })] }, /asks something else now/, null, true],
  ["can't be read", { cards: [], problem: "node ended with 1" }, /^Couldn't read the card: node ended with 1/, /^Couldn't see whether hive took the answer: node ended with 1/, false],
];
for (const [what, read, before, after, goneOn] of LOOKS) {
  test(`the panel says why an answer isn't sent, or wasn't taken, when its card ${what}`, () => {
    assert.equal(hasGoneOn(read, card(), "asks"), goneOn);
    for (const [said, expected] of [[whyNot(read, card()), before], [whyNotTaken(read, card()), after]] as const) {
      if (expected === null) assert.equal(said, null);
      else assert.match(said!, expected);
    }
  });
}

test("before the panel has read any cards, nothing shows that hive has gone on with one", () => {
  assert.equal(hasGoneOn({} as any, card(), "asks"), false);
});

const ONE_REPO = { repo: "/code/api" };
const SEVERAL = { repo: null, repos: [{ name: "api", folder: "/code/api" }, { name: "web", folder: "/code/web" }], unread: [] };
const unreadIn = (name: string) => ({ ...SEVERAL, unread: [{ name, why: "It is broken." }] });
/** A card that the reads below don't have, by its repo's main folder, and the name that it had for that, or null in a space with one repo. */
const gone = (repo: string, name: string | null) => ({ folder: "/code/a", repo, name });
/** Each row is what a read had, the card, and whether that read would have had it. */
const HAS: [what: string, read: any, card: ReturnType<typeof gone>, had: boolean][] = [
  ["of its one repo", ONE_REPO, gone("/code/api", null), true],
  ["of several repos with its own, by name", SEVERAL, gone("/code/web", "web"), true],
  ["of several repos of which another can't be read", unreadIn("api"), gone("/code/web", "web"), true],
  ["of its space, which got a second repo since", SEVERAL, gone("/code/api", null), true],
  ["of its repo alone, which was one of several", ONE_REPO, gone("/code/api", "api"), true],
  ["that couldn't open another card's worktree", { ...ONE_REPO, closed: ["/code/b"] }, gone("/code/api", null), true],
  ["of another repo", ONE_REPO, gone("/code/web", null), false],
  ["of no repo, since the space can't be used", { repo: null, repos: null }, gone("/code/api", null), false],
  ["that couldn't read its repo", unreadIn("web"), gone("/code/web", "web"), false],
  ["that couldn't read its repo, which was the only one before", unreadIn("api"), gone("/code/api", null), false],
  ["of several repos without its own", SEVERAL, gone("/code/docs", "docs"), false],
  ["of its one repo that couldn't open its worktree", { ...ONE_REPO, closed: ["/code/a"] }, gone("/code/api", null), false],
  ["of several repos that couldn't open its worktree", { ...SEVERAL, closed: ["/code/a"] }, gone("/code/web", "web"), false],
];
for (const [what, read, card, had] of HAS) {
  test(`a read ${what} ${had ? "shows that a card that it hasn't is gone" : "doesn't show whether a card that it hasn't is gone"}`, () => {
    assert.equal(hasReadOf(read, card), had);
  });
}

const resumes = (key = "r1") => ({ key, command: ["node", "cli.ts", "resume"] });
const tells = (key = "r1") => ({ key, command: ["node", "cli.ts", "answer"] });
/** A card that is stuck, as cards.ts gives it. */
const stuck = (more: object = {}) => ({ name: "sort", folder: "/code/sort", status: "Stuck", text: "build failed: No.", asks: null, resume: resumes(), answer: tells(), take: { key: "r1", command: ["node", "cli.ts", "take"] }, noTake: "why not", ...more });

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
    assert.deepEqual([shown.take !== null, shown.noTake !== null], status === "Working" ? [false, false] : [true, true], "nothing is said of taking its step over while something is on its way");
    assert.equal(mayResume(stuck(read), keys), canResume);
    assert.equal(mayTell(stuck(read), keys, "Sort by date"), canTell);
    assert.equal(mayTell(stuck(read), keys, " \n"), false, "nothing was typed");
  });
}

/** Each row is what a fresh look finds of a card that was stuck as r1, and what it says against sending a resume, or an answer, and of one that was sent a while ago, and whether an ordinary read of the panel's that finds the same shows that hive has gone on with the card. */
const RESUME_LOOKS: [what: string, read: any, of: "resume" | "answer", whyNot: RegExp | null, whyNotYet: RegExp | null, goneOn: boolean][] = [
  ["is stuck the same", { cards: [stuck()] }, "resume", null, /^hive hasn't resumed the card.*hive: sort/, false],
  ["is stuck the same", { cards: [stuck()] }, "answer", null, /^hive hasn't taken the answer.*hive: sort/, false],
  ["is gone", { cards: [] }, "resume", /is gone/, null, true],
  ["is running", { cards: [stuck({ status: "Working", text: "build", resume: null })] }, "resume", /is running already/, null, true],
  ["can't be resumed any more", { cards: [stuck({ status: "See PR", text: "ready to merge", resume: null })] }, "resume", /can't be resumed now.*See PR: ready to merge/, null, true],
  ["can only be resumed", { cards: [stuck({ text: "broken down", answer: null })] }, "answer", /can't be answered now.*Stuck: broken down/, null, true],
  ["is stuck anew", { cards: [stuck({ resume: resumes("r2") })] }, "resume", /has run since/, null, true],
  ["can't be read", { cards: [], problem: "node ended with 1" }, "resume", /^Couldn't read the card: node ended with 1/, /^Couldn't see whether hive resumed the card: node ended with 1/, false],
  ["can't be read", { cards: [], problem: "node ended with 1" }, "answer", /^Couldn't read the card: node ended with 1/, /^Couldn't see whether hive took the answer: node ended with 1/, false],
];
for (const [what, read, of, before, after, goneOn] of RESUME_LOOKS) {
  test(`the panel says why ${of === "resume" ? "a resume" : "what to do differently"} isn't sent, or wasn't taken, when its stuck card ${what}`, () => {
    assert.equal(hasGoneOn(read, stuck(), of), goneOn);
    for (const [said, expected] of [[whyNotResumed(read, stuck(), of), before], [whyNotResumedYet(read, stuck(), of), after]] as const) {
      if (expected === null) assert.equal(said, null);
      else assert.match(said!, expected);
    }
  });
}