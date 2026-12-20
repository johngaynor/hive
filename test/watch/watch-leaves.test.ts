// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { git } from "../../src/git/git.ts";
import { holdOf, saveRun } from "../../src/card/run-file.ts";
import { pass } from "../../src/watch/watch.ts";
import { makeWorktree, worktreesOf } from "../../src/git/worktree.ts";
import { didOf, ghPull, leaveSpace, newRun } from "../fake-claude.ts";
import type { Told } from "../fake-claude.ts";
import { BRANCH, FIRST, GITHUB, LINEAR, LOGIN, MERGED, NEXT, ORDERS, chain, handoff, mergedOf, opened, runFile } from "../fake-watch.ts";
import type { Chained } from "../fake-watch.ts";

/** Has a card in the repo already that started from issue 13, or from the one with this number, when that was called `title`. */
const cardBefore = (title: string, number = 13) => (checkout: string, { name, link }: Chained): string => {
  const card = `${name(number)} ${title}\n\nLink: ${link(number)}/then`;
  const { folder } = makeWorktree(checkout, card);
  saveRun({ ...newRun(card, folder), handoffs: [handoff("plan", null, { needsHuman: true })] });
  return folder;
};

/** A blocker beside the merged one whose issue is cancelled. Linear's list of statuses doesn't give it. */
const CANCELED: Partial<Told> = { blockers: [FIRST, { ...LOGIN, state: "canceled" }] };

/** What the watch says of a free Linear issue that a status of `name` parks. */
const parked = (name: string) => `it is in ${name}: nothing blocks it any more, and a move to Todo starts it`;

/** Each row is an issue that a merged one blocked and that isn't to be started, in either tracker unless it says Linear only, and why the watch says it left it. */
const LEFT: [what: string, differs: Partial<Told>, reason: (tracker: Chained) => string, before?: (checkout: string, tracker: Chained) => void, linearOnly?: true][] = [
  ["is in triage", { state: "triage" }, () => parked("Triage"), undefined, true],
  ["is in the backlog", { state: "backlog" }, () => parked("Backlog"), undefined, true],
  ["is closed", { closed: true, state: "completed" }, () => "it is closed"],
  ["is still blocked", { blockers: [FIRST, LOGIN, ORDERS] }, ({ name }) => `it waits for ${name(9)} and ${name(10)}`],
  ["is a part of a blocked one", { parent: { ...ORDERS, blockers: [LOGIN] } }, ({ name }) => `it waits for ${name(9)}`],
  ["waits for a cancelled one whose card is held from Linear", CANCELED, ({ name }) => `it waits for ${name(9)}`, (checkout, tracker) => void holdOf(cardBefore("Log in", 9)(checkout, tracker)).put("Linear"), true],
  ["waits for a cancelled one whose card isn't held yet", CANCELED, ({ name }) => `it waits for ${name(9)}`, cardBefore("Log in", 9), true],
  ["has sub-issues", { subIssues: [LOGIN] }, () => "it has sub-issues of its own"],
  ["is in another team or repo", { team: "other" }, ({ place }) => `it is in another ${place}`],
  ["has a card", {}, () => "it has a card already", cardBefore("Next card")],
  ["has a card from before it was renamed", {}, () => "it has a card already", cardBefore("What it was called")],
  ["has a card whose run is damaged", {}, () => "it has a card already", (checkout, tracker) => writeFileSync(runFile(cardBefore("What it was called")(checkout, tracker)), "{}")],
];

for (const [what, differs, reason, before = () => {}, linearOnly] of LEFT) {
  for (const [called, tracker] of linearOnly ? ([["Linear", LINEAR]] as const) : ([["Linear", LINEAR], ["GitHub", GITHUB]] as const)) {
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

/** Each row is what goes wrong once a merged issue is closed, and what is said and told of it. The worktree goes all the same. */
const NOT_STARTED: [what: string, fails: RegExp | undefined, before: (checkout: string) => void, said: RegExp, did: RegExp, started: string[]][] = [
  ["what it blocked can't be read", /\brelations\(/, () => {}, /^hive couldn't read what LAB-12 blocks, so it started none of that\. [^\n]*LAB-12\nLinear couldn't give what LAB-12 blocks: It is down\./, /^LAB-12: Couldn't read what it blocks, so nothing was started: Linear couldn't give what LAB-12 blocks: It is down\.$/, []],
  ["one of the issues it blocked can't be started", undefined, (checkout) => git(checkout, "branch", "card/lab-13-next-card"), /^hive couldn't start LAB-13 after LAB-12 merged: \S+LAB-13\nThere is a branch card\/lab-13-next-card already\./, /^LAB-13: Couldn't be started after LAB-12 merged: There is a branch card\/lab-13-next-card already\./, ["lab-14-next-card"]],
  ["the repo is in no space by then", undefined, leaveSpace, /^hive couldn't start LAB-13 after LAB-12 merged: \S+LAB-13\n\S+ is in no space, [^]*\nhive couldn't start LAB-14 after LAB-12 merged: \S+LAB-14\n\S+ is in no space, /, /^LAB-13: Couldn't be started after LAB-12 merged: \S+ is in no space, /, []],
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
    assert.match(said.join("\n"), line);
    const did = didOf(checkout);
    assert.match(did[0]!, told);
    assert.ok(did.includes(MERGED));
  });
}
