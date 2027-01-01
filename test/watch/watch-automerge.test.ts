// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, mkdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import type { Handoff, Run } from "../../src/card/run-types.ts";
import { git } from "../../src/git/git.ts";
import { holdOf, lockStart, readRun, recordOf, saveRun } from "../../src/card/run-file.ts";
import { pass } from "../../src/watch/watch.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { CHECK_RULE, FREE_PLAN, copyOfFactory, didOf, ghPull, newRun, swap } from "../fake-claude.ts";
import { BRANCH, CONFLICT, FAILED, MERGES_ITSELF, ON, RUNS, TURN_OFF, URL, commitFiles, didFor, handoff, idle, mergeIn, opened, reviewAt, runFile, turnOn, watched } from "../fake-watch.ts";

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
  ["is on, and the pull request is blocked by a check that runs", "automerge: true", { ...RUNS, ...ON, mergeStateStatus: "BLOCKED" }, false, MERGES_ITSELF, false],
];

for (const [what, hiveFile, pull, turnsOn, text, needsYou] of AUTOMERGE) {
  test(`auto-merge ${what}`, async (t) => {
    const { folder, gh, calls, watch, commitToOrigin } = watched(t, [opened]);
    commitToOrigin("hive.yaml", hiveFile); // After the card began, so the card's branch doesn't have it. That isn't a change of the card's.
    const commit = commitFiles(folder, "a.txt");
    reviewAt(folder);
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
  reviewAt(folder);
  assert.equal((await pass(watch))[0]!.text, `ready to merge, ${URL}, but pr failed: What pr said.`);
  assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF]);
});

const NONE = "the default branch requires no check, so only the watch merges it";
const SOON = `waits 3 minutes after pr before it merges it, so that a slower check can show, ${URL}`;
const UNKNOWN = "hive couldn't tell whether the default branch requires a check, so it waits for you to merge it";

/** Each row is what GitHub says of a card's pull request into a branch that requires no check, what the watch asks of its auto-merge, how the card stands then, and whether its branch is updated. */
const NOT_REQUIRED: [what: string, pull: object, asked: string[], text: string | RegExp, needsYou: boolean, updated?: true][] = [
  ["isn't turned on while its checks run", RUNS, [], `waits for the checks on ${URL}`, false],
  ["is turned off while its checks run", { ...RUNS, ...ON }, [TURN_OFF], `waits for the checks on ${URL}`, false],
  ["isn't turned on once its checks have passed", {}, [], SOON, false],
  ["is turned off once its checks have passed", ON, [TURN_OFF], SOON, false],
  ["is turned off before GitHub says whether it conflicts", { ...ON, mergeable: "UNKNOWN" }, [TURN_OFF], `waits for GitHub to say whether it conflicts with main, ${URL}`, false],
  ["is turned off before its branch is updated for a failed check", { ...FAILED, ...ON, behind: 2 }, [TURN_OFF], /^waits for the new checks on /, false, true],
  ["can't be turned off", { ...ON, refuses: "HTTP 502" }, [TURN_OFF], `${NONE}, but auto-merge couldn't be turned off: HTTP 502, ${URL}`, true],
  ["can't be turned off when a check failed", { ...FAILED, ...ON, behind: 2, refuses: "HTTP 502" }, [TURN_OFF], `${NONE}, but auto-merge couldn't be turned off: HTTP 502, ${URL}`, true],
];

for (const [what, pull, merges, text, needsYou, updated = false] of NOT_REQUIRED) {
  test(`where no check is required, auto-merge ${what}`, async (t) => {
    const { folder, gh, calls, watch, commitToOrigin } = watched(t, [opened]);
    commitToOrigin("hive.yaml", "automerge: true");
    gh.rule(FREE_PLAN);
    gh.set({ [BRANCH]: ghPull({ headRefOid: commitFiles(folder, "a.txt"), ...pull }) });
    reviewAt(folder);
    const [status] = await pass(watch);
    if (typeof text === "string") assert.equal(status!.text, text);
    else assert.match(status!.text, text);
    assert.equal(status!.needsYou, needsYou);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), merges);
    assert.deepEqual([gh.updates().length, calls().length], [updated ? 1 : 0, 0]);
  });
}

/** Has the run of the card in `folder`, if it is still there, look as if it was saved before the 3 minutes that checks get to show. */
const age = (folder: string) => {
  const long = new Date(Date.now() - 4 * 60_000);
  if (existsSync(runFile(folder))) utimesSync(runFile(folder), long, long);
};
const squash = (commit: string) => `${URL} --squash --match-head-commit ${commit}`;
const MERGED_IT = `the watch merged it, ${URL}`;

/** Each row is a repo's hive.yaml, what GitHub says of a card's pull request into a branch that requires no check, whether the card's last step was over 3 minutes ago, what the watch asks of gh pr merge, where `squash` is its own merge, and how the card stands then. */
const MERGES: [what: string, hiveFile: string, pull: object, aged: boolean, asked: ("squash" | "off")[], text: string, needsYou: boolean][] = [
  ["merges it once its checks have passed", "automerge: true", {}, true, ["squash"], MERGED_IT, false],
  ["turns auto-merge off before it merges it", "automerge: true", ON, true, ["off", "squash"], MERGED_IT, false],
  ["lists it with why when it can't merge it", "automerge: true", { refuses: "Head branch was modified. Review and try the merge again." }, true, ["squash"], `ready to merge, ${URL}, but the watch couldn't merge it: Head branch was modified. Review and try the merge again.`, true],
  ["doesn't merge it while its checks run", "automerge: true", RUNS, true, [], `waits for the checks on ${URL}`, false],
  ["doesn't merge it sooner than 3 minutes after the last step", "automerge: true", {}, false, [], SOON, false],
  ["doesn't merge one into another branch", "automerge: true", { baseRefName: "next" }, true, [], `ready to merge, ${URL}, but it goes into next and not main, so it waits for you to merge it`, true],
  ["doesn't merge one that changes a protected file", "automerge: true\nautomerge-except: [a.txt]", {}, true, [], `ready to merge, ${URL}, but it changes a.txt, so it waits for you to merge it`, true],
  ["doesn't merge one that GitHub says is blocked", "automerge: true", { mergeStateStatus: "BLOCKED" }, true, [], `ready to merge, ${URL}, but GitHub says that the pull request is blocked, such as by a review that it needs`, true],
  ["doesn't merge one that GitHub says is behind", "automerge: true", { mergeStateStatus: "BEHIND" }, true, [], `ready to merge, ${URL}, but GitHub says that the pull request is behind main`, true],
];

for (const [what, hiveFile, pull, aged, asked, text, needsYou] of MERGES) {
  test(`where no check is required, the watch ${what}`, async (t) => {
    const { checkout, folder, gh, calls, watch, commitToOrigin } = watched(t, [opened]);
    commitToOrigin("hive.yaml", hiveFile);
    gh.rule(FREE_PLAN);
    const commit = commitFiles(folder, "a.txt");
    reviewAt(folder);
    gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...pull }) });
    if (aged) age(folder);
    const [status] = await pass(watch);
    assert.equal(status!.text, text);
    assert.equal(status!.needsYou, needsYou);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), asked.map((way) => (way === "off" ? TURN_OFF : squash(commit))));
    const noted = didFor(checkout, "a-card").filter((line) => line.includes("as a squash"));
    assert.deepEqual(noted, text === MERGED_IT ? ["a-card: Merged #1 as a squash, since every check on it passed and the default branch requires none"] : []);
    assert.equal(calls().length, 0);
  });
}

const UNREVIEWED = `ready to merge, ${URL}, but its newest commit wasn't reviewed, so it waits for you to merge it`;
const NO_RECORD = `ready to merge, ${URL}, but hive has no record of which commit was reviewed, so it waits for you to merge it`;
const UNRECORDED = `ready to merge, ${URL}, but hive has no record that it saved this run, so it waits for you to merge it`;
const CHANGED = /^The run in .*hive-run\.json was changed by something other than hive, so this card can't go on\. .* once its worktree and branch are gone\.$/;
const GONE = /^The run that hive saved in .*hive-run\.json is gone, so this card can't go on\. .* start the card again once they are gone\. To keep the worktree for something else, delete .*saved-runs\/[0-9a-f]{64}\.$/;
const UNREADABLE = /^The run that hive saved in .*hive-run\.json can't be read, so this card can't go on\. .* once its worktree and branch are gone\. /;

/** A copy of the test factory in which nothing is reviewed. */
function unreviewing(t: TestContext): string {
  const factory = copyOfFactory(t);
  swap(factory, "factory.yaml", "worker: reviewer ", "worker: foreman ");
  return factory;
}

/** Changes the run of the card in `folder` as something other than hive would, straight in its file. */
function forge(folder: string, change: Partial<Run>): void {
  writeFileSync(runFile(folder), JSON.stringify({ ...readRun(folder)!, ...change }));
}

/** What a row of SINCE can do to a card that has committed a.txt, which its reviewer may have passed. */
interface Since {
  t: TestContext;
  folder: string;
  commitToOrigin: (file?: string, text?: string) => string;
}

/** Each row is what comes of a card once its a.txt is committed, why its pull request then waits for the human, which is null when it merges by itself, and whether auto-merge is on. */
const SINCE: [what: string, change: (card: Since) => void, waits: string | RegExp | null, on?: boolean][] = [
  ["nothing since the review", ({ folder }) => reviewAt(folder), null],
  [
    "a review step that hive skipped since the review",
    ({ folder }) => {
      reviewAt(folder);
      const run = readRun(folder)!;
      run.handoffs.splice(-1, 0, { step: "review", text: "hive skipped review.", next: "pr", skipped: true, answers: [] });
      saveRun(run);
    },
    null,
  ],
  ["a merge of main since the review", ({ folder }) => (reviewAt(folder), mergeIn(folder)), null],
  ["two merges of main since the review", ({ folder, commitToOrigin }) => (reviewAt(folder), mergeIn(folder), commitToOrigin("b.txt"), mergeIn(folder)), null],
  ["a commit since the review", ({ folder }) => (reviewAt(folder), commitFiles(folder, "b.txt")), UNREVIEWED],
  ["a commit since the review, and auto-merge on", ({ folder }) => (reviewAt(folder), commitFiles(folder, "b.txt")), UNREVIEWED, true],
  ["a commit since the review, and a merge of main on it", ({ folder }) => (reviewAt(folder), commitFiles(folder, "b.txt"), mergeIn(folder)), UNREVIEWED],
  ["a merge of main with an edit in it since the review", ({ folder }) => (reviewAt(folder), mergeIn(folder, { edit: () => writeFileSync(path.join(folder, "b.txt"), "Mine") })), UNREVIEWED],
  [
    "a merge of main with a conflict settled since the review",
    ({ folder, commitToOrigin }) => {
      reviewAt(folder);
      commitToOrigin("a.txt");
      mergeIn(folder, { edit: () => writeFileSync(path.join(folder, "a.txt"), "Both") });
    },
    UNREVIEWED,
  ],
  [
    "a merge of another branch since the review",
    ({ folder }) => {
      reviewAt(folder);
      git(folder, "checkout", "--quiet", "-b", "other");
      commitFiles(folder, "b.txt");
      git(folder, "checkout", "--quiet", BRANCH);
      mergeIn(folder, { from: "other" });
    },
    UNREVIEWED,
  ],
  ["a review with no commit kept", ({ folder }) => reviewAt(folder, null), NO_RECORD],
  ["no review", () => {}, NO_RECORD],
  [
    "a run that went from fast to pr",
    ({ folder }) => {
      const run = readRun(folder)!;
      saveRun({ ...run, start: "fast", handoffs: [handoff("fast", "pr", { commit: git(folder, "rev-parse", "HEAD") }), ...run.handoffs] });
    },
    NO_RECORD,
  ],
  [
    "no review in a factory with no other agent than its main one",
    ({ t, folder }) => saveRun({ ...readRun(folder)!, factory: unreviewing(t) }),
    null,
  ],
  [
    "a commit since a step of a worker that isn't a reviewer",
    ({ t, folder }) => {
      const factory = copyOfFactory(t);
      swap(factory, "workers/reviewer/worker.md", "workerRole: review", "workerRole: verify");
      saveRun({ ...readRun(folder)!, factory });
      reviewAt(folder);
      commitFiles(folder, "b.txt");
    },
    null,
  ],
  [
    "a commit since the review step of a factory whose reviewer is called editor",
    ({ t, folder }) => {
      const factory = copyOfFactory(t);
      renameSync(path.join(factory, "workers/reviewer"), path.join(factory, "workers/editor"));
      swap(factory, "factory.yaml", "worker: reviewer", "worker: editor");
      saveRun({ ...readRun(folder)!, factory });
      reviewAt(folder);
      commitFiles(folder, "b.txt");
    },
    UNREVIEWED,
  ],
  ["a review in a run that hive has no record of", ({ folder }) => (reviewAt(folder), recordOf(folder).drop()), UNRECORDED],
  ["no review in a run that hive has no record of, in a factory with no review step, and auto-merge on", ({ t, folder }) => (saveRun({ ...readRun(folder)!, factory: unreviewing(t) }), recordOf(folder).drop()), UNRECORDED, true],
  ["a review in a run that hive had no record of, and has saved again", ({ folder }) => (reviewAt(folder), recordOf(folder).drop(), saveRun(readRun(folder)!)), null],
  ["a forged run in a factory with no review step", ({ t, folder }) => forge(folder, { factory: unreviewing(t) }), CHANGED],
  ["a forged run in a factory with no review step, and auto-merge on", ({ t, folder }) => forge(folder, { factory: unreviewing(t) }), CHANGED, true],
  [
    "a forged run that names its newest commit as reviewed",
    ({ folder }) => {
      reviewAt(folder);
      const commit = commitFiles(folder, "b.txt");
      forge(folder, { handoffs: readRun(folder)!.handoffs.map((one) => (one.step === "review" ? { ...one, commit } : one)) });
    },
    CHANGED,
  ],
  ["a review in a run that something removed", ({ folder }) => (reviewAt(folder), rmSync(runFile(folder))), GONE],
  ["a review in a run that something removed, and auto-merge on", ({ folder }) => (reviewAt(folder), rmSync(runFile(folder))), GONE, true],
  ["a review in a run that something put a folder in the place of, and auto-merge on", ({ folder }) => (reviewAt(folder), rmSync(runFile(folder)), mkdirSync(runFile(folder))), UNREADABLE, true],
  // An agent's commands can write the lock of a start too, so it says nothing of a run that hive saved.
  ["a forged run in a factory with no review step, the lock of a start held, and auto-merge on", ({ t, folder }) => (forge(folder, { factory: unreviewing(t) }), t.after(lockStart(folder, "a-card")!)), CHANGED, true],
  ["a review in a run that something removed, the lock of a start held, and auto-merge on", ({ t, folder }) => (reviewAt(folder), rmSync(runFile(folder)), t.after(lockStart(folder, "a-card")!)), GONE, true],
];

for (const required of [true, false]) {
  for (const [what, change, waits, on = false] of SINCE) {
    test(`where ${required ? "a" : "no"} check is required, a pull request with ${what} ${waits === null ? "merges by itself" : "is the human's to merge"}`, async (t) => {
      const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
      commitToOrigin("hive.yaml", "automerge: true");
      if (!required) gh.rule(FREE_PLAN);
      commitFiles(folder, "a.txt");
      change({ t, folder, commitToOrigin });
      const commit = git(folder, "rev-parse", "HEAD");
      gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...(on ? ON : {}) }) });
      age(folder);
      const [status] = await pass(watch);
      const text = waits ?? (required ? MERGES_ITSELF : MERGED_IT);
      if (typeof text === "string") assert.equal(status!.text, text);
      else assert.match(status!.text, text);
      assert.equal(status!.needsYou, waits !== null);
      assert.deepEqual(gh.merges().map(({ asked }) => asked), waits === null ? [required ? turnOn(commit) : squash(commit)] : on ? [TURN_OFF] : []);
    });
  }
}

/** Each row is a card whose pull request the watch sees to before it comes to a merge: how far the card got, what GitHub says of its pull request, and whether the human stopped it. */
const NOT_MERGED: [what: string, handoffs: Handoff[], pull: object, stopped: boolean][] = [
  ["a card that is stopped", [opened], {}, true],
  ["a card whose last step failed", [handoff("pr", null)], {}, false],
  ["a pull request with a failed check", [opened], FAILED, false],
  ["a pull request in conflict", [opened], CONFLICT, false],
];

for (const [what, handoffs, pull, stopped] of NOT_MERGED) {
  test(`where no check is required, the watch doesn't merge ${what}`, async (t) => {
    const { folder, gh, watch, commitToOrigin } = watched(t, handoffs);
    commitToOrigin("hive.yaml", "automerge: true");
    gh.rule(FREE_PLAN);
    gh.set({ [BRANCH]: ghPull({ headRefOid: commitFiles(folder, "a.txt"), ...pull }) });
    reviewAt(folder);
    if (stopped) holdOf(folder).put();
    age(folder);
    await pass(watch);
    await idle(watch);
    assert.deepEqual(gh.merges(), []);
  });
}

test("a pull request that the watch merged is cleared away on the next pass", async (t) => {
  const { checkout, folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  gh.rule(FREE_PLAN);
  gh.set({ [BRANCH]: ghPull({ headRefOid: commitFiles(folder, "a.txt") }) });
  reviewAt(folder);
  age(folder);
  const merged: string[] = [];
  watch.on.merged = (card) => merged.push(card);
  assert.equal((await pass(watch))[0]!.text, MERGED_IT);
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual(merged, ["a-card"]);
  assert.equal(existsSync(folder), false);
  assert.equal(didFor(checkout, "a-card").at(-1), "a-card: Merged, #1. Its worktree and branch are gone.");
});

test("where no check is required, a pull request with no check isn't merged, and the watch says why once", async (t) => {
  const { checkout, folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  gh.rule(FREE_PLAN);
  const commit = commitFiles(folder, "a.txt");
  reviewAt(folder);
  const said: string[] = [];
  watch.on.chained = (text) => said.push(text);
  const noted = () => didFor(checkout, "a-card").filter((line) => line.includes("no check has run"));
  const NO_CHECK = `ready to merge, ${URL}, but no check has run on it, so the watch doesn't merge it`;
  const stands = async (pull: object) => {
    gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...pull }) });
    return (await pass(watch)).map(({ text, needsYou }) => [text, needsYou]);
  };
  age(folder);

  assert.deepEqual([await stands({ checks: [] }), await stands({ checks: [] })], [[[NO_CHECK, true]], [[NO_CHECK, true]]]);
  assert.deepEqual([said.length, noted().length], [1, 1], said.join("\n"));
  assert.match(said[0]!, /no check has run on https:\/\/gh\.test\/1/);

  assert.deepEqual(await stands(RUNS), [[`waits for the checks on ${URL}`, false]]);
  assert.deepEqual(await stands({ checks: [] }), [[NO_CHECK, true]]);
  assert.deepEqual([said.length, noted().length], [2, 2], "once the checks have come and gone");
  assert.deepEqual(gh.merges(), []);
});

test("while GitHub can't say whether a check is required, auto-merge is off, and the watch asks once a pass and says why once", async (t) => {
  const { checkout, folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  const other = makeWorktree(checkout, "Other card");
  saveRun({ ...newRun("Other card", other.folder), handoffs: [opened] });
  const [first, second] = [commitFiles(folder, "a.txt"), commitFiles(other.folder, "b.txt")];
  for (const card of [folder, other.folder]) reviewAt(card);
  const OTHER = "https://gh.test/2";
  gh.set({ [BRANCH]: ghPull({ headRefOid: first, ...ON }), [other.branch]: ghPull({ headRefOid: second, url: OTHER }) });
  const said: string[] = [];
  watch.on.chained = (text) => said.push(text);
  const noted = () => didOf(checkout).filter((line) => line.includes("Auto-merge stays off"));
  const stands = async () => (await pass(watch)).map(({ text, needsYou }) => [text, needsYou]).sort();
  const waits = [URL, OTHER].map((url) => [`ready to merge, ${url}, but ${UNKNOWN}`, true]);

  gh.rule("gh: Server Error (HTTP 502)");
  assert.deepEqual([await stands(), await stands()], [waits, waits]);
  assert.equal(gh.ruleAsks().length, 4, "each of the two calls once a pass");
  assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF]);
  assert.deepEqual([said.length, noted().length], [1, 1], said.join("\n"));
  assert.match(said[0]!, /HTTP 502/);
  assert.match(noted()[0]!, /HTTP 502/);

  gh.rule("gh: Not Found (HTTP 404)");
  await stands();
  assert.deepEqual([said.length, noted().length], [2, 2], "another reason");
  assert.match(said[1]!, /HTTP 404/);

  gh.rule([CHECK_RULE]);
  assert.deepEqual(await stands(), [URL, OTHER].map((url) => [MERGES_ITSELF.replace(URL, url), false]));
  assert.deepEqual(gh.merges().slice(1).map(({ asked }) => asked).sort(), [turnOn(first), turnOn(second).replace(URL, OTHER)]);
  assert.equal(said.length, 2);

  gh.rule("gh: Not Found (HTTP 404)");
  await stands();
  assert.equal(said.length, 3, "the same reason again, after GitHub could say");
});

test("auto-merge stays as it is when the watch is stopped while it asks whether a check is required", async (t) => {
  const { checkout, folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  const commit = commitFiles(folder, "a.txt");
  reviewAt(folder);
  const said: string[] = [];
  watch.on.chained = (text) => said.push(text);
  gh.rule("interrupted");
  for (const pull of [{}, ON, { ...ON, mergeable: "UNKNOWN" }]) {
    gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...pull }) });
    await pass(watch, AbortSignal.abort());
  }
  assert.equal(gh.ruleAsks().length, 6);
  assert.deepEqual([gh.merges(), said], [[], []]);
  assert.ok(!didOf(checkout).some((line) => line.includes("Auto-merge")));
});

test("GitHub isn't asked whether a check is required for a pull request that waits for the human anyway", async (t) => {
  const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  const commit = commitFiles(folder, "a.txt");
  gh.set({ [BRANCH]: ghPull({ headRefOid: commitFiles(folder, "hive.yaml"), ...ON }) });
  await pass(watch);
  holdOf(folder).put();
  gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...ON }) });
  await pass(watch);
  assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF, TURN_OFF]);
  assert.deepEqual(gh.ruleAsks(), []);
});
