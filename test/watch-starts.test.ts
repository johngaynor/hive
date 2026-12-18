import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { git, holdOf, readRun, saveRun } from "../src/store.ts";
import { pass } from "../src/watch.ts";
import { cardName, makeWorktree } from "../src/worktree.ts";
import { ME, SOMEONE, didOf, ghPull, newRun } from "./fake-claude.ts";
import type { Told } from "./fake-claude.ts";
import { BRANCH, FIRST, GITHUB, LINEAR, LOGIN, NEXT, ORDERS, chain, didFor, folderOf, mergedOf, opened } from "./fake-watch.ts";
import type { Chained } from "./fake-watch.ts";

/** Each row is the issues that a merged one blocked, all of which are free now, whether it was closed by the time the watch looked, or cancelled, which had its card held from Linear, and their tracker, when that isn't Linear. */
const FREED: [what: string, issues: Told[], closed?: boolean | "canceled", tracker?: Chained][] = [
  ["an issue that is to do", [NEXT]],
  ["an issue that is in progress", [{ ...NEXT, state: "started" }]],
  ["an issue that a closed one blocked too", [{ ...NEXT, blockers: [{ ...LOGIN, closed: true }, FIRST] }]],
  ["a sub-issue", [{ ...NEXT, parent: ORDERS }]],
  ["two issues", [NEXT, { ...NEXT, number: 14 }]],
  ["an issue whose blocker was closed already", [NEXT], true],
  ["an issue whose blocker was stopped from Linear", [{ ...NEXT, blockers: [{ ...FIRST, state: "canceled" }] }], "canceled"],
  ["an open GitHub issue",[NEXT], false, GITHUB],
  ["a GitHub sub-issue", [{ ...NEXT, parent: ORDERS }], false, GITHUB],
  ["two GitHub issues", [NEXT, { ...NEXT, number: 14 }], false, GITHUB],
  ["a GitHub issue whose blocker was closed already", [NEXT], true, GITHUB],
];

for (const [what, issues, closed = false, tracker = LINEAR] of FREED) {
  test(`a merge starts ${what}`, async (t) => {
    const { checkout, folder, factory, watch, said, calls, changes, go } = chain(t, issues, { first: { ...FIRST, ...(closed === "canceled" ? { state: closed } : { closed }) }, tracker });
    if (closed === "canceled") holdOf(folder).put("Linear");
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

/** Each row is an issue that a merge frees, by who moved it to its status or made it there, and whether the merge starts it. */
const PUT: [what: string, next: Told, starts: boolean][] = [
  ["in Todo that the owner of hive's key moved there", { ...NEXT, moves: [["backlog", SOMEONE], ["unstarted", ME]], creator: SOMEONE }, true],
  ["in Todo that the owner of hive's key made there", { ...NEXT, moves: [], creator: ME }, true],
  ["in Todo that someone else moved there", { ...NEXT, moves: [["backlog", ME], ["unstarted", SOMEONE]] }, false],
  ["in Todo that someone else made there", { ...NEXT, moves: [], creator: SOMEONE }, false],
  ["in progress that the owner of hive's key moved there", { ...NEXT, state: "started", moves: [["unstarted", SOMEONE], ["started", ME]] }, true],
  ["in progress that someone else moved there", { ...NEXT, state: "started", moves: [["unstarted", ME], ["started", SOMEONE]] }, false],
];

for (const [what, next, starts] of PUT) {
  test(`a merge ${starts ? "starts" : "doesn't start"} an issue ${what}`, async (t) => {
    const { checkout, watch, said, calls, go } = chain(t, [next]);
    await pass(watch);
    await go();
    const card = cardName("LAB-13 Next card");
    if (starts) {
      assert.ok(said.includes(`LAB-13 has started, since LAB-12 has merged and nothing blocks it any more. It runs in ${folderOf(checkout, card)}, on the branch card/${card}.`), said.join("\n"));
      assert.equal(calls().length, 1);
      return;
    }
    const why = `someone other than the owner of hive's Linear key moved it to ${next.state === "started" ? "In Progress" : "Todo"} or made it there`;
    assert.deepEqual(said, [`hive didn't start LAB-13, since ${why}. Only that owner starts it: move it to Todo with that account, or start it with hive run: https://linear.app/acme/issue/LAB-13`]);
    assert.deepEqual(didFor(checkout, "LAB-13"), [`LAB-13: Not started, since ${why}`]);
    assert.equal(calls().length, 0);
    assert.equal(existsSync(folderOf(checkout, card)), false);
  });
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
