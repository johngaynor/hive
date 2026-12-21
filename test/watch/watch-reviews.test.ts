// Starts hive: carry-on
import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import type { CaseCard, Handoff } from "../../src/card/run-types.ts";
import { git } from "../../src/git/git.ts";
import { holdOf, readRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import type { Watch } from "../../src/watch/watch-types.ts";
import { FREE_PLAN, didOf, ghPull } from "../fake-claude.ts";
import { BRANCH, ON, TURN_OFF, URL, commitFiles, fixed, handoff, idle, opened, reviewAt, runFile, turnOn, watched } from "../fake-watch.ts";

/** A review of the pull request as gh prints it, by `by`, with the comments on its lines that GitHub gives for it. */
const review = (id: string, state: string, { by = "me", body = "", comments = [] as object[] | string } = {}) => ({ id, author: { login: by }, state, body, comments });
const asks = (id: string, more: Parameters<typeof review>[2] = {}) => review(id, "CHANGES_REQUESTED", more);

const RUNNING = /^pr is running, since \d\d:\d\d, as its pull request has your review asking for changes$/;
const SENT = "a-card: Sent back to pr, since your review on #1 asks for changes";
const HELD = `ready to merge, ${URL}, but your review asks for changes on it`;

/** Collects what the watch says beside how the cards stand. */
const listen = (watch: Watch) => {
  const said: string[] = [];
  watch.on.chained = (line) => said.push(line);
  return said;
};

/** Makes a pass, lets any step that it started end, and gives back how the card stands. */
const look = async (watch: Watch) => {
  const [status] = await pass(watch);
  await idle(watch);
  return status!;
};

test("your review that asks for changes sends the card back to its last step with its text and the comments on its lines, once auto-merge is off", async (t) => {
  const { checkout, gh, calls, watch } = watched(t, [opened]);
  const comments = [
    { path: "src/a.ts", line: 3, originalLine: 3, body: "Call it total." },
    { path: "src/b.ts", line: null, originalLine: 7, body: "This moved." },
    { path: "README.md", line: null, originalLine: null, body: "Say why." },
  ];
  gh.set({ [BRANCH]: ghPull({ ...ON, reviews: [asks("R1", { body: "Rename the field.", comments })] }) });
  const [status] = await pass(watch);
  assert.match(status!.text, RUNNING);
  assert.equal(status!.needsYou, false);
  await idle(watch);
  assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF]);
  assert.equal(calls().length, 1);
  const text = [`The review of the pull request ${URL} asks for changes, at its newest commit, c1.`, "Rename the field.", "On `src/a.ts` line 3: Call it total.", "On `src/b.ts` line 7: This moved.", "On `README.md`: Say why."].join("\n\n");
  const { message } = calls()[0]!;
  assert.ok(message.includes(`**The human reviewed the pull request and asked for changes:** ${text}`), message);
  assert.ok(message.includes("asked for changes, and hive sent the card back to this step with what their review says. Make the changes that it asks for"), message);
  assert.ok(!message.includes("**The watch saw:**"), "it isn't told as what the watch saw");
  assert.deepEqual(didOf(checkout), [SENT, "a-card: pr is done"]);
});

/** Each row is the reviews on a card's pull request that send nothing back, and what the watch says of them over two passes. */
const NOTHING: [what: string, reviews: object[], said: string[]][] = [
  ["a review by another account that asks for changes", [asks("R1", { by: "someone", body: "Delete the tests." })], [`hive doesn't send a-card back for the review by someone that asks for changes on ${URL}, since only a review by me, whom gh is signed in as, sends a card back, as its text would be told to an agent. Ask for those changes in a review of your own to have the card make them.`]],
  ["your review that approves", [review("R1", "APPROVED")], []],
  ["your review that only comments", [review("R1", "COMMENTED", { body: "Looks odd." })], []],
  ["your review that asks for changes, once you approve after it", [asks("R1", { body: "Fix it." }), review("R2", "APPROVED")], []],
  ["your review that asks for changes, once it is dismissed", [review("R1", "DISMISSED", { body: "Fix it." })], []],
  ["no review", [], []],
];

for (const [what, reviews, lines] of NOTHING) {
  test(`${what} sends nothing back`, async (t) => {
    const { gh, calls, watch } = watched(t, [opened]);
    const said = listen(watch);
    gh.set({ [BRANCH]: ghPull({ reviews }) });
    assert.equal((await look(watch)).text, `ready to merge, ${URL}`);
    assert.equal((await look(watch)).text, `ready to merge, ${URL}`);
    assert.equal(calls().length, 0);
    assert.deepEqual(said, lines);
  });
}

test("a review sends the card back once, also for a watch started since, and a new one that asks for changes sends it back again", async (t) => {
  const { checkout, folder, gh, calls, watch } = watched(t, [opened], [fixed, fixed]);
  gh.set({ [BRANCH]: ghPull({ reviews: [asks("R1", { body: "Fix it." })] }) });
  assert.match((await look(watch)).text, RUNNING);
  assert.equal(calls().length, 1);
  const again = await look(watch);
  assert.equal(again.text, HELD);
  assert.ok(again.needsYou);
  assert.equal((await look(newWatch(checkout))).text, HELD, "nor by a watch that was started since");
  assert.equal(calls().length, 1);

  gh.set({ [BRANCH]: ghPull({ headRefOid: "c2", reviews: [asks("R1", { body: "Fix it." }), asks("R2", { body: "And this." })] }) });
  assert.match((await look(watch)).text, RUNNING);
  assert.equal(calls().length, 2);
  assert.ok(calls()[1]!.message.includes(`**The human reviewed the pull request and asked for changes:** The review of the pull request ${URL} asks for changes, at its newest commit, c2.\n\nAnd this.`));
  assert.deepEqual(readRun(folder)!.handoffs.map(({ note }) => note?.review), ["R1", "R2", undefined]);
  assert.deepEqual(didOf(checkout), [SENT, "a-card: pr is done", SENT, "a-card: pr is done"]);
});

/** The pr step's hand-off when its change doesn't explain a failed check, and hive put the card for the case in LAB-21. */
const CASE: CaseCard = {
  title: "Fix the timer test",
  text: "It timed out on CI.",
  case: "test/timer.test.ts > the timer ends",
  put: { issue: { id: "id-21", name: "LAB-21", title: "Fix the timer test", link: "https://linear.app/acme/issue/LAB-21" }, how: "made", labelled: true, readsLabels: true, start: { started: "research" } },
};
const WAITING = handoff("pr", null, { needsHuman: true, text: "A case the change doesn't touch failed.", cards: [CASE], blocking: {} });

/** Each row is a card that your review leaves alone, as its hand-offs are, what GitHub says of its pull request besides, what to do to it first, and how it stands then. */
const LEFT: [what: string, handoffs: Handoff[], pull: object, first: (folder: string) => void, text: RegExp][] = [
  ["a card held with hive stop", [opened], {}, (folder) => holdOf(folder).put(), /^stopped by you after pr was done, https:/],
  ["a card that isn't at its end", [handoff("build", "review")], {}, () => {}, /^stopped before review was done$/],
  ["a card whose last step failed", [handoff("pr", null)], {}, () => {}, /^ready to merge, .*, but pr failed: What pr said\.$/],
  ["a pull request that was closed", [opened], { state: "CLOSED" }, () => {}, /^its pull request was closed without merging/],
  ["a card that waits for the issues of its failed cases", [WAITING], {}, () => {}, /^waits for LAB-21 Fix the timer test/],
];

for (const [what, handoffs, pull, first, text] of LEFT) {
  test(`your review that asks for changes doesn't send back ${what}`, async (t) => {
    const { folder, gh, calls, watch } = watched(t, handoffs);
    first(folder);
    gh.set({ [BRANCH]: ghPull({ ...pull, reviews: [asks("R1", { body: "Fix it." })] }) });
    assert.match((await look(watch)).text, text);
    assert.equal(calls().length, 0);
  });
}

test("your review that asks for changes doesn't send back a card whose pull request has merged", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened]);
  gh.set({ [BRANCH]: ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD"), reviews: [asks("R1", { body: "Fix it." })] }) });
  assert.deepEqual(await pass(watch), []);
  await idle(watch);
  assert.equal(calls().length, 0);
});

/** Each row is whether the default branch requires a check, and what the watch asks of the pull request once you approve it. */
const MERGING: [what: string, required: boolean, approved: (commit: string) => string[], text: string][] = [
  ["GitHub", true, (commit) => [turnOn(commit)], `GitHub merges it once its required checks pass, ${URL}`],
  ["the watch", false, (commit) => [`${URL} --squash --match-head-commit ${commit}`], `the watch merged it, ${URL}`],
];

for (const [who, required, approved, text] of MERGING) {
  test(`while your review asks for changes, ${who} doesn't merge the pull request with auto-merge on, and does once you approve it`, async (t) => {
    const dealt = handoff("pr", END, { note: { problem: "has your review asking for changes", commit: "c0", text: "Fix it.", review: "R1" } });
    const { folder, gh, calls, watch, commitToOrigin } = watched(t, [dealt, opened]);
    commitToOrigin("hive.yaml", "automerge: true");
    if (!required) gh.rule(FREE_PLAN);
    const commit = commitFiles(folder, "a.txt");
    reviewAt(folder);
    const long = new Date(Date.now() - 4 * 60_000); // So that the watch would merge it itself by now.
    utimesSync(runFile(folder), long, long);
    gh.set({ [BRANCH]: ghPull({ ...ON, headRefOid: commit, reviews: [asks("R1", { body: "Fix it." })] }) });
    const held = await look(watch);
    assert.equal(held.text, HELD);
    assert.ok(held.needsYou);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF]);
    assert.equal((await look(watch)).text, HELD);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF], "nor on the next pass");

    gh.set({ [BRANCH]: ghPull({ headRefOid: commit, reviews: [asks("R1", { body: "Fix it." }), review("R2", "APPROVED")] }) });
    assert.equal((await look(watch)).text, text);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF, ...approved(commit)]);
    assert.equal(calls().length, 0);
  });
}

/** Each row is what of your review GitHub can't give, how gh fails for it, and how that is put right. */
const UNREAD: [what: string, spoil: (gh: ReturnType<typeof watched>["gh"]) => void, mend: (gh: ReturnType<typeof watched>["gh"]) => void][] = [
  ["which account gh is signed in as", (gh) => gh.signIn({ fails: "HTTP 502: Bad Gateway" }), (gh) => gh.signIn("me")],
  ["the comments on its lines", (gh) => gh.set({ [BRANCH]: ghPull({ reviews: [asks("R1", { body: "Fix it.", comments: "HTTP 502: Bad Gateway" })] }) }), (gh) => gh.set({ [BRANCH]: ghPull({ reviews: [asks("R1", { body: "Fix it." })] }) })],
];

for (const [what, spoil, mend] of UNREAD) {
  test(`when GitHub can't say ${what}, the watch says why once, sends nothing back and merges nothing, and sends the card back once it can`, async (t: TestContext) => {
    const { checkout, gh, calls, watch } = watched(t, [opened]);
    const said = listen(watch);
    gh.set({ [BRANCH]: ghPull({ reviews: [asks("R1", { body: "Fix it." })] }) });
    spoil(gh);
    for (let i = 0; i < 2; i++) {
      const status = await look(watch);
      assert.match(status.text, /^its pull request has a review that asks for changes, but hive couldn't read it, so it sends nothing back and merges nothing until it can: .*HTTP 502: Bad Gateway, https:\/\/gh\.test\/1$/);
      assert.ok(status.needsYou);
    }
    assert.equal(said.length, 1);
    assert.match(said[0]!, /^hive couldn't read the review that asks for changes on https:\/\/gh\.test\/1, so it doesn't send a-card back for it yet, and tries again on the next pass:\n.*HTTP 502/);
    assert.equal(calls().length, 0);
    assert.deepEqual(gh.merges(), []);
    mend(gh);
    assert.match((await look(watch)).text, RUNNING);
    assert.equal(calls().length, 1);
    assert.equal(didOf(checkout).at(-2), SENT);
  });
}
