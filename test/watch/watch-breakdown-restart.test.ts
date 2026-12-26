// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { resumeRun } from "../../src/card/run.ts";
import { holdOf, lockRun, readRun } from "../../src/card/run-file.ts";
import type { Slice } from "../../src/card/run-types.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { worktreesOf } from "../../src/git/worktree.ts";
import { ghIssue } from "../fake-claude.ts";
import { leftSliced } from "../fake-cli.ts";
import { NEXT, asks, chain, didFor, folderOf, idle, madeOf, sliced, slicing, slicingApart } from "../fake-watch.ts";

test("a watch that is stopped partway through the starts leaves the rest of a card's free sub-issues to the next one, and none is started twice", async (t) => {
  const { checkout, watch, calls, changes, go } = chain(t, [NEXT], { claude: [slicingApart, asks] });
  const stop = new AbortController();
  const told: string[] = [];
  watch.on.sliced = () => told.push("the first watch");
  watch.on.chained = (line) => line.startsWith("LAB-14 has started") && stop.abort();
  await pass(watch, stop.signal);
  await go();
  const cards = () => worktreesOf(checkout).worktrees.map((worktree) => path.basename(worktree.folder)).sort();
  const left = ["lab-13-next-card", "lab-14-download-a-csv"];
  assert.deepEqual(cards(), left);
  const status = (await pass(watch, stop.signal)).find(({ card }) => card === "lab-13-next-card")!;
  await idle(watch);
  assert.deepEqual([status.text, status.needsYou], ["broken down, but its worktree is still there", true]);
  assert.deepEqual([cards(), told], [left, []]);
  const made = madeOf(changes());
  assert.equal(made.length, 2);

  const said: string[] = [];
  const next = newWatch(checkout, { chained: (line) => said.push(line), sliced: () => told.push("the next watch") });
  await pass(next);
  await idle(next);
  const all = ["lab-14-download-a-csv", "lab-15-keep-the-filters"];
  assert.deepEqual(cards(), all);
  assert.deepEqual(said.flatMap((line) => /^(\S+) has started/.exec(line)?.[1] ?? []), ["LAB-15"]);
  assert.deepEqual([madeOf(changes()), told], [made, ["the next watch"]]);
  assert.equal(didFor(checkout, "LAB-13").filter((line) => line.includes("Broken down into")).length, 1);
  assert.deepEqual(calls().slice(1).map(({ cwd }) => path.basename(cwd)).sort(), all, "each has run once");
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
    assert.deepEqual([madeOf(changes()), existsSync(folder)], [made ? sliced(checkout) : [], !made]);
    assert.equal(calls().length, made ? 2 : 1, "the plan step, and that of the sub-issue that nothing blocks");
  });
}

/** Each row is why a card stays at its breakdown, with how much of its slices is done, and what the watch says of it. */
const LEFT_THERE: [what: string, done: Partial<Slice>[], text: string][] = [
  ["whose sub-issues couldn't be made", [], "its breakdown into sub-issues isn't finished: gh couldn't make the sub-issue Download a CSV: No access.\nCheck that the account gh is signed in as can change the repo's issues: gh auth status"],
  ["that is broken down, and whose worktree is kept", [{ linked: true, start: "left" }, { linked: true, start: "left" }], "broken down, but its worktree is still there, since it has changes that aren't committed"],
];

for (const [what, done, text] of LEFT_THERE) {
  test(`a card ${what} says why, and isn't tried again, until another hive goes on with it`, async (t) => {
    const { gh, checkout, folder, orders, noPull } = leftSliced(t, undefined, done);
    const tried = [noPull, ...(done.length === 0 ? [ghIssue(orders), new Error("No access.")] : [])];
    gh.answers = [...tried, noPull, noPull, ...tried, noPull];
    writeFileSync(path.join(folder, "notes.txt"), "Mine.\n");
    const watch = newWatch(checkout);
    /** How the card stands at the watch's next look, and how often it has been tried to break it down once that look's work has ended. */
    const look = async () => {
      const [status] = await pass(watch);
      await idle(watch);
      return [status!.text, didFor(checkout, "#12").length];
    };
    assert.deepEqual(await look(), ["its sub-issues are being made", 1]);
    assert.deepEqual(await look(), [text, 1]);

    // One that has only the card's run, as a hive take that is refused, doesn't go on with it.
    let free = lockRun(folder)!;
    await look();
    free();
    assert.deepEqual(await look(), [text, 1]);

    free = lockRun(folder)!;
    resumeRun(readRun(folder)!); // As hive resume does first.
    await look();
    free();
    assert.equal((await look())[1], 2);
  });
}
