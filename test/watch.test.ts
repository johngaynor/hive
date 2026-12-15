import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import type { Closing } from "../src/card.ts";
import { END } from "../src/factory.ts";
import { readDid } from "../src/log.ts";
import { MOST_TIMES } from "../src/run.ts";
import type { Handoff } from "../src/step.ts";
import { git, holdOf, lockRun, readRun, saveRun } from "../src/store.ts";
import { isOutOfDate, newWatch, pass } from "../src/watch.ts";
import type { Watch } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { answered, breakPs, clonedRepo, closing, closingLinear, commitAll, copyOfDefault, cutOffGit, didOf, fakeClaude, fakeGh, fakeLinear, ghPull, newRun, setEnv, swap } from "./fake-claude.ts";

const BRANCH = "card/a-card";
const URL = "https://gh.test/1";
const CONFLICT = { mergeable: "CONFLICTING" };
const FAILED = { checks: [{ name: "tests", state: "FAILURE" }] };
/** Opened before the card began, so by an earlier card of the same name. */
const EARLIER = { createdAt: "2025-12-13T10:00:00Z" };

const handoff = (step: string, next: string | null, more: Partial<Handoff> = {}): Handoff => ({ step, text: `What ${step} said.\nMore.`, next, session: "main", answers: [], ...more });
const opened = handoff("pr", END);
const fixed = answered("main", { status: "done", handoff: "Fixed.", next: END });
/** A fix that the reviewer checks before the pr step pushes it. */
const REVIEWED = [
  answered("main", { status: "done", handoff: "Settled, not pushed.", next: "review" }),
  answered("review", { status: "done", handoff: "Nothing to fix.", next: "pr" }),
  fixed,
];

/** The pr step's hand-offs, each with a note the watch put on it for another commit. */
const sentBack = (times: number) => Array.from({ length: times }, (_, i) => handoff("pr", END, { note: { problem: "conflicts with main", commit: `old${i}`, text: "" } }));

/** A card in a worktree of its own that has got as far as `handoffs`, and a watch on its repo. */
function watched(t: TestContext, handoffs: Handoff[], claude: string[] = [fixed], code = 0) {
  const calls = fakeClaude(t, claude, code).calls;
  const gh = fakeGh(t);
  const { checkout, commitToOrigin } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), handoffs });
  return { checkout, folder, gh, calls, watch: newWatch(checkout), commitToOrigin };
}

const idle = (watch: Watch) => Promise.all(watch.working.values());

const SLICE = { title: "Download a CSV", text: "A button.", needs: [] };

/** Each row is where a card has got to, what GitHub says of its pull request, and how it stands. None of them starts a session. */
const STANDS: [handoffs: Handoff[], pull: object | string | null, needsYou: boolean, text: RegExp][] = [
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
];

for (const [handoffs, pull, needsYou, text] of STANDS) {
  test(`a card after ${handoffs.at(-1)?.step ?? "nothing"} that ${text.source}`, async (t) => {
    const { folder, gh, calls, watch } = watched(t, handoffs);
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

const detach = (folder: string) => git(folder, "checkout", "--quiet", "--detach");
const NOTE = "(its worktree is on no branch, and needs to go back to card/a-card)";

/** Each row is where a card has got to whose worktree is on no branch, whether a hive has it, how it stands, and which of `hive resume` and `hive answer` go on with it. */
const OFF_BRANCH: [handoffs: Handoff[], running: boolean, text: string | RegExp, goesOn: ("resume" | "answer")[]][] = [
  [[handoff("plan", null, { needsHuman: true })], false, `plan asks you: What plan said. ${NOTE}`, ["resume"]],
  [[handoff("build", null)], false, `build failed: What build said. ${NOTE}`, ["resume", "answer"]],
  [[...sentBack(1), handoff("pr", "review")], false, `stopped before review was done ${NOTE}`, ["resume", "answer"]],
  [[opened], false, `ended after pr ${NOTE}`, []],
  [[handoff("plan", "build")], true, /^build is running, since \d\d:\d\d$/, []],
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

/** Each row is where a card had got to that the human has stopped, whether it is on its branch, how it stands, and whether `hive answer` goes on with it too. */
const HELD: [where: string, handoffs: Handoff[], onBranch: boolean, text: string, answer: boolean][] = [
  ["partway through a fix", [...sentBack(1), handoff("pr", "review")], true, "stopped by you before review was done", true],
  ["at its end, with a conflict", [opened], true, "stopped by you after pr was done", false],
  ["partway through a fix, on no branch", [...sentBack(1), handoff("pr", "review")], false, `stopped by you before review was done ${NOTE}`, true],
];

for (const [where, handoffs, onBranch, text, answer] of HELD) {
  test(`a card that the human stopped ${where} is left stopped`, async (t) => {
    const { folder, gh, calls, watch } = watched(t, handoffs);
    gh.set({ [BRANCH]: ghPull(CONFLICT) });
    if (!onBranch) detach(folder);
    holdOf(folder).put();
    const stands = await pass(watch);
    await idle(watch);
    assert.deepEqual(stands, [{ card: "a-card", folder, text, needsYou: true, resume: true, answer }]);
    assert.equal(calls().length, 0);
  });
}

test("a card that is stopped just as a step hands off keeps that, and doesn't go on to the next step", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened], REVIEWED);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  watch.on.handoff = () => holdOf(folder).put();
  await pass(watch);
  await idle(watch);
  assert.equal(calls().length, 1);
  assert.deepEqual(readRun(folder)!.handoffs.map(({ text }) => text), [opened.text, "Settled, not pushed."]);
});

test("a session that a stop ended doesn't keep the watch from the card once the stop is lifted", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened], [""], 1);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  await pass(watch);
  holdOf(folder).put();
  await idle(watch);
  holdOf(folder).lift();
  const [status] = await pass(watch);
  await idle(watch);
  assert.match(status!.text, /^pr is running/);
  assert.equal(calls().length, 2);
});

/** Each row is what GitHub says of the pull request of a card on no branch, and what the watch does once the card is back on its branch. */
const BACK: [what: string, pull: object, then: RegExp | null][] = [
  ["has merged", { state: "MERGED" }, null],
  ["conflicts", CONFLICT, /^pr is running, .* conflicts with main$/],
];

for (const [what, pull, then] of BACK) {
  test(`a card on no branch whose pull request ${what} is left as it is until it is back on its branch`, async (t) => {
    const { checkout, folder, gh, calls, watch } = watched(t, [opened]);
    gh.set({ [BRANCH]: ghPull({ headRefOid: git(folder, "rev-parse", "HEAD"), ...pull }) });
    detach(folder);
    assert.deepEqual((await pass(watch)).map(({ text, needsYou }) => [text, needsYou]), [[`ended after pr ${NOTE}`, true]]);
    assert.deepEqual([existsSync(folder), git(checkout, "branch", "--list", BRANCH) !== "", calls().length], [true, true, 0]);

    git(folder, "switch", "--quiet", BRANCH);
    const [status] = await pass(watch);
    await idle(watch);
    if (then === null) assert.deepEqual([status, existsSync(folder)], [undefined, false]);
    else assert.match(status!.text, then);
  });
}

/** Each row is how the worktree of a card whose start was cut off stands, and what clearing it away would lose. */
const CUT_OFF: [what: string, change: (folder: string) => void, loses: string][] = [
  ["on no branch", detach, ""],
  ["with a new file", (folder) => writeFileSync(path.join(folder, "notes.txt"), "Mine"), ", but that loses its changes that aren't committed"],
  ["with a commit", (folder) => git(folder, "update-ref", "HEAD", commitOn(folder)), ", but that loses its commits that aren't on origin"],
];

for (const [what, change, loses] of CUT_OFF) {
  test(`a card whose start was cut off, ${what}, is listed with what clears it away`, async (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    change(folder);
    const text = `its start was cut off, and it has no run. Clear it away to start the card again${loses}`;
    const clear = [`cd "${checkout}"`, `git worktree remove --force --force "${folder}"`, `git branch -D ${BRANCH}`];
    assert.deepEqual(await pass(newWatch(checkout)), [{ card: "a-card", folder, text, needsYou: true, resume: false, answer: false, clear }]);
  });
}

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

const RUNS = { checks: [{ name: "tests", state: "IN_PROGRESS" }] };
const ON = { autoMergeRequest: { mergeMethod: "SQUASH" } };
const TURN_OFF = `${URL} --disable-auto`;
const turnOn = (commit: string) => `${URL} --auto --squash --match-head-commit ${commit}`;
const MERGES_ITSELF = `GitHub merges it once its required checks pass, ${URL}`;

/** Commits a file of each of these names in `folder`, and gives back the commit. */
function commitFiles(folder: string, ...files: string[]): string {
  for (const file of files) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), "Mine");
  }
  commitAll(folder);
  return git(folder, "rev-parse", "HEAD");
}

/** Each row is a repo's hive.yaml, what GitHub says of a card's pull request, whether the watch turns auto-merge on, and how the card stands then. */
const AUTOMERGE: [what: string, hiveFile: string, pull: object, turnsOn: boolean, text: string | RegExp, needsYou: boolean][] = [
  ["is turned on while its checks run", "automerge: true", RUNS, true, MERGES_ITSELF, false],
  ["is turned on once its checks have passed", "automerge: true", {}, true, MERGES_ITSELF, false],
  ["is left as it is when it is on", "automerge: true", { ...RUNS, ...ON }, false, MERGES_ITSELF, false],
  ["isn't turned on when hive.yaml doesn't ask for it", "commands: []", {}, false, `ready to merge, ${URL}`, true],
  ["isn't turned on for a pull request into another branch", "automerge: true", { baseRefName: "next" }, false, `ready to merge, ${URL}, but it goes into next and not main, so it waits for you to merge it`, true],
  ["can't be turned on", "automerge: true", { refuses: "Auto merge is not allowed for this repository" }, true, `ready to merge, ${URL}, but auto-merge couldn't be turned on: Auto merge is not allowed for this repository`, true],
  ["isn't turned on when hive.yaml can't be read", "automerge: maybe", {}, false, /^ready to merge, .*, but hive\.yaml on origin's default branch can't be used:\n- automerge has to be true or false/, true],
  ["is on, but the pull request is blocked", "automerge: true", { ...ON, mergeStateStatus: "BLOCKED" }, false, `auto-merge is on, but GitHub says that the pull request is blocked, such as by a review that it needs, ${URL}`, true],
  ["is on, but the pull request is behind", "automerge: true", { ...ON, mergeStateStatus: "BEHIND" }, false, `auto-merge is on, but GitHub says that the pull request is behind main, ${URL}`, true],
  ["is on, and the pull request is blocked by a check that runs", "automerge: true", { ...RUNS, ...ON, mergeStateStatus: "BLOCKED" }, false, MERGES_ITSELF, false],
];

for (const [what, hiveFile, pull, turnsOn, text, needsYou] of AUTOMERGE) {
  test(`auto-merge ${what}`, async (t) => {
    const { folder, gh, calls, watch, commitToOrigin } = watched(t, [opened]);
    commitToOrigin("hive.yaml", hiveFile); // After the card began, so the card's branch doesn't have it. That isn't a change of the card's.
    const commit = commitFiles(folder, "a.txt");
    gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...pull }) });
    const [status] = await pass(watch);
    if (typeof text === "string") assert.equal(status!.text, text);
    else assert.match(status!.text, text);
    assert.equal(status!.needsYou, needsYou);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), turnsOn ? [turnOn(commit)] : []);
    if (!needsYou) assert.equal((await pass(watch))[0]!.text, text);
    if (!needsYou) assert.equal(gh.merges().length, turnsOn ? 1 : 0, "only once");
    assert.equal(calls().length, 0);
  });
}

test("auto-merge isn't left on for a card whose last step failed, which may run again", async (t) => {
  const { folder, gh, watch, commitToOrigin } = watched(t, [handoff("pr", null)]);
  commitToOrigin("hive.yaml", "automerge: true");
  gh.set({ [BRANCH]: ghPull({ headRefOid: commitFiles(folder, "a.txt"), ...ON }) });
  assert.equal((await pass(watch))[0]!.text, `ready to merge, ${URL}, but pr failed: What pr said.`);
  assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF]);
});

/** Each row is what a card's pull request does to the repo's files, which are hive.yaml and a script to start with, and the protected file among them, or null with none. */
const TOUCHES: [what: string, change: (folder: string) => void, file: string | null, on?: boolean][] = [
  ["changes hive.yaml", (folder) => commitFiles(folder, "hive.yaml"), "hive.yaml"],
  ["changes hive.yaml, with auto-merge on", (folder) => commitFiles(folder, "hive.yaml"), "hive.yaml", true],
  ["deletes hive.yaml", (folder) => (rmSync(path.join(folder, "hive.yaml")), commitAll(folder)), "hive.yaml"],
  ["renames hive.yaml", (folder) => (git(folder, "mv", "hive.yaml", "other.yaml"), commitAll(folder)), "hive.yaml"],
  ["adds to .claude", (folder) => commitFiles(folder, ".claude/hooks/a.sh"), ".claude/hooks/a.sh"],
  ["makes .claude a link", (folder) => (symlinkSync("scripts", path.join(folder, ".claude")), commitAll(folder)), ".claude"],
  ["adds a workflow after 200 other files", (folder) => commitFiles(folder, ...Array.from({ length: 200 }, (_, i) => `.a/${i}.txt`), ".github/workflows/a b.yml"), ".github/workflows/a b.yml"],
  ["changes only files with names that are like those", (folder) => commitFiles(folder, "docs/hive.yaml", "docs/.claude/a.md", ".claude.md", ".github/workflows.md"), null],
];

for (const [what, change, file, on = false] of TOUCHES) {
  test(`a pull request that ${what} ${file === null ? "merges by itself" : "is the human's to merge"}`, async (t) => {
    const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
    commitToOrigin("hive.yaml", "automerge: true\n");
    git(folder, "pull", "--quiet", "--ff-only", "origin", "main");
    change(folder);
    const commit = git(folder, "rev-parse", "HEAD");
    const stands = async (pull: object) => {
      gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...(on ? ON : {}), ...pull }) });
      const [status] = await pass(watch);
      return [status!.text, status!.needsYou];
    };
    assert.deepEqual(await stands(RUNS), file === null ? [MERGES_ITSELF, false] : [`waits for the checks on ${URL}`, false]);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), file === null ? [turnOn(commit)] : on ? [TURN_OFF] : []);
    if (file !== null) assert.deepEqual(await stands({ autoMergeRequest: null }), [`ready to merge, ${URL}, but it changes ${file}, so it waits for you to merge it`, true]);
  });
}

test("a pull request with a protected file that auto-merge can't be turned off for is told of at once", async (t) => {
  const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  gh.set({ [BRANCH]: ghPull({ headRefOid: commitFiles(folder, ".claude/a.md"), ...RUNS, ...ON, refuses: "HTTP 502" }) });
  const [status] = await pass(watch);
  assert.deepEqual([status!.text, status!.needsYou], [`it changes .claude/a.md, so it waits for you to merge it, but auto-merge couldn't be turned off: HTTP 502, ${URL}`, true]);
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
    commitToOrigin("hive.yaml", "automerge: true");
    gh.set({ [BRANCH]: ghPull({ headRefOid: commitFiles(folder, "a.txt"), ...ON, ...problem }) });
    await pass(watch);
    await idle(watch);
    assert.equal(calls().length, 1);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF]);
    assert.ok(gh.merges()[0]!.at <= calls()[0]!.at, "before the session starts");

    const commit = commitFiles(folder, file);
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

/** Puts a gate on the pr step of the factory in `folder`. */
const gatePr = (folder: string) => swap(folder, "factory.yaml", "for the reviewer to check.\n", "for the reviewer to check.\n      gates: { ok: { prompt: Approve it., outputs: An approval. } }\n");

/** Each row is what the steps answer once the watch has sent a card back to pr, and what the Dashboard is told of how they ended. */
const ENDED: [what: string, claude: string[], did: string[], change?: (folder: string) => void][] = [
  ["go on until the last is done", REVIEWED, ["pr is done, on to review", "review is done, on to pr", "pr is done"]],
  ["ask", [answered("main", { status: "needs-human", handoff: "Which side?\nMore." })], ["pr asks you"]],
  ["fail", [answered("main", { status: "failed", handoff: "It can't be settled.\nMore." })], ["pr failed: It can't be settled."]],
  ["come to a gate", [fixed], ["pr is done, and waits for your answer"], gatePr],
  ["break the card down", [answered("main", { status: "done", handoff: "Too big.", slices: [SLICE] })], ["pr is done, and breaks the card down"]],
];

for (const [what, claude, did, change = () => {}] of ENDED) {
  test(`the Dashboard is told how the steps that the watch runs end when they ${what}`, async (t) => {
    const { checkout, folder, gh, watch } = watched(t, [{ ...opened, answers: ["approve"] }], claude); // Or it would wait at the gate.
    const factory = copyOfDefault(t);
    change(factory);
    saveRun({ ...readRun(folder)!, factory, issue: "https://linear.app/acme/issue/LAB-12" });
    gh.set({ [BRANCH]: ghPull(CONFLICT) });
    await pass(watch);
    await idle(watch);
    assert.deepEqual(didOf(checkout).slice(1), did.map((text) => `a-card: ${text}`));
  });
}

/** Each row is what a card is sent back for, and what GitHub says after each time: that it is put right, or not yet. */
const ROUNDS: [what: string, problem: object, after: object, stops: boolean][] = [
  ["a conflict that is settled each time", CONFLICT, { checks: [{ name: "tests", state: "QUEUED" }] }, false],
  ["a check that passes each time", FAILED, {}, false],
  ["a conflict that is never settled", CONFLICT, CONFLICT, true],
  ["a check that only runs again each time", FAILED, { checks: [{ name: "tests", state: "QUEUED" }] }, true],
];

for (const [what, problem, after, stops] of ROUNDS) {
  test(`${what} ${stops ? "stops at the limit" : "is put right however often it comes back"}`, async (t) => {
    const { gh, calls, watch } = watched(t, [opened], Array.from({ length: MOST_TIMES + 2 }, () => REVIEWED).flat());
    let status;
    for (let commit = 1; commit <= MOST_TIMES + 2; commit++) {
      gh.set({ [BRANCH]: ghPull({ ...problem, headRefOid: `c${commit}` }) });
      [status] = await pass(watch);
      await idle(watch);
      // After the agent's push, the pull request has a newer commit.
      if (after !== problem) gh.set({ [BRANCH]: ghPull({ ...after, headRefOid: `c${commit + 1}` }) });
      if (after !== problem) await pass(watch);
    }
    assert.equal(calls().length, REVIEWED.length * (stops ? MOST_TIMES : MOST_TIMES + 2));
    assert.match(status!.text, stops ? /5 tries haven't put it right$/ : /^pr is running/);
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

test("a card whose worktree goes as the watch looks at it is no longer listed", async (t) => {
  const { folder, calls, watch } = watched(t, []);
  // This git removes the worktree once it has been asked where the run is, as a hive that breaks the card down can.
  const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const bin = path.join(path.dirname(folder), "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\n"${git}" "$@" || exit\ncase "$*" in *--git-path*) rm -rf "${folder}";; esac\n`, { mode: 0o755 });
  setEnv(t, "PATH", `${bin}${path.delimiter}${process.env.PATH}`);
  assert.deepEqual(await pass(watch), []);
  assert.equal(calls().length, 0);
});

test("the watch says when a card's sub-issues are being made", async (t) => {
  const { folder, watch } = watched(t, [handoff("plan", END, { slices: [SLICE] })]);
  const free = lockRun(folder)!;
  t.after(free);
  assert.deepEqual((await pass(watch)).map(({ text, needsYou }) => [text, needsYou]), [["its sub-issues are being made", false]]);
});

/** The file that holds the run of the card in `folder`. */
const runFile = (folder: string) => git(folder, "rev-parse", "--path-format=absolute", "--git-path", "hive-run.json");

/** Each row is something that goes wrong with one card, and how the card stands then, or null when it is no card any more. */
const WRONG: [what: string, spoil: (folder: string, t: TestContext) => void, text: RegExp | null][] = [
  ["hive can't tell is running, since ps fails,", (folder, t) => (t.after(lockRun(folder)!), breakPs(t)), /^Couldn't tell whether this card is running, since ps failed: ps: no more processes$/],
  ["has a damaged run", (folder) => writeFileSync(runFile(folder), '{ "factory"'), /^The run in .*hive-run\.json can't be read/],
  ["has a run that hive trips over", (folder) => writeFileSync(runFile(folder), "{}"), /^hive itself went wrong: ./],
  ["lost its worktree, but for a folder that something made again", (folder) => (rmSync(folder, { recursive: true }), mkdirSync(`${folder}/node_modules`, { recursive: true })), null],
];

for (const [what, spoil, text] of WRONG) {
  test(`a card that ${what} doesn't keep the watch from the others`, async (t) => {
    const { checkout, folder, gh, watch } = watched(t, [opened]);
    const other = makeWorktree(checkout, "Other");
    saveRun({ ...newRun("Other", other.folder), handoffs: [opened] });
    const merged = { state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") };
    gh.set({ [BRANCH]: ghPull(text === null ? merged : {}), [other.branch]: ghPull() });
    spoil(folder, t);
    const stands = await pass(watch);
    assert.match(stands.find(({ card }) => card === "other")!.text, /^ready to merge/);
    const wrong = stands.find(({ card }) => card === "a-card");
    if (text === null) assert.equal(wrong, undefined);
    else assert.match(wrong!.text, text);
    assert.ok(wrong?.needsYou ?? true);
  });
}

test("a session that hive trips over waits for the human, and leaves the watch and the card's lock be", async (t) => {
  const { folder, gh, watch } = watched(t, [opened], [`{"type":"assistant","message":{"content":[null]}}\n{"type":"result","session_id":"main","structured_output":{"status":"done"}}`]);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  await pass(watch);
  await idle(watch);
  const [status] = await pass(watch);
  assert.match(status!.text, /^pr stopped: hive itself went wrong: ./);
  assert.ok(status!.needsYou && status!.resume);
  assert.notEqual(lockRun(folder), null);
});

test("a card whose repo was moved goes on from where it is now", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened]);
  writeFileSync(runFile(folder), JSON.stringify({ ...readRun(folder)!, folder: `${folder}-before` }));
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  await pass(watch);
  await idle(watch);
  assert.deepEqual(calls().map(({ cwd }) => cwd), [folder]);
});

test("a card that another hive has is left alone", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened]);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  const free = lockRun(folder)!;
  const [status] = await pass(watch);
  free();
  assert.equal(status!.needsYou, false);
  assert.equal(calls().length, 0);
});

test("a merged card whose run was saved before hive kept when it began is cleared away", async (t) => {
  const { folder, gh, watch } = watched(t, [opened]);
  saveRun({ ...readRun(folder)!, started: undefined });
  gh.set({ [BRANCH]: ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }) });
  assert.deepEqual(await pass(watch), []);
});

test("a card that merged is cleared away, with its branch", async (t) => {
  const { checkout, folder, gh, watch } = watched(t, [opened]);
  const merged: string[] = [];
  watch.on.merged = (card) => merged.push(card);
  gh.set({ [BRANCH]: ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }) });
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual(merged, ["a-card"]);
  assert.deepEqual(didOf(checkout), ["a-card: Merged, #1. Its worktree and branch are gone."]);
  assert.equal(readDid(checkout)[0]!.pull, "#1");
  assert.equal(existsSync(folder), false);
  assert.equal(git(checkout, "branch", "--list", BRANCH), "");
  assert.ok(existsSync(checkout));
});

const ISSUE = { number: 12, title: "A card", parent: { number: 10, title: "Export orders" } };
const LAB = { name: "LAB-12", link: "https://linear.app/acme/issue/LAB-12" };

/** A card from the issue LAB whose pull request is in `state`. Only its text says where it came from, as in the run of a sub-issue. `told` is what the watch says of the issue each time the card goes. */
function fromIssue(t: TestContext, state: "MERGED" | "CLOSED") {
  const card = watched(t, [opened]);
  saveRun({ ...readRun(card.folder)!, card: `LAB-12 A card\n\nLink: ${LAB.link}` });
  card.gh.set({ [BRANCH]: ghPull({ state, headRefOid: git(card.folder, "rev-parse", "HEAD") }) });
  const told: (Closing | null)[] = [];
  card.watch.on.merged = (_, __, closing) => told.push(closing);
  return { ...card, told };
}

test("the issue of a card that merged is closed, and no other", async (t) => {
  const { checkout, folder, watch, told } = fromIssue(t, "MERGED");
  const { changes } = closingLinear(t, ISSUE);
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual(didOf(checkout), ["LAB-12: Merged, #1. Its worktree and branch are gone."], "the card goes by its issue's name");
  assert.deepEqual(changes(), [{ issue: "id-12", state: "done" }]);
  assert.deepEqual(told, [{ ...LAB, closed: "now" }]);
  assert.equal(existsSync(folder), false);
});

test("the issue of a card whose pull request was closed without merging is left alone", async (t) => {
  const { watch, told } = fromIssue(t, "CLOSED");
  const { requests } = closingLinear(t, ISSUE);
  assert.match((await pass(watch))[0]!.text, /closed without merging/);
  assert.deepEqual([requests, told], [[], []]);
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
  });
}

/** Each row is an issue whose card's worktree is kept: what Linear answers, how the card stands, and what is said of the issue once the card goes. */
const WHILE_KEPT: [what: string, answer: (query: string) => object, text: RegExp, last: Closing | null][] = [
  ["closed", closing(ISSUE), /aren't committed\. LAB-12 is closed$/, { ...LAB, closed: "now" }],
  ["not closed", () => ({ errors: [{ message: "It is down." }] }), /aren't committed\. hive couldn't close LAB-12, so close it yourself: \S+LAB-12\nLinear couldn't give LAB-12: It is down\./, null],
];

for (const [what, answer, text, last] of WHILE_KEPT) {
  test(`the issue of a merged card whose worktree is kept is seen to only once when it is ${what}`, async (t) => {
    const { checkout, folder, watch, told } = fromIssue(t, "MERGED");
    const requests = fakeLinear(t, answer);
    const notes = path.join(folder, "notes.txt");
    writeFileSync(notes, "Mine");
    assert.match((await pass(watch))[0]!.text, text);
    const asked = requests.length;
    assert.match((await pass(newWatch(checkout)))[0]!.text, text, "a watch that was started since knows too");
    rmSync(notes);
    assert.deepEqual(await pass(watch), []);
    assert.equal(requests.length, asked);
    assert.deepEqual(told, [last]);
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

/** Makes a commit on top of the one `folder` is at, on no branch, and gives back its hash. */
function commitOn(folder: string): string {
  return git(folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "Mine");
}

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

test("the checkout's main follows origin's, whoever merged what, and keeps edits that aren't in the way", async (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  const watch = newWatch(checkout);
  const updated: string[] = [];
  watch.on.updated = (branch) => updated.push(branch);
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual(updated, [], "it has everything already");

  writeFileSync(path.join(checkout, "notes.txt"), "Mine");
  const latest = commitToOrigin("a.txt");
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual(updated, ["main"]);
  assert.equal(git(checkout, "rev-parse", "main"), latest);
  assert.ok(existsSync(path.join(checkout, "a.txt")));
  assert.equal(git(checkout, "status", "--porcelain"), "?? notes.txt");

  git(checkout, "update-ref", "HEAD", commitOn(checkout));
  assert.deepEqual(await pass(watch), [], "a commit of yours with nothing new on origin is no trouble");
  assert.deepEqual(didOf(checkout), ["repo: Has the latest main"]);
});

/** Each row is a change to a repo with hive's code in it, whether the watch runs that code, and whether it is out of date once it has looked. */
const CHANGES: [what: string, change: (repo: ReturnType<typeof clonedRepo>) => void, own: boolean, outOfDate: boolean][] = [
  ["a merge that changes src", ({ commitToOrigin }) => commitToOrigin("src/a.ts"), true, true],
  ["a merge that changes schemas", ({ commitToOrigin }) => commitToOrigin("schemas/a.json"), true, true],
  ["a merge that changes src, which the human pulled", ({ checkout, commitToOrigin }) => (commitToOrigin("src/a.ts"), git(checkout, "pull", "--quiet", "--ff-only")), true, true],
  ["a merge that changes only the README", ({ commitToOrigin }) => commitToOrigin("README.md"), true, false],
  ["an edit in src that isn't committed", ({ checkout }) => writeFileSync(path.join(checkout, "src/a.ts"), "Mine"), true, false],
  ["a merge that changes src, in a repo that its code isn't from,", ({ commitToOrigin }) => commitToOrigin("src/a.ts"), false, false],
];

for (const [what, change, own, outOfDate] of CHANGES) {
  test(`a watch is ${outOfDate ? "" : "not "}out of date after ${what}`, async (t) => {
    const repo = clonedRepo(t);
    repo.commitToOrigin("src/a.ts", "Before");
    git(repo.checkout, "pull", "--quiet", "--ff-only");
    const watch = own ? newWatch(repo.checkout, {}, repo.checkout) : newWatch(repo.checkout);
    assert.equal(isOutOfDate(watch), false);
    change(repo);
    assert.deepEqual(await pass(watch), []);
    assert.equal(isOutOfDate(watch), outOfDate);
  });
}

/** Each row is a git command that asks whether main is up to date, where a failure means no. */
for (const command of ["cat-file -e", "merge-base --is-ancestor"]) {
  test(`a git ${command} that a signal ended isn't taken as main being behind`, async (t) => {
    const { checkout } = clonedRepo(t);
    const before = git(checkout, "rev-parse", "main");
    const watch = newWatch(checkout);
    cutOffGit(t, command);
    const [status, ...others] = await pass(watch);
    assert.deepEqual(didOf(checkout), [], "nothing was pulled");
    assert.deepEqual(others, []);
    assert.equal(status?.card, "repo");
    assert.ok(status.needsYou && status.text.includes(command), status.text);
    assert.equal(git(checkout, "rev-parse", "main"), before);
  });
}

test("what the watches did is kept when another starts, but only the newest 100 lines", async (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  const before = Array.from({ length: 100 }, (_, i) => ({ time: new Date(i).toISOString(), name: "repo", text: `${i}` }));
  writeFileSync(path.join(checkout, ".git/hive-watch.jsonl"), before.map((line) => `${JSON.stringify(line)}\n`).join(""));
  commitToOrigin();
  await pass(newWatch(checkout));
  const did = readDid(checkout);
  assert.equal(did.map(({ text }) => text).join(), [...before.slice(1).map(({ text }) => text), "Has the latest main"].join());
  assert.deepEqual(did[0], before[1]);
  assert.ok(Math.abs(Date.parse(did.at(-1)!.time) - Date.now()) < 60_000);
});

test("a watch that can't note what it did goes on all the same", async (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  mkdirSync(path.join(checkout, ".git/hive-watch.jsonl.new"));
  const latest = commitToOrigin();
  assert.deepEqual(await pass(newWatch(checkout)), []);
  assert.equal(git(checkout, "rev-parse", "main"), latest);
  assert.deepEqual(didOf(checkout), []);
});

test("a watch that can't save its look for the panel goes on, and says the same", async (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  git(checkout, "switch", "--quiet", "--create", "mine");
  commitToOrigin("a.txt");
  const watch = newWatch(checkout);
  const before = await pass(watch);
  assert.equal(before.length, 1);
  mkdirSync(path.join(checkout, ".git/hive-watch.json.new"));
  assert.deepEqual(await pass(watch), before);
});

/** Each row is a checkout whose main can't follow origin's: how it got so, and the reason given. */
const BEHIND: [what: string, spoil: (checkout: string) => void, reason: RegExp][] = [
  ["another branch", (checkout) => git(checkout, "switch", "--quiet", "--create", "mine"), /^main isn't up to date, since the checkout is on mine$/],
  ["no branch", (checkout) => git(checkout, "switch", "--quiet", "--detach"), /^main isn't up to date, since the checkout is on no branch$/],
  ["commits of its own", (checkout) => git(checkout, "update-ref", "HEAD", commitOn(checkout)), /^main isn't up to date, since it has commits that aren't on GitHub$/],
  ["a new file in the way", (checkout) => writeFileSync(path.join(checkout, "a.txt"), "Mine"), /^main isn't up to date, since git can't pull it: [^]*a\.txt/],
  [
    "an ignored file in the way",
    (checkout) => {
      writeFileSync(path.join(checkout, ".git/info/exclude"), "a.txt");
      writeFileSync(path.join(checkout, "a.txt"), "Mine");
    },
    /^main isn't up to date, since git can't pull it: [^]*a\.txt/,
  ],
  ["no way to reach origin", (checkout) => git(checkout, "remote", "set-url", "origin", `${checkout}-gone`), /^GitHub couldn't be asked for the repo's default branch: ./],
];

for (const [what, spoil, reason] of BEHIND) {
  test(`a checkout with ${what} is left as it is, and the watch says why`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    spoil(checkout);
    commitToOrigin("a.txt");
    const file = path.join(checkout, "a.txt");
    const state = () => [git(checkout, "rev-parse", "HEAD", "main"), git(checkout, "status", "--porcelain"), existsSync(file) && readFileSync(file, "utf8")];
    const before = state();
    const [status, ...others] = await pass(newWatch(checkout));
    assert.deepEqual(others, []);
    assert.equal(status!.card, "repo");
    assert.equal(status!.folder, checkout);
    assert.match(status!.text, reason);
    assert.ok(status!.needsYou && !status!.resume);
    assert.deepEqual(state(), before);
  });
}
