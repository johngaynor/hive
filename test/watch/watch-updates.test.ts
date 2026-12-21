// Starts hive: carry-on
import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { test } from "node:test";
import { readDid } from "../../src/card/log.ts";
import { readRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { didOf, ghPull } from "../fake-claude.ts";
import { BRANCH, CONFLICT, FAILED, MERGES_ITSELF, ON, RUNS, TURN_OFF, URL, commitFiles, didFor, fixed, idle, mergeIn, opened, reviewAt, runFile, watched } from "../fake-watch.ts";

/** A failed check on a branch that main has moved on from, as GitHub has it when the check is a required one. */
const BEHIND = { ...FAILED, mergeStateStatus: "BLOCKED", behind: 2 };

test("a branch that is behind with a failed check is updated, and the watch waits for its new checks", async (t) => {
  const { checkout, folder, gh, calls, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  const before = commitFiles(folder, "a.txt");
  reviewAt(folder);
  const after = mergeIn(folder); // GitHub makes the same merge.
  const stands = async (change: object) => {
    gh.set({ [BRANCH]: ghPull({ ...ON, ...change }) });
    const statuses = await pass(watch);
    await idle(watch);
    return statuses.map(({ text, needsYou }) => [text, needsYou]);
  };
  const updated = " (the watch updated its branch with main, since a check failed: tests)";
  const waits = [[`waits for the new checks on ${URL}${updated}`, false]];

  assert.deepEqual(await stands({ ...BEHIND, headRefOid: before }), waits);
  assert.deepEqual(await stands({ ...BEHIND, headRefOid: before }), waits, "GitHub has no new commit yet");
  assert.deepEqual(await stands({ headRefOid: after, mergeable: "UNKNOWN", checks: [] }), [[`waits for GitHub to say whether it conflicts with main, ${URL}${updated}`, false]]);
  assert.deepEqual(await stands({ headRefOid: after, checks: [] }), [[MERGES_ITSELF + updated, false]]);
  assert.deepEqual(await stands({ headRefOid: after, ...RUNS }), [[MERGES_ITSELF + updated, false]]);
  assert.deepEqual(await stands({ headRefOid: after, ...RUNS, behind: 1 }), [[MERGES_ITSELF + updated, false]]);
  assert.deepEqual(await stands({ headRefOid: after }), [[MERGES_ITSELF, false]], "once they have passed");

  assert.deepEqual(gh.updates(), [URL]);
  assert.deepEqual(gh.merges(), [], "auto-merge stays as it was");
  assert.equal(calls().length, 0);
  assert.deepEqual(didFor(checkout, "a-card"), ["a-card: Updated #1 with main, since a check failed on it: tests"]);
  assert.equal(readDid(checkout)[0]!.pull, "#1");
});

test("auto-merge is turned off for a commit that wasn't reviewed when its branch is updated, also where a check is required", async (t) => {
  const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  commitFiles(folder, "a.txt");
  reviewAt(folder);
  gh.set({ [BRANCH]: ghPull({ ...BEHIND, ...ON, headRefOid: commitFiles(folder, "b.txt") }) });
  assert.match((await pass(watch))[0]!.text, /^waits for the new checks on /);
  assert.deepEqual([gh.merges().map(({ asked }) => asked), gh.updates()], [[TURN_OFF], [URL]]);
});

test("a branch is updated once for each commit, and not again for the commit that this made", async (t) => {
  const { checkout, gh, calls, watch } = watched(t, [opened], [fixed, fixed]);
  /** Makes a pass, lets any session end, and gives how the card stands, with the number of updates and of sessions so far. */
  const sees = async (commit: string, behind: number, by = watch) => {
    gh.set({ [BRANCH]: ghPull({ ...BEHIND, headRefOid: commit, behind }) });
    const [status] = await pass(by);
    await idle(by);
    return { text: status!.text, done: [gh.updates().length, calls().length] };
  };

  assert.deepEqual((await sees("c1", 1)).done, [1, 0]);
  const next = newWatch(checkout);
  assert.deepEqual((await sees("c1", 1, next)).done, [1, 0], "nor by a watch that was started since");
  const back = await sees("c2", 1, next);
  assert.deepEqual(back.done, [1, 1], "main has moved on again, but the card goes back");
  assert.match(back.text, /^pr is running, since \d\d:\d\d, as its pull request has a failed check$/);
  const still = await sees("c2", 1, next);
  assert.deepEqual(still, { text: `its pull request still has a failed check, ${URL}. pr said: Fixed.`, done: [1, 1] });

  assert.deepEqual((await sees("c3", 0, next)).done, [1, 2]);
  assert.deepEqual((await sees("c3", 1, next)).done, [2, 2], "a fix merged after the card was sent back for the same commit");
});

/** Checks that passed with auto-merge on, on a branch that main has moved on from, as GitHub has it when its ruleset requires a branch to be up to date. */
const HELD_BEHIND = { ...ON, mergeStateStatus: "BEHIND" };
const SINCE_BEHIND = " (the watch updated its branch with main, since GitHub merges nothing into main that is behind it)";

test("a pull request that GitHub holds as behind once its checks passed is updated, and GitHub merges it once the new checks pass", async (t) => {
  const { checkout, folder, gh, calls, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  const before = commitFiles(folder, "a.txt");
  reviewAt(folder);
  const after = mergeIn(folder); // GitHub makes the same merge.
  const stands = async (change: object) => {
    gh.set({ [BRANCH]: ghPull({ ...ON, ...change }) });
    const statuses = await pass(watch);
    await idle(watch);
    return statuses.map(({ text, needsYou }) => [text, needsYou]);
  };
  const waits = [[`waits for the new checks on ${URL}${SINCE_BEHIND}`, false]];

  assert.deepEqual(await stands({ ...HELD_BEHIND, headRefOid: before }), waits);
  assert.deepEqual(await stands({ ...HELD_BEHIND, headRefOid: before }), waits, "GitHub has no new commit yet");
  assert.deepEqual(await stands({ headRefOid: after, ...RUNS }), [[MERGES_ITSELF + SINCE_BEHIND, false]]);
  assert.deepEqual(await stands({ headRefOid: after }), [[MERGES_ITSELF, false]], "once they have passed");

  assert.deepEqual(gh.updates(), [URL]);
  assert.deepEqual(gh.merges(), [], "auto-merge stays on");
  assert.equal(calls().length, 0);
  assert.deepEqual(didFor(checkout, "a-card"), ["a-card: Updated #1 with main, since GitHub merges nothing into main that is behind it"]);
  assert.equal(readDid(checkout)[0]!.pull, "#1");
});

test("a pull request that GitHub holds as behind is updated once for each commit, also for the commit that an update made", async (t) => {
  const { folder, gh, calls, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  const first = commitFiles(folder, "a.txt");
  reviewAt(folder);
  const second = mergeIn(folder);
  /** Makes a pass in which GitHub holds `commit` as behind, and gives the number of updates so far. */
  const updates = async (commit: string) => {
    gh.set({ [BRANCH]: ghPull({ ...HELD_BEHIND, headRefOid: commit }) });
    await pass(watch);
    await idle(watch);
    return gh.updates().length;
  };
  assert.equal(await updates(first), 1);
  assert.equal(await updates(first), 1);
  assert.equal(await updates(second), 2, "main moved on again before the new checks passed");
  assert.equal(await updates(second), 2);
  assert.equal(calls().length, 0);
});

/** Each row is what a repo's hive.yaml says, what GitHub says of a pull request whose branch isn't to be updated, how the card stands then, and whether it was sent back. */
const LEFT: [what: string, hiveFile: string, change: object, stands: RegExp | string, back: boolean][] = [
  ["has a failed check and isn't behind", "commands: []", { ...BEHIND, behind: 0 }, /^pr is running, .* has a failed check$/, true],
  ["conflicts", "commands: []", { ...BEHIND, ...CONFLICT }, /^pr is running, .* conflicts with main$/, true],
  ["is behind with checks that passed", "automerge: true", { behind: 2 }, MERGES_ITSELF, false],
  ["is behind while its checks run", "commands: []", { ...RUNS, behind: 2 }, /^waits for the checks on \S+$/, false],
  ["GitHub holds as behind while its checks run", "automerge: true", { ...RUNS, ...HELD_BEHIND }, MERGES_ITSELF, false],
  ["GitHub holds as blocked with checks that passed", "automerge: true", { ...ON, mergeStateStatus: "BLOCKED" }, `auto-merge is on, but GitHub says that the pull request is blocked, such as by a review that it needs, ${URL}`, false],
  [
    "GitHub holds as behind and that changes a file that automerge-except lists",
    "automerge: true\nautomerge-except: [a.txt]",
    { mergeStateStatus: "BEHIND" },
    `ready to merge, ${URL}, but it changes a.txt, so it waits for you to merge it, and GitHub says that the pull request is behind main`,
    false,
  ],
  ["GitHub holds as behind where hive.yaml doesn't ask for auto-merge", "commands: []", { mergeStateStatus: "BEHIND" }, `ready to merge, ${URL}, but GitHub says that the pull request is behind main`, false],
];

for (const [what, hiveFile, change, stands, back] of LEFT) {
  test(`the watch doesn't update the branch of a pull request that ${what}`, async (t) => {
    const { folder, gh, calls, watch, commitToOrigin } = watched(t, [opened]);
    commitToOrigin("hive.yaml", hiveFile);
    const commit = commitFiles(folder, "a.txt");
    reviewAt(folder);
    gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...change }) });
    const [status] = await pass(watch);
    await idle(watch);
    if (typeof stands === "string") assert.equal(status!.text, stands);
    else assert.match(status!.text, stands);
    assert.deepEqual([gh.updates().length, calls().length], [0, back ? 1 : 0]);
  });
}

/** Each row is how the update of a branch that GitHub holds as behind goes wrong, what GitHub says of the pull request, and what the watch says of it. */
const HELD_FAILS: [what: string, change: object, why: string][] = [
  ["is refused", { refusesUpdate: "HTTP 403" }, "its branch couldn't be brought up to date with main: HTTP 403"],
  ["never shows", {}, "its branch got no new commit in the 3 minutes after the watch asked GitHub to update it with main"],
];

for (const [what, change, why] of HELD_FAILS) {
  test(`a pull request that GitHub holds as behind waits for you, and isn't sent back, when the update of its branch ${what}`, async (t) => {
    const { folder, gh, calls, watch, commitToOrigin } = watched(t, [opened]);
    commitToOrigin("hive.yaml", "automerge: true");
    const commit = commitFiles(folder, "a.txt");
    reviewAt(folder);
    gh.set({ [BRANCH]: ghPull({ ...HELD_BEHIND, headRefOid: commit, ...change }) });
    if (what === "never shows") {
      await pass(watch);
      const long = new Date(Date.now() - 4 * 60_000);
      utimesSync(runFile(folder), long, long);
    }
    const stands = [`auto-merge is on, but GitHub says that the pull request is behind main, and ${why}, ${URL}`, true];
    for (let i = 0; i < 2; i++) {
      const [status] = await pass(watch);
      await idle(watch);
      assert.deepEqual([status!.text, status!.needsYou], stands);
    }
    assert.deepEqual([gh.updates().length, calls().length], [1, 0]);
    assert.deepEqual(gh.merges(), [], "auto-merge stays on");
  });
}

/** Each row is how an update goes wrong, what GitHub says of the pull request, how often it is asked for the update, and what the watch says of it. */
const FAILS: [what: string, change: object, updates: number, why: string][] = [
  ["is refused", { refusesUpdate: "HTTP 403" }, 1, "its branch couldn't be brought up to date with main: HTTP 403"],
  ["can't be judged", { behind: "HTTP 502" }, 0, "GitHub couldn't say whether its branch is behind main: HTTP 502"],
  ["never shows", {}, 1, "its branch got no new commit in the 3 minutes after the watch asked GitHub to update it with main"],
];

for (const [what, change, updates, why] of FAILS) {
  test(`a card is sent back with the reason when the update of its branch ${what}`, async (t) => {
    const { checkout, folder, gh, calls, watch } = watched(t, [opened]);
    gh.set({ [BRANCH]: ghPull({ ...BEHIND, ...ON, ...change }) });
    if (what === "never shows") {
      await pass(watch);
      const long = new Date(Date.now() - 4 * 60_000);
      utimesSync(runFile(folder), long, long);
    }
    const [status] = await pass(watch);
    await idle(watch);
    assert.match(status!.text, /^pr is running, since \d\d:\d\d, as its pull request has a failed check, and /);
    assert.ok(status!.text.endsWith(`, and ${why}`), status!.text);
    assert.ok(didOf(checkout).includes(`a-card: Sent back to pr, since a check failed on #1: tests, and ${why}`));
    assert.ok(calls()[0]!.message.includes(`The watch tried to bring the branch up to date with main first, but ${why}.`));
    assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF], "as for any card that is sent back");

    const [again] = await pass(watch);
    assert.deepEqual([again!.text, again!.needsYou], [`its pull request still has a failed check, ${URL}, and ${why}. pr said: Fixed.`, true]);
    assert.deepEqual([gh.updates().length, calls().length], [updates, 1]);
  });
}

test("an update that ends as the watch is stopped doesn't count as failed", async (t) => {
  const { checkout, folder, gh, calls, watch } = watched(t, [opened]);
  gh.set({ [BRANCH]: ghPull({ ...BEHIND, refusesUpdate: "interrupted" }) });
  await pass(watch, AbortSignal.abort());
  await idle(watch);
  assert.equal(readRun(folder)!.handoffs.at(-1)!.note, undefined);
  assert.match((await pass(newWatch(checkout)))[0]!.text, /^waits for the new checks/);
  assert.deepEqual([gh.updates().length, calls().length], [1, 0]);
});
