import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { test } from "node:test";
import { readDid } from "../src/log.ts";
import { readRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { didOf, ghPull } from "./fake-claude.ts";
import { BRANCH, CONFLICT, FAILED, MERGES_ITSELF, ON, RUNS, TURN_OFF, URL, commitFiles, didFor, fixed, idle, mergeIn, opened, reviewAt, runFile, watched } from "./fake-watch.ts";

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

/** Each row is what GitHub says of a pull request whose branch isn't to be updated, how the card stands then, and whether it was sent back. */
const LEFT: [what: string, change: object, stands: RegExp, back: boolean][] = [
  ["has a failed check and isn't behind", { ...BEHIND, behind: 0 }, /^pr is running, .* has a failed check$/, true],
  ["conflicts", { ...BEHIND, ...CONFLICT }, /^pr is running, .* conflicts with main$/, true],
  ["is behind with checks that passed", { behind: 2 }, /^ready to merge, \S+$/, false],
  ["is behind while its checks run", { ...RUNS, behind: 2 }, /^waits for the checks on \S+$/, false],
];

for (const [what, change, stands, back] of LEFT) {
  test(`the watch doesn't update the branch of a pull request that ${what}`, async (t) => {
    const { gh, calls, watch } = watched(t, [opened]);
    gh.set({ [BRANCH]: ghPull(change) });
    const [status] = await pass(watch);
    await idle(watch);
    assert.match(status!.text, stands);
    assert.deepEqual([gh.updates().length, calls().length], [0, back ? 1 : 0]);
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
