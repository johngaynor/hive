// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { holdOf } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { worktreesOf } from "../../src/git/worktree.ts";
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
