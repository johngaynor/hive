import assert from "node:assert/strict";
import { test } from "node:test";
import { holdOf, saveRun } from "../src/store.ts";
import { pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CHECK_RULE, FREE_PLAN, didOf, ghPull, newRun } from "./fake-claude.ts";
import { BRANCH, FAILED, MERGES_ITSELF, ON, RUNS, TURN_OFF, URL, commitFiles, handoff, opened, turnOn, watched } from "./fake-watch.ts";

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

const NONE = "the default branch requires no check, so it waits for you to merge it";
const UNKNOWN = "hive couldn't tell whether the default branch requires a check, so it waits for you to merge it";

/** Each row is what GitHub says of a card's pull request into a branch that requires no check, what the watch asks of its auto-merge, how the card stands then, and whether its branch is updated. */
const NOT_REQUIRED: [what: string, pull: object, asked: string[], text: string | RegExp, needsYou: boolean, updated?: true][] = [
  ["isn't turned on while its checks run", RUNS, [], `waits for the checks on ${URL}`, false],
  ["is turned off while its checks run", { ...RUNS, ...ON }, [TURN_OFF], `waits for the checks on ${URL}`, false],
  ["isn't turned on once its checks have passed", {}, [], `ready to merge, ${URL}, but ${NONE}`, true],
  ["is turned off once its checks have passed", ON, [TURN_OFF], `ready to merge, ${URL}, but ${NONE}`, true],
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
    const [status] = await pass(watch);
    if (typeof text === "string") assert.equal(status!.text, text);
    else assert.match(status!.text, text);
    assert.equal(status!.needsYou, needsYou);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), merges);
    assert.deepEqual([gh.updates().length, calls().length], [updated ? 1 : 0, 0]);
  });
}

test("while GitHub can't say whether a check is required, auto-merge is off, and the watch asks once a pass and says why once", async (t) => {
  const { checkout, folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "automerge: true");
  const other = makeWorktree(checkout, "Other card");
  saveRun({ ...newRun("Other card", other.folder), handoffs: [opened] });
  const [first, second] = [commitFiles(folder, "a.txt"), commitFiles(other.folder, "b.txt")];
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
