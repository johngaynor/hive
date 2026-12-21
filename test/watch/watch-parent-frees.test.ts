// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { readRun } from "../../src/card/run-file.ts";
import { pass } from "../../src/watch/watch.ts";
import { didOf, linkSecondRepo, ownSpaceFolder } from "../fake-claude.ts";
import type { Told } from "../fake-claude.ts";
import { AFTER, CLOSES_PARENT, FIRST, LOGIN, NEXT, ORDERS, family, folderOf, idle, readsBlocked } from "../fake-watch.ts";

/** Each row is a parent whose last open sub-issue has merged, and whether the other one merges by the same look. */
const PARENT_FREES: [what: string, differs: Parameters<typeof family>[1], both?: boolean][] = [
  ["the merge closes", {}],
  ["was closed already", { parent: { closed: true } }],
  ["is in another team than the merged card's issue", { parent: { team: "other" } }],
  ["had its last two sub-issues merge by the same look", { sister: {} }, true],
];

for (const [what, differs, both = false] of PARENT_FREES) {
  test(`what a parent blocked that ${what} is started once`, async (t) => {
    const { checkout, factory, watch, said, lines, calls, go, mergeSister } = family(t, { ...differs, more: [AFTER] });
    if (both) mergeSister();
    await go();
    const stands = await pass(watch);
    await idle(watch);
    assert.deepEqual(stands.map(({ card }) => card), ["lab-13-next-card"]);
    await pass(watch);
    const own = folderOf(checkout, "lab-13-next-card");
    assert.deepEqual([calls().map(({ cwd }) => cwd), readRun(own)!.factory], [[own], factory]);
    assert.deepEqual([...said].sort(), ["LAB-13 is now In Progress.", `LAB-13 has started, since LAB-10 is closed and nothing blocks it any more. It runs in ${own}, on the branch card/lab-13-next-card, through the factory in ${factory}.`].sort());
    assert.ok(didOf(checkout).includes("LAB-13: Started, since LAB-10 is closed"), didOf(checkout).join("\n"));
    assert.equal(lines.length, differs?.parent?.closed ? 0 : 1, "one that was closed already isn't said to be closed");
  });
}

/** Each row is an issue that a parent blocked and that isn't to be started, and why the watch says it left it. */
const PARENT_LEAVES: [what: string, differs: Partial<Told>, reason: string, parent?: Partial<Told>][] = [
  ["is still blocked", { blockers: [ORDERS, LOGIN] }, "it waits for LAB-9"],
  ["is in the backlog", { state: "backlog" }, "it is in Backlog: nothing blocks it any more, and a move to Todo starts it"],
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

test("in a space with two repos, an issue for the other repo that a parent blocked is left to that repo's watch", async (t) => {
  const { checkout, watch, said, calls } = family(t, { more: [{ ...AFTER, labels: [{ name: "api", group: "Repo" }] }] });
  linkSecondRepo(t, ownSpaceFolder(checkout), checkout);
  assert.deepEqual(await pass(watch), []);
  const reason = "it is for the repo api, whose watch starts it from Todo";
  assert.deepEqual(said, [`hive didn't start LAB-13 after LAB-10 was closed, since ${reason}: https://linear.app/acme/issue/LAB-13`]);
  assert.ok(didOf(checkout).includes(`LAB-13: Not started after LAB-10 was closed, since ${reason}`), didOf(checkout).join("\n"));
  assert.equal(calls().length, 0);
});

test("an issue that both a parent and its merged sub-issue blocked is started once, and nothing says that it wasn't", async (t) => {
  const { checkout, watch, said, calls, go } = family(t, { more: [{ ...NEXT, blockers: [FIRST, ORDERS] }] });
  await go();
  assert.deepEqual((await pass(watch)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(watch);
  assert.deepEqual([said.length, said.filter((line) => line.startsWith("LAB-13 has started, ")).length, calls().length], [2, 1, 1], said.join("\n"));
  assert.equal(didOf(checkout).filter((line) => line.startsWith("LAB-13: Not started")).length, 0);
});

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
