import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { Closing } from "../src/card.ts";
import { END } from "../src/factory.ts";
import { appendLine, readDid } from "../src/log.ts";
import { MOST_TIMES } from "../src/run.ts";
import type { Handoff } from "../src/step.ts";
import { git, holdOf, lockRun, readRun, saveRun } from "../src/store.ts";
import { isOutOfDate, newWatch, pass } from "../src/watch.ts";
import type { Watch } from "../src/watch.ts";
import { cardName, makeWorktree, worktreesOf } from "../src/worktree.ts";
import { answered, breakPs, clonedRepo, closing, closingLinear, commands, commitAll, copyOfDefault, cutOffGit, didOf, fakeClaude, fakeGh, fakeLinear, ghLink, ghPull, linearWith, newRun, setEnv, swap } from "./fake-claude.ts";
import type { Told } from "./fake-claude.ts";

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

/** Ends once the watch has no card left that it works on, with those that one of them has started meanwhile. */
const idle = async (watch: Watch) => {
  while (watch.working.size > 0) await Promise.all(watch.working.values());
};

const SLICE = { title: "Download a CSV", text: "A button.", needs: [] };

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

/** Each row is where a card had got to that the human has stopped, what is wrong with its pull request, whether it is on its branch, how it stands, and whether `hive answer` goes on with it too. */
const HELD: [where: string, handoffs: Handoff[], problem: object, onBranch: boolean, text: string, answer: boolean][] = [
  ["partway through a fix", [...sentBack(1), handoff("pr", "review")], CONFLICT, true, `stopped by you before review was done, ${URL}`, true],
  ["at its end, with a conflict", [opened], CONFLICT, true, `stopped by you after pr was done, ${URL}`, false],
  ["at its end, with a failed check", [opened], FAILED, true, `stopped by you after pr was done, ${URL}`, false],
  ["partway through a fix, on no branch", [...sentBack(1), handoff("pr", "review")], CONFLICT, false, `stopped by you before review was done ${NOTE}`, true],
];

for (const [where, handoffs, problem, onBranch, text, answer] of HELD) {
  test(`a card that the human stopped ${where} is left stopped`, async (t) => {
    const { folder, gh, calls, watch } = watched(t, handoffs);
    gh.set({ [BRANCH]: ghPull(problem) });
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

test("a card that was stopped at its end is sent back for a conflict once the stop is lifted", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened]);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  holdOf(folder).put();
  await pass(watch);
  await idle(watch);
  assert.equal(calls().length, 0);
  holdOf(folder).lift();
  const [status] = await pass(watch);
  await idle(watch);
  assert.match(status!.text, /^pr is running, .* conflicts with main$/);
  assert.equal(calls().length, 1);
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
  ["isn't turned on for a file that only the hive.yaml on the default branch lists", "automerge: true\nautomerge-except: [a.txt]", {}, false, `ready to merge, ${URL}, but it changes a.txt, so it waits for you to merge it`, true],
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

const LISTED = "automerge: true\nautomerge-except: [infra.d/, .claude/, .github/workflows/]\n";
const NO_LIST = "automerge: true\n";

/** Each row is what a card's pull request does to the repo's files, which are a hive.yaml and a script to start with, and the protected file among them, or null with none. The hive.yaml is LISTED unless the row gives another. */
const TOUCHES: [what: string, change: (folder: string) => void, file: string | null, on?: boolean, hiveFile?: string][] = [
  ["changes hive.yaml", (folder) => commitFiles(folder, "hive.yaml"), "hive.yaml"],
  ["changes hive.yaml, with auto-merge on", (folder) => commitFiles(folder, "hive.yaml"), "hive.yaml", true],
  ["deletes hive.yaml", (folder) => (rmSync(path.join(folder, "hive.yaml")), commitAll(folder)), "hive.yaml"],
  ["renames hive.yaml", (folder) => (git(folder, "mv", "hive.yaml", "other.yaml"), commitAll(folder)), "hive.yaml"],
  ["adds to .claude", (folder) => commitFiles(folder, ".claude/hooks/a.sh"), ".claude/hooks/a.sh"],
  ["makes .claude a link", (folder) => (symlinkSync("scripts", path.join(folder, ".claude")), commitAll(folder)), ".claude"],
  ["adds a workflow after 200 other files", (folder) => commitFiles(folder, ...Array.from({ length: 200 }, (_, i) => `.a/${i}.txt`), ".github/workflows/a b.yml"), ".github/workflows/a b.yml"],
  ["adds to a folder that the list names, with auto-merge on", (folder) => commitFiles(folder, "infra.d/a.md"), "infra.d/a.md", true],
  ["makes a folder that the list names a link", (folder) => (symlinkSync("scripts", path.join(folder, "infra.d")), commitAll(folder)), "infra.d"],
  ["changes only files with names that are like those", (folder) => commitFiles(folder, "docs/hive.yaml", "docs/.claude/a.md", ".claude.md", ".github/workflows.md", "infra.d-old/a.md", "infraxd/a.md", "a/infra.d/b.md"), null],
  ["changes hive.yaml, with no list", (folder) => commitFiles(folder, "hive.yaml"), "hive.yaml", false, NO_LIST],
  ["adds to .claude and a workflow, with no list", (folder) => commitFiles(folder, ".claude/hooks/a.sh", ".github/workflows/a.yml"), null, false, NO_LIST],
];

for (const [what, change, file, on = false, hiveFile = LISTED] of TOUCHES) {
  test(`a pull request that ${what} ${file === null ? "merges by itself" : "is the human's to merge"}`, async (t) => {
    const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
    commitToOrigin("hive.yaml", hiveFile);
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
  commitToOrigin("hive.yaml", LISTED);
  gh.set({ [BRANCH]: ghPull({ headRefOid: commitFiles(folder, ".claude/a.md"), ...RUNS, ...ON, refuses: "HTTP 502" }) });
  const [status] = await pass(watch);
  assert.deepEqual([status!.text, status!.needsYou], [`it changes .claude/a.md, so it waits for you to merge it, but auto-merge couldn't be turned off: HTTP 502, ${URL}`, true]);
});

test("auto-merge is turned off for a card that the human stopped, and on again once the stop is lifted", async (t) => {
  const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  const commit = commitFiles(folder, "a.txt");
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

/** What the watches did that is about the card, the issue, the machine or the repo called `name`. */
const didFor = (checkout: string, name: string) => didOf(checkout).filter((line) => line.startsWith(`${name}: `));

/** Puts a gate on the pr step of the factory in `folder`. */
const gatePr = (folder: string) => swap(folder, "factory.yaml", "for the reviewer to check.\n", "for the reviewer to check.\n      gates: { ok: { prompt: Approve it., outputs: An approval. } }\n");

/** Each row is what the steps answer once the watch has sent a card back to pr, and what the Dashboard is told of how they ended. */
const ENDED: [what: string, claude: string[], did: string[], change?: (folder: string) => void][] = [
  ["go on until the last is done", REVIEWED, ["pr is done, on to review", "review is done, on to pr", "pr is done"]],
  ["ask", [answered("main", { status: "needs-human", handoff: "Which side?\nMore." })], ["pr asks you"]],
  ["fail", [answered("main", { status: "failed", handoff: "It can't be settled.\nMore." })], ["pr failed: It can't be settled."]],
  ["come to a gate", [fixed], ["pr is done, and waits for your answer"], gatePr],
  ["break the card down", [answered("main", { status: "done", handoff: "Too big.", slices: [SLICE] }), answered("main", { status: "needs-human", handoff: "Which side?" })], ["pr is done, and breaks the card down", "Broken down into 1 sub-issue. Its worktree and branch are gone."]],
];

for (const [what, claude, did, change = () => {}] of ENDED) {
  test(`the Dashboard is told how the steps that the watch runs end when they ${what}`, async (t) => {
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

/** A tracker, as the watch goes on from one of its issues to the next. */
interface Chained {
  /** What it calls an issue, and the issue's link, in the place `home` when that isn't the one that most are in. */
  name: (number: number) => string;
  link: (number: number, home?: string) => string;
  /** What it calls the place that an issue is in. */
  place: string;
  /** Stands in for it as it has `issues`, which `fails` can spoil as linearWith has it, and gives back what it was asked. */
  tell: (t: TestContext, gh: ReturnType<typeof fakeGh>, issues: Told[], fails?: RegExp) => ReturnType<typeof linearWith>;
  /** The change that it is asked for to move an issue to In Progress, when it has that. */
  begins?: (number: number) => object;
}

const LINEAR: Chained = {
  name: (number) => `LAB-${number}`,
  link: (number) => `https://linear.app/acme/issue/LAB-${number}`,
  place: "team",
  tell: (t, _, issues, fails) => linearWith(t, issues, fails),
  begins: (number) => ({ issue: `id-${number}`, state: "progress" }),
};
const GITHUB: Chained = {
  name: (number) => `#${number}`,
  link: ghLink,
  place: "repo",
  tell: (_, gh, issues) => {
    gh.tell(issues);
    return { requests: [], changes: () => [...gh.closes().map((issue) => ({ issue, state: "done" })), ...gh.makes()] };
  },
};

/** A card from issue 12 of `tracker` whose pull request is in `state`. Only its text says where it came from, as in the run of a sub-issue. `told` is what the watch says of the issue each time the card goes. */
function fromIssue(t: TestContext, state: "MERGED" | "CLOSED", claude = [fixed], code = 0, tracker = LINEAR) {
  const card = watched(t, [opened], claude, code);
  saveRun({ ...readRun(card.folder)!, card: `${tracker.name(12)} A card\n\nLink: ${tracker.link(12)}` });
  card.gh.set({ [BRANCH]: ghPull({ state, headRefOid: git(card.folder, "rev-parse", "HEAD") }) });
  const told: (Closing | null)[] = [];
  card.watch.on.merged = (_, __, closing) => told.push(closing);
  return { ...card, told };
}

for (const held of [false, true]) {
  test(`the issue of a card that merged${held ? " while the human had it stopped" : ""} is closed, and no other`, async (t) => {
    const { checkout, folder, watch, told } = fromIssue(t, "MERGED");
    const { changes } = linearWith(t, [ISSUE, { ...ISSUE.parent, subIssues: [ISSUE, { number: 11, title: "Other card" }] }]);
    if (held) holdOf(folder).put();
    assert.deepEqual(await pass(watch), []);
    assert.deepEqual(didOf(checkout), ["LAB-12: Merged, #1. Its worktree and branch are gone."], "the card goes by its issue's name");
    assert.deepEqual(changes(), [{ issue: "id-12", state: "done" }]);
    assert.deepEqual(told, [{ ...LAB, closed: "now" }]);
    assert.equal(existsSync(folder), false);
  });
}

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
    assert.deepEqual(didOf(checkout), ["LAB-12: Couldn't be closed, so nothing that it blocks was started", "LAB-12: Merged, #1. Its worktree and branch are gone."]);
  });
}

const CLOSES_PARENT = "LAB-10 is closed, since its last open sub-issue, LAB-12, has merged: https://linear.app/acme/issue/LAB-10";
/** The queries that read the parent, and those that close it. */
const READS_PARENT = /"id":"LAB-10"/;
const ENDS_PARENT = /"issue":"id-10"/;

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
    assert.match((await pass(watch))[0]!.text, text);
    const asked = requests.length;
    assert.match((await pass(next))[0]!.text, text, "a watch that was started since knows too");
    rmSync(notes);
    assert.deepEqual(await pass(watch), []);
    assert.equal(requests.length, asked);
    assert.deepEqual(told, [last]);
    assert.equal(lines.length, parent === null ? 0 : 1, lines.join("\n"));
    if (parent !== null) assert.match(lines[0]!, parent);
    assert.equal(didOf(checkout).filter((line) => line.startsWith("LAB-10: ")).length, lines.length);
  });
}

/** The issue that the merged card came from, and one that waits for it. */
const FIRST: Told = { number: 12, title: "A card" };
const NEXT: Told = { number: 13, title: "Next card", state: "backlog", blockers: [FIRST] };
const ORDERS: Told = { number: 10, title: "Export orders" };
const LOGIN: Told = { number: 9, title: "Log in" };
const mergedOf = ({ name }: Chained) => `${name(12)}: Merged, #1. Its worktree and branch are gone.`;
const MERGED = mergedOf(LINEAR);
const asks = answered("main", { status: "needs-human", handoff: "Which one?" });

/** The card of issue 12, whose pull request has merged, in a `tracker` that has `issues` too, which `fails` can spoil as linearWith has it. `said` is what the watch says of them. Its steps ask the human, once `go` lets them. */
function chain(t: TestContext, issues: Told[], { first = FIRST, fails, claude = [asks], code = 0, tracker = LINEAR }: { first?: Told; fails?: RegExp; claude?: string[]; code?: number; tracker?: Chained } = {}) {
  const card = fromIssue(t, "MERGED", claude, code, tracker);
  const factory = copyOfDefault(t);
  saveRun({ ...readRun(card.folder)!, factory });
  const said: string[] = [];
  card.watch.on.chained = (text) => said.push(text);
  const gate = path.join(path.dirname(card.checkout), "go");
  // It ends too once the test has, which takes the folder away.
  commands(t, { claude: `while [ -d "${path.dirname(gate)}" ] && [ ! -e "${gate}" ]; do sleep 0.05; done\nPATH="${process.env.PATH}" exec claude "$@"` });
  const go = async () => {
    writeFileSync(gate, "");
    await idle(card.watch);
  };
  return { ...card, ...tracker.tell(t, card.gh, [first, ...issues], fails), factory, said, go };
}

const folderOf = (checkout: string, name: string) => path.join(`${checkout}-worktrees`, name);

/** Each row is the issues that a merged one blocked, all of which are free now, whether it was closed by the time the watch looked, and their tracker, when that isn't Linear. */
const FREED: [what: string, issues: Told[], closed?: boolean, tracker?: Chained][] = [
  ["an issue in triage", [{ ...NEXT, state: "triage" }]],
  ["an issue in the backlog", [NEXT]],
  ["an issue that is to do", [{ ...NEXT, state: "unstarted" }]],
  ["an issue that is in progress", [{ ...NEXT, state: "started" }]],
  ["an issue that a closed one blocked too", [{ ...NEXT, blockers: [{ ...LOGIN, closed: true }, FIRST] }]],
  ["a sub-issue", [{ ...NEXT, parent: ORDERS }]],
  ["two issues", [NEXT, { ...NEXT, number: 14 }]],
  ["an issue whose blocker was closed already", [NEXT], true],
  ["an open GitHub issue", [NEXT], false, GITHUB],
  ["a GitHub sub-issue", [{ ...NEXT, parent: ORDERS }], false, GITHUB],
  ["two GitHub issues", [NEXT, { ...NEXT, number: 14 }], false, GITHUB],
  ["a GitHub issue whose blocker was closed already", [NEXT], true, GITHUB],
];

for (const [what, issues, closed = false, tracker = LINEAR] of FREED) {
  test(`a merge starts ${what}`, async (t) => {
    const { checkout, folder, factory, watch, said, calls, changes, go } = chain(t, issues, { first: { ...FIRST, closed }, tracker });
    const { name, begins } = tracker;
    const cardOf = (number: number) => cardName(`${name(number)} Next card`);
    const stands = await pass(watch);
    assert.deepEqual(stands.map(({ card }) => card), issues.map(({ number }) => cardOf(number)));
    for (const { text, needsYou } of stands) assert.deepEqual([/^plan is running, since \d\d:\d\d$/.test(text), needsYou], [true, false], text);
    assert.equal(existsSync(folder), false, "the merged one is cleared away");

    await go();
    const moved = begins === undefined ? [] : issues.filter(({ state }) => state !== "started");
    const moves = [...(closed ? [] : [{ issue: "id-12", state: "done" }]), ...moved.map(({ number }) => begins!(number))];
    const sorted = (list: object[]) => list.map((item) => JSON.stringify(item)).sort();
    assert.deepEqual(sorted(changes()), sorted(moves));
    for (const { number } of issues) {
      const own = folderOf(checkout, cardOf(number));
      const run = readRun(own)!;
      assert.equal(git(own, "branch", "--show-current"), `card/${cardOf(number)}`);
      assert.deepEqual([run.factory, run.card.split("\n")[0], run.handoffs.length], [factory, `${name(number)} Next card`, 1]);
      assert.ok(said.includes(`${name(number)} has started, since ${name(12)} has merged and nothing blocks it any more. It runs in ${own}, on the branch card/${cardOf(number)}.`), said.join("\n"));
    }
    for (const { number } of moved) assert.ok(said.includes(`${name(number)} is now In Progress.`), said.join("\n"));
    assert.equal(said.length, issues.length + moved.length);
    assert.deepEqual(calls().map(({ cwd }) => cwd).sort(), issues.map(({ number }) => folderOf(checkout, cardOf(number))));
    const did = didOf(checkout);
    assert.deepEqual(did.slice(0, issues.length + 1), [...issues.map(({ number }) => `${name(number)}: Started, since ${name(12)} has merged`), mergedOf(tracker)]);
    assert.deepEqual(did.slice(issues.length + 1).sort(), issues.map(({ number }) => `${name(number)}: plan asks you`), "in whichever order they end");
  });
}

/** Has a card in the repo already that started from issue 13, when that was called `title`. */
const cardBefore = (title: string) => (checkout: string, { name, link }: Chained): string => {
  const card = `${name(13)} ${title}\n\nLink: ${link(13)}/then`;
  const { folder } = makeWorktree(checkout, card);
  saveRun({ ...newRun(card, folder), handoffs: [handoff("plan", null, { needsHuman: true })] });
  return folder;
};

/** Each row is an issue that a merged one blocked and that isn't to be started, in either tracker, and why the watch says it left it. */
const LEFT: [what: string, differs: Partial<Told>, reason: (tracker: Chained) => string, before?: (checkout: string, tracker: Chained) => void][] = [
  ["is closed", { closed: true, state: "completed" }, () => "it is closed"],
  ["is still blocked", { blockers: [FIRST, LOGIN, ORDERS] }, ({ name }) => `it waits for ${name(9)} and ${name(10)}`],
  ["is a part of a blocked one", { parent: { ...ORDERS, blockers: [LOGIN] } }, ({ name }) => `it waits for ${name(9)}`],
  ["has sub-issues", { subIssues: [LOGIN] }, () => "it has sub-issues of its own"],
  ["is in another team or repo", { team: "other" }, ({ place }) => `it is in another ${place}`],
  ["has a card", {}, () => "it has a card already", cardBefore("Next card")],
  ["has a card from before it was renamed", {}, () => "it has a card already", cardBefore("What it was called")],
  ["has a card whose run is damaged", {}, () => "it has a card already", (checkout, tracker) => writeFileSync(runFile(cardBefore("What it was called")(checkout, tracker)), "{}")],
];

for (const [what, differs, reason, before = () => {}] of LEFT) {
  for (const [called, tracker] of [["Linear", LINEAR], ["GitHub", GITHUB]] as const) {
    test(`a merge leaves a ${called} issue alone that ${what}`, async (t) => {
      const { checkout, folder, watch, said, calls, changes, go } = chain(t, [{ ...NEXT, ...differs }], { tracker });
      before(checkout, tracker);
      const others = worktreesOf(checkout).worktrees.filter((worktree) => worktree.folder !== folder);
      await pass(watch);
      await go();
      assert.deepEqual(worktreesOf(checkout).worktrees, others, "the merged one goes, and none comes");
      assert.deepEqual([calls(), changes()], [[], [{ issue: "id-12", state: "done" }]]);
      const { name, link } = tracker;
      assert.deepEqual(said, [`hive didn't start ${name(13)} after ${name(12)} merged, since ${reason(tracker)}: ${link(13, differs.team)}`]);
      assert.deepEqual(didOf(checkout), [`${name(13)}: Not started after ${name(12)} merged, since ${reason(tracker)}`, mergedOf(tracker)]);
    });
  }
}

test("an issue that two cards blocked is started once when both have merged by the same look", async (t) => {
  const { checkout, gh, watch, said, calls, go } = chain(t, [ORDERS, { ...NEXT, blockers: [FIRST, ORDERS] }]);
  const { folder, branch } = makeWorktree(checkout, "Other");
  saveRun({ ...newRun("LAB-10 Export orders\n\nLink: https://linear.app/acme/issue/LAB-10", folder), handoffs: [opened] });
  const merged = ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") });
  gh.set({ [BRANCH]: merged, [branch]: merged });
  assert.deepEqual((await pass(watch)).map(({ card }) => card), ["lab-13-next-card"]);
  await go();
  assert.equal(said.filter((text) => text.startsWith("LAB-13 has started, ")).length, 1, said.join("\n"));
  assert.equal(calls().length, 1);
});

/**
 * The merged card of LAB-12, which is a part of LAB-10 as LAB-11 is. `parent`,
 * `first` and `sister` are what differs in each, and `more` are other issues.
 * `lines` is what the watch says of LAB-10, and `noted` what it notes of it.
 * `mergeSister` gives LAB-11 a card that has merged too, and gives back its
 * folder.
 */
function family(t: TestContext, { parent = {}, first = {}, sister = { closed: true }, more = [], fails }: { parent?: Partial<Told>; first?: Partial<Told>; sister?: Partial<Told>; more?: Told[]; fails?: RegExp } = {}) {
  const other: Told = { number: 11, title: "Sister card", ...sister };
  const card = chain(t, [{ ...ORDERS, ...parent, subIssues: [FIRST, other] }, { ...other, parent: ORDERS }, ...more], { first: { ...FIRST, ...first, parent: ORDERS }, ...(fails && { fails }) });
  const lines: string[] = [];
  card.watch.on.parent = (text) => lines.push(text);
  const noted = () => didOf(card.checkout).filter((line) => line.startsWith("LAB-10: "));
  const mergeSister = () => {
    const { folder, branch } = makeWorktree(card.checkout, "Sister card");
    saveRun({ ...newRun("LAB-11 Sister card\n\nLink: https://linear.app/acme/issue/LAB-11", folder), factory: card.factory, handoffs: [opened] });
    const merged = ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") });
    card.gh.set({ [BRANCH]: merged, [branch]: merged });
    return folder;
  };
  return { ...card, lines, noted, mergeSister };
}

const NOTES_PARENT = "LAB-10: Closed, since its last open sub-issue, LAB-12, has merged";
const DONE = (number: number) => ({ issue: `id-${number}`, state: "done" });
/** An issue that the parent blocks. */
const AFTER: Told = { ...NEXT, blockers: [ORDERS] };

/** Each row is how a parent stands whose last open sub-issue has merged, and whether the watch waits to start again. */
const LAST_PART: [what: string, differs: Parameters<typeof family>[1], restarting?: boolean][] = [
  ["its other sub-issue is done", {}],
  ["its other sub-issue is canceled", { sister: { state: "canceled" } }],
  ["the merged one was closed by the time the watch looked", { first: { closed: true } }],
  ["the watch waits to start again", {}, true],
];

for (const [what, differs, restarting = false] of LAST_PART) {
  test(`a merge closes the parent that it was the last open part of when ${what}`, async (t) => {
    const { folder, watch, changes, lines, noted } = family(t, differs);
    watch.restarting = restarting;
    assert.deepEqual([await pass(watch), await pass(watch)], [[], []]);
    assert.deepEqual(changes(), [...(differs?.first?.closed ? [] : [DONE(12)]), DONE(10)]);
    assert.deepEqual([lines, noted()], [[CLOSES_PARENT], [NOTES_PARENT]]);
    assert.equal(existsSync(folder), false);
  });
}

/** Each row is a parent that a merge leaves as it is. */
const LEFT_PARENT: [what: string, differs: Parameters<typeof family>[1]][] = [
  ["has another open sub-issue", { sister: {} }],
  ["is closed already", { parent: { closed: true } }],
  ["is closed while another sub-issue is open, and blocks an issue", { parent: { closed: true }, sister: {}, more: [AFTER] }],
];

for (const [what, differs] of LEFT_PARENT) {
  test(`a merge leaves a parent alone that ${what}, and says nothing of it`, async (t) => {
    const { folder, watch, changes, lines, noted } = family(t, differs);
    assert.deepEqual(await pass(watch), []);
    assert.deepEqual([changes(), lines, noted()], [[DONE(12)], [], []]);
    assert.equal(existsSync(folder), false);
  });
}

test("a parent whose last two open sub-issues merge by the same look is closed once, and that is said once", async (t) => {
  const { watch, changes, lines, noted, mergeSister } = family(t, { sister: {} });
  mergeSister();
  assert.deepEqual(await pass(watch), []);
  assert.equal(changes().filter((change) => isDeepStrictEqual(change, DONE(10))).length, 1);
  assert.equal(changes().length, 3);
  assert.deepEqual([lines.length, noted().length], [1, 1], lines.join("\n"));
  assert.match(lines[0]!, /^LAB-10 is closed, since its last open sub-issue, LAB-1[12], has merged: /);
});

/** Each row is why a parent isn't closed: the queries that fail, the reason given, and whether its other sub-issue merges by the same look. */
const PARENT_FAILS: [what: string, fails: RegExp, why: string, both?: boolean][] = [
  ["can't be read", READS_PARENT, "Linear couldn't give LAB-10: It is down."],
  ["can't be closed", ENDS_PARENT, "Linear couldn't close LAB-10: It is down."],
  ["can't be closed after two of its sub-issues merged by the same look", ENDS_PARENT, "Linear couldn't close LAB-10: It is down.", true],
];

for (const [what, fails, why, both = false] of PARENT_FAILS) {
  test(`when a parent ${what}, the watch says so once, and the merged card is cleared away all the same`, async (t) => {
    const { folder, watch, said, lines, noted, mergeSister } = family(t, { fails, sister: { closed: !both }, more: [AFTER] });
    const folders = [folder, ...(both ? [mergeSister()] : [])];
    assert.deepEqual([await pass(watch), await pass(watch)], [[], []], "nothing that it blocks has a card");
    assert.deepEqual(folders.map((gone) => existsSync(gone)), folders.map(() => false));
    assert.deepEqual([lines.length, noted().length, said], [1, 1, []], lines.join("\n"));
    const part = /which (LAB-1[12]) is/.exec(lines[0]!)?.[1];
    assert.ok(lines[0]!.startsWith(`hive couldn't read or close LAB-10, which ${part} is a part of. Close it yourself once all its sub-issues are closed: https://linear.app/acme/issue/LAB-10\n${why}`), lines[0]);
    assert.ok(lines[0]!.endsWith("\nhive started nothing that LAB-10 blocks. Once it is closed, start that with hive run."), lines[0]);
    assert.equal(noted()[0], `LAB-10: Couldn't be read or closed after ${part}, a part of it, merged, so nothing that it blocks was started: ${why}`);
  });
}

/** Each row is a parent whose last open sub-issue has merged, and whether the other one merges by the same look. */
const PARENT_FREES: [what: string, differs: Parameters<typeof family>[1], both?: boolean][] = [
  ["the merge closes", {}],
  ["was closed already", { parent: { closed: true } }],
  ["is in another team than the merged card's issue", { parent: { team: "other" } }],
  ["had its last two sub-issues merge by the same look", { sister: {} }, true],
];

for (const restarting of [false, true]) {
  for (const [what, differs, both = false] of PARENT_FREES) {
    test(`what a parent blocked that ${what} is started once${restarting ? " by the next watch, when this one waits to start again" : ""}`, async (t) => {
      const { checkout, factory, watch, said, lines, calls, go, mergeSister } = family(t, { ...differs, more: [AFTER] });
      if (both) mergeSister();
      await go();
      watch.restarting = restarting;
      let stands = await pass(watch);
      let last = watch;
      if (restarting) {
        assert.deepEqual([stands, said, calls()], [[], [], []]);
        last = newWatch(checkout, { ...watch.on });
        stands = await pass(last);
      }
      await idle(last);
      assert.deepEqual(stands.map(({ card }) => card), ["lab-13-next-card"]);
      await pass(last);
      const own = folderOf(checkout, "lab-13-next-card");
      assert.deepEqual([calls().map(({ cwd }) => cwd), readRun(own)!.factory], [[own], factory]);
      assert.deepEqual([...said].sort(), ["LAB-13 is now In Progress.", `LAB-13 has started, since LAB-10 is closed and nothing blocks it any more. It runs in ${own}, on the branch card/lab-13-next-card.`].sort());
      assert.ok(didOf(checkout).includes("LAB-13: Started, since LAB-10 is closed"), didOf(checkout).join("\n"));
      assert.equal(lines.length, differs?.parent?.closed ? 0 : 1, "one that was closed already isn't said to be closed");
    });
  }
}

/** Each row is an issue that a parent blocked and that isn't to be started, and why the watch says it left it. */
const PARENT_LEAVES: [what: string, differs: Partial<Told>, reason: string, parent?: Partial<Told>][] = [
  ["is still blocked", { blockers: [ORDERS, LOGIN] }, "it waits for LAB-9"],
  ["is in the parent's team but not in the merged card's", { team: "other" }, "it is in another team", { team: "other" }],
];

for (const [what, differs, reason, parent = {}] of PARENT_LEAVES) {
  test(`an issue that a parent blocked is left alone when it ${what}`, async (t) => {
    const { checkout, watch, said } = family(t, { parent, more: [{ ...AFTER, ...differs }] });
    assert.deepEqual(await pass(watch), []);
    assert.deepEqual(said, [`hive didn't start LAB-13 after LAB-10 was closed, since ${reason}: https://linear.app/acme/issue/LAB-13`]);
    assert.ok(didOf(checkout).includes(`LAB-13: Not started after LAB-10 was closed, since ${reason}`), didOf(checkout).join("\n"));
  });
}

test("an issue that both a parent and its merged sub-issue blocked is started once, and nothing says that it wasn't", async (t) => {
  const { checkout, watch, said, calls, go } = family(t, { more: [{ ...NEXT, blockers: [FIRST, ORDERS] }] });
  await go();
  assert.deepEqual((await pass(watch)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(watch);
  assert.deepEqual([said.length, said.filter((line) => line.startsWith("LAB-13 has started, ")).length, calls().length], [2, 1, 1], said.join("\n"));
  assert.equal(didOf(checkout).filter((line) => line.startsWith("LAB-13: Not started")).length, 0);
});

/** The queries for what the issue with this number blocks. */
const readsBlocked = (number: number) => new RegExp(`\\brelations\\([^]*"id":"id-${number}"`);

for (const [number, started] of [[10, 13], [12, 14]] as const) {
  test(`when what LAB-${number} blocked can't be read, the watch says so once, and starts what the ${number === 10 ? "sub-issue" : "parent"} blocked`, async (t) => {
    const { folder, watch, said, lines, go } = family(t, { fails: readsBlocked(number), more: [NEXT, { ...AFTER, number: 14 }] });
    await go();
    assert.deepEqual((await pass(watch)).map(({ card }) => card), [`lab-${started}-next-card`]);
    await idle(watch);
    await pass(watch);
    assert.deepEqual([said.length, lines, existsSync(folder)], [3, [CLOSES_PARENT], false], said.join("\n"));
    const unread = said.filter((line) => line.startsWith(`hive couldn't read what LAB-${number} blocks, so it started none of that. `));
    assert.equal(unread.length, 1, said.join("\n"));
  });
}

test("a watch that is stopped between closing a parent and starting what that blocked leaves it to the next one", async (t) => {
  const { checkout, folder, watch, said, lines, calls, go } = family(t, { more: [AFTER] });
  await go();
  const stop = new AbortController();
  const linear = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (stop.signal.aborted || !readsBlocked(10).test(init.body as string)) return linear(url, init);
    stop.abort();
    return Promise.reject(new TypeError("fetch failed"));
  });
  await pass(watch, stop.signal);
  assert.deepEqual([said, calls(), lines, existsSync(folder)], [[], [], [CLOSES_PARENT], true]);
  const next = newWatch(checkout, { ...watch.on });
  assert.deepEqual((await pass(next)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(next);
  await pass(next);
  assert.deepEqual([said.length, calls().length, lines, existsSync(folder)], [2, 1, [CLOSES_PARENT], false], said.join("\n"));
});

test("what a parent blocked is started by the next watch, also when the merge could be saved for that only after the parent was closed", async (t) => {
  const { checkout, folder, watch, lines, calls, go } = family(t, { more: [AFTER] });
  await go();
  watch.restarting = true;
  const inTheWay = path.join(checkout, ".git/hive-merged-a-card.json.new");
  mkdirSync(inTheWay);
  assert.match((await pass(watch))[0]!.text, /can't be saved/);
  assert.deepEqual([lines, existsSync(folder)], [[CLOSES_PARENT], true]);
  rmSync(inTheWay, { recursive: true });
  assert.deepEqual([await pass(watch), existsSync(folder)], [[], false]);
  const next = newWatch(checkout, { ...watch.on });
  assert.deepEqual((await pass(next)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(next);
  assert.deepEqual([calls().length, lines], [1, [CLOSES_PARENT]]);
});

test("a parent that can't be closed is said only once while the merged card is kept, as what it blocked can't be saved", async (t) => {
  const { checkout, folder, watch, lines, noted } = family(t, { fails: ENDS_PARENT });
  watch.restarting = true;
  const inTheWay = path.join(checkout, ".git/hive-merged-a-card.json.new");
  mkdirSync(inTheWay);
  for (let look = 0; look < 2; look++) assert.match((await pass(watch))[0]!.text, /can't be saved/);
  rmSync(inTheWay, { recursive: true });
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual([existsSync(folder), lines.length, noted().length], [false, 1, 1]);
});

for (const restarting of [false, true]) {
  test(`a watch that is stopped as it sees to a parent${restarting ? " while it waits to start again" : ""} says nothing of it, and the next one closes it`, async (t) => {
    const { checkout, folder, watch, changes, lines, noted } = family(t);
    watch.restarting = restarting;
    const stop = new AbortController();
    const linear = globalThis.fetch;
    t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
      if (stop.signal.aborted || !READS_PARENT.test(init.body as string)) return linear(url, init);
      stop.abort();
      return Promise.reject(new TypeError("fetch failed"));
    });
    await pass(watch, stop.signal);
    assert.deepEqual([lines, didOf(checkout), existsSync(folder)], [[], [], true]);
    const next = newWatch(checkout, { parent: (text) => lines.push(text) });
    assert.deepEqual(await pass(next), []);
    assert.deepEqual([lines, noted(), existsSync(folder)], [[CLOSES_PARENT], [NOTES_PARENT], false]);
    assert.deepEqual(changes(), [DONE(12), DONE(10)]);
  });
}

/** What LAB-10 is a part of, and what that is a part of. */
const ROOT: Told = { number: 7, title: "Run the shop" };
const TOP: Told = { number: 8, title: "Sell online", parent: ROOT };
const READS_TOP = /"id":"LAB-8"/;
const CLOSES_TOP = "LAB-8 is closed, since its last open sub-issue, LAB-10, is closed: https://linear.app/acme/issue/LAB-8";
const NOTES_TOP = "LAB-8: Closed, since its last open sub-issue, LAB-10, is closed";
/** An issue that the top one blocks, and one that LAB-10 blocks too. */
const AFTER_TOP: Told[] = [{ ...NEXT, blockers: [TOP] }, { ...NEXT, number: 14, blockers: [ORDERS, TOP] }];
const STARTED_AFTER_TOP = ["LAB-13 has started, since LAB-8 is closed", "LAB-14 has started, since LAB-10 is closed"];
/** Which of the issues have started, and since when, as the watch says it. */
const startsIn = (said: string[]) => said.flatMap((line) => /^\S+ has started, since \S+ is closed/.exec(line) ?? []).sort();

for (const restarting of [false, true]) {
  test(`a merge closes each issue above it that has no other open part, and what those blocked is started once${restarting ? " by the next watch, when this one waits to start again" : ""}`, async (t) => {
    const top = { ...TOP, parent: undefined };
    const { checkout, folder, watch, changes, said, lines, calls, go } = family(t, { parent: { parent: top }, more: [{ ...top, subIssues: [ORDERS] }, ...AFTER_TOP] });
    await go();
    watch.restarting = restarting;
    let stands = await pass(watch);
    assert.deepEqual([lines, existsSync(folder)], [[CLOSES_PARENT, CLOSES_TOP], false]);
    assert.deepEqual(changes().slice(0, 3), [DONE(12), DONE(10), DONE(8)], "all are closed before anything is started");
    assert.deepEqual(didOf(checkout).filter((line) => /^LAB-(10|8): /.test(line)).sort(), [NOTES_PARENT, NOTES_TOP].sort());
    let last = watch;
    if (restarting) {
      assert.deepEqual([stands, said], [[], []]);
      last = newWatch(checkout, { ...watch.on });
      stands = await pass(last);
    }
    await idle(last);
    assert.deepEqual(stands.map(({ card }) => card).sort(), ["lab-13-next-card", "lab-14-next-card"]);
    await pass(last);
    assert.deepEqual([startsIn(said), said.length, calls().length, lines.length], [STARTED_AFTER_TOP, 4, 2, 2], said.join("\n"));
  });
}

/** Each row is where the watch stops closing upwards from LAB-12: what differs, which issues it closes, and why LAB-8 couldn't be, if that is what stopped it. */
const CLIMB_STOPS: [what: string, differs: { sister?: Partial<Told>; aunt?: Told[]; fails?: RegExp }, closes: number[], why?: string][] = [
  ["the parent, when that has another open sub-issue", { sister: {} }, [12]],
  ["the one above the parent, when that has another open sub-issue", { aunt: [{ number: 9, title: "Ship the orders" }] }, [12, 10]],
  ["the one above the parent, when that can't be read", { fails: READS_TOP }, [12, 10], "Linear couldn't give LAB-8: It is down.\nCheck the link or the name, and that the account the key in LINEAR_API_KEY belongs to can see the issue."],
  ["the one above the parent, when that can't be closed", { fails: /"issue":"id-8"/ }, [12, 10], "Linear couldn't close LAB-8: It is down.\nCheck that the key in LINEAR_API_KEY may write, and that the account it belongs to can change the team's issues."],
];

for (const [what, { sister = { closed: true }, aunt = [], fails }, closes, why] of CLIMB_STOPS) {
  test(`closing upwards stops at ${what}, and nothing above is touched`, async (t) => {
    const more = [{ ...TOP, subIssues: [ORDERS, ...aunt] }, { ...ROOT, subIssues: [TOP] }];
    const { checkout, folder, watch, changes, requests, lines } = family(t, { parent: { parent: TOP }, sister, more, ...(fails && { fails }) });
    assert.deepEqual([await pass(watch), await pass(watch)], [[], []]);
    assert.equal(existsSync(folder), false);
    assert.deepEqual(changes().filter((change) => why === undefined || !isDeepStrictEqual(change, DONE(8))), closes.map(DONE));
    const closed = closes.includes(10);
    const failed = `hive couldn't read or close LAB-8, which LAB-10 is a part of. Close it yourself once all its sub-issues are closed: https://linear.app/acme/issue/LAB-8\n${why}\nhive started nothing that LAB-8 blocks. Once it is closed, start that with hive run.`;
    assert.deepEqual(lines, [...(closed ? [CLOSES_PARENT] : []), ...(why === undefined ? [] : [failed])]);
    const noted = `LAB-8: Couldn't be read or closed after LAB-10, a part of it, was closed, so nothing that it blocks was started: ${why?.split("\n")[0]}`;
    assert.deepEqual(didOf(checkout).filter((line) => /^LAB-(10|8|7): /.test(line)).sort(), [...(closed ? [NOTES_PARENT] : []), ...(why === undefined ? [] : [noted])].sort());
    assert.doesNotMatch(JSON.stringify(requests), /LAB-7|id-7/);
  });
}

test("a watch that is stopped partway up leaves the rest to the next one, which goes on past the parent that is closed already", async (t) => {
  const { checkout, folder, watch, said, lines, go } = family(t, { parent: { parent: TOP }, more: [{ ...TOP, subIssues: [ORDERS] }, { ...ROOT, subIssues: [TOP, LOGIN] }, ...AFTER_TOP] });
  await go();
  const stop = new AbortController();
  const linear = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (stop.signal.aborted || !READS_TOP.test(init.body as string)) return linear(url, init);
    stop.abort();
    return Promise.reject(new TypeError("fetch failed"));
  });
  await pass(watch, stop.signal);
  assert.deepEqual([said, lines, existsSync(folder)], [[], [CLOSES_PARENT], true]);
  const next = newWatch(checkout, { ...watch.on });
  await pass(next);
  await idle(next);
  assert.deepEqual([lines, startsIn(said), existsSync(folder)], [[CLOSES_PARENT, CLOSES_TOP], STARTED_AFTER_TOP, false]);
});

test("what a parent blocked is started also when the watch that closed it saved only that one, as hive did before it closed any above it", async (t) => {
  const { checkout, watch, said, go } = family(t, { more: [AFTER] });
  await go();
  watch.restarting = true;
  await pass(watch);
  const file = path.join(checkout, ".git/hive-merged-a-card.json");
  const { factory, card } = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ factory, card, parent: { name: "LAB-10", link: "https://linear.app/acme/issue/LAB-10" } }));
  const next = newWatch(checkout, { ...watch.on });
  await pass(next);
  await idle(next);
  assert.deepEqual(startsIn(said), ["LAB-13 has started, since LAB-10 is closed"]);
});

test("a merge whose worktree is kept starts what it blocked only once", async (t) => {
  const { checkout, folder, watch, said, calls, requests, go } = chain(t, [NEXT, { ...NEXT, number: 14, closed: true, state: "completed" }]);
  writeFileSync(path.join(folder, "notes.txt"), "Mine");
  await pass(watch);
  await go();
  const before = [said.length, calls().length, requests.length];
  assert.deepEqual(before.slice(0, 2), [3, 1]);
  await pass(watch);
  const next = newWatch(checkout);
  next.on.chained = (text) => said.push(text);
  await pass(next);
  await idle(next);
  assert.deepEqual([said.length, calls().length, requests.length], before);
});

test("a watch that is stopped as it looks starts nothing, and the next one does", async (t) => {
  const { checkout, folder, watch, said, calls, go } = chain(t, [NEXT]);
  await go();
  await pass(watch, AbortSignal.abort());
  await idle(watch);
  assert.deepEqual([said, calls(), didOf(checkout)], [[], [], []]);
  assert.ok(existsSync(folder), "the merged card is kept for the next one");
  const next = newWatch(checkout);
  await pass(next);
  await idle(next);
  assert.equal(calls().length, 1);
  assert.equal(existsSync(folder), false);
});

test("a card that merges while the watch waits to start again is cleared away, and the next watch starts what it blocked", async (t) => {
  const { checkout, folder, factory, watch, told, said, calls, changes, go } = chain(t, [NEXT, { ...NEXT, number: 14, blockers: [FIRST, LOGIN] }]);
  await go();
  watch.restarting = true;
  assert.deepEqual([await pass(watch), await pass(watch)], [[], []]);
  await idle(watch);
  assert.deepEqual([existsSync(folder), git(checkout, "branch", "--list", BRANCH)], [false, ""]);
  assert.deepEqual([told, changes(), didOf(checkout)], [[{ ...LAB, closed: "now" }], [{ issue: "id-12", state: "done" }], [MERGED]]);
  assert.deepEqual([said, calls()], [[], []]);

  const next = newWatch(checkout, { chained: (text) => said.push(text) });
  await pass(next, AbortSignal.abort());
  await idle(next);
  assert.deepEqual([said, calls(), didOf(checkout)], [[], [], [MERGED]], "one that is stopped as it looks leaves them to the one after it");

  assert.deepEqual((await pass(next)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(next);
  const own = folderOf(checkout, "lab-13-next-card");
  assert.deepEqual([calls().map(({ cwd }) => cwd), readRun(own)!.factory], [[own], factory]);
  const lines = [
    "LAB-13 is now In Progress.",
    `LAB-13 has started, since LAB-12 has merged and nothing blocks it any more. It runs in ${own}, on the branch card/lab-13-next-card.`,
    "hive didn't start LAB-14 after LAB-12 merged, since it waits for LAB-9: https://linear.app/acme/issue/LAB-14",
  ];
  assert.deepEqual([...said].sort(), lines.sort());
  await pass(next);
  await idle(next);
  assert.deepEqual([said.length, calls().length], [lines.length, 1], "only once");
});

/** Each row is how Linear is once the new watch runs, after a card merged while the one before waited to start again, and what is said of what the card blocked. */
const SINCE: [what: string, fails: RegExp | undefined, said: RegExp][] = [
  ["the merged card's issue was reopened", undefined, /^hive didn't start LAB-13 after LAB-12 merged, since it waits for LAB-12: \S+LAB-13$/],
  ["Linear is down", /./, /^hive couldn't read what LAB-12 blocks, so it started none of that\. [^\n]*LAB-12\nLinear couldn't give LAB-12: It is down\./],
];

for (const [what, fails, line] of SINCE) {
  test(`when ${what} since, the new watch says once why it starts nothing, and changes nothing`, async (t) => {
    const { checkout, watch, said, calls, go } = chain(t, [NEXT]);
    await go();
    watch.restarting = true;
    await pass(watch);
    const { changes } = linearWith(t, [FIRST, NEXT], fails);
    const next = newWatch(checkout, { chained: (text) => said.push(text) });
    assert.deepEqual([await pass(next), await pass(next)], [[], []]);
    assert.equal(said.length, 1, said.join("\n"));
    assert.match(said[0]!, line);
    assert.deepEqual([calls(), changes()], [[], []]);
  });
}

test("a merged card is kept while what it blocked can't be saved for the new watch", async (t) => {
  const { checkout, folder, watch, calls, go } = chain(t, [NEXT]);
  await go();
  watch.restarting = true;
  const inTheWay = path.join(checkout, ".git/hive-merged-a-card.json.new");
  mkdirSync(inTheWay);
  const [status] = await pass(watch);
  assert.match(status!.text, /^merged, but its worktree is still there, since what LAB-12 blocks can't be saved for the watch to start once it has started again: .*EISDIR/);
  assert.equal(status!.needsYou, true);
  assert.ok(existsSync(folder) && git(checkout, "branch", "--list", BRANCH) !== "");

  rmSync(inTheWay, { recursive: true });
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual([existsSync(folder), calls()], [false, []]);
  const next = newWatch(checkout);
  assert.deepEqual((await pass(next)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(next);
  assert.equal(calls().length, 1);
});

test("a saved merge that can't be read needs you, and doesn't keep the watch from the others", async (t) => {
  const { checkout, watch } = watched(t, [handoff("plan", null, { needsHuman: true })]);
  const file = path.join(checkout, ".git/hive-merged-other.json");
  writeFileSync(file, "{");
  const [saved, card] = await pass(watch);
  assert.deepEqual([saved!.card, saved!.needsYou, card!.card], ["other", true, "a-card"]);
  assert.ok(saved!.text.includes(file), saved!.text);
});

/** Each row is a card that needs a session while the watch waits to start again: where it has got to, what GitHub says of its pull request, whether a watch started it, how it stands, and whether auto-merge is turned off. */
const NEEDS_SESSION: [what: string, handoffs: Handoff[], pull: object, byWatch: boolean, text: string, turnsOff: boolean][] = [
  ["whose pull request conflicts", [opened], { ...CONFLICT, ...ON }, false, `its pull request conflicts with main, ${URL}, and the card waits for the watch to start again, which sends it back`, true],
  ["whose pull request has a failed check", [opened], { ...FAILED, ...ON }, false, `its pull request has a failed check, ${URL}, and the card waits for the watch to start again, which sends it back`, true],
  ["partway through a fix", [...sentBack(1), handoff("pr", "review")], CONFLICT, false, "waits for the watch to start again, which goes on with review", false],
  ["that a watch started and left partway", [handoff("plan", "build")], {}, true, "waits for the watch to start again, which goes on with build", false],
];

for (const [what, handoffs, pull, byWatch, text, turnsOff] of NEEDS_SESSION) {
  test(`a card ${what} is left to the new watch while the watch waits to start again`, async (t) => {
    const { checkout, folder, gh, calls, watch } = watched(t, handoffs, [asks]);
    if (byWatch) saveRun({ ...readRun(folder)!, byWatch });
    gh.set({ [BRANCH]: ghPull(pull) });
    const before = readRun(folder);
    watch.restarting = true;
    const [status] = await pass(watch);
    await idle(watch);
    assert.deepEqual([status!.text, status!.needsYou], [text, false]);
    assert.equal(calls().length, 0);
    assert.deepEqual(readRun(folder), before, "the new watch finds it as it was");
    assert.deepEqual(gh.merges().map(({ asked }) => asked), turnsOff ? [TURN_OFF] : []);

    const next = newWatch(checkout);
    await pass(next);
    await idle(next);
    assert.deepEqual(calls().map(({ cwd }) => cwd), [folder]);
  });
}

test("a card whose factory can't be read needs you, but not while the watch waits to start again with code that may read it", async (t) => {
  const { folder, gh, watch } = watched(t, [opened]);
  const factory = copyOfDefault(t);
  const spec = path.join(factory, "factory.yaml");
  writeFileSync(spec, `color: blue\n${readFileSync(spec, "utf8")}`);
  saveRun({ ...readRun(folder)!, factory });
  gh.set({ [BRANCH]: ghPull() });
  const [before] = await pass(watch);
  assert.match(before!.text, /can't be used:\n.*color/);
  assert.equal(before!.needsYou, true);
  watch.restarting = true;
  const [status] = await pass(watch);
  assert.deepEqual([status!.text, status!.needsYou], ["waits for the watch to start again, since only the new code may be able to read its factory", false]);
});

/** Each row is where a card that a merge started had got to when its watch was stopped, and the step that the next watch runs. */
const CARRIED_ON: [handoffs: Handoff[], step: string][] = [
  [[], "plan"],
  [[handoff("plan", "build")], "build"],
];

for (const [handoffs, step] of CARRIED_ON) {
  test(`a card that a merge started, and whose watch was stopped before ${step} was done, is carried on by the next watch`, async (t) => {
    const { checkout, watch, calls, go } = chain(t, [NEXT]);
    const stop = new AbortController();
    watch.on.chained = () => stop.abort();
    await pass(watch, stop.signal);
    await go();
    const folder = folderOf(checkout, "lab-13-next-card");
    saveRun({ ...readRun(folder)!, handoffs });

    await pass(watch, stop.signal);
    await idle(watch);
    assert.equal(calls().length, 0, "a watch that is stopping starts no session");

    const next = newWatch(checkout);
    const [status] = await pass(next);
    await idle(next);
    assert.match(status!.text, new RegExp(`^${step} is running, since \\d\\d:\\d\\d$`));
    assert.equal(status!.needsYou, false);
    assert.deepEqual(calls().map(({ cwd }) => cwd), [folder]);
  });
}

/** What a plan step answers that breaks its card down into two, the second after the first. */
const slicing = answered("main", { status: "done", handoff: "Too big.", slices: [SLICE, { title: "Keep the filters", text: "The ones on screen.", needs: [1] }] });
/** What Linear is asked for then, when the card came from LAB-13. */
const SLICED = [
  { home: "home", parent: "id-13", title: "Download a CSV", text: "A button." },
  { home: "home", parent: "id-13", title: "Keep the filters", text: "The ones on screen." },
  { issue: "id-15", blocker: "id-14" },
];
/** Those of the changes that Linear was asked for that don't move an issue to another status. */
const madeOf = (changes: object[]) => changes.filter((change) => !("state" in change));

/** Each row is a card that a merge started, its tracker, and whether its issue is blocked by another one by the time that it is broken down. */
const BREAKS: [what: string, tracker: Chained, blocked: boolean][] = [
  ["a Linear card that a merge started is broken down into its sub-issues and cleared away, and the one that nothing blocks is started", LINEAR, false],
  ["a GitHub card that a merge started is broken down into its sub-issues and cleared away, and the one that nothing blocks is started", GITHUB, false],
  ["a card whose issue is blocked since is broken down all the same, and none of its sub-issues is started", LINEAR, true],
];

for (const [what, tracker, blocked] of BREAKS) {
  test(what, async (t) => {
    const next = { ...NEXT };
    const { checkout, factory, watch, said, calls, changes, go } = chain(t, [next], { claude: [slicing, asks], tracker });
    const { name, link } = tracker;
    const told: [card: string, stands: string, kept: string | null][] = [];
    watch.on.sliced = ({ folder }, stands, kept) => told.push([path.basename(folder), stands, kept]);
    await pass(watch);
    if (blocked) next.blockers = [FIRST, LOGIN];
    await go();
    assert.deepEqual(madeOf(changes()), SLICED);

    const card = cardName(`${name(14)} Download a CSV`);
    const own = folderOf(checkout, card);
    const started = blocked ? [] : [{ folder: own, branch: `card/${card}` }];
    assert.deepEqual(worktreesOf(checkout).worktrees, started, "the one that was broken down goes");
    assert.equal(git(checkout, "branch", "--format=%(refname:short)"), [...started.map(({ branch }) => branch), "main"].join("\n"));
    if (!blocked) {
      const run = readRun(own)!;
      assert.deepEqual([run.factory, run.byWatch, run.card.split("\n")[0]], [factory, true, `${name(14)} Download a CSV`]);
    }
    const moves = blocked || tracker.begins === undefined ? [] : [tracker.begins(14)];
    assert.deepEqual(changes().filter((change) => isDeepStrictEqual(Object.keys(change), ["issue", "state"]) && !JSON.stringify(change).match(/id-1[23]"/)), moves);
    const lines = blocked ? [] : [`${name(14)} has started, since ${name(13)} was broken down and nothing blocks it. It runs in ${own}, on the branch card/${card}.`];
    assert.deepEqual(said.filter((line) => !line.startsWith(`${name(13)} `)), [...lines, ...moves.map(() => `${name(14)} is now In Progress.`)]);

    assert.deepEqual(didFor(checkout, name(13)).slice(-2), [`${name(13)}: plan is done, and breaks the card down`, `${name(13)}: Broken down into 2 sub-issues. Its worktree and branch are gone.`]);
    assert.deepEqual(didFor(checkout, name(14)), blocked ? [] : [`${name(14)}: Started, since ${name(13)} was broken down`, `${name(14)}: plan asks you`]);
    assert.deepEqual(told.map(([card, , kept]) => [card, kept]), [[cardName(`${name(13)} Next card`), null]]);
    const [first, second] = [`- ${name(14)} Download a CSV, ${link(14)}`, `- ${name(15)} Keep the filters, ${link(15)}`];
    const stands = blocked
      ? `Blocked:\n${first}\n  It waits for LAB-9 Log in. No merge starts this one, so start it yourself once nothing blocks it any more.\n${second}\n  It waits for LAB-14 Download a CSV and LAB-9 Log in.`
      : `Nothing blocks:\n${first}\n  It has started.\n\nBlocked:\n${second}\n  It waits for ${name(14)} Download a CSV.`;
    assert.ok(told[0]![1].endsWith(`Closed so far: 0 of 2.\n\n${stands}`), told[0]![1]);

    assert.deepEqual((await pass(watch)).map(({ text }) => text), blocked ? [] : ["plan asks you: Which one?"]);
    await idle(watch);
    assert.equal(calls().length, blocked ? 1 : 2);
  });
}

/** What a plan step answers that breaks its card down into two, neither of which needs the other. */
const slicingApart = answered("main", { status: "done", handoff: "Too big.", slices: [SLICE, { title: "Keep the filters", text: "The ones on screen.", needs: [] }] });

test("when a sub-issue can't be started, the watch says why, starts the others, and no watch tries that one again", async (t) => {
  const { checkout, watch, said, calls, requests, go } = chain(t, [NEXT], { claude: [slicingApart, asks] });
  const stands: string[] = [];
  watch.on.sliced = (_, text) => stands.push(text);
  await pass(watch);
  git(checkout, "branch", "card/lab-14-download-a-csv");
  const folder = folderOf(checkout, "lab-13-next-card");
  writeFileSync(path.join(folder, "notes.txt"), "Mine"); // So that the next watch looks at the card again.
  await go();
  const cards = () => worktreesOf(checkout).worktrees.map((worktree) => path.basename(worktree.folder)).sort();
  assert.deepEqual(cards(), ["lab-13-next-card", "lab-15-keep-the-filters"]);
  const failed = said.filter((line) => line.includes("couldn't start"));
  assert.equal(failed.length, 1, said.join("\n"));
  assert.match(failed[0]!, /^hive couldn't start LAB-14 after LAB-13 was broken down: https:\/\/linear\.app\/acme\/issue\/LAB-14\nThere is a branch card\/lab-14-download-a-csv already\./);
  assert.match(didFor(checkout, "LAB-14").join("\n"), /^LAB-14: Couldn't be started after LAB-13 was broken down: There is a branch card\/lab-14-download-a-csv already\.[^\n]*$/);
  assert.match(stands[0]!, /Nothing blocks:\n- LAB-14 Download a CSV, \S+\n  hive didn't start it, so start it yourself\.\n- LAB-15 Keep the filters, \S+\n  It has started\.$/);

  git(checkout, "branch", "-D", "card/lab-14-download-a-csv"); // It could be started now.
  rmSync(path.join(folder, "notes.txt"));
  const before = [said.length, calls().length, requests.length];
  const next = newWatch(checkout, { chained: (line) => said.push(line) });
  await pass(next);
  await idle(next);
  assert.deepEqual(cards(), ["lab-15-keep-the-filters"]);
  assert.deepEqual([said.length, calls().length, requests.length], before, "nothing is tried, and Linear isn't asked");
});

/** Each row is why a watch leaves starts to the next one: how that comes about, which it has started by then, and how the card that was broken down stands. */
const LEAVES_STARTS: [what: string, leave: (watch: Watch, stop: AbortController) => void, started: string[], text: string, needsYou: boolean][] = [
  [
    "is stopped partway through the starts",
    ({ on }, stop) => (on.chained = (line) => line.startsWith("LAB-14 has started") && stop.abort()),
    ["lab-14-download-a-csv"],
    "broken down, but its worktree is still there",
    true,
  ],
  ["waits to start again", (watch) => (watch.on.handoff = () => (watch.restarting = true)), [], "waits for the watch to start again, which starts its sub-issues", false],
];

for (const [what, leave, started, text, needsYou] of LEAVES_STARTS) {
  test(`a watch that ${what} leaves the rest of a card's free sub-issues to the next one, and none is started twice`, async (t) => {
    const { checkout, watch, calls, changes, go } = chain(t, [NEXT], { claude: [slicingApart, asks] });
    const stop = new AbortController();
    const told: string[] = [];
    watch.on.sliced = () => told.push("the first watch");
    leave(watch, stop);
    await pass(watch, stop.signal);
    await go();
    const cards = () => worktreesOf(checkout).worktrees.map((worktree) => path.basename(worktree.folder)).sort();
    assert.deepEqual(cards(), ["lab-13-next-card", ...started]);
    const status = (await pass(watch, stop.signal)).find(({ card }) => card === "lab-13-next-card")!;
    await idle(watch);
    assert.deepEqual([status.text, status.needsYou], [text, needsYou]);
    assert.deepEqual([cards(), told], [["lab-13-next-card", ...started], []]);
    const made = madeOf(changes());
    assert.equal(made.length, 2);

    const said: string[] = [];
    const next = newWatch(checkout, { chained: (line) => said.push(line), sliced: () => told.push("the next watch") });
    await pass(next);
    await idle(next);
    const all = ["lab-14-download-a-csv", "lab-15-keep-the-filters"];
    assert.deepEqual(cards(), all);
    assert.deepEqual(said.flatMap((line) => /^(\S+) has started/.exec(line)?.[1] ?? []), started.length === 0 ? ["LAB-14", "LAB-15"] : ["LAB-15"]);
    assert.deepEqual([madeOf(changes()), told], [made, ["the next watch"]]);
    assert.equal(didFor(checkout, "LAB-13").filter((line) => line.includes("Broken down into")).length, 1);
    assert.deepEqual(calls().slice(1).map(({ cwd }) => path.basename(cwd)).sort(), all, "each has run once");
  });
}

test("a card that the watch broke down is listed with why its worktree is still there, and nothing is made again", async (t) => {
  const { checkout, watch, changes, go } = chain(t, [NEXT], { claude: [slicing, asks] });
  await pass(watch);
  const folder = folderOf(checkout, "lab-13-next-card");
  writeFileSync(path.join(folder, "notes.txt"), "Mine");
  await go();
  const stands = await pass(watch);
  await idle(watch);
  const kept = "its worktree is still there, since it has changes that aren't committed";
  assert.deepEqual(stands.find(({ card }) => card === "lab-13-next-card"), { card: "lab-13-next-card", folder, text: `broken down, but ${kept}`, needsYou: true, resume: true, answer: false });
  assert.equal(didFor(checkout, "LAB-13").at(-1), `LAB-13: Broken down into 2 sub-issues, but ${kept}`);

  rmSync(path.join(folder, "notes.txt"));
  const next = newWatch(checkout);
  await pass(next);
  await idle(next);
  assert.equal(existsSync(folder), false);
  assert.deepEqual(madeOf(changes()), SLICED);
});

/** Each row is what is stopped just as the plan step breaks its card down, how the card stands at the next watch, and whether that one makes the sub-issues. */
const STOPPED: [what: string, stop: (watch: AbortController, folder: string) => void, text: string, made: boolean][] = [
  ["the watch", (watch) => watch.abort(), "its sub-issues are being made", true],
  ["the card", (_, folder) => holdOf(folder).put(), "stopped by you after plan was done", false],
];

for (const [what, stop, text, made] of STOPPED) {
  test(`when ${what} is stopped just as a card is to be broken down, nothing is made, and the next watch ${made ? "does it" : "leaves it so"}`, async (t) => {
    const { checkout, watch, calls, changes, go } = chain(t, [NEXT], { claude: [slicing, asks] });
    const folder = folderOf(checkout, "lab-13-next-card");
    const stopping = new AbortController();
    watch.on.handoff = () => stop(stopping, folder);
    await pass(watch, stopping.signal);
    await go();
    await pass(watch, stopping.signal);
    await idle(watch);
    assert.deepEqual([madeOf(changes()), existsSync(folder)], [[], true]);

    const next = newWatch(checkout);
    const [status] = await pass(next);
    await idle(next);
    assert.deepEqual([status!.text, status!.needsYou], [text, !made]);
    assert.deepEqual([madeOf(changes()), existsSync(folder)], [made ? SLICED : [], !made]);
    assert.equal(calls().length, made ? 2 : 1, "the plan step, and that of the sub-issue that nothing blocks");
  });
}

/** Each row is what goes wrong once a merged issue is closed, and what is said and told of it. The worktree goes all the same. */
const NOT_STARTED: [what: string, fails: RegExp | undefined, before: (checkout: string) => void, said: RegExp, did: RegExp, started: string[]][] = [
  ["what it blocked can't be read", /\brelations\(/, () => {}, /^hive couldn't read what LAB-12 blocks, so it started none of that\. [^\n]*LAB-12\nLinear couldn't give what LAB-12 blocks: It is down\./, /^LAB-12: Couldn't read what it blocks, so nothing was started: Linear couldn't give what LAB-12 blocks: It is down\.$/, []],
  ["one of the issues it blocked can't be started", undefined, (checkout) => git(checkout, "branch", "card/lab-13-next-card"), /^hive couldn't start LAB-13 after LAB-12 merged: \S+LAB-13\nThere is a branch card\/lab-13-next-card already\./, /^LAB-13: Couldn't be started after LAB-12 merged: There is a branch card\/lab-13-next-card already\./, ["lab-14-next-card"]],
];

for (const [what, fails, before, line, told, started] of NOT_STARTED) {
  test(`when ${what}, the watch says why, and goes on with the rest`, async (t) => {
    const { checkout, folder, gh, watch, said, go } = chain(t, [NEXT, { ...NEXT, number: 14 }], fails && { fails });
    before(checkout);
    const other = makeWorktree(checkout, "Other");
    saveRun({ ...newRun("Other", other.folder), handoffs: [opened] });
    gh.set({ [BRANCH]: ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }), [other.branch]: ghPull() });
    assert.deepEqual((await pass(watch)).map(({ card }) => card), ["other", ...started]);
    assert.equal(existsSync(folder), false);
    assert.match(said[0]!, line);
    const did = didOf(checkout);
    assert.match(did[0]!, told);
    assert.ok(did.includes(MERGED));
  });
}

test("a card that a merge started says why its session ended, until another hive has run it", async (t) => {
  const { checkout, watch, calls, go } = chain(t, [NEXT], { claude: [""], code: 1 });
  await go();
  await pass(watch);
  await idle(watch);
  const [crashed] = await pass(watch);
  assert.match(crashed!.text, /^plan stopped: the session ended with no answer/);
  assert.ok(crashed!.needsYou && crashed!.resume);
  await idle(watch);
  assert.equal(calls().length, 1, "it isn't tried again by itself");
  const free = lockRun(folderOf(checkout, "lab-13-next-card"))!;
  await pass(watch);
  free();
  const [status] = await pass(watch);
  await idle(watch);
  assert.match(status!.text, /^plan is running/);
});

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
  ["another branch and no main", (checkout) => git(checkout, "branch", "--quiet", "--move", "main", "master"), /^main isn't up to date, since the checkout is on master$/],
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
    const state = () => [git(checkout, "rev-parse", "HEAD"), git(checkout, "for-each-ref", "refs/heads"), git(checkout, "status", "--porcelain"), existsSync(file) && readFileSync(file, "utf8")];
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
