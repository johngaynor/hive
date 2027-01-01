// Starts hive: carry-on
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { readDid } from "../../src/card/log.ts";
import { git } from "../../src/git/git.ts";
import { isLocked, readRun, runnerOf, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { cardName } from "../../src/git/worktree.ts";
import { answered, commands, copyOfFactory, didOf, ghLink, ghPull, linearWith, ownSpaceFolder, swap, until } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { BRANCH, CONFLICT, FAILED, FIRST, REVIEWED, SLICE, URL, didFor, fixed, handoff, idle, opened, watched } from "../fake-watch.ts";
import { END } from "../../src/factory/factory.ts";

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

test("a conflict in a factory whose last step only reads sends the card back to the step before it that pushes", async (t) => {
  const { checkout, folder, gh, calls, watch } = watched(t, [handoff("pr", "check"), handoff("check", END)]);
  const factory = copyOfFactory(t);
  swap(factory, "factory.yaml", "{ stage: end, when: The pull request is open and has all of the work. }", "{ stage: check, when: The pull request is open and has all of the work. }");
  swap(factory, "factory.yaml", "and have not pushed it.\" }\n", "and have not pushed it.\" }\n    check:\n      worker: reviewer\n      prompt: { file: stages/review.md }\n      outputs: Whether the pull request holds.\n      to: end\n");
  saveRun({ ...readRun(folder)!, factory });
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  await pass(watch);
  await idle(watch);
  const { message } = calls()[0]!;
  assert.ok(message.includes("Do only the pr step"), message);
  assert.ok(message.includes("**The watch saw:**"), message);
  assert.equal(didOf(checkout)[0], "a-card: Sent back to pr, since #1 conflicts with main");
});

test("the issue that hive makes of the pr step's card for a failed check has its card start at fast, in a hive that goes on after the watch's, and the hand-off says so", async (t) => {
  const card = { title: "Fix the timer test", text: "It timed out on CI.", case: "test/timer.test.ts > the timer ends" };
  const gave = answered("main", { status: "needs-human", handoff: "The check failed on a case that the change doesn't touch.", cards: [card] });
  const { checkout, folder, gh, watch, commitToOrigin } = watched(t, [opened], [gave, answered("main", { status: "needs-human", handoff: "Which is it?" })]);
  commitToOrigin("hive.yaml", "issues: github\n");
  const started = path.join(`${checkout}-worktrees`, cardName(`#21 ${card.title}`));
  // The new card's agent waits until `go`, so that the watch's hive has ended first.
  const { PATH } = process.env;
  const bin = commands(t, {});
  const go = path.join(bin, "go");
  writeFileSync(path.join(bin, "claude"), `#!/bin/sh\ncase "$PWD" in "${started}"*) while [ -d "${bin}" ] && [ ! -e "${go}" ]; do sleep 0.05; done;; esac\nPATH="${PATH}" exec claude "$@"\n`, { mode: 0o755 });

  gh.set({ [BRANCH]: ghPull(FAILED) });
  await pass(watch);
  await idle(watch);
  assert.ok(!isLocked(folder), "the watch's hive for the first card has ended");
  const runner = runnerOf(started) ?? assert.fail("no hive runs the new card");
  remember(runner);
  assert.deepEqual(gh.makes().map((asked) => (asked as { title: string }).title), [card.title]);
  const { start, handoffs } = readRun(started)!;
  assert.deepEqual([start, handoffs], ["fast", []], "it starts at fast, though the issue has no label");

  const last = readRun(folder)!.handoffs.at(-1)!;
  assert.ok(last.needsHuman, "the first card still waits for the human");
  assert.ok(last.text.endsWith(`hive made it an issue: #21 ${card.title}, ${ghLink(21)}\nIt has no label, since there is no label Flow/fast there, and hive makes none.\nIts card has started at fast, in a hive of its own.\nThe card runs in ${started}, on the branch card/${path.basename(started)}, through the space ${path.basename(ownSpaceFolder(checkout))}'s factory default.`), last.text);

  writeFileSync(go, "");
  await until("the new card's hive has stopped", () => !isLocked(started), 30);
  assert.deepEqual(readRun(started)!.handoffs.map(({ step, text }) => [step, text]), [["fast", "Which is it?"]]);
});

/** Puts a gate on the pr step of the factory in `folder`. */
const gatePr = (folder: string) => swap(folder, "factory.yaml", "for the reviewer to check.\n", "for the reviewer to check.\n      gates: { ok: { prompt: Approve it., outputs: An approval. } }\n");

/** Each row is what the steps answer once the watch has sent a card back to pr, and what the Services tile is told of how they ended. */
const ENDED: [what: string, claude: string[], did: string[], change?: (folder: string) => void][] = [
  ["go on until the last is done", REVIEWED, ["pr is done, on to review", "review is done, on to pr", "pr is done"]],
  ["ask", [answered("main", { status: "needs-human", handoff: "Which side?\nMore." })], ["pr asks you"]],
  ["fail", [answered("main", { status: "failed", handoff: "It can't be settled.\nMore." })], ["pr failed: It can't be settled."]],
  ["come to a gate", [fixed], ["pr is done, and waits for your answer"], gatePr],
  ["break the card down", [answered("main", { status: "done", handoff: "Too big.", slices: [SLICE] }), answered("main", { status: "needs-human", handoff: "Which side?" })], ["pr is done, and breaks the card down", "Broken down into 1 sub-issue. Its worktree and branch are gone."]],
];

for (const [what, claude, did, change = () => {}] of ENDED) {
  test(`the Services tile is told how the steps that the watch runs end when they ${what}`, async (t) => {
    const { checkout, folder, gh, watch } = watched(t, [{ ...opened, answers: ["approve"] }], claude); // Or it would wait at the gate.
    linearWith(t, [FIRST]);
    const factory = copyOfFactory(t);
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
