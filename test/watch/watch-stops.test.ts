// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { fileOf, git } from "../../src/git/git.ts";
import { holdOf, readRun, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { TAKE_OVERS, clockOf, clonedRepo, commands, ghPull, gotAnHourAgo, minutesAgo } from "../fake-claude.ts";
import { BRANCH, CONFLICT, NOTE, REVIEWED, commitOn, detach, handoff, idle, opened, watched } from "../fake-watch.ts";

/** Has each session from here on stop its card as the human does, just before it ends. */
function stopsItsCard(t: TestContext): void {
  commands(t, { claude: `touch "$(git rev-parse --git-path hive-stopped)"\nPATH="${process.env.PATH}" exec claude "$@"` });
}

test("a card that is stopped just as a step hands off keeps that, and doesn't go on to the next step", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened], REVIEWED);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  stopsItsCard(t);
  await pass(watch);
  await idle(watch);
  assert.equal(calls().length, 1);
  assert.deepEqual(readRun(folder)!.handoffs.map(({ text }) => text), [opened.text, "Settled, not pushed."]);
});

test("a session that a stop ended doesn't keep the watch from the card once the stop is lifted", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened], [""], 1);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  stopsItsCard(t);
  await pass(watch);
  await idle(watch);
  assert.equal(holdOf(folder).isOn(), true);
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

/** When the run was last saved, as it is when a step hands off or the human goes on with the card: before each of the take-overs of TAKE_OVERS, or after them. */
const SAVED: [when: string, minutes: number][] = [["before", 120], ["since", 5]];
for (const [what, taken, isTheirs] of TAKE_OVERS) {
  for (const [when, minutes] of SAVED) {
    test(`the watch lists a running card whose step the human has taken over as ${isTheirs ? "theirs" : "any other that runs"} when the take-over ${what}, and the run was last saved ${when}`, async (t) => {
      const { folder, watch } = watched(t, [handoff("plan", "build")]);
      saveRun({ ...readRun(folder)!, taken });
      const saved = minutesAgo(minutes);
      utimesSync(fileOf(folder), saved, saved);
      gotAnHourAgo(t, folder);
      const { from, to = from } = taken.at(-1)!;
      const [status] = await pass(watch);
      assert.deepEqual([status!.text, status!.needsYou], [isTheirs ? `you have build, since ${clockOf(from)}` : `build is running, since ${clockOf(when === "before" ? to : saved)}`, false]);
    });
  }
}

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
