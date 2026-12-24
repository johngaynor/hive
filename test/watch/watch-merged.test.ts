// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import type { Closing } from "../../src/card/run-types.ts";
import { readDid } from "../../src/card/log.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { holdOf, lockRun, readRun, recordOf, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { ownDesignFolder } from "../../src/repo/design.ts";
import { besidesStatuses, clonedRepo, closing, closingLinear, didOf, fakeGh, fakeLinear, ghPull, linearWith, newRun } from "../fake-claude.ts";
import { BRANCH, CLOSES_PARENT, ENDS_PARENT, LAB, commitOn, fromIssue, opened, watched } from "../fake-watch.ts";

test("a merged card whose run was saved before hive kept when it began is cleared away", async (t) => {
  const { folder, gh, watch } = watched(t, [opened]);
  saveRun({ ...readRun(folder)!, started: undefined });
  gh.set({ [BRANCH]: ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }) });
  assert.deepEqual(await pass(watch), []);
});

test("a card that merged is cleared away, with its branch and the runs of its tests that an older hive kept", async (t) => {
  const { checkout, folder, gh, watch } = watched(t, [opened]);
  const kept = fileOf(folder, "hive-test-results/review-2026-12-19T10-15-03");
  mkdirSync(kept, { recursive: true });
  writeFileSync(path.join(kept, "trace.zip"), "trace");
  const record = recordOf(folder);
  assert.ok(record.isThere());
  const merged: string[] = [];
  watch.on.merged = (card) => merged.push(card);
  gh.set({ [BRANCH]: ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }) });
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual(merged, ["a-card"]);
  assert.deepEqual(didOf(checkout), ["a-card: Merged, #1. Its worktree and branch are gone."]);
  assert.equal(readDid(checkout)[0]!.pull, "#1");
  assert.equal(existsSync(folder), false);
  assert.equal(record.isThere(), false, "hive's record of its run goes too");
  assert.equal(existsSync(kept), false, "the runs that an older hive kept go with the worktree");
  assert.equal(git(checkout, "branch", "--list", BRANCH), "");
  assert.ok(existsSync(checkout));
});

const ISSUE = { number: 12, title: "A card", parent: { number: 10, title: "Export orders" } };

/** Saves a file of LAB-12's own design, as a chat does with hive design card, and gives back its folder. */
function saveOwnDesign(checkout: string): string {
  const own = ownDesignFolder(checkout, "LAB-12");
  mkdirSync(path.join(own, "project"), { recursive: true });
  writeFileSync(path.join(own, "project/A.dc.html"), "<html>A</html>");
  return own;
}

for (const held of [false, true]) {
  test(`the issue of a card that merged${held ? " while the human had it stopped" : ""} is closed, and no other`, async (t) => {
    const { checkout, folder, watch, told } = fromIssue(t, "MERGED");
    const { changes } = linearWith(t, [ISSUE, { ...ISSUE.parent, subIssues: [ISSUE, { number: 11, title: "Other card" }] }]);
    if (held) holdOf(folder).put();
    const own = saveOwnDesign(checkout);
    assert.deepEqual(await pass(watch), []);
    assert.deepEqual(didOf(checkout), ["LAB-12: Merged, #1. Its worktree and branch are gone."], "the card goes by its issue's name");
    assert.deepEqual(changes(), [{ issue: "id-12", state: "done" }]);
    assert.deepEqual(told, [{ ...LAB, closed: "now" }]);
    assert.equal(existsSync(folder), false);
    assert.equal(existsSync(own), false, "the files that a chat saved for the issue go with its worktree");
  });
}

test("the issue of a card whose pull request was closed without merging is left alone", async (t) => {
  const { watch, told } = fromIssue(t, "CLOSED");
  const { requests } = closingLinear(t, ISSUE);
  assert.match((await pass(watch))[0]!.text, /closed without merging/);
  assert.deepEqual([besidesStatuses(requests), told], [[], []]);
});

/** What Linear answers as it closes ISSUE, but with `answer` to the queries that `query` finds. */
const closingBut = (query: RegExp, answer: object) => (asked: string) => (query.test(asked) ? answer : closing(ISSUE)(asked));

/** Each row is why a card's issue can't be closed: how that comes about, and the reason given. */
const LEFT_OPEN: [what: string, spoil: (t: TestContext) => void, reason: RegExp][] = [
  ["there is no key", (t) => fakeLinear(t, {}, 200, null), /^LINEAR_API_KEY isn't set/],
  ["the key may not write", (t) => fakeLinear(t, closingBut(/^mutation/, { errors: [{ message: "Invalid scope" }] })), /^Linear couldn't close LAB-12: Invalid scope\n.*may write/],
  ["Linear doesn't do it", (t) => fakeLinear(t, closingBut(/^mutation/, { data: { issueUpdate: { success: false } } })), /^Linear couldn't close LAB-12: /],
  ["its team has no status for done", (t) => fakeLinear(t, closingBut(/team\(/, { data: { team: { states: { nodes: [] } } } })), /^Linear couldn't close LAB-12: its team has no status/],
  ["there is no network", (t) => (fakeLinear(t, {}), t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("fetch failed")))), /^Couldn't reach Linear/],
];

for (const [what, spoil, reason] of LEFT_OPEN) {
  test(`when ${what}, a merged card is cleared away all the same, and the watch says once why its issue is still open`, async (t) => {
    const { checkout, folder, watch, told } = fromIssue(t, "MERGED");
    spoil(t);
    assert.deepEqual([await pass(watch), await pass(watch)], [[], []]);
    assert.equal(existsSync(folder), false);
    assert.equal(git(checkout, "branch", "--list", BRANCH), "");
    assert.deepEqual(told.map((closing) => closing && { ...closing, why: "" }), [{ ...LAB, closed: null, why: "" }]);
    assert.match(told[0]!.why!, reason);
    assert.deepEqual(didOf(checkout), ["LAB-12: Couldn't be closed, so nothing that it blocks was started", "LAB-12: Merged, #1. Its worktree and branch are gone."]);
  });
}

/** Each row is an issue whose card's worktree is kept: the queries that fail, how the card stands, what is said of the issue once the card goes, and what is said of its parent, whose last open sub-issue it was. */
const WHILE_KEPT: [what: string, fails: RegExp | undefined, text: RegExp, last: Closing | null, parent: RegExp | null][] = [
  ["closed", undefined, /aren't committed\. LAB-12 is closed$/, { ...LAB, closed: "now" }, new RegExp(`^${CLOSES_PARENT}$`)],
  ["closed, and its parent can't be", ENDS_PARENT, /aren't committed\. LAB-12 is closed$/, { ...LAB, closed: "now" }, /^hive couldn't read or close LAB-10, /],
  ["not closed", /./, /aren't committed\. hive couldn't close LAB-12, so close it yourself: \S+LAB-12\nLinear couldn't give LAB-12: It is down\./, null, null],
];

for (const [what, fails, text, last, parent] of WHILE_KEPT) {
  test(`the issue of a merged card whose worktree is kept is seen to only once when it is ${what}`, async (t) => {
    const { checkout, folder, watch, told } = fromIssue(t, "MERGED");
    const { requests } = linearWith(t, [ISSUE, { ...ISSUE.parent, subIssues: [ISSUE] }], fails);
    const lines: string[] = [];
    const next = newWatch(checkout);
    next.on.parent = watch.on.parent = (line) => lines.push(line);
    const notes = path.join(folder, "notes.txt");
    writeFileSync(notes, "Mine");
    const own = saveOwnDesign(checkout);
    assert.match((await pass(watch))[0]!.text, text);
    const asked = requests.length;
    assert.match((await pass(next))[0]!.text, text, "a watch that was started since knows too");
    assert.ok(existsSync(own), "the files that a chat saved for the issue stay while its worktree does");
    rmSync(notes);
    assert.deepEqual(await pass(watch), []);
    assert.equal(existsSync(own), false, "and go with it");
    assert.equal(requests.length, asked);
    assert.deepEqual(told, [last]);
    assert.equal(lines.length, parent === null ? 0 : 1, lines.join("\n"));
    if (parent !== null) assert.match(lines[0]!, parent);
    assert.equal(didOf(checkout).filter((line) => line.startsWith("LAB-10: ")).length, lines.length);
  });
}

/** Each row is how the card's branch stands on origin by the time the watch sees the merge. */
const ON_ORIGIN: [what: string, meanwhile: (checkout: string) => void][] = [
  ["is still there", () => {}],
  ["went with the merge", (checkout) => git(checkout, "push", "--quiet", "origin", "--delete", BRANCH)],
];

for (const [what, meanwhile] of ON_ORIGIN) {
  test(`no trace of a merged card's branch is left when the one on origin ${what}`, async (t) => {
    const { checkout, folder, gh, watch } = watched(t, [opened]);
    git(folder, "push", "--quiet", "origin", BRANCH);
    const tracking = git(checkout, "rev-parse", `refs/remotes/origin/${BRANCH}`);
    meanwhile(checkout);
    git(checkout, "update-ref", `refs/remotes/origin/${BRANCH}`, tracking); // GitHub deletes its branch without telling this repo.
    gh.set({ [BRANCH]: ghPull({ state: "MERGED", headRefOid: tracking }) });
    assert.deepEqual(await pass(watch), []);
    assert.equal(git(checkout, "ls-remote", "origin", BRANCH), "");
    assert.equal(git(checkout, "branch", "--all", "--list", `*${BRANCH}`), "");
  });
}

test("a branch that hive didn't make stays on origin", async (t) => {
  const { checkout, folder, gh, watch } = watched(t, [opened]);
  git(folder, "switch", "--quiet", "--create", "develop");
  git(folder, "push", "--quiet", "origin", "develop");
  gh.set({ develop: ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }) });
  assert.deepEqual(await pass(watch), []);
  assert.equal(existsSync(folder), false);
  assert.notEqual(git(checkout, "ls-remote", "origin", "develop"), "");
});

test("a merged card whose pull request went on from GitHub is cleared away too", async (t) => {
  const { origin, checkout, commitToOrigin } = clonedRepo(t);
  const { folder, branch } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), handoffs: [opened] });
  fakeGh(t).set({ [branch]: ghPull({ state: "MERGED", headRefOid: commitToOrigin() }) });
  assert.deepEqual(await pass(newWatch(checkout)), []);
  assert.ok(!existsSync(folder) && existsSync(origin));
});

/** Each row is work that clearing the card away would lose: how it got there, and the reason given. */
const KEPT: [spoil: (folder: string) => void, reason: RegExp][] = [
  [(folder) => writeFileSync(path.join(folder, "notes.txt"), "Mine"), /changes that aren't committed/],
  [(folder) => git(folder, "update-ref", "HEAD", commitOn(folder)), /commits that aren't in the pull request/],
  [(folder) => git(folder, "push", "--quiet", "origin", `${commitOn(folder)}:refs/heads/${BRANCH}`), /its branch on GitHub has changed since the merge/],
];

for (const [spoil, reason] of KEPT) {
  test(`a merged card is kept when it has ${reason.source}`, async (t) => {
    const { checkout, folder, gh, watch } = watched(t, [opened]);
    const headRefOid = git(folder, "rev-parse", "HEAD");
    spoil(folder);
    gh.set({ [BRANCH]: ghPull({ state: "MERGED", headRefOid }) });
    const [status] = await pass(watch);
    assert.match(status!.text, reason);
    assert.ok(status!.needsYou && existsSync(folder));
    assert.notEqual(git(checkout, "branch", "--list", BRANCH), "");
    assert.notEqual(lockRun(folder), null, "the card isn't left locked");
    assert.deepEqual(didOf(checkout), [], "its worktree isn't gone");
  });
}
