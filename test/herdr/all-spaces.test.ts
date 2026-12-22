// Starts hive: none
// The script of Herdr's All spaces tab, herdr/mods/hive/all-spaces.ts: what it
// prints of every space in ~/.hive/spaces, and the line of Agents over them all,
// and how the tab, all-spaces.js, draws the group of a space from that.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import path from "node:path";
import { test } from "node:test";
import { allSpaces } from "../../herdr/mods/hive/all-spaces.ts";
import type { CardRow, SpaceCards } from "../../herdr/mods/hive/all-spaces.ts";
import { cardsOf } from "../../herdr/mods/hive/cards.ts";
import type { Card, RepoWatch } from "../../herdr/mods/hive/cards.ts";
import { HiveError } from "../../src/error.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { makeWorktree, worktreesOf } from "../../src/git/worktree.ts";
import { lockWatch, watchOf } from "../../src/watch/file.ts";
import { clonedRepo, newRun, ownSpaceFolder } from "../fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read } from "../fake-herdr.ts";

/** What all-spaces.ts prints. */
const printed = () => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/all-spaces.ts")], { encoding: "utf8" })) as { agents: string; spaces: SpaceCards[] };

/** A card in a worktree of its own, with a run that has handed off `handoffs`, or nothing yet. */
function cardAt(checkout: string, text: string, handoffs: Run["handoffs"] = []) {
  const { folder } = makeWorktree(checkout, text);
  saveRun({ ...newRun(text, folder), handoffs });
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

/** Links another repo with a card into the space as `name`, and gives back its main folder. */
function linkRepo(t: TestContext, space: string, name: string): string {
  const { checkout } = clonedRepo(t, { space: false });
  cardAt(checkout, `A card of ${name}`);
  symlinkSync(checkout, path.join(space, "repos", name));
  return checkout;
}

/** What all-spaces.ts says of a space, in short: `several` has the first word of why for each repo that is unread, whether a watch runs for each, and the title and repo of each card, `asBefore` says that it is as it was, and the others are parts of what it says. */
type Says = Partial<SpaceCards> & { whyStarts?: string; problemHas?: string; several?: { unread: string[][]; watches: (string | boolean | null)[][]; cards: string[][] }; asBefore?: true };

/** Each row is how a space comes to be as it is, given its folder and its repo's main folder, and what all-spaces.ts then says of it, beside another space that it leaves as it was. */
const SPACES: [what: string, make: (t: TestContext, space: string, checkout: string) => void, says: (space: string) => Says][] = [
  [
    "has two repos, of which the cards and the watch of one can't be read",
    (t, space) => mkdirSync(path.join(linkRepo(t, space, "api"), ".git/hive-watch.lock")), // No file, so it can't be read.
    (space) => ({ watch: null, why: undefined, several: { unread: [["api", "EISDIR"]], watches: [["api", null], [path.basename(space), false]], cards: [["Sort the orders", path.basename(space)]] } }),
  ],
  [
    "has three repos, of which git can't open one",
    (t, space) => {
      linkRepo(t, space, "api");
      rmSync(path.join(linkRepo(t, space, "admin"), ".git/HEAD"));
    },
    (space) => ({ watch: null, why: undefined, several: { unread: [["admin", "fatal"]], watches: [["admin", null], ["api", false], [path.basename(space), false]], cards: [["A card of api", "api"], ["Sort the orders", path.basename(space)]] } }),
  ],
  [
    "has two repos, of which git can open only one, which is as a space with that one repo",
    (t, space) => rmSync(path.join(linkRepo(t, space, "api"), ".git/HEAD")),
    () => ({ asBefore: true }),
  ],
  [
    "has one repo that is linked twice, so its cards can't be read",
    (_, space, checkout) => symlinkSync(checkout, path.join(space, "repos/api")),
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
    make(t, ownSpaceFolder(mine!), mine!);
    const after = printed();
    const { whyStarts, problemHas, several, asBefore, ...expected } = says(ownSpaceFolder(mine!));
    const space = find(after, mine!);
    if (asBefore) assert.deepEqual(space, find(before, mine!));
    if (several !== undefined) {
      const { unread, watches, cards } = space;
      assert.deepEqual(unread!.map(({ name, why }) => [name, why.split(":")[0]]), several.unread);
      assert.deepEqual(watches!.map(({ name, running }) => [name, running]), several.watches);
      assert.deepEqual(cards!.map(({ title, repo }) => [title, repo]).sort(), several.cards);
    }
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(space[key as keyof SpaceCards], value, key);
    if (whyStarts !== undefined) assert.ok(space.why?.startsWith(whyStarts), space.why);
    if (problemHas !== undefined) {
      assert.ok(space.factoryProblem?.includes(problemHas), space.factoryProblem);
      assert.deepEqual(space.cards!.map(({ title, status }) => [title, status]), [["Sort the orders", "Stuck"]], "its cards are read all the same");
    }
    assert.deepEqual(find(after, other!), find(before, other!), "the other is as it was");
  });
}

test("all-spaces.ts prints the cards of both repos of a space with two, each with its repo's name, in the Dashboard's order, counts them, says which repos have a watch, and leaves the other space as it was", (t) => {
  const [own, other] = [clonedRepo(t), clonedRepo(t)].map(({ checkout }) => checkout) as [string, string];
  const api = clonedRepo(t, { space: false }).checkout;
  const space = ownSpaceFolder(own);
  const name = path.basename(space); // Also that of the link to its first repo.
  cardAt(own, "Sort the orders");
  cardAt(other, "Page through the orders");
  const find = (read: { spaces: SpaceCards[] }, name: string) => read.spaces.find((space) => space.name === name)!;
  const before = printed();
  symlinkSync(api, path.join(space, "repos/api"));
  cardAt(api, "Export the orders", [{ step: "plan", text: "Text or a number?", next: null, needsHuman: true, session: "main", answers: [] }]);
  t.after(lockWatch(api)!);

  const after = printed();
  const { cards, why, watch, watches, unread } = find(after, name);
  assert.deepEqual(cards!.map(({ title, status, repo }) => [title, status, repo]), [["Sort the orders", "Stuck", name], ["Export the orders", "Asking", "api"]], "by status, whichever repo each is in");
  assert.deepEqual(cards!.map(({ title, repo }) => [title, repo]), cardsOf([space]).cards.map(({ title, repo }) => [title, repo]), "as the Dashboard has them");
  assert.deepEqual([why, watch, unread], [undefined, null, []]);
  assert.deepEqual(watches, [{ name: "api", running: true, process: { pid: process.pid, since: watchOf(api)!.since.getTime() }, why: null }, { name, running: false, process: null, why: null }]);
  assert.equal(after.agents, "Agents: 0 working, 1 wait for you, 2 stuck or failed");
  const others = path.basename(ownSpaceFolder(other));
  assert.deepEqual(find(after, others), find(before, others));
});

/** A card's row as all-spaces.ts prints it. */
const printedCard = (id: string, title: string, more: Partial<CardRow> = {}): CardRow => ({ id, name: title, title, status: "On PR", steps: ["plan"], at: 1, factory: "default", model: "", since: 0, link: null, ...more });
const WATCHES = (api: boolean | null, web: boolean | null): RepoWatch[] => Object.entries({ api, web }).map(([name, running]) => ({ name, running, process: running ? { pid: 7, since: 0 } : null, why: running === null ? "EISDIR" : null }));
const TWO = [printedCard("LAB-1", "Sort", { repo: "web" }), printedCard("LAB-2", "Export", { repo: "api" })];
const TWO_ROWS = [["LAB-1", "web", "Sort"], ["LAB-2", "api", "Export"]];
const UNREAD = [{ name: "web", why: "fatal: It is broken." }];

/** Each row is a space as all-spaces.ts prints it, the watch's words in its header, or none, the first words of each card's row, what is said in red, and whether it says that there are no cards. */
const DRAWN: [what: string, space: Partial<SpaceCards>, watch: string | null, rows: string[][], red: string[], none?: true][] = [
  ["two repos that both have a watch", { cards: TWO, watches: WATCHES(true, true), unread: [] }, "watch on", TWO_ROWS, []],
  ["two repos with no watch", { cards: TWO, watches: WATCHES(false, false), unread: [] }, "watch off", TWO_ROWS, []],
  ["two repos of which one has a watch", { cards: TWO, watches: WATCHES(true, false), unread: [] }, "no watch for web", TWO_ROWS, []],
  ["two repos with no cards", { cards: [], watches: WATCHES(true, true), unread: [] }, "watch on", [], [], true],
  ["two repos and a card with no run", { cards: [printedCard("", "cut-off", { id: null, factory: null, steps: [], repo: "api" })], watches: WATCHES(true, true), unread: [] }, "watch on", [["cut-off", "api", "On PR"]], []],
  ["two repos of which one can't be read", { cards: TWO.slice(1), watches: WATCHES(true, null), unread: UNREAD }, "unknown for web", TWO_ROWS.slice(1), ["Couldn't read the watch of web: EISDIR", "Couldn't read the cards of web: fatal: It is broken."]],
  ["two repos of which one can't be read and the other has no cards", { cards: [], watches: WATCHES(true, true), unread: UNREAD }, "watch on", [], ["Couldn't read the cards of web: fatal: It is broken."]],
  ["one repo that has a watch", { cards: [printedCard("LAB-1", "Sort")], watch: true }, "watch on", [["LAB-1", "Sort", "past all 1 steps · default · 1m"]], []],
  ["one repo with no watch", { cards: [], watch: false }, "watch off", [], [], true],
  ["no repo", { why: "The space /s has no repo" }, null, [], ["The space /s has no repo"]],
];
for (const [what, space, watch, rows, red, none = false] of DRAWN) {
  test(`the All spaces tab draws the group of a space with ${what}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 60_000 });
    newWorld();
    fakeHerdr();
    await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since it and dashboard.js import each other.
    const tab: any = await import("../../herdr/mods/hive/all-spaces.js"); // The types are those of all-spaces.ts, which TypeScript takes this name for.
    const view = new tab.AllSpacesView(context());
    view.data = { agents: "Agents: none", spaces: [{ name: "acme", factory: "hive's factory default", watch: null, cards: null, ...space }] };
    const { ids, texts } = read(view.draw(THEME, false, 720, 700, context()));
    const wordsOf = (id: string) => (ids.has(id) ? read(ids.get(id)).texts.map(({ text }) => text) : null);
    assert.deepEqual(wordsOf("all-spaces-acme-watch"), watch === null ? null : [watch]);
    const words = ids.get("all-spaces-acme-watch");
    if (watch !== null) assert.equal("high" in words, ["watch on", "watch off"].includes(watch), "only words with no repo's name are in a Tag, which can't wrap");
    const drawn = [...ids.keys()].filter((id) => /^all-spaces-acme-card-\d+$/.test(id)).map((id) => wordsOf(id)!.slice(0, 3));
    assert.deepEqual(drawn, rows);
    const tag = ids.get("all-spaces-acme-card-0-repo");
    if (space.cards?.[0]?.repo === undefined) assert.equal(tag, undefined, "no Tag");
    else {
      assert.deepEqual([tag.high, tag.fill, tag.edge, tag.color], [18, "surface", "border", "muted"], "as the design system has a Tag");
      assert.ok("tip" in tag, "a long name is cut, so hovering it says the whole of it");
      assert.equal(tag.tip, space.cards[0]!.repo);
    }
    assert.deepEqual(texts.filter(({ color }) => color === "ansi1").map(({ text }) => text), red);
    const at = (said: string | undefined) => texts.findIndex(({ text }) => text === said);
    if (red.length > 0 && rows.length > 0) assert.ok(at(watch!) < at(red[0]) && at(red.at(-1)) < at(rows[0]![0]), "what is in red is under the header and over the cards");
    assert.equal(texts.some(({ text }) => text === "No cards."), none);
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
