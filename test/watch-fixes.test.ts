import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { test } from "node:test";
import { readDid } from "../src/log.ts";
import { git, readRun, saveRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { answered, copyOfDefault, didOf, ghPull, linearWith, swap } from "./fake-claude.ts";
import { BRANCH, CONFLICT, FAILED, FIRST, REVIEWED, SLICE, URL, didFor, fixed, handoff, idle, opened, watched } from "./fake-watch.ts";

test("a pull request that no check has run on after a while is the human's to judge", async (t) => {
  const { folder, gh, watch } = watched(t, [opened]);
  const long = new Date(Date.now() - 10 * 60_000);
  utimesSync(git(folder, "rev-parse", "--path-format=absolute", "--git-path", "hive-run.json"), long, long);
  gh.set({ [BRANCH]: ghPull({ checks: [] }) });
  assert.match((await pass(watch))[0]!.text, /^ready to merge, .*, but no check has run on it$/);
});

test("a conflict and a failed check each send the card back once for each commit", async (t) => {
  const { checkout, folder, gh, calls, watch } = watched(t, [opened]);
  /** Makes a pass with GitHub saying `change`, lets any session end, and gives the number of sessions so far. */
  const sessions = async (change: object, by = watch) => {
    gh.set({ [BRANCH]: ghPull(change) });
    const [status] = await pass(by);
    await idle(by);
    return { text: status!.text, needsYou: status!.needsYou, sessions: calls().length };
  };

  const first = await sessions(CONFLICT);
  assert.match(first.text, /^pr is running, since \d\d:\d\d, as its pull request conflicts with main$/);
  assert.equal(first.sessions, 1);
  assert.ok(calls()[0]!.message.includes(`**The watch saw:** The pull request ${URL} conflicts with main, at its newest commit, c1.`));
  assert.equal(calls()[0]!.cwd, folder);

  const again = await sessions(CONFLICT);
  assert.equal(again.sessions, 1, "not again for the same commit");
  assert.match(again.text, /^its pull request still conflicts with main, .* pr said: Fixed\.$/);
  assert.ok(again.needsYou);
  assert.equal((await sessions(CONFLICT, newWatch(checkout))).sessions, 1, "nor by a watch that was started since");

  assert.equal((await sessions(FAILED)).sessions, 2, "another problem with the same commit");
  assert.ok(calls()[1]!.message.includes("**The watch saw:** A check failed on the pull request"));
  assert.equal((await sessions({ ...CONFLICT, headRefOid: "c2" })).sessions, 3, "the same problem with a later commit");
  assert.match((await sessions({ headRefOid: "c3" })).text, /^ready to merge/);
  assert.deepEqual(readRun(folder)!.handoffs.map(({ note }) => note?.commit), ["c1", "c1", "c2", undefined]);
  const [conflict, failed, done] = ["Sent back to pr, since #1 conflicts with main", "Sent back to pr, since a check failed on #1: tests", "pr is done"].map((text) => `a-card: ${text}`);
  assert.deepEqual(didOf(checkout), [conflict, done, failed, done, conflict, done]);
  assert.deepEqual(readDid(checkout).map(({ pull }) => pull), ["#1", undefined, "#1", undefined, "#1", undefined]);
});

/** Puts a gate on the pr step of the factory in `folder`. */
const gatePr = (folder: string) => swap(folder, "factory.yaml", "for the reviewer to check.\n", "for the reviewer to check.\n      gates: { ok: { prompt: Approve it., outputs: An approval. } }\n");

/** Each row is what the steps answer once the watch has sent a card back to pr, and what the Watch tab is told of how they ended. */
const ENDED: [what: string, claude: string[], did: string[], change?: (folder: string) => void][] = [
  ["go on until the last is done", REVIEWED, ["pr is done, on to review", "review is done, on to pr", "pr is done"]],
  ["ask", [answered("main", { status: "needs-human", handoff: "Which side?\nMore." })], ["pr asks you"]],
  ["fail", [answered("main", { status: "failed", handoff: "It can't be settled.\nMore." })], ["pr failed: It can't be settled."]],
  ["come to a gate", [fixed], ["pr is done, and waits for your answer"], gatePr],
  ["break the card down", [answered("main", { status: "done", handoff: "Too big.", slices: [SLICE] }), answered("main", { status: "needs-human", handoff: "Which side?" })], ["pr is done, and breaks the card down", "Broken down into 1 sub-issue. Its worktree and branch are gone."]],
];

for (const [what, claude, did, change = () => {}] of ENDED) {
  test(`the Watch tab is told how the steps that the watch runs end when they ${what}`, async (t) => {
    const { checkout, folder, gh, watch } = watched(t, [{ ...opened, answers: ["approve"] }], claude); // Or it would wait at the gate.
    linearWith(t, [FIRST]);
    const factory = copyOfDefault(t);
    change(factory);
    saveRun({ ...readRun(folder)!, factory, issue: "https://linear.app/acme/issue/LAB-12" });
    gh.set({ [BRANCH]: ghPull(CONFLICT) });
    await pass(watch);
    await idle(watch);
    assert.deepEqual(didFor(checkout, "a-card").slice(1), did.map((text) => `a-card: ${text}`));
  });
}

test("a watch started since sees a fix through from the step it had got to", async (t) => {
  const note = { problem: "conflicts with main", commit: "c1", text: "It conflicts." };
  const { checkout, folder, gh, calls, watch } = watched(t, [{ ...opened, note }, handoff("pr", "review")], REVIEWED.slice(1));
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  const [status] = await pass(watch);
  assert.match(status!.text, /^review is running, since \d\d:\d\d, as its pull request conflicts with main$/);
  await idle(watch);
  assert.equal(calls().length, 2);
  assert.deepEqual(readRun(folder)!.handoffs.map(({ step }) => step), ["pr", "pr", "review", "pr"]);
  assert.deepEqual(didOf(checkout), ["a-card: review is done, on to pr", "a-card: pr is done"], "it isn't sent back again");
});

test("a conflict that went away by itself and came back on the same commit sends the card back again", async (t) => {
  const { gh, calls, watch } = watched(t, [opened]);
  for (const change of [CONFLICT, {}, CONFLICT]) {
    gh.set({ [BRANCH]: ghPull(change) });
    await pass(watch);
    await idle(watch);
  }
  assert.equal(calls().length, 2);
});

test("a session that gives no answer waits for the human, and a watch started since tries once more", async (t) => {
  const { checkout, gh, calls, watch } = watched(t, [opened], [""], 1);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  await pass(watch);
  await idle(watch);
  const [status] = await pass(watch);
  assert.match(status!.text, /^pr stopped: the session ended with no answer/);
  assert.ok(status!.needsYou && status!.resume);
  assert.equal(calls().length, 1);

  const next = newWatch(checkout);
  await pass(next);
  await idle(next);
  assert.equal(calls().length, 2);
});
