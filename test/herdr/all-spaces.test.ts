// Starts hive: none
// The script of Herdr's All spaces tab, herdr/mods/hive/all-spaces.ts: what it
// prints of every space in ~/.hive/spaces, and the line of Agents over them all.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import path from "node:path";
import { test } from "node:test";
import { allSpaces } from "../../herdr/mods/hive/all-spaces.ts";
import type { SpaceCards } from "../../herdr/mods/hive/all-spaces.ts";
import { cardsOf } from "../../herdr/mods/hive/cards.ts";
import type { Card } from "../../herdr/mods/hive/cards.ts";
import { HiveError } from "../../src/error.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import { makeWorktree, worktreesOf } from "../../src/git/worktree.ts";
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
    assert.deepEqual(space.cards, cards.map(({ id, name, title, status, steps, at, model, since, link }) => ({ id, name, title, status, steps, at, factory: "factory", model, since, link })), "its cards, whose runs go through the test factory, as the Dashboard reads them");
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

test("a card whose factory was expanded has the folder of its own factory, as the Factories tab lists that, and all-spaces.ts gives its name", (t) => {
  const { checkout } = clonedRepo(t);
  cardAt(checkout, "Sort the orders");
  const { folder } = worktreesOf(checkout).worktrees[0]!;
  const from = path.join(ownSpaceFolder(checkout), "factories/small");
  saveRun({ ...readRun(folder)!, from });
  assert.deepEqual(cardsOf([checkout]).cards.map(({ factory, steps }) => [factory, steps[0]]), [[from, "plan"]]);
  const space = printed().spaces.find(({ name }) => name === path.basename(ownSpaceFolder(checkout)))!;
  assert.deepEqual(space.cards!.map(({ factory }) => factory), ["small"]);
});

/** Each row is how a space comes to be as it is, given its folder and its repo's main folder, and what all-spaces.ts then says of it, beside another space that it leaves as it was. */
const SPACES: [what: string, make: (t: TestContext, space: string) => void, says: (space: string) => Partial<SpaceCards> & { whyStarts?: string; problemHas?: string }][] = [
  [
    "has two repos, so its cards can't be read",
    (t, space) => symlinkSync(clonedRepo(t, { space: false }).checkout, path.join(space, "repos/api")),
    (space) => ({ factory: "hive's factory default", watch: null, cards: null, whyStarts: `The space ${space} has more than one repo` }),
  ],
  [
    "names a factory that neither it nor hive has, which leaves its cards to be read",
    (_, space) => writeFileSync(path.join(space, "hive.yaml"), "factory: nosuch\n"),
    () => ({ factory: null, watch: false, problemHas: "names the factory nosuch, which neither the space nor hive has" }),
  ],
];
for (const [what, make, says] of SPACES) {
  test(`all-spaces.ts says so of a space that ${what}, and leaves the other as it was`, (t) => {
    const [mine, other] = [clonedRepo(t), clonedRepo(t)].map(({ checkout }) => checkout);
    cardAt(mine!, "Sort the orders");
    cardAt(other!, "Page through the orders");
    const find = (read: { spaces: SpaceCards[] }, checkout: string) => read.spaces.find(({ name }) => name === path.basename(ownSpaceFolder(checkout)))!;
    const before = printed();
    make(t, ownSpaceFolder(mine!));
    const after = printed();
    const { whyStarts, problemHas, ...expected } = says(ownSpaceFolder(mine!));
    const space = find(after, mine!);
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(space[key as keyof SpaceCards], value, key);
    if (whyStarts !== undefined) assert.ok(space.why?.startsWith(whyStarts), space.why);
    if (problemHas !== undefined) {
      assert.ok(space.factoryProblem?.includes(problemHas), space.factoryProblem);
      assert.deepEqual(space.cards!.map(({ title, status }) => [title, status]), [["Sort the orders", "Stuck"]], "its cards are read all the same");
    }
    assert.deepEqual(find(after, other!), find(before, other!), "the other is as it was");
  });
}

test("a space whose cards can't be read for any other reason, such as one from git, says why, and the others are counted as they were", () => {
  const card = { id: null, name: "sort", title: "Sort the orders", status: "Working", steps: ["plan"], at: 0, factory: "/f/default", model: "", since: 0, link: null } as unknown as Card;
  const read = ([folder]: string[]) => {
    if (folder === "/spaces/broken") throw new Error("fatal: not a git repository (or any of the parent directories): .git\n");
    return { repo: "/code/api", noRepo: null, watch: null, cards: [card] };
  };
  const list = () => ["api", "broken"].map((name) => ({ name, folder: `/spaces/${name}` }));
  assert.deepEqual(allSpaces(read, list), {
    agents: "Agents: 1 working, 0 wait for you, 0 stuck or failed",
    spaces: [
      { name: "api", factory: null, watch: false, cards: [{ id: null, name: "sort", title: "Sort the orders", status: "Working", steps: ["plan"], at: 0, factory: "default", model: "", since: 0, link: null }] },
      { name: "broken", factory: null, watch: null, cards: null, why: "fatal: not a git repository (or any of the parent directories): .git" },
    ],
  });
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
