// Starts hive: remote
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there, but for the one that changes a card between the
// reading and the answer.

import assert from "node:assert/strict";
import { appendFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { lockRun, readRun, saveRun } from "../../src/card/run-file.ts";
import type { CardPut, CardStart, CaseCard, Run } from "../../src/card/run-types.ts";
import { cardsShown } from "../../src/card/step.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { getCard as cardOf } from "../../src/remote/card.ts";
import { readCards } from "../../src/remote/cards.ts";
import { lockWatch, saveSeen } from "../../src/watch/file.ts";
import { test } from "../dispatching.ts";
import { inSpace } from "../fake-claude.ts";
import { aRepo, acting, getCard, handedOff, logs, newCard, shutter, startRemote } from "./remote-shared.ts";

/** Adds to the run that is saved in `folder`. */
const change = (folder: string, more: Partial<Run>) => saveRun({ ...readRun(folder)!, ...more });

const asked = (text: string) => ({ ...handedOff("plan", text, null), needsHuman: true });

const PULL = "https://github.com/acme/api/pull/1";
const NOTHING = { issue: null, step: null, asks: null, stuck: null, cost: null, issueLink: null, pullLink: null, pull: null, waits_for_you: null };

/** A card of the issue LAB-14 whose factory isn't there any more. */
function withNoFactory(checkout: string): string {
  const folder = newCard(checkout, "LAB-14 Old ways", "LAB-14 Old ways\n\nLink: https://linear.app/acme/issue/LAB-14", [handedOff("plan", "The plan.", "build")]);
  change(folder, { factory: path.join(checkout, "gone") });
  return folder;
}

/** What a watch saw of a card with one hand-off and an open pull request. */
const OPEN = { pull: "open", text: `its checks run, ${PULL}`, needsYou: false, handoffs: 1, url: PULL } as const;
/** What is given of that, but for when the watch looked. */
const SEEN_OPEN = { state: "open", says: `its checks run, ${PULL}`, needs_you: false };

/** Each row is a kind of card, what makes one, what it is asked by, in one way or several, and all that is given of it but for its repo and space, and when a watch looked at it. The watch of the repo runs. */
const CARDS: [what: string, make: (checkout: string, t: TestContext) => void, by: string | string[], given: object][] = [
  [
    "that asks something",
    (checkout) => newCard(checkout, "Working on it", "Working on it", [asked("Text or a number?\n\nI recommend text.")]),
    "working-on-it",
    { ...NOTHING, name: "working-on-it", title: "Working on it", status: "Asking", line: "plan asks: Text or a number?", step: "plan", asks: "Text or a number?\n\nI recommend text." },
  ],
  [
    "that failed, by its issue in small letters and in capitals",
    (checkout) => {
      const folder = newCard(checkout, "LAB-12 Export orders", "LAB-12 Export orders\n\nLink: https://linear.app/acme/issue/LAB-12\n\nAs a CSV.", [handedOff("plan", "It can't be done.\nSorry.", null)]);
      logs(folder, "plan", "needs-human", { cost: 0.25 });
      logs(folder, "plan", "failed", { cost: 0.5 });
    },
    ["lab-12", "LAB-12"],
    {
      ...NOTHING, issue: "LAB-12", name: "lab-12-export-orders", title: "Export orders", status: "Stuck", line: "plan failed: It can't be done.", step: "plan",
      stuck: "plan failed: It can't be done.\n\nIt can't be done.\nSorry.", cost: 0.75, issueLink: "https://linear.app/acme/issue/LAB-12",
    },
  ],
  [
    "that waits at a gate, by its number",
    (checkout) => change(newCard(checkout, "#12 Import orders", "#12 Import orders\n\nLink: https://github.com/acme/api/issues/12", [handedOff("plan", "The plan.\nIn two parts.", "build")]), { labels: ["Flow/approve-plan"] }),
    "#12",
    {
      ...NOTHING, issue: "#12", name: "12-import-orders", title: "Import orders", status: "Approve?", line: "after plan: Approve the plan, or say what to change.", step: "plan",
      asks: "The plan.\nIn two parts.\n\nApprove the plan, or say what to change.\nThis is asked when: The card has the label approve-plan of the group Flow.", issueLink: "https://github.com/acme/api/issues/12",
    },
  ],
  [
    "that waits on its pull request",
    (checkout) => saveSeen(newCard(checkout, "On its way", "On its way", [handedOff("pr", "Opened.", END)]), OPEN),
    "on-its-way",
    { ...NOTHING, name: "on-its-way", title: "On its way", status: "On PR", line: `its checks run, ${PULL}`, pullLink: PULL, pull: SEEN_OPEN },
  ],
  [
    "whose pull request needs the human",
    (checkout) => saveSeen(newCard(checkout, "To be merged", "To be merged", [handedOff("pr", "Opened.", END)]), { ...OPEN, text: `ready to merge, ${PULL}`, needsYou: true }),
    "to-be-merged",
    { ...NOTHING, name: "to-be-merged", title: "To be merged", status: "See PR", line: `ready to merge, ${PULL}`, pullLink: PULL, pull: { state: "open", says: `ready to merge, ${PULL}`, needs_you: true } },
  ],
  [
    "that has ended, and whose worktree is on no branch",
    (checkout) => {
      const folder = newCard(checkout, "Let go", "Let go", [handedOff("pr", "Opened.", END)]);
      saveSeen(folder, OPEN);
      git(folder, "checkout", "--quiet", "--detach");
    },
    "let-go",
    { ...NOTHING, name: "let-go", title: "Let go", status: "Stuck", line: "its worktree is on no branch, and needs to go back to card/let-go", stuck: "its worktree is on no branch, and needs to go back to card/let-go", pull: SEEN_OPEN },
  ],
  [
    "that works, though its pull request is open",
    (checkout, t) => {
      const folder = newCard(checkout, "Back to work", "Back to work", [handedOff("plan", "The plan.", "build")]);
      saveSeen(folder, OPEN);
      t.after(lockRun(folder) ?? assert.fail("it is locked already"));
    },
    "back-to-work",
    { ...NOTHING, name: "back-to-work", title: "Back to work", status: "Working", line: "build", step: "build", pull: SEEN_OPEN },
  ],
  [
    "whose factory can't be read",
    (checkout) => logs(withNoFactory(checkout), "plan", "done", { cost: 0.5 }),
    "LAB-14",
    { ...NOTHING, issue: "LAB-14", name: "lab-14-old-ways", title: "Old ways", status: "Stuck", line: "<path> can't be used: factory.yaml: there isn't one in <path>", stuck: "<path> can't be used: factory.yaml: there isn't one in <path>", cost: 0.5, issueLink: "https://linear.app/acme/issue/LAB-14" },
  ],
  [
    "that works, and whose factory can't be read",
    (checkout, t) => {
      const folder = newCard(checkout, "Works on", "Works on", [handedOff("plan", "The plan.", "build")]);
      change(folder, { factory: path.join(checkout, "gone") });
      t.after(lockRun(folder) ?? assert.fail("it is locked already"));
    },
    "works-on",
    { ...NOTHING, name: "works-on", title: "Works on", status: "Working", line: "<path> can't be used: factory.yaml: there isn't one in <path>" },
  ],
  [
    "that ended with no pull request",
    (checkout) => saveSeen(newCard(checkout, "Never opened", "Never opened", [handedOff("pr", "Done.", END)]), { pull: "none", text: "ended after pr, with no pull request", needsYou: true, handoffs: 1, url: null }),
    "never-opened",
    { ...NOTHING, name: "never-opened", title: "Never opened", status: "No PR", line: "ended after pr, with no pull request", stuck: "ended after pr, with no pull request", pull: { state: "none", says: "ended after pr, with no pull request", needs_you: true } },
  ],
  [
    "that was broken down and stands on no step",
    (checkout) => newCard(checkout, "Too big", "Too big", [{ ...handedOff("plan", "In parts.", END), slices: [{ title: "First part", text: "Do it.", needs: [], linked: true }] }]),
    "too-big",
    { ...NOTHING, name: "too-big", title: "Too big", status: "Stuck", line: "broken down, but its worktree is still there", stuck: "broken down, but its worktree is still there\n\nIn parts." },
  ],
  [
    "that has merged with a step left, and stands on none",
    (checkout) => saveSeen(newCard(checkout, "Merged early", "Merged early", [handedOff("build", "Built.", "review")]), { pull: "merged", text: "merged, but it has changes", needsYou: false, handoffs: 1, url: PULL }),
    "merged-early",
    { ...NOTHING, name: "merged-early", title: "Merged early", status: "Finished", line: "merged, but it has changes", pull: { state: "merged", says: "merged, but it has changes", needs_you: false } },
  ],
];

test("get_card gives all of how one card stands, and nothing else", async (t) => {
  const { checkout, link } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  t.after(lockWatch(checkout) ?? assert.fail("it is locked already")); // What a watch saw counts while it runs.
  for (const [, make] of CARDS) make(checkout, t);
  const remote = await startRemote(t);
  for (const [what, , by, given] of CARDS) {
    for (const card of [by].flat()) {
      const answer = await getCard(remote, { card });
      const { stands, pull: whole, ...found } = answer.found;
      const { seen: _, ...pull } = whole ?? {};
      assert.deepEqual([answer.isError, { ...found, pull: whole && pull }], [false, { ...given, repo: link, space: "acme" }], `a card ${what}, by ${card}`);
      assert.match(stands, STANDS, what);
      assert.deepEqual(await getCard(acting(remote), { card }), answer, `a card ${what}, with the act token`);
    }
  }
});

/** What `stands` is, which has room for no path, command or process. */
const STANDS = /^[\da-f]{16}$/;

const AT_BUILD = [handedOff("plan", "The plan.", "build")];

/** Each row is what changes of a card, the hand-offs that it has before, what changes it, and the one field of status, step and asks that is another one then, or null when none of them is. */
const MOVES: [what: string, handoffs: Run["handoffs"], move: (folder: string, t: TestContext) => void, field: "status" | "step" | "asks" | null, isSame?: true][] = [
  ["its status", AT_BUILD, (folder, t) => t.after(lockRun(folder) ?? assert.fail("it is locked already")), "status"],
  ["its step", AT_BUILD, (folder) => change(folder, { handoffs: [handedOff("plan", "The plan.", "review")] }), "step"],
  ["what it asks", [asked("Which?")], (folder) => change(folder, { handoffs: [asked("Which one?")] }), "asks"],
  ["how many hand-offs its run has", AT_BUILD, (folder) => change(folder, { handoffs: [...AT_BUILD, handedOff("build", "Built.", "review"), handedOff("review", "Not yet.", "build")] }), null],
  ["the stop that it is stuck at", AT_BUILD, (folder) => logs(folder, "build", "crashed", { why: "Connection error." }), null],
  ["only its cost", [asked("Which?")], (folder) => logs(folder, "plan", "done", { cost: 0.5 }), null, true],
];

test("get_card gives another stands once the card's status, its step, what it asks, how many hand-offs it has or where it got stuck is another, and the same one otherwise", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const remote = await startRemote(t);
  for (const [i, [what, handoffs, move, field, isSame = false]] of MOVES.entries()) {
    const folder = newCard(checkout, `Card ${i}`, `Card ${i}`, handoffs);
    const given = async () => (await getCard(remote, { card: `card-${i}` })).found;
    const before = await given();
    assert.equal((await given()).stands, before.stands, "it is the same while nothing changes");
    move(folder, t);
    const after = await given();
    assert.deepEqual((["status", "step", "asks"] as const).filter((one) => after[one] !== before[one]), field === null ? [] : [field], what);
    if (isSame) assert.notEqual(after.cost, before.cost);
    assert.equal(after.stands === before.stands, isSame, what);
  }
});

const SEEN_AT = "2026-01-05T09:21:30.000Z";

/** Each row is a card with one hand-off, what its note of the watch has, or null for none, what is given as its pull, and what happens to its run after that note, if anything. */
const PULLS: [what: string, note: string | object | null, pull: object | null, then?: (folder: string) => void][] = [
  ["that no watch has looked at", null, null],
  ["whose pull request was open", OPEN, { ...SEEN_OPEN, seen: SEEN_AT }],
  ["whose pull request was closed", { ...OPEN, pull: "closed", text: "it was closed", needsYou: true }, { state: "closed", says: "it was closed", needs_you: true, seen: SEEN_AT }],
  ["that had no pull request", { ...OPEN, pull: "none", text: "it has none", url: null }, { state: "none", says: "it has none", needs_you: false, seen: SEEN_AT }],
  ["of which GitHub couldn't be asked", { ...OPEN, pull: null, text: "gh isn't signed in to GitHub", needsYou: true, url: null }, { state: null, says: "gh isn't signed in to GitHub", needs_you: true, seen: SEEN_AT }],
  ["that has run since", { ...OPEN, handoffs: 2 }, null],
  ["whose note can't be read", "{", null],
  ["that was answered since, with no new hand-off yet", OPEN, { ...SEEN_OPEN, seen: SEEN_AT }, (folder) => change(folder, { handoffs: [{ ...AT_BUILD[0]!, answers: ["yes"] }] })],
  ["whose run is gone", OPEN, null, (folder) => rmSync(fileOf(folder))],
  ["whose run something other than hive has changed", OPEN, { ...SEEN_OPEN, seen: SEEN_AT }, (folder) => appendFileSync(fileOf(folder), "\n")],
];

test("get_card gives what a watch last said of a card, and when, unless the card's run has another number of hand-offs now, and no other field is another one for that", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" }); // No watch runs there, which would have the status go by the note too.
  const remote = await startRemote(t);
  for (const [i, [what, note, given, then]] of PULLS.entries()) {
    const folder = newCard(checkout, `Card ${i}`, `Card ${i}`, AT_BUILD);
    const ask = async () => (await getCard(remote, { card: `card-${i}` })).found;
    const { pull: none, ...before } = await ask();
    assert.equal(none, null, what);
    if (note !== null) {
      const file = fileOf(folder, "hive-pull.json");
      writeFileSync(file, typeof note === "string" ? note : JSON.stringify(note));
      utimesSync(file, new Date(SEEN_AT), new Date(SEEN_AT));
    }
    then?.(folder);
    const { pull, ...after } = await ask();
    assert.deepEqual(pull, given, `a card ${what}`);
    if (then === undefined && typeof note !== "string") assert.deepEqual(after, before, `a card ${what}`); // Why a note can't be read is the card's line.
  }
});

const issueOf = (number: number, title: string) => ({ id: `id-${number}`, name: `LAB-${number}`, title, link: `https://linear.app/acme/issue/LAB-${number}` });
const TIMER = { title: "Fix the timer", text: "Run npm test to see it.", case: "test/timer.test.ts > it ends" };
const CLOCK = { title: "Fix the clock", text: "It is off by one.", case: "test/clock.test.ts > it ticks" };
const made = (start?: CardStart): CardPut => ({ issue: issueOf(21, TIMER.title), how: "made", labelled: true, readsLabels: true, ...(start !== undefined && { start }) });
const MADE = "The card, Fix the timer:\nhive made it an issue: LAB-21 Fix the timer, https://linear.app/acme/issue/LAB-21";

const TO_MAKE = "The card to make, with the label Flow/fast:\n\nFix the timer\n\nRun npm test to see it.";

/** What a step asks beside the cards that it gives, with a command of its own. */
const OWN = "Is it the timer?\n\nI ran npm test twice.";

/** Each row is what became of the cards that a step gave beside its question, those cards, what is given for them, and what else there is to the hand-off: why its issue couldn't be marked as blocked, what is given of the step's own text when that isn't OWN, or a text that doesn't show the cards as this hive does. */
const GIVEN_CARDS: [what: string, cards: CaseCard[], given: string, more?: { why?: string; text?: string; own?: string }][] = [
  ["an issue whose card wasn't started", [{ ...TIMER, put: made() }], MADE],
  [
    "an issue that has no label, in a place whose labels hive doesn't read",
    [{ ...TIMER, put: { ...made(), labelled: false, readsLabels: false } as CardPut }],
    `${MADE}\nIt has no label.\nhive reads no labels of such an issue, so its card starts at the factory's first step.`,
  ],
  ["an issue whose card can't be started", [{ ...TIMER, put: made({ why: "hive resume ended with 1, in process 4711" }) }], `${MADE}\nhive couldn't start its card.`],
  ["an issue whose card can't run in its worktree", [{ ...TIMER, put: made({ why: "Run: kill 4711", folder: "/srv/api-worktrees/lab-21" }) }], `${MADE}\nIts card has its worktree, but hive couldn't run it there.`],
  [
    "issues that were started, by hive and by something else",
    [{ ...TIMER, put: made({ started: "fast", runs: "It runs in /srv/api." }) }, { ...CLOCK, put: { ...made({ elsewhere: true }), issue: issueOf(22, CLOCK.title) } as CardPut }],
    `${MADE.replace("The card", "Card 1 of 2")}\nIts card has started at fast.\n\nCard 2 of 2, Fix the clock:\nhive made it an issue: LAB-22 Fix the clock, https://linear.app/acme/issue/LAB-22\nSomething else has started its card already.`,
  ],
  [
    "a comment, and the issue of an earlier one, with an issue that couldn't be marked as blocked",
    [{ ...TIMER, put: { issue: issueOf(7, TIMER.title), how: "added" } }, { ...CLOCK, put: { issue: issueOf(8, CLOCK.title), how: "before" } }],
    "Card 1 of 2, Fix the timer:\nhive added it as a comment to the open issue for its case: LAB-7 Fix the timer, https://linear.app/acme/issue/LAB-7\n\nCard 2 of 2, Fix the clock:\nThis run put the same case in an issue already: LAB-8 Fix the clock, https://linear.app/acme/issue/LAB-8\n\nhive couldn't mark LAB-1 as blocked by LAB-7, so mark it yourself: https://linear.app/acme/issue/LAB-1.",
    { why: "hive couldn't mark LAB-1 as blocked by LAB-7, so mark it yourself: https://linear.app/acme/issue/LAB-1. To sign in: gh auth login" },
  ],
  [
    "no issue, since the repo names no place, and since hive couldn't",
    [{ ...TIMER, put: { printed: true } }, { ...CLOCK, put: { why: "Linear can't be read.\nSet its key with: hive secret set LINEAR_API_KEY" } }],
    "Card 1 of 2 to make, with the label Flow/fast:\n\nFix the timer\n\nRun npm test to see it.\n\nCard 2 of 2 to make, with the label Flow/fast:\n\nFix the clock\n\nIt is off by one.\n\nhive couldn't put it in an issue. Linear can't be read.",
  ],
  ["an issue that has no label, in a place whose labels hive reads", [{ ...TIMER, put: { ...made(), labelled: false } as CardPut }], `${MADE}\nIt has no label.`],
  [
    "an issue with a label, in a place whose labels hive doesn't read",
    [{ ...TIMER, put: { ...made(), readsLabels: false } as CardPut }],
    `${MADE}\nhive reads no labels of such an issue, so its card starts at the factory's first step.`,
  ],
  ["an issue whose text has its label only in how to start its card", [{ ...TIMER, put: { ...made({ why: "It has no key." }), readsLabels: false } as CardPut }], `${MADE}\nhive couldn't start its card.`],
  ["one that hive hasn't seen to yet, after an earlier one that the step quotes, with another label", [TIMER], TO_MAKE, { own: `As before:${cardsShown([TIMER], "Flow/slow")}\n\nShould I wait or rerun it?` }],
  ["an issue, after the same card that the step quotes from before it was in one", [{ ...TIMER, put: made() }], MADE, { own: `As before:${cardsShown([TIMER], "Flow/fast")}\n\nShould I wait or rerun it?` }],
  ["an issue, after all that hive said of it before, which the step quotes", [{ ...TIMER, put: made() }], MADE, { own: `As before:${cardsShown([{ ...TIMER, put: made() }], "Flow/fast")}\n\nShould I wait or rerun it?` }],
  [
    "an issue, in a text that shows it some other way",
    [{ ...TIMER, put: made() }],
    MADE,
    { text: `${OWN}\n\nOne card, shown some other way: hive run LAB-21`, own: "Is it the timer?\n\n(The rest of this text is left out, since hive can't tell there what it added itself.)" },
  ],
];

test("get_card gives what became of the cards of a hand-off without the commands that hive adds there, in what a card asks and in why it is stuck", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  for (const [i, [, cards, , { why, own = OWN, text = `${own}${cardsShown(cards, "Flow/fast")}` } = {}]] of GIVEN_CARDS.entries()) {
    const handoff = { ...handedOff("pr", why === undefined ? text : `${text}\n\n${why}`, null), needsHuman: true, cards, blocking: why === undefined ? {} : { why }, waited: { closed: [] } };
    newCard(checkout, `Asks ${i}`, `Asks ${i}`, [handoff]);
    newCard(checkout, `Stuck ${i}`, `Stuck ${i}`, [{ ...handoff, answers: ["yes"] }]);
  }
  const givenOf = ([, , given, { own = OWN } = {}]: (typeof GIVEN_CARDS)[number]) => ({ asks: `${own}\n\n${given}`, stuck: `stopped before pr was done\n\n${own}\n\n${given}` });
  const read = readCards(); // Once for all the rows, since each reading is of every card here.
  for (const [i, row] of GIVEN_CARDS.entries()) {
    const { asks, stuck } = givenOf(row);
    assert.equal(cardOf(`asks-${i}`, read).asks, asks, row[0]);
    assert.equal(cardOf(`stuck-${i}`, read).stuck, stuck, row[0]);
  }
  const remote = await startRemote(t);
  const { asks, stuck } = givenOf(GIVEN_CARDS[0]!);
  assert.equal((await getCard(remote, { card: "asks-0" })).found.asks, asks, "as hive remote serves it");
  assert.equal((await getCard(remote, { card: "stuck-0" })).found.stuck, stuck, "as hive remote serves it");
});

test("a card's whole question, and all of why it is stuck, are given as they were read, also when its run changes meanwhile", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const folders = [newCard(checkout, "Asks", "Asks", [asked("Which?\n\nI recommend one.")]), newCard(checkout, "Failed", "Failed", [handedOff("plan", "It can't be done.\nSorry.", null)])];
  const read = readCards();
  for (const folder of folders) change(folder, { handoffs: [asked("Something else?\n\nI recommend two.")] });
  const [asks, failed] = [cardOf("asks", read), cardOf("failed", read)];
  assert.deepEqual([asks.line, asks.asks], ["plan asks: Which?", "Which?\n\nI recommend one."]);
  assert.deepEqual([failed.line, failed.stuck], ["plan failed: It can't be done.", "plan failed: It can't be done.\n\nIt can't be done.\nSorry."]);
});

const NO_TEXT = "get_card needs card as text: an issue such as LAB-123 or #12, or the name of a card's worktree.";
const NONE = "No card has that issue or worktree name.";

/** Each row is what get_card is given that is no card, and what it says. */
const NO_CARD: [given: unknown, says: string][] = [
  [{ card: "LAB-13" }, NONE],
  [{ card: "A-CARD" }, NONE], // Only of an issue do capitals not count.
  [{ card: "" }, NONE],
  [{ card: 12 }, NO_TEXT],
  [{ card: null }, NO_TEXT],
  [{}, NO_TEXT],
  [undefined, NO_TEXT],
  [["a-card"], "get_card takes only card, and was given some that are no JSON object."],
  [{ card: "a-card", space: "acme" }, "get_card takes only card, and was given space."],
];

test("get_card says so as its own failure when no card is what it is given", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  newCard(checkout, "A card");
  withNoFactory(checkout); // hive knows that its issue is another one, so it isn't named.
  const remote = await startRemote(t);
  for (const [given, text] of NO_CARD) assert.deepEqual(await getCard(remote, given), { isError: true, text, found: null }, JSON.stringify(given));
});

test("get_card lists the cards that have the same name or issue, those that need the human first", async (t) => {
  const [one, two] = [aRepo(t), aRepo(t)];
  inSpace(t, one.checkout, { name: "acme" });
  inSpace(t, two.checkout, { name: "beta" });
  const issue = (repo: string) => `#12 In ${repo}\n\nLink: https://github.com/acme/${repo}/issues/12`;
  newCard(one.checkout, "A card", "A card", [asked("Which?")]);
  newCard(two.checkout, "A card", "A card", [handedOff("plan", "No.", null)]);
  newCard(one.checkout, "#12 In one", issue("one"), [asked("Which?")]);
  newCard(two.checkout, "#12 In two", issue("two"), [handedOff("plan", "No.", null)]);
  const remote = await startRemote(t);
  const many = (first: string, second: string) => ({ isError: true, text: `2 cards have that issue or worktree name:\n- ${first} in the repo ${two.link} of the space beta\n- ${second} in the repo ${one.link} of the space acme`, found: null });
  assert.deepEqual(await getCard(remote, { card: "a-card" }), many("no issue, a-card,", "no issue, a-card,"));
  assert.deepEqual(await getCard(remote, { card: "#12" }), many("#12, 12-in-two,", "#12, 12-in-one,"));
});

test("get_card names what couldn't be read when it finds no card, and still gives one that is elsewhere", async (t) => {
  const shut = shutter(t);
  const [one, two] = [aRepo(t), aRepo(t)];
  inSpace(t, one.checkout, { name: "acme" });
  inSpace(t, two.checkout, { name: "beta" });
  const gone = path.join(homedir(), ".hive/spaces/gamma");
  symlinkSync("/Volumes/No such/gamma", gone);
  t.after(() => rmSync(gone));
  newCard(one.checkout, "A card");
  shut(newCard(one.checkout, "Shut"));
  rmSync(path.join(two.checkout, ".git/HEAD"));
  const remote = await startRemote(t);
  const { isError, text } = await getCard(remote, { card: "LAB-13" });
  assert.equal(isError, true);
  const [none, may, card, repo, space, ...more] = text.split("\n");
  assert.deepEqual([none, may, card], [NONE, "It may be in what hive can't read:", `- the card shut in the repo ${one.link} of the space acme: its worktree can't be opened`]);
  assert.ok(repo!.startsWith(`- the repo ${two.link} of the space beta: fatal: not a git repository`), repo);
  assert.deepEqual([space, more], ["- the space gamma: It leads to <path>, which isn't there", []]);
  assert.equal((await getCard(remote, { card: "a-card" })).found.name, "a-card");
});

/** Each row is why hive can't tell the issue of a card, what makes it so of a new one, and the start of how that stands. */
const NO_ISSUE: [why: string, make: (checkout: string, name: string) => void, stands: RegExp][] = [
  ["its run is gone", (checkout, name) => rmSync(fileOf(newCard(checkout, name))), /^The run that hive saved in <path> is gone/],
  ["its start was cut off", (checkout, name) => makeWorktree(checkout, name), /it has no run/],
];
for (const [why, make, stands] of NO_ISSUE) {
  test(`get_card names a card whose issue hive can't tell, since ${why}, when it finds none of that issue, and gives it by its name`, async (t) => {
    const { checkout, link } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    newCard(checkout, "By hand"); // Its run says that it has no issue.
    make(checkout, "LAB-12 Export orders");
    const remote = await startRemote(t);
    const { found } = await getCard(remote, { card: "lab-12-export-orders" });
    assert.match(found.line, stands);
    assert.match(found.stands, STANDS);
    assert.deepEqual([found.issue, found.step, found.stuck], [null, null, found.line]);
    const text = `${NONE}\nIt may be in what hive can't read:\n- the card lab-12-export-orders in the repo ${link} of the space acme: ${found.line}`;
    assert.deepEqual(await getCard(remote, { card: "LAB-12" }), { isError: true, text, found: null });
  });
}

test("get_card hides a token and a path in what a card asks, in why it is stuck and in what the watch said of it, cuts each once, and names no command of hive's", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const remote = await startRemote(t);
  const long = "x".repeat(5000);
  const said = `Not in ${checkout}/src.\nIt is ${remote.token} ${long}`;
  newCard(checkout, "Asks", "Asks", [asked(said)]);
  newCard(checkout, "Failed", "Failed", [handedOff("plan", said, null)]);
  const crashed = newCard(checkout, "Crashed", "Crashed", [handedOff("plan", "The plan.", "build")]);
  logs(crashed, "build", "crashed", { why: "Command failed: ps -o stat= -p 4711\nIf that account is signed out, sign in to it with:\n  claude auth login" });

  const given = `Not in <path>.\nIt is <token> ${long}`;
  const cut = (whole: string) => `${whole.slice(0, 4000)} … (cut, ${whole.length.toLocaleString("en-US")} characters in all)`;
  assert.equal((await getCard(remote, { card: "asks" })).found.asks, cut(given));
  assert.equal((await getCard(remote, { card: "failed" })).found.stuck, cut(`plan failed: Not in <path>.\n\n${given}`));
  const { found } = await getCard(remote, { card: "crashed" });
  assert.deepEqual([found.step, found.line, found.stuck], ["build", "build stopped: a command failed", "build stopped: a command failed"]);

  /** Each row is what the watch said of a card, and what is given of that. */
  const SAID = [
    [`Not in ${checkout}/src by ${remote.token} ${long}`, cut(`Not in <path> by <token> ${long}`)],
    ["Command failed: gh pr view card/a\nSign in with: gh auth login", "a command failed"],
    [`its pull request still has a failed check, ${PULL}. pr said: Command failed: npm test`, `its pull request still has a failed check, ${PULL}. pr said: Command failed: npm test`],
  ] as const;
  for (const [i, [text, says]] of SAID.entries()) {
    saveSeen(newCard(checkout, `Seen ${i}`, `Seen ${i}`, [handedOff("pr", "Command failed: npm test\nSorry.", END)]), { ...OPEN, text });
    assert.equal((await getCard(remote, { card: `seen-${i}` })).found.pull?.says, says);
  }
});
