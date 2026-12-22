// Starts hive: carry-on
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { git } from "../../src/git/git.ts";
import { makeThrowaway, throwawayOf } from "../../src/git/worktree.ts";
import { holdOf, readRun } from "../../src/card/run-file.ts";
import { pass } from "../../src/watch/watch.ts";
import { ghPull } from "../fake-claude.ts";
import { BRANCH, CONFLICT, FAILED, LISTED, MERGES_ITSELF, ON, TURN_OFF, URL, commitFiles, detach, idle, opened, reviewAt, runFile, turnOn, watched } from "../fake-watch.ts";

test("auto-merge is turned off for a card that the human stopped, and on again once the stop is lifted", async (t) => {
  const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  const commit = commitFiles(folder, "a.txt");
  reviewAt(folder);
  const stands = async () => (await pass(watch)).map(({ text, needsYou }) => [text, needsYou]);
  const asked = () => gh.merges().map(({ asked }) => asked);
  const held = `stopped by you after pr was done, ${URL}`;
  holdOf(folder).put();

  gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...ON, refuses: "HTTP 502" }) });
  assert.deepEqual(await stands(), [[`stopped by you after pr was done, but GitHub may still merge it, since auto-merge couldn't be turned off: HTTP 502, ${URL}`, true]]);
  gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...ON }) });
  assert.deepEqual([await stands(), await stands()], [[[held, true]], [[held, true]]]);
  assert.deepEqual(asked(), [TURN_OFF, TURN_OFF], "not again once it is off, and not on");

  holdOf(folder).lift();
  assert.deepEqual(await stands(), [[MERGES_ITSELF, false]]);
  assert.deepEqual(asked().slice(2), [turnOn(commit)]);
});

/** Each row is what keeps auto-merge from being turned off for a card whose run something other than hive changed, and what the watch says of it. */
const STAYS_ON: [what: string, spoil: (folder: string) => object, why: string][] = [
  ["GitHub refuses", () => ({ refuses: "HTTP 502" }), "auto-merge couldn't be turned off: HTTP 502"],
  ["its worktree is on no branch", (folder) => (detach(folder), {}), "its worktree is on no branch, and needs to go back to card/a-card"],
];

for (const [what, spoil, why] of STAYS_ON) {
  test(`the watch says that GitHub may still merge a card whose run was changed when ${what}`, async (t) => {
    const { folder, gh, watch } = watched(t, [opened]);
    writeFileSync(runFile(folder), "{}");
    gh.set({ [BRANCH]: ghPull({ ...ON, ...spoil(folder) }) });
    const [status] = await pass(watch);
    assert.match(status!.text, /was changed by something other than hive/);
    assert.ok(status!.text.endsWith(` GitHub may still merge its pull request, since ${why}.`), status!.text);
  });
}

/** What the watch can't go on with a card for: how that comes about, where `theirs` is the git folder of another repo, and what it says. */
type Spoilt = [what: string, spoil: (folder: string, theirs: string) => void, says: RegExp];
const DOT_GIT: Spoilt = [".git was replaced", (folder, theirs) => writeFileSync(path.join(folder, ".git"), `gitdir: ${theirs}\n`), /^hive runs no git in the worktree .*\/a-card, since its \.git leads to ".*\/other\/\.git", .*"\.$/];
const CHANGED: Spoilt = ["run was changed", (folder) => writeFileSync(runFile(folder), "{}"), /^The run in .*hive-run\.json was changed by something other than hive.*\.$/];
const commondir = (theirs: (other: string) => string) => (folder: string, other: string) => writeFileSync(path.join(git(folder, "rev-parse", "--absolute-git-dir"), "commondir"), `${theirs(other)}\n`);

const onAnother = (folder: string) => (git(folder, "checkout", "--quiet", "-b", "other"), {});
const offAny = (folder: string) => (detach(folder), {});
const NO_BRANCH = "its worktree is on no branch, and needs to go back to card/a-card";

/** Each row is that, how the card stands besides, whether the watch asks GitHub to turn auto-merge off, and why GitHub may still merge it, or null when it doesn't. */
const SEEN_TO: [spoilt: Spoilt, besides: string, stands: (folder: string) => object, asks: boolean, why: string | null][] = [
  [["note can't be read", (folder) => writeFileSync(path.join(homedir(), ".hive/git-places", `${createHash("sha256").update(folder).digest("hex")}.json`), "{"), /^hive runs no git in .*\/a-card, since its note of .* can't be read: .*\.$/], "", () => ({}), true, null],
  [["commondir was replaced", commondir((other) => other), /^hive runs no git in the worktree .*\/a-card, since the commondir of its git folder leads to ".*\/other\/\.git", .*"\.$/], "", () => ({}), true, null],
  [["commondir names a folder whose parent folder is gone", commondir(() => "/gone/too"), /^hive runs no git in the worktree .*\/a-card, since the commondir of its git folder leads to "\/gone\/too", .*"\.$/], "", () => ({}), true, null],
  [["commondir names a folder whose parent folder is gone", commondir(() => "/gone/too"), /^hive runs no git in the worktree .*\/a-card, since the commondir of its git folder leads to "\/gone\/too", .*"\.$/], ", with its worktree on no branch", offAny, false, NO_BRANCH],
  [DOT_GIT, "", () => ({}), true, null],
  [DOT_GIT, ", and its run changed", (folder) => (writeFileSync(runFile(folder), "{}"), {}), true, null],
  [DOT_GIT, ", when GitHub refuses", () => ({ refuses: "HTTP 502" }), true, "auto-merge couldn't be turned off: HTTP 502"],
  [DOT_GIT, ", with its worktree on no branch", offAny, false, NO_BRANCH],
  [DOT_GIT, ", with its worktree on another branch", onAnother, true, null],
  [DOT_GIT, ", with its worktree on another branch, when GitHub refuses", (folder) => ({ ...onAnother(folder), refuses: "HTTP 502" }), true, "auto-merge couldn't be turned off: HTTP 502"],
  [CHANGED, ", with its worktree on another branch", onAnother, true, null],
];

for (const [[spoilt, spoil, says], besides, stands, asks, why] of SEEN_TO) {
  test(`the watch sees to the auto-merge of a card whose ${spoilt}${besides}`, async (t) => {
    const { checkout, folder, gh, watch } = watched(t, [opened]);
    gh.set({ [BRANCH]: ghPull({ ...ON, ...stands(folder) }) });
    spoil(folder, path.join(path.dirname(checkout), "other", ".git"));
    const [status] = await pass(watch);
    const [said, mayMerge] = status!.text.split(" GitHub may still merge its pull request, since ");
    assert.match(said!, says);
    assert.equal(mayMerge, why === null ? undefined : `${why}.`);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), asks ? [TURN_OFF] : []);
    assert.equal(status!.needsYou, true);
  });
}

test("the watch says nothing of a pull request for a routine's checkout whose .git was replaced, which has none", async (t) => {
  const { checkout, watch } = watched(t, [opened]);
  const folder = throwawayOf(checkout, "a-routine");
  makeThrowaway(checkout, folder, "HEAD");
  const [, spoil] = DOT_GIT;
  spoil(folder, path.join(path.dirname(checkout), "other", ".git"));
  const status = (await pass(watch)).find(({ card }) => card === "a-routine");
  assert.match(status!.text, /^hive runs no git in the worktree .*\/a-routine, since its \.git leads to /);
  assert.doesNotMatch(status!.text, /GitHub may still merge/);
});

/** Each row is what a card with auto-merge on is sent back for, and a file that its fix changes. */
const FIXES: [what: string, problem: object, file: string, merges: boolean][] = [
  ["a conflict", CONFLICT, "b.txt", true],
  ["a conflict", CONFLICT, "hive.yaml", false],
  ["a failed check", FAILED, "b.txt", true],
  ["a failed check", FAILED, ".github/workflows/tests.yml", false],
];

for (const [what, problem, file, merges] of FIXES) {
  test(`auto-merge is off while a card is sent back for ${what}, and ${merges ? "on again" : "stays off"} after a fix in ${file}`, async (t) => {
    const { folder, gh, calls, watch, commitToOrigin } = watched(t, [opened]);
    commitToOrigin("hive.yaml", LISTED);
    gh.set({ [BRANCH]: ghPull({ headRefOid: commitFiles(folder, "a.txt"), ...ON, ...problem }) });
    reviewAt(folder);
    await pass(watch);
    await idle(watch);
    assert.equal(calls().length, 1);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF]);
    assert.ok(gh.merges()[0]!.at <= calls()[0]!.at, "before the session starts");

    const commit = commitFiles(folder, file);
    reviewAt(folder);
    gh.set({ [BRANCH]: ghPull({ headRefOid: commit }) });
    const [status] = await pass(watch);
    assert.equal(status!.text, merges ? MERGES_ITSELF : `ready to merge, ${URL}, but it changes ${file}, so it waits for you to merge it`);
    assert.deepEqual(gh.merges().slice(1).map(({ asked }) => asked), merges ? [turnOn(commit)] : []);
  });
}

test("a card isn't sent back while auto-merge can't be turned off", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened]);
  gh.set({ [BRANCH]: ghPull({ ...FAILED, ...ON, refuses: "HTTP 502" }) });
  const [status] = await pass(watch);
  await idle(watch);
  assert.deepEqual([status!.text, status!.needsYou], [`its pull request has a failed check, ${URL}, and the card isn't sent back, since auto-merge couldn't be turned off: HTTP 502`, true]);
  assert.equal(calls().length, 0);
  assert.equal(readRun(folder)!.handoffs.at(-1)!.note, undefined);
});
