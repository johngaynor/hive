import assert from "node:assert/strict";
import { test } from "node:test";
import { pass } from "../src/watch.ts";
import { ghPull } from "./fake-claude.ts";
import { BRANCH, MERGES_ITSELF, ON, RUNS, TURN_OFF, URL, commitFiles, handoff, opened, turnOn, watched } from "./fake-watch.ts";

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
