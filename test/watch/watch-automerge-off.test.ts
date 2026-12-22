// Starts hive: carry-on
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { git } from "../../src/git/git.ts";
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

/** Each row is why hive runs no git in a card's worktree, and how that comes about. `theirs` is the git folder of another repo. */
const REFUSED: [why: string, spoil: (folder: string, theirs: string) => void][] = [
  ["note can't be read", (folder) => writeFileSync(path.join(homedir(), ".hive/git-places", `${createHash("sha256").update(folder).digest("hex")}.json`), "{")],
  [".git was replaced", (folder, theirs) => writeFileSync(path.join(folder, ".git"), `gitdir: ${theirs}\n`)],
  ["commondir was replaced", (folder, theirs) => writeFileSync(path.join(git(folder, "rev-parse", "--absolute-git-dir"), "commondir"), `${theirs}\n`)],
];
/** Each row is how the card stands besides, whether the watch asks GitHub to turn auto-merge off, and why GitHub may still merge it, or null when it doesn't. */
const BESIDES: [what: string, spoil: (folder: string) => object, asks: boolean, why: string | null][] = [
  ["", () => ({}), true, null],
  [" and whose run was changed", (folder) => (writeFileSync(runFile(folder), "{}"), {}), true, null],
  [" when GitHub refuses", () => ({ refuses: "HTTP 502" }), true, "auto-merge couldn't be turned off: HTTP 502"],
  [" when its worktree is on no branch", (folder) => (detach(folder), {}), false, "its worktree is on no branch, and needs to go back to card/a-card"],
];

for (const [refused, refuse] of REFUSED) {
  for (const [what, spoil, asks, why] of BESIDES) {
    test(`the watch sees to the auto-merge of a card whose ${refused}${what}`, async (t) => {
      const { checkout, folder, gh, watch } = watched(t, [opened]);
      gh.set({ [BRANCH]: ghPull({ ...ON, ...spoil(folder) }) });
      refuse(folder, path.join(path.dirname(checkout), "other", ".git"));
      const [status] = await pass(watch);
      assert.match(status!.text, /^hive runs no git in .*\/a-card, since /);
      assert.equal(status!.text.split("hive runs no git").length, 2, "it says so once");
      assert.equal(/ GitHub may still merge its pull request, since (.*)\.$/.exec(status!.text)?.[1] ?? null, why);
      assert.deepEqual(gh.merges().map(({ asked }) => asked), asks ? [TURN_OFF] : []);
      assert.equal(status!.needsYou, true);
    });
  }
}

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
