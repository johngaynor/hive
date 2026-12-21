// Starts hive: none
// The script of Herdr's All spaces tab, herdr/mods/hive/all-spaces.ts: what it
// prints of every space in ~/.hive/spaces, and the line of Agents over them all.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { allSpaces } from "../../herdr/mods/hive/all-spaces.ts";
import type { SpaceCards } from "../../herdr/mods/hive/all-spaces.ts";
import { cardsOf } from "../../herdr/mods/hive/cards.ts";
import type { Card } from "../../herdr/mods/hive/cards.ts";
import { HiveError } from "../../src/error.ts";
import { saveRun } from "../../src/card/run-file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { clonedRepo, newRun, ownSpaceFolder } from "../fake-claude.ts";

/** What all-spaces.ts prints. */
const printed = () => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/all-spaces.ts")], { encoding: "utf8" })) as { agents: string; spaces: SpaceCards[] };

/** A card in a worktree of its own, with a run that has yet to hand anything off. */
function cardAt(checkout: string, text: string) {
  const { folder } = makeWorktree(checkout, text);
  saveRun(newRun(text, folder));
}

test("all-spaces.ts prints each space by name, with its factory, its watch and its cards, or why they can't be read, which leaves the others as they are", (t) => {
  assert.deepEqual(printed(), { agents: "Agents: 0 working, 0 wait for you, 0 stuck or failed", spaces: [] }, "with no spaces");

  const [one, two, empty, broken] = [clonedRepo(t), clonedRepo(t), clonedRepo(t), clonedRepo(t)].map(({ checkout }) => checkout);
  cardAt(one!, "LAB-1 Sort the orders\n\nLink: https://linear.app/acme/issue/LAB-1");
  cardAt(one!, "Export the orders");
  cardAt(two!, "Page through the orders");
  cardAt(broken!, "Never read");
  t.after(lockWatch(two!)!);
  const nameOf = (checkout: string) => path.basename(ownSpaceFolder(checkout));
  const find = (read: { spaces: SpaceCards[] }, checkout: string) => read.spaces.find(({ name }) => name === nameOf(checkout))!;

  const before = printed();
  assert.deepEqual(before.spaces.map(({ name }) => name), [one, two, empty, broken].map((checkout) => nameOf(checkout!)).sort(), "every space, by name");
  assert.equal(before.agents, "Agents: 0 working, 0 wait for you, 4 stuck or failed");
  for (const checkout of [one, two, empty]) {
    const space = find(before, checkout!);
    const { cards } = cardsOf([checkout!]);
    assert.deepEqual(space.cards, cards.map(({ id, name, title, status, steps, at, model, since, link }) => ({ id, name, title, status, steps, at, factory: "default", model, since, link })), "its cards as the Dashboard reads them");
    assert.equal(space.factory, "hive's factory default");
    assert.equal(space.watch, checkout === two, "a watch runs only for the second");
  }
  const titled = find(before, one!).cards!.map(({ id, title, status }) => [id, title, status]).sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  assert.deepEqual(titled, [[null, "Export the orders", "Stuck"], ["LAB-1", "Sort the orders", "Stuck"]], "with the name of its issue, or none");
  assert.deepEqual(find(before, two!).cards!.map(({ title }) => title), ["Page through the orders"]);
  assert.deepEqual(find(before, empty!).cards, []);

  rmSync(path.join(ownSpaceFolder(broken!), "repos"), { recursive: true });
  const after = printed();
  const unread = find(after, broken!);
  assert.equal(unread.cards, null);
  assert.equal(unread.watch, null);
  assert.ok(unread.why?.startsWith(`The space ${ownSpaceFolder(broken!)} has no repo`), unread.why);
  assert.equal(after.agents, "Agents: 0 working, 0 wait for you, 3 stuck or failed");
  for (const checkout of [one, two, empty]) assert.deepEqual(find(after, checkout!), find(before, checkout!), "the others are as they were");
});

test("all-spaces.ts says why, in place of the spaces, when they can't be read", () => {
  assert.deepEqual(allSpaces(cardsOf, () => {
    throw new HiveError("hive can't read your spaces: EACCES: permission denied, scandir '/Users/you/.hive/spaces'");
  }), { problem: "hive can't read your spaces: EACCES: permission denied, scandir '/Users/you/.hive/spaces'" });
});

/** Each status, the space it is in, and how many of each there are. */
const STATUSES: [Card["status"], string, number][] = [
  ["Working", "api", 2],
  ["Working", "web", 1],
  ["Asking", "api", 1],
  ["Approve?", "web", 2],
  ["See PR", "web", 1],
  ["Stuck", "api", 1],
  ["No PR", "web", 3],
  ["On PR", "api", 4],
  ["Finished", "web", 5],
];

test("the line of Agents counts the cards of every space as /brief does: Working works, Asking, Approve? and See PR wait for you, Stuck and No PR are stuck or failed, and the rest aren't counted", () => {
  const card = (status: Card["status"], i: number) => ({ id: null, name: `${status}-${i}`, title: status, status, steps: ["plan"], at: 0, factory: null, model: "", since: 0, link: null }) as unknown as Card;
  const read = ([folder]: string[]) => ({
    repo: folder!,
    noRepo: null,
    watch: null,
    cards: STATUSES.filter(([, space]) => `/spaces/${space}` === folder).flatMap(([status, , many]) => Array.from({ length: many }, (_, i) => card(status, i))),
  });
  const list = () => ["api", "web"].map((name) => ({ name, folder: `/spaces/${name}` }));
  const all = allSpaces(read, list);
  assert.ok("agents" in all);
  assert.equal(all.agents, "Agents: 3 working, 4 wait for you, 4 stuck or failed");
  assert.deepEqual(all.spaces.map(({ name, cards }) => [name, cards!.length]), [["api", 8], ["web", 12]]);
});
