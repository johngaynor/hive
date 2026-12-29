// Starts hive: carry-on
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { appendLine } from "../../src/card/log.ts";
import { MOST_TIMES } from "../../src/card/position.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { holdOf, lockRun, readRun, saveRun } from "../../src/card/run-file.ts";
import { git } from "../../src/git/git.ts";
import { takeRun } from "../../src/watch/common.ts";
import { pass } from "../../src/watch/watch.ts";
import { didOf, ghPull, noteDocker } from "../fake-claude.ts";
import { BRANCH, CONFLICT, FAILED, NOTE, SLICE, URL, detach, handoff, idle, opened, sentBack, watched } from "../fake-watch.ts";

/** Opened before the card began, so by an earlier card of the same name. */
const EARLIER = { createdAt: "2025-12-13T10:00:00Z" };

/** A card that review sends back to build a 4th time, so that it asks first. */
const ROUNDS_BACK = Array.from({ length: 4 }, () => [handoff("build", "review"), handoff("review", "build")]).flat();

/** Each row is where a card has got to, what GitHub says of its pull request, how it stands, and whether a watch started it. None of them starts a session. */
const STANDS: [handoffs: Handoff[], pull: object | string | null, needsYou: boolean, text: RegExp, byWatch?: boolean][] = [
  [[], null, true, /^stopped before plan was done$/],
  [[handoff("plan", null, { needsHuman: true })], null, true, /^plan asks you: What plan said\.$/],
  [[handoff("plan", null, { needsHuman: true, answers: ["yes"] })], null, true, /^stopped before plan was done$/],
  [[handoff("build", "review")], null, true, /^stopped before review was done$/],
  [[handoff("build", null)], null, true, /^build failed: What build said\.$/],
  [Array.from({ length: MOST_TIMES }, () => handoff("build", "build")), null, true, /^stopped, since build has run 5 times with no word from you in between$/],
  [[handoff("review", END)], null, true, /^ended after review, with no pull request$/],
  [[handoff("plan", END, { slices: [SLICE] })], null, true, /^its breakdown into sub-issues isn't finished$/],
  [[handoff("plan", END, { slices: [SLICE], answers: ["In one piece."] })], null, true, /^stopped before plan was done$/],
  [[handoff("plan", END, { slices: [{ ...SLICE, linked: true }] })], null, true, /^broken down, but its worktree is still there$/],
  [[opened], ghPull(), true, /^ready to merge, https:\/\/gh\.test\/1$/],
  [[handoff("pr", null)], ghPull(), true, /^ready to merge, .*, but pr failed: What pr said\.$/],
  [[opened], ghPull({ state: "CLOSED" }), true, /closed without merging/],
  [[opened], ghPull({ mergeable: "UNKNOWN" }), false, /^waits for GitHub to say whether it conflicts with main/],
  [[opened], ghPull({ checks: [{ name: "tests", state: "QUEUED" }] }), false, /^waits for the checks/],
  [[opened], ghPull({ checks: [] }), false, /^waits for checks to start/],
  [[opened], "error connecting to api.github.com", true, /couldn't be asked/],
  [[handoff("review", null, { needsHuman: true })], ghPull({ ...EARLIER, state: "MERGED" }), true, /^review asks you: What review said\.$/],
  [[handoff("pr", null)], ghPull({ ...EARLIER, state: "CLOSED" }), true, /^pr failed: What pr said\.$/],
  [[...sentBack(MOST_TIMES), opened], ghPull(CONFLICT), true, /conflicts with main, .*, and 5 tries haven't put it right$/],
  [[handoff("plan", null, { needsHuman: true })], null, true, /^plan asks you: What plan said\.$/, true],
  [[handoff("build", null)], null, true, /^build failed: What build said\.$/, true],
  [Array.from({ length: MOST_TIMES }, () => handoff("build", "build")), null, true, /^stopped, since build has run 5 times with no word from you in between$/, true],
  [ROUNDS_BACK, null, true, /^asks you: review has sent this card back to build 3 times with no word from you in between, and sends it back again\. Approve to have build go on with it, or say what to do instead\.$/, true],
];

for (const [handoffs, pull, needsYou, text, byWatch = false] of STANDS) {
  test(`a card ${byWatch ? "that a watch started " : ""}after ${handoffs.at(-1)?.step ?? "nothing"} that ${text.source}`, async (t) => {
    const { folder, gh, calls, watch } = watched(t, handoffs);
    if (byWatch) saveRun({ ...readRun(folder)!, byWatch });
    if (pull !== null) gh.set({ [BRANCH]: pull });
    const [status, ...others] = await pass(watch);
    assert.deepEqual(others, []);
    assert.equal(status!.card, "a-card");
    assert.equal(status!.folder, folder);
    assert.match(status!.text, text);
    assert.equal(status!.needsYou, needsYou);
    assert.equal(calls().length, 0);
  });
}

test("the watch runs no docker for a card with the services file of an older hive, in a repo whose hive.yaml names services", async (t) => {
  const { checkout, folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "services:\n  db: { recipe: postgres }\n");
  writeFileSync(path.join(folder, ".hive-services.env"), "DB_HOST=localhost\nDB_PORT=55001\n");
  gh.set({ [BRANCH]: ghPull({ headRefOid: git(folder, "rev-parse", "HEAD") }) });
  const docker = noteDocker(t);
  const [status] = await pass(watch);
  assert.match(status!.text, /^ready to merge, /);
  assert.deepEqual(docker(), []);
  assert.deepEqual(didOf(checkout).filter((line) => /services|Docker/.test(line)), []);
});

/** Each row is where a card has got to whose worktree is on no branch, whether a hive has it, how it stands, and which of `hive resume` and `hive answer` go on with it. */
const OFF_BRANCH: [handoffs: Handoff[], running: boolean, text: string | RegExp, goesOn: ("resume" | "answer")[]][] = [
  [[handoff("plan", null, { needsHuman: true })], false, `plan asks you: What plan said. ${NOTE}`, ["resume"]],
  [[handoff("build", null)], false, `build failed: What build said. ${NOTE}`, ["resume", "answer"]],
  [[...sentBack(1), handoff("pr", "review")], false, `stopped before review was done ${NOTE}`, ["resume", "answer"]],
  [[opened], false, `ended after pr ${NOTE}`, []],
  [[handoff("plan", "build")], true, /^build is running, since \d\d:\d\d$/, []],
  [ROUNDS_BACK, false, `asks you: review has sent this card back to build 3 times with no word from you in between, and sends it back again. Approve to have build go on with it, or say what to do instead. ${NOTE}`, ["resume"]],
];

for (const [handoffs, running, text, goesOn] of OFF_BRANCH) {
  test(`a card on no branch is listed as one that ${text}`, async (t) => {
    const { folder, calls, watch } = watched(t, handoffs);
    detach(folder);
    if (running) t.after(lockRun(folder)!);
    const [status, ...others] = await pass(watch);
    assert.deepEqual(others, []);
    if (typeof text === "string") assert.equal(status!.text, text);
    else assert.match(status!.text, text);
    assert.deepEqual([status!.needsYou, status!.resume, status!.answer], [!running, goesOn.includes("resume"), goesOn.includes("answer")]);
    assert.equal(calls().length, 0);
  });
}

/** Each row is where a card had got to whose hive was killed during `step`, whether it is on its branch, and how it stands. Its pull request has a conflict. */
const KILLED: [where: string, handoffs: Handoff[], step: string, onBranch: boolean, text: string][] = [
  ["at a step that had failed before", [handoff("pr", null)], "pr", true, "hive was killed during pr"],
  ["at a step that had failed after the watch sent the card back", [...sentBack(1), handoff("pr", null)], "pr", true, "hive was killed during pr"],
  ["partway through a fix, on no branch", [...sentBack(1), handoff("pr", "review")], "review", false, `hive was killed during review ${NOTE}`],
];

for (const [where, handoffs, step, onBranch, text] of KILLED) {
  test(`a card whose hive was killed ${where} is stuck on that`, async (t) => {
    const { checkout, folder, gh, calls, watch } = watched(t, handoffs);
    gh.set({ [BRANCH]: ghPull(CONFLICT) });
    if (!onBranch) detach(folder);
    appendLine(path.join(checkout, ".git/hive-log.jsonl"), { time: new Date().toISOString(), card: "a-card", run: readRun(folder)!.started, step, event: "killed" });
    const stands = await pass(watch);
    await idle(watch);
    assert.deepEqual(stands, [{ card: "a-card", folder, text, needsYou: true, resume: true, answer: true }]);
    assert.equal(calls().length, 0);
  });
}

/** Each row is where a card had got to that the human has stopped, or that an app has, what is wrong with its pull request, whether it is on its branch, how it stands, and whether `hive answer` goes on with it too. */
const HELD: [where: string, handoffs: Handoff[], problem: object, onBranch: boolean, text: string, answer: boolean, by?: "app"][] = [
  ["partway through a fix", [...sentBack(1), handoff("pr", "review")], CONFLICT, true, `stopped by you before review was done, ${URL}`, true],
  ["at its end, with a conflict", [opened], CONFLICT, true, `stopped by you after pr was done, ${URL}`, false],
  ["at its end, with a failed check", [opened], FAILED, true, `stopped by you after pr was done, ${URL}`, false],
  ["partway through a fix, on no branch", [...sentBack(1), handoff("pr", "review")], CONFLICT, false, `stopped by you before review was done ${NOTE}`, true],
  ["partway through a fix", [...sentBack(1), handoff("pr", "review")], CONFLICT, true, `stopped by an app before review was done, ${URL}`, true, "app"],
  ["at its end, with a conflict", [opened], CONFLICT, true, `stopped by an app after pr was done, ${URL}`, false, "app"],
];

for (const [where, handoffs, problem, onBranch, text, answer, by] of HELD) {
  test(`a card that ${by === undefined ? "the human" : "an app"} stopped ${where} is left stopped`, async (t) => {
    const { folder, gh, calls, watch } = watched(t, handoffs);
    gh.set({ [BRANCH]: ghPull(problem) });
    if (!onBranch) detach(folder);
    holdOf(folder).put(by);
    const stands = await pass(watch);
    await idle(watch);
    assert.deepEqual(stands, [{ card: "a-card", folder, text, needsYou: true, resume: true, answer }]);
    assert.equal(calls().length, 0);
  });
}

test("a card that was stopped since the pass looked isn't taken up, and the watch says who stopped it", (t) => {
  const { folder } = watched(t, [handoff("build", "review")]);
  const card = { folder, branch: BRANCH };
  for (const [by, says] of [["you", "you have just stopped it"], ["app", "an app has just stopped it"], ["Linear", "it was just stopped from Linear"]] as const) {
    holdOf(folder).put(by);
    assert.equal(takeRun(card, readRun(folder)!), says);
    holdOf(folder).lift();
  }
  const free = takeRun(card, readRun(folder)!);
  assert.ok(typeof free === "function", "each let go of the run");
  free();
});
