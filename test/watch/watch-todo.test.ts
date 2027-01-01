// Starts hive: carry-on
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { git } from "../../src/git/git.ts";
import type { Event } from "../../src/card/events.ts";
import { readLines } from "../../src/card/log.ts";
import { holdOf, lockStart, readRun, saveRun } from "../../src/card/run-file.ts";
import type { StoppedBy } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { cardName, makeWorktree, worktreesOf } from "../../src/git/worktree.ts";
import { FACTORY, ME, SOMEONE, all, clonedRepo, closing, commands, fakeClaude, fakeGh, fakeLinear, inSpace, leaveSpace, loseClaude, loseGit, newRun, ownDefault, setEnv, statusAnswer, swap, until } from "../fake-claude.ts";
import type { Edit, Told } from "../fake-claude.ts";
import { NEXT, asks, chain, didFor, folderOf, handoff, idle } from "../fake-watch.ts";
import { heldFolder, holdFactory } from "../held-factory.ts";

/** An issue in Todo: what reading it in full tells, what the list of the team's issues in Todo tells of it, when that differs, when that says it was last changed, and how many reads of its history fail first. */
interface InTodo {
  told: Told;
  light?: Told;
  updatedAt?: string;
  unread?: number;
}

/** The label of the space that inSpace makes, which an issue needs to start from Todo. */
const SPACE = { name: "acme", group: "Space" };
const FREE: Told = { number: 5, title: "Free card", state: "unstarted", labels: [SPACE] };
const PARENT: Told = { number: 4, title: "Parent" };
const blocker = (): Told => ({ number: 3, title: "Blocker" });
const LINK = "https://linear.app/acme/issue/LAB-5";
const STARTED = (checkout: string, factory = "the space acme's factory default") => `LAB-5 has started, since it is in Todo and nothing blocks it. It runs in ${folderOf(checkout, cardName("LAB-5 Free card"))}, on the branch card/${cardName("LAB-5 Free card")}, through ${factory}.`;

/** An issue in Todo as the list of a team's issues there gives it. */
function todoNode({ told, light = told, updatedAt = "2026-01-01T00:00:00.000Z" }: InTodo): object {
  const relations = ({ blockers = [] }: Told) =>
    all(blockers.map(({ number, closed, state }) => ({ type: "blocks", issue: { identifier: `LAB-${number}`, trashed: null, state: { type: state ?? (closed ? "completed" : "started") } } })));
  return {
    id: `id-${told.number}`,
    identifier: `LAB-${told.number}`,
    title: told.title,
    url: `https://linear.app/acme/issue/LAB-${told.number}`,
    createdAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    updatedAt,
    children: { nodes: (light.subIssues ?? []).map(() => ({ trashed: null })) },
    labels: { nodes: (light.labels ?? []).map(({ name, group }) => ({ name, parent: group === undefined ? null : { name: group } })) },
    inverseRelations: relations(light),
    parent: light.parent === undefined ? null : { identifier: `LAB-${light.parent.number}`, inverseRelations: relations(light.parent) },
  };
}

/** The answer to the query for a team's issues in Todo, or null when the query isn't that. */
function todoAnswer(query: string, todo: InTodo[], fails: boolean): object | null {
  if (!query.includes('"unstarted"')) return null;
  return fails ? { errors: [{ message: "It is down." }] } : { data: { issues: { nodes: todo.map(todoNode), pageInfo: { hasNextPage: false, endCursor: "end" } } } };
}

/** A label in Linear: its own name, the name of its group, if it is in one, whether it is a group itself, and whether it is the team's rather than the whole workspace's. */
interface InLinear {
  id: string;
  name: string;
  group?: string;
  isGroup?: boolean;
  team?: boolean;
}

/** The id of the team LAB in Linear. */
const TEAM = "team-lab";
/** The labels of a team that has the space's label, and its group, both the team's own. */
const LABELLED = (): InLinear[] => [{ id: "group-team", name: "Space", isGroup: true, team: true }, { id: "acme-team", name: "acme", group: "Space", team: true }];

/** The labels in Linear, and why it refuses to make one, or null when it makes it, which a test can change between passes. */
interface Labels {
  labels: InLinear[];
  refuses: string | null;
}

/** The answer to a query for the team LAB, for labels by their name, or to make one, which it adds to `linear`'s labels with the id `made-<name>`. It is null when the query is none of those. */
function labelAnswer(query: string, variables: Record<string, string | boolean>, linear: Labels): object | null {
  if (query.includes("teams(")) return { data: { teams: { nodes: [{ id: TEAM, key: "LAB", name: "Lab" }] } } };
  if (query.includes("issueLabelCreate")) {
    if (linear.refuses !== null) return { errors: [{ message: linear.refuses }] };
    const id = `made-${variables.name}`;
    const group = linear.labels.find((one) => one.id === variables.group)?.name;
    linear.labels.push({ id, name: variables.name as string, group, isGroup: variables.isGroup === true, team: variables.team !== undefined });
    return { data: { issueLabelCreate: { success: true, issueLabel: { id } } } };
  }
  if (!query.includes("issueLabels(")) return null;
  const nodes = linear.labels
    .filter(({ name }) => name === variables.name)
    .map(({ id, name, group, isGroup = false, team = false }) => ({ id, name, isGroup, parent: group === undefined ? null : { name: group }, team: team ? { id: TEAM } : null }));
  return { data: { issueLabels: { nodes } } };
}

/** Stands in for Linear with the issues in `todo`, each read in full by its name, with its history as `closing` has it, and moved as that has it, and the parent of each, read by its id. With `fails`, the list of them can't be read. `linear` has the team's labels, which have the space's by default. */
function fakeTodo(t: TestContext, todo: InTodo[], fails = false, linear: Labels = { labels: LABELLED(), refuses: null }) {
  const histories = new Map<string, number>();
  const requests = fakeLinear(t, (query: string, variables: Record<string, string>) => {
    const listed = todoAnswer(query, todo, fails);
    if (listed !== null) return listed;
    const labelled = labelAnswer(query, variables, linear);
    if (labelled !== null) return labelled;
    const statuses = statusAnswer(query, variables, () => "started");
    if (statuses !== null) return statuses;
    const issue = todo.find(({ told }) => `LAB-${told.number}` === variables.id) ?? todo[0]!;
    if (query.includes("history(")) {
      const read = (histories.get(variables.id!) ?? 0) + 1;
      histories.set(variables.id!, read);
      if (read <= (issue.unread ?? 0)) return { errors: [{ message: "It is down." }] };
    }
    const parent = todo.flatMap(({ told }) => told.parent ?? []).find(({ number }) => `id-${number}` === variables.id);
    return closing(parent ?? issue.told)(query, variables);
  });
  const asked = () => requests.map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: Record<string, string> });
  const mutations = () => asked().filter(({ query }) => query.startsWith("mutation"));
  return {
    asked,
    changes: () => mutations().filter(({ query }) => !query.includes("issueLabelCreate")).map(({ variables }) => variables),
    made: () => mutations().filter(({ query }) => query.includes("issueLabelCreate")).map(({ variables }) => variables),
  };
}

interface RepoOptions {
  yaml?: string | null;
  space?: boolean;
}

/** A repo whose origin has `yaml` as its hive.yaml, or none, and a watch on it. The repo is in a space, unless `space` is false. `said` is what the watch says of issues. */
function todoRepo(t: TestContext, options: RepoOptions = {}) {
  fakeClaude(t, [asks]);
  fakeGh(t);
  return watchedRepo(t, options);
}

/** Two repos as todoRepo has one, both in the space acme, each with a watch of its own. */
function twoRepos(t: TestContext) {
  return [todoRepo(t), watchedRepo(t)] as const;
}

/** The folder of the space acme, which inSpace makes. */
const acmeFolder = () => path.join(homedir(), ".hive/spaces/acme");

/** The name of a repo's link in its space, as inSpace makes it. */
const linkName = (checkout: string) => path.basename(path.dirname(checkout));

/** What todoRepo gives, with no claude or gh put in place. */
function watchedRepo(t: TestContext, { yaml = "issues: LAB\n", space = true }: RepoOptions = {}) {
  const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
  if (yaml !== null) commitToOrigin("hive.yaml", yaml);
  if (space) inSpace(t, checkout);
  const said: string[] = [];
  const watch = newWatch(checkout, { chained: (text) => said.push(text) });
  return { checkout, watch, said };
}

const CANCELED: Told = { ...blocker(), state: "canceled" };

/** Has a card of the blocker in the repo, which waits at a question and is held by `by`, or isn't held when that is null. Linear's list of statuses doesn't have it as cancelled, as when a pass hasn't stopped it yet. */
function blockerCard(checkout: string, by: StoppedBy | null): void {
  const card = "LAB-3 Blocker\n\nLink: https://linear.app/acme/issue/LAB-3";
  const { folder } = makeWorktree(checkout, card);
  saveRun({ ...newRun(card, folder), handoffs: [handoff("plan", null, { needsHuman: true })] });
  if (by !== null) holdOf(folder).put(by);
}

/** Each row is an issue in Todo, what is there of it in the repo before the pass, whether the pass starts it, and who holds the card of its blocker, or null for no one, when that has a card. */
const ROWS: [what: string, todo: InTodo, cards: string[], starts: boolean, held?: StoppedBy | null][] = [
  ["one that nothing blocks", { told: FREE }, [], true],
  ["one with an open blocker", { told: { ...FREE, blockers: [blocker()] } }, [], false],
  ["one whose parent has an open blocker", { told: { ...FREE, parent: { ...PARENT, blockers: [blocker()] } } }, [], false],
  ["one with sub-issues", { told: { ...FREE, subIssues: [{ number: 6, title: "Part" }] } }, [], false],
  ["one with a card", { told: FREE }, ["LAB-5 Free card"], false],
  ["one whose parent has a card", { told: { ...FREE, parent: PARENT } }, ["LAB-4 Parent"], false],
  ["one whose cancelled blocker has a card held from Linear", { told: { ...FREE, blockers: [CANCELED] } }, [], false, "Linear"],
  ["one whose parent's cancelled blocker has a card held from Linear", { told: { ...FREE, parent: { ...PARENT, blockers: [CANCELED] } } }, [], false, "Linear"],
  ["one whose cancelled blocker has a card that isn't held yet", { told: { ...FREE, blockers: [CANCELED] } }, [], false, null],
  ["one whose cancelled blocker has a card that the human stopped", { told: { ...FREE, blockers: [CANCELED] } }, [], true, "you"],
  ["one whose cancelled blocker has a card that an app stopped", { told: { ...FREE, blockers: [CANCELED] } }, [], true, "app"],
  ["one whose cancelled blocker has no card", { told: { ...FREE, blockers: [CANCELED] } }, [], true],
  ["one with the label of another space", { told: { ...FREE, labels: [{ name: "other", group: "Space" }] } }, [], false],
  ["one with an open blocker and no Space label", { told: { ...FREE, labels: [], blockers: [blocker()] } }, [], false],
];

for (const [what, todo, cards, starts, held] of ROWS) {
  test(`a pass ${starts ? "starts" : "leaves, and says nothing of,"} ${what} in Todo`, async (t) => {
    const { checkout, watch, said } = todoRepo(t);
    const { asked, changes } = fakeTodo(t, [todo]);
    for (const card of cards) makeWorktree(checkout, card);
    if (held !== undefined) blockerCard(checkout, held);
    const before = worktreesOf(checkout).worktrees.length;
    await pass(watch);
    await idle(watch);
    const folder = folderOf(checkout, cardName("LAB-5 Free card"));
    if (starts) {
      assert.equal(readRun(folder)!.from, ownDefault(acmeFolder()));
      assert.deepEqual(said, [STARTED(checkout), "LAB-5 is now In Progress."]);
      assert.deepEqual(changes(), [{ issue: "id-5", state: "progress" }]);
      assert.equal(didFor(checkout, "LAB-5")[0], "LAB-5: Started, since it is in Todo");
    } else {
      assert.deepEqual(said, []);
      assert.equal(worktreesOf(checkout).worktrees.length, before);
      assert.deepEqual(didFor(checkout, "LAB-5"), []);
      assert.ok(asked().every(({ variables }) => variables.id === undefined), "it isn't read in full");
      const list = asked().find(({ query }) => query.includes('"unstarted"'))!.query;
      assert.deepEqual(list.match(/inverseRelations\([^)]*\)/g), Array(2).fill("inverseRelations(first: 20, includeArchived: true)"), "Linear archives what was cancelled");
      assert.match(list, /children\([^)]*includeArchived: true\)/, "the watch archives what is closed");
    }
  });
}

/** Each row is how far another start of the same card has got when the watch comes to it, what does that once the pass has begun, and what that start does after the pass, if anything. */
const RACES: [what: string, other: (t: TestContext, checkout: string) => (() => void) | void][] = [
  [
    "is still going",
    (_, checkout) => {
      const free = lockStart(checkout, cardName("LAB-5 Free card"))!;
      return () => {
        makeWorktree(checkout, "LAB-5 Free card");
        free();
      };
    },
  ],
  [
    "made the worktree while the issue was read in full",
    (t, checkout) => {
      const inner = globalThis.fetch;
      t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
        const { variables } = JSON.parse(init.body as string) as { variables: Record<string, string> };
        if (variables.id === "LAB-5" && !existsSync(folderOf(checkout, cardName("LAB-5 Free card")))) makeWorktree(checkout, "LAB-5 Free card"); // Once, though it is asked for again, for who put it in Todo.
        return inner(url, init);
      });
    },
  ],
  [
    "made the worktree just before the watch would have",
    (t, checkout) => {
      const name = cardName("LAB-5 Free card");
      const real = `PATH="${process.env.PATH}"`;
      commands(t, { git: `case "$*" in *"branch --no-track"*) ${real} git "$@"; ${real} git worktree add --quiet "${folderOf(checkout, name)}" "card/${name}" ;; esac\n${real} exec git "$@"` });
    },
  ],
];

for (const [what, other] of RACES) {
  test(`an issue in Todo is started once, and the watch says nothing of it, when another start of it ${what}`, async (t) => {
    const { checkout, watch, said } = todoRepo(t);
    const { asked, changes } = fakeTodo(t, [{ told: FREE }]);
    const then = other(t, checkout);
    await pass(watch);
    assert.ok(asked().some(({ variables }) => variables.id === "LAB-5"), "the watch came to it");
    then?.();
    await pass(watch);
    await idle(watch);
    assert.deepEqual([said, didFor(checkout, "LAB-5"), changes()], [[], [], []]);
    assert.deepEqual(worktreesOf(checkout).worktrees.map(({ folder }) => folder), [folderOf(checkout, cardName("LAB-5 Free card"))]);
  });
}

test("an issue in Todo is started once over two passes",async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const { changes } = fakeTodo(t, [{ told: FREE }]);
  await pass(watch);
  await idle(watch);
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said, [STARTED(checkout), "LAB-5 is now In Progress."]);
  assert.deepEqual(changes(), [{ issue: "id-5", state: "progress" }]);
  assert.equal(worktreesOf(checkout).worktrees.filter(({ folder }) => folder.includes("lab-5")).length, 1);
});

test("when no git can be started any more as a pass updates the default branch, the pass starts nothing and doesn't fail, and the next one starts the issue in Todo once git can", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  fakeTodo(t, [{ told: FREE }]);
  const { isGone, bringBack } = loseGit(t, "ls-remote --symref origin HEAD");
  const stands = await pass(watch);
  assert.ok(isGone());
  assert.deepEqual([stands.map(({ folder, needsYou }) => [folder, needsYou]), said], [[[checkout, true]], []], "it says only that the default branch isn't up to date");
  bringBack();
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said, [STARTED(checkout), "LAB-5 is now In Progress."]);
});

test("a pass starts an issue in Todo in the factory of the space's own that the space names", async (t) => {
  const { checkout, watch, said } = todoRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: small\n", factories: ["small"] });
  fakeTodo(t, [{ told: FREE }]);
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said, [STARTED(checkout, "the space acme's factory small"), "LAB-5 is now In Progress."]);
  assert.equal(readRun(folderOf(checkout, cardName("LAB-5 Free card")))!.factory, path.join(space, "factories/small"));
});

test("a pass starts an issue in Todo in the factory that the repo holds itself and that the space names", async (t) => {
  const { checkout, watch, said } = todoRepo(t, { space: false });
  inSpace(t, checkout, { file: "factory: repo:small\n" });
  holdFactory(checkout, "small");
  fakeTodo(t, [{ told: FREE }]);
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said, [STARTED(checkout, `the repo ${linkName(checkout)}'s factory small`), "LAB-5 is now In Progress."]);
  assert.equal(readRun(folderOf(checkout, cardName("LAB-5 Free card")))!.factory, heldFolder(checkout, linkName(checkout), "small"));
});

test("of two issues in Todo, a pass starts the one with the space's label, and says nothing of the one with another space's label", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const { asked, changes } = fakeTodo(t, [{ told: FREE }, { told: { number: 7, title: "Elsewhere", state: "unstarted", labels: [{ name: "other", group: "Space" }] } }]);
  await pass(watch);
  await idle(watch);
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said, [STARTED(checkout), "LAB-5 is now In Progress."]);
  assert.deepEqual(changes(), [{ issue: "id-5", state: "progress" }]);
  assert.deepEqual(didFor(checkout, "LAB-7"), []);
  assert.ok(!asked().some(({ variables }) => variables.id === "LAB-7"), "it isn't read in full");
  assert.deepEqual(worktreesOf(checkout).worktrees.map(({ folder }) => folder), [folderOf(checkout, cardName("LAB-5 Free card"))]);
});

test("a blocked issue in Todo starts on the first pass after its blocker is closed", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const first = blocker();
  fakeTodo(t, [{ told: { ...FREE, blockers: [first] } }]);
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said, []);
  first.closed = true;
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said, [STARTED(checkout), "LAB-5 is now In Progress."]);
});

test("an issue in Todo that a merge in the same pass started is left alone", async (t) => {
  const next = { ...NEXT, state: "unstarted" };
  const { checkout, watch, said, commitToOrigin, go } = chain(t, [next]);
  commitToOrigin("hive.yaml", "issues: LAB\n");
  const inner = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const listed = todoAnswer((JSON.parse(init.body as string) as { query: string }).query, [{ told: next, light: { ...next, blockers: [] } }], false);
    return listed === null ? inner(url, init) : new Response(JSON.stringify(listed));
  });
  await pass(watch);
  await go();
  assert.ok(said.some((line) => line.startsWith("LAB-13 has started, since LAB-12 has merged")), said.join("\n"));
  assert.ok(!said.some((line) => line.includes("in Todo")), said.join("\n"));
  assert.ok(!didFor(checkout, "LAB-13").some((line) => line.includes("in Todo")));
  assert.equal(worktreesOf(checkout).worktrees.filter(({ folder }) => folder.includes("lab-13")).length, 1);
});

for (const [what, yaml] of [["issues: github", "issues: github\n"], ["no hive.yaml", null]] as const) {
  test(`with ${what}, the watch asks Linear for no issues in Todo, and says nothing of the repo being in no space`, async (t) => {
    const { checkout, watch, said } = todoRepo(t, { yaml, space: false });
    const { asked } = fakeTodo(t, [{ told: FREE }]);
    await pass(watch);
    await idle(watch);
    assert.deepEqual(asked(), []);
    assert.deepEqual(said, []);
    assert.equal(existsSync(folderOf(checkout, cardName("LAB-5 Free card"))), false);
  });
}

test("while hive can't tell the space's factory, or that is for another repo, the watch starts no issue in Todo, says each reason once, and starts them on the first pass after that is put right", async (t) => {
  const { checkout, watch, said } = todoRepo(t, { space: false });
  const { asked } = fakeTodo(t, [{ told: FREE }]);
  let acme = "";
  let other = "";
  const states: [make: () => void, why: string][] = [
    [() => {}, `${checkout} is in no space`],
    [() => ([acme, other] = [inSpace(t, checkout), inSpace(t, checkout, { name: "other" })]), `${checkout} is in more than one space`],
    [
      () => {
        rmSync(other, { recursive: true });
        writeFileSync(path.join(acme, "hive.yaml"), "factory: defualt\n");
      },
      "hive.yaml names the factory defualt, which the space doesn't have",
    ],
    [() => writeFileSync(path.join(acme, "hive.yaml"), "factory: hive:docs\n"), "hive.yaml names the factory hive:docs, but hive ships no factories"],
    [
      () => {
        const small = path.join(acme, "factories/small");
        cpSync(FACTORY, small, { recursive: true });
        swap(small, "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: api }]");
        git(checkout, "remote", "add", "upstream", "https://github.com/acme/web.git");
        writeFileSync(path.join(acme, "hive.yaml"), "factory: small\n");
      },
      "/acme/factories/small is for acme/api, not for acme/web",
    ],
  ];
  for (const [i, [make, why]] of states.entries()) {
    make();
    await pass(watch);
    await pass(watch);
    assert.equal(said.length, i + 1, said.join("\n"));
    assert.ok(said[i]!.startsWith("hive starts none of the issues in Todo of the team LAB:\n"), said[i]);
    assert.ok(said[i]!.includes(why), said[i]);
    const did = didFor(checkout, "LAB");
    assert.equal(did.length, i + 1, did.join("\n"));
    assert.ok(did.some((line) => line.startsWith("LAB: None of its issues in Todo is started: ") && line.includes(why)), did.join("\n"));
  }
  assert.ok(said[0]!.includes("hive space new <name> --repo"), "it says how to make a space");
  assert.ok(said[3]!.includes("\n  hive space factory acme --extend docs"), `it says how to give the space a factory of its own: ${said[3]}`);
  assert.ok(!asked().some(({ query }) => query.includes('"unstarted"')), "Linear isn't asked for the list");
  assert.deepEqual(worktreesOf(checkout).worktrees, []);

  writeFileSync(path.join(acme, "hive.yaml"), "factory: default\n");
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said.slice(states.length), [STARTED(checkout), "LAB-5 is now In Progress."]);
});

test("while the repo is in no space, the watch says why it starts neither what a merge frees nor the issues in Todo", async (t) => {
  const { checkout, watch, said, commitToOrigin, go } = chain(t, [NEXT]);
  leaveSpace(checkout);
  commitToOrigin("hive.yaml", "issues: LAB\n");
  await pass(watch);
  await go();
  assert.ok(said.some((line) => line.startsWith("hive couldn't start LAB-13 after LAB-12 merged: ") && line.includes(`${checkout} is in no space`)), said.join("\n"));
  assert.ok(said.some((line) => line.startsWith("hive starts none of the issues in Todo of the team LAB:\n")), said.join("\n"));
  assert.deepEqual(worktreesOf(checkout).worktrees, []);
});

test("when the merged card's factory has come to be for another repo, the watch says so of the issue that the merge frees, and doesn't start it", async (t) => {
  const { checkout, factory, watch, said, go } = chain(t, [NEXT]);
  swap(factory, "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: api }]");
  git(checkout, "remote", "add", "upstream", "https://github.com/acme/web.git");
  await pass(watch);
  await go();
  assert.ok(said.some((line) => line.startsWith("hive couldn't start LAB-13 after LAB-12 merged: ") && line.endsWith(`\n${factory} is for acme/api, not for acme/web`)), said.join("\n"));
  assert.deepEqual(worktreesOf(checkout).worktrees, []);
});

/** Each row is what Linear has, whether its list of issues in Todo can't be read, and what the watch says of that, by its name in the Services tile. */
const ONCE: [what: string, todo: InTodo[], fails: boolean, name: string, line: RegExp][] = [
  ["the team's issues in Todo can't be read", [{ told: FREE }], true, "LAB", /^hive couldn't read the issues in Todo of the team LAB, so it started none of them:\nLinear couldn't list the issues in Todo of the team LAB: It is down\./],
  [
    "an issue in Todo is refused when it is read in full",
    [{ told: { ...FREE, subIssues: [{ number: 6, title: "Part" }] }, light: FREE }],
    false,
    "LAB-5",
    new RegExp(`^hive didn't start LAB-5 from Todo, since it has sub-issues of its own: ${LINK}$`),
  ],
  [
    "an issue in Todo has no Space label",
    [{ told: { ...FREE, labels: [{ name: "Bug" }] } }],
    false,
    "LAB-5",
    new RegExp(`^hive didn't start LAB-5 from Todo, since it has no Space label: give it Space/acme to start it: ${LINK}$`),
  ],
];

for (const [what, todo, fails, name, line] of ONCE) {
  test(`when ${what}, the watch says so once over two passes`, async (t) => {
    const { checkout, watch, said } = todoRepo(t);
    fakeTodo(t, todo, fails);
    await pass(watch);
    await pass(watch);
    assert.equal(said.length, 1, said.join("\n"));
    assert.match(said[0]!, line);
    assert.equal(didFor(checkout, name).length, 1, didFor(checkout, name).join("\n"));
  });
}

/** The free issue LAB-`number` in Todo, and the folder that its card has once it is started. */
const freeOne = (number: number): InTodo => ({ told: { ...FREE, number, title: `Free card ${number}` } });
const folderOfOne = (checkout: string, number: number) => folderOf(checkout, cardName(`LAB-${number} Free card ${number}`));
const foldersOf = (checkout: string) => worktreesOf(checkout).worktrees.map(({ folder }) => folder).sort();

/** What the watch says in the terminal, and in the Services tile, when claude can't be started since `why`. */
const CANT_START = (why: string) => `hive starts none of the issues in Todo of the team LAB, since ${why}. It starts them once claude can be started.`;
const CANT_START_DID = (why: string) => `LAB: None of its issues in Todo is started: ${why}`;
const NOT_THERE = "claude isn't installed, or isn't on your PATH";

const EVENTS_FILE = path.join(homedir(), ".hive/events.jsonl");
/** Has the events file start empty for the test, and gives what reads the events in it, with only what tells them apart. */
function freshEvents(t: TestContext) {
  const clear = () => rmSync(EVENTS_FILE, { force: true });
  clear();
  t.after(clear);
  return () => readLines<Event>(EVENTS_FILE).map(({ id: _id, time: _time, ...rest }) => rest);
}

/** Each row is what the only claude on the PATH is, how it is made at a path, and why the watch then starts none. */
const CANT: [what: string, make: (file: string) => void, why: (file: string) => string][] = [
  ["isn't there", () => {}, () => NOT_THERE],
  ["may not be run", (file) => writeFileSync(file, "#!/bin/sh\n", { mode: 0o644 }), (file) => `${file} isn't a program that you may run, and there is no other claude on your PATH`],
  ["is a script whose interpreter is gone", (file) => writeFileSync(file, "#!/gone/sh\n", { mode: 0o755 }), (file) => `${file} can't be started, since what runs it isn't there, such as the program that its first line names`],
];
for (const [what, make, whyOf] of CANT) {
  test(`when the claude on the PATH ${what}, two passes start none of three free issues in Todo, and the watch says why once and writes one event`, async (t) => {
    const { checkout, watch, said } = todoRepo(t);
    const events = freshEvents(t);
    const { changes } = fakeTodo(t, [5, 6, 7].map(freeOne));
    const file = loseClaude(t);
    make(file);
    await pass(watch);
    await idle(watch);
    await pass(watch);
    await idle(watch);
    const why = whyOf(file);
    assert.deepEqual(said, [CANT_START(why)]);
    assert.deepEqual(didFor(checkout, "LAB"), [CANT_START_DID(why)]);
    assert.deepEqual(events(), [{ event: "cant-start", repo: checkout, summary: `No issue in Todo is started: ${why}` }], "no card has started or crashed");
    assert.deepEqual([foldersOf(checkout), changes()], [[], []]);
  });
}

test("when claude goes during a pass, the pass starts no issue in Todo after that, and the watch says why once", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const events = freshEvents(t);
  fakeTodo(t, [5, 6, 7].map(freeOne));
  writeFileSync(loseClaude(t), '#!/bin/sh\n/bin/rm "$0"\n', { mode: 0o755 }); // It goes once it is asked for its version.
  await pass(watch);
  await idle(watch);
  assert.deepEqual(foldersOf(checkout), [folderOfOne(checkout, 5)]);
  assert.deepEqual(said.filter((line) => line.startsWith("hive starts none")), [CANT_START(NOT_THERE)]);
  assert.deepEqual(events().filter(({ event }) => event === "cant-start").length, 1);
});

test("the first pass once claude can be started again starts the issues in Todo, and the watch tells anew of a later failure", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const events = freshEvents(t);
  const todo = [5, 6, 7].map(freeOne);
  fakeTodo(t, todo);
  const { PATH } = process.env;
  const told = () => [said.filter((line) => line === CANT_START(NOT_THERE)).length, didFor(checkout, "LAB").length, events().filter(({ event }) => event === "cant-start").length];
  loseClaude(t);
  await pass(watch);
  assert.deepEqual([foldersOf(checkout), told()], [[], [1, 1, 1]]);

  setEnv(t, "PATH", PATH);
  await pass(watch);
  await idle(watch);
  const started = [5, 6, 7].map((number) => folderOfOne(checkout, number));
  assert.deepEqual([foldersOf(checkout), told()], [started, [1, 1, 1]]);

  todo.push(freeOne(8));
  loseClaude(t);
  await pass(watch);
  assert.deepEqual([foldersOf(checkout), told()], [started, [2, 2, 2]]);
});

test("when claude can't be started for one reason and then, before it ever starts, for another, the watch says the new reason too, but writes no second event", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const events = freshEvents(t);
  fakeTodo(t, [freeOne(5)]);
  const file = loseClaude(t);
  await pass(watch);
  const [, make, whyOf] = CANT[1]!;
  make(file);
  await pass(watch);
  await pass(watch);
  const whys = [NOT_THERE, whyOf(file)];
  assert.deepEqual(said, whys.map(CANT_START));
  assert.deepEqual(didFor(checkout, "LAB").sort(), whys.map(CANT_START_DID).sort());
  assert.deepEqual(events(), [{ event: "cant-start", repo: checkout, summary: `No issue in Todo is started: ${NOT_THERE}` }]);
  assert.deepEqual(foldersOf(checkout), []);
});

test("a claude that starts, but ends at once with an error when it is asked for its version, holds no issue in Todo back", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const events = freshEvents(t);
  fakeTodo(t, [freeOne(5)]);
  // 127 is how a script with `#!/usr/bin/env node` ends where there is no node.
  const folder = commands(t, { claude: `if [ "$1" = --version ]; then echo asked >> "$0-asked"; exit 127; fi\nPATH="${process.env.PATH}" exec claude "$@"` });
  await pass(watch);
  await idle(watch);
  assert.ok(existsSync(path.join(folder, "claude-asked")), "this claude is the one that was asked");
  assert.deepEqual(foldersOf(checkout), [folderOfOne(checkout, 5)]);
  assert.ok(!said.some((line) => line.startsWith("hive starts none")), said.join("\n"));
  assert.ok(!events().some(({ event }) => event === "cant-start"));
});

/** Puts a claude first on the PATH that never answers what its version is, and goes on to the one behind it with all else. Gives back the process of each that was asked that. */
function silentClaude(t: TestContext): () => number[] {
  const folder = commands(t, { claude: `if [ "$1" = --version ]; then echo $$ >> "$0-asked"; exec sleep 1000; fi\nPATH="${process.env.PATH}" exec claude "$@"` });
  const asked = path.join(folder, "claude-asked");
  return () => (existsSync(asked) ? readFileSync(asked, "utf8").split("\n").slice(0, -1).map(Number) : []);
}

/** Whether the process `pid` has ended. */
function hasEnded(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

test("a claude that hasn't said its version after 10 seconds counts as started, is ended, and isn't asked again in that pass", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  fakeTodo(t, [5, 6].map(freeOne));
  const asked = silentClaude(t);
  const began = performance.now();
  const passing = pass(watch);
  await until("claude is asked", () => asked().length === 1, 30);
  await until("the claude that was asked has ended", () => hasEnded(asked()[0]!), 60); // Far more than the 10 seconds, for a machine that stalls.
  const took = performance.now() - began;
  assert.ok(took >= 9_900, `it was ended after only ${took} ms`); // A timer may fire a little early.
  await passing;
  await idle(watch);
  assert.equal(asked().length, 1);
  assert.deepEqual(foldersOf(checkout), [5, 6].map((number) => folderOfOne(checkout, number)));
  assert.ok(!said.some((line) => line.startsWith("hive starts none")), said.join("\n"));
});

test("a watch that is stopped while it asks whether claude starts ends that claude, starts no issue in Todo and says nothing of it", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const events = freshEvents(t);
  fakeTodo(t, [5, 6].map(freeOne));
  const asked = silentClaude(t);
  const stop = new AbortController();
  const passing = pass(watch, stop.signal);
  await until("claude is asked", () => asked().length === 1, 30);
  stop.abort();
  await until("the claude that was asked has ended", () => hasEnded(asked()[0]!), 5); // Well before the 10 seconds after which it is ended anyway.
  await passing;
  assert.deepEqual([foldersOf(checkout), said, events(), asked().length], [[], [], [], 1]);
});

const OTHERS = "someone other than the owner of hive's Linear key moved it to Todo or made it there";
const UNNAMED = "Linear doesn't say who moved it to Todo or made it there";
const CHANGED = "someone other than the owner of hive's Linear key changed its title or description after it was moved to Todo or made there";
const CHANGED_UNNAMED = "Linear doesn't say who changed its title or description after it was moved to Todo or made there";
const PARENT_CHANGED = "someone other than the owner of hive's Linear key changed the title or description of LAB-4, which it is part of, after LAB-5 was moved to Todo or made there";
const PARENT_CHANGED_UNNAMED = PARENT_CHANGED.replace(/^.* key/, "Linear doesn't say who");
const PARENT_WROTE = PARENT_CHANGED.replace("changed the title or description of", "wrote");
const PARENT_WROTE_UNNAMED = PARENT_WROTE.replace(/^.* key/, "Linear doesn't say who");
const PUT_UNDER ="someone other than the owner of hive's Linear key put it under LAB-4 after it was moved to Todo or made there";
const PUT_UNDER_UNNAMED = PUT_UNDER.replace(/^.* key/, "Linear doesn't say who");
/** What starts LAB-5 with the owner's account, by why the watch doesn't start it. */
const THEN = (why: string) =>
  [CHANGED, CHANGED_UNNAMED].includes(why)
    ? "Once you trust its text, move it to Todo anew"
    : why.includes("LAB-4")
      ? "Once you trust the text of LAB-4, move LAB-5 to Todo anew"
      : "Only that owner starts it: move it to Todo";
/** What the watch says of LAB-5 when it doesn't start it, since `why`. */
const NOT_OWNERS = (why: string) => `hive didn't start LAB-5, since ${why}. ${THEN(why)} with that account, or start it with hive run: ${LINK}`;
type Asked = ReturnType<ReturnType<typeof fakeTodo>["asked"]>;
/** The requests that are about LAB-5: those that read it in full, and those for its history. */
const aboutIt = (asked: Asked) => asked.filter(({ variables }) => variables.id === "LAB-5");
const histories = (asked: Asked) => aboutIt(asked).filter(({ query }) => query.includes("history("));
/** The requests for the history of LAB-4, which LAB-5 is part of. */
const ofParent = (asked: Asked) => asked.filter(({ variables }) => variables.id === "id-4");

/** An issue that the owner of hive's key moved to Todo a minute after its first move, and what else was changed of it. */
const MOVED = (...edits: Edit[]): Told => ({ ...FREE, moves: [["backlog", ME], ["unstarted", ME]], edits });
/** An issue as in MOVED that is part of LAB-4, and what was changed of that. */
const UNDER = (...edits: Edit[]): Told => ({ ...MOVED(), parent: { ...PARENT, edits } });
/** One that is part of LAB-4 and was never moved, but made a minute after the first move of LAB-4. */
const MADE_UNDER = (...edits: Edit[]): Told => ({ ...FREE, moves: [], madeAt: "2026-01-01T00:01:00Z", parent: { ...PARENT, edits } });

/** Each row is who put a free issue in Todo, by its moves in Linear's history and who made it, and who changed its text or its parent's when, and why the watch doesn't start it, or null when it does. */
const PUT: [what: string, told: Told, why: string | null][] = [
  ["the owner of hive's key moved there", { ...FREE, moves: [["backlog", SOMEONE], ["unstarted", ME]], creator: SOMEONE }, null],
  ["the owner of hive's key made there", { ...FREE, moves: [], creator: ME }, null],
  ["someone else moved there", { ...FREE, moves: [["backlog", ME], ["unstarted", SOMEONE]] }, OTHERS],
  ["someone else moved there, and someone that Linear doesn't name changed the title of since,", { ...FREE, moves: [["backlog", ME], ["unstarted", SOMEONE]], edits: [{ at: 2, by: null, title: true }] }, OTHERS],
  ["the owner of hive's key moved there first, and someone else since", { ...FREE, moves: [["unstarted", ME], ["backlog", ME], ["unstarted", SOMEONE]] }, OTHERS],
  ["someone else made there", { ...FREE, moves: [], creator: SOMEONE }, OTHERS],
  ["an integration made there", { ...FREE, moves: [], creator: null }, UNNAMED],
  ["someone that Linear doesn't name moved there", { ...FREE, moves: [["backlog", ME], ["unstarted", null]] }, UNNAMED],
  ["the owner of hive's key moved there, and changed the title and description of since,", MOVED({ at: 2, by: ME, title: true }, { at: 3, by: ME, text: [ME] }), null],
  ["the owner of hive's key moved there, with a change of the title in the entry of that move,", MOVED({ at: 1, title: true }), null],
  ["the owner of hive's key moved there after someone else changed its title and description", MOVED({ at: 0.5, by: SOMEONE, title: true, text: [SOMEONE] }), null],
  ["the owner of hive's key moved there, and someone else changed neither the title nor the description of since,", MOVED({ at: 2, by: SOMEONE }), null],
  ["the owner of hive's key moved there, and someone else changed something else of since, with word from Linear that the description stayed,", MOVED({ at: 2, by: SOMEONE, text: false }), null],
  ["the owner of hive's key moved there, and changed the description of since, whom Linear names only as whose entry it is,", MOVED({ at: 2, by: ME, text: null }), null],
  ["the owner of hive's key moved there, and changed the description of since, in an entry that Linear says is no one's,", MOVED({ at: 2, by: null, text: [ME] }), null],
  ["the owner of hive's key moved there, and someone else changed the title of since,", MOVED({ at: 2, by: SOMEONE, title: true }), CHANGED],
  ["the owner of hive's key moved there, and changed the description of since together with someone else,", MOVED({ at: 2, by: ME, text: [ME, SOMEONE] }), CHANGED],
  ["the owner of hive's key moved there, and someone else changed the description of since, whom Linear names only as whose entry it is,", MOVED({ at: 2, by: SOMEONE, text: null }), CHANGED],
  ["the owner of hive's key moved there, and changed the description of since, in an entry that Linear says is someone else's,", MOVED({ at: 2, by: SOMEONE, text: [ME] }), CHANGED],
  ["the owner of hive's key moved there, and changed the title of since, with the description, which someone else changed too, in the same entry,", MOVED({ at: 2, by: ME, title: true, text: [ME, SOMEONE] }), CHANGED],
  ["the owner of hive's key moved there, and someone else changed the title of, in an entry that was made before that and has no time of its last change,", MOVED({ at: 0.5, until: null, by: SOMEONE, title: true }), CHANGED],
  ["the owner of hive's key moved there, and changed something else of later in the same entry, after someone else changed the title,", MOVED({ at: 1, until: 3 }, { at: 2, by: SOMEONE, title: true }), CHANGED],
  ["the owner of hive's key moved there, with a change of the description by someone else in the entry of that move,", MOVED({ at: 1, text: [SOMEONE] }), CHANGED],
  ["the owner of hive's key moved there, and someone else changed the title of before and after that, all in one entry,", MOVED({ at: 0.5, until: 2, by: SOMEONE, title: true }), CHANGED],
  ["the owner of hive's key made there, and someone else changed the title of since,", { ...FREE, moves: [], creator: ME, edits: [{ at: 1, by: SOMEONE, title: true }] }, CHANGED],
  ["the owner of hive's key moved there, and someone that Linear doesn't name changed the title of since,", MOVED({ at: 2, by: null, title: true }), CHANGED_UNNAMED],
  ["the owner of hive's key moved there, and someone that Linear doesn't name changed the description of since,", MOVED({ at: 2, by: null, text: null }), CHANGED_UNNAMED],
  ["the owner of hive's key moved there, and someone changed the description of since, for which Linear gives an empty list,", MOVED({ at: 2, by: null, text: [] }), CHANGED_UNNAMED],
  ["the owner of hive's key moved there, and first someone that Linear doesn't name and then someone else changed the title of since,", MOVED({ at: 2, by: null, title: true }, { at: 3, by: SOMEONE, title: true }), CHANGED],
  ["the owner of hive's key moved there, and first someone else and then someone that Linear doesn't name changed the title of since,", MOVED({ at: 2, by: SOMEONE, title: true }, { at: 3, by: null, title: true }), CHANGED],
  ["the owner of hive's key moved there, and someone else changed the parent's title of since,", UNDER({ at: 2, by: SOMEONE, title: true }), PARENT_CHANGED],
  ["the owner of hive's key moved there, and someone else changed the description of its parent in the backlog of since,", { ...MOVED(), parent: { ...PARENT, state: "backlog", edits: [{ at: 2, by: SOMEONE, text: [SOMEONE] }] } }, PARENT_CHANGED],
  ["the owner of hive's key moved there, and someone else changed the parent's title of, in an entry that has no time of its last change,", UNDER({ at: 0.5, until: null, by: SOMEONE, title: true }), PARENT_CHANGED],
  ["the owner of hive's key made there, and someone else changed the parent's title of since,", MADE_UNDER({ at: 2, by: SOMEONE, title: true }), PARENT_CHANGED],
  ["the owner of hive's key made there after someone else changed its parent's title", MADE_UNDER({ at: 0.5, by: SOMEONE, title: true }), null],
  ["the owner of hive's key moved there, and someone that Linear doesn't name changed the parent's title of since,", UNDER({ at: 2, by: null, title: true }), PARENT_CHANGED_UNNAMED],
  ["the owner of hive's key moved there, and changed the parent's title of since,", UNDER({ at: 2, by: ME, title: true }), null],
  ["the owner of hive's key moved there, and put under a parent that someone else made since,", { ...MOVED({ at: 3, by: ME, under: 4 }), parent: { ...PARENT, creator: SOMEONE, madeAt: "2026-01-01T00:02:00Z" } }, PARENT_WROTE],
  ["the owner of hive's key moved there, and put under a parent that someone that Linear doesn't name made since,", { ...MOVED({ at: 3, by: ME, under: 4 }), parent: { ...PARENT, creator: null, madeAt: "2026-01-01T00:02:00Z" } }, PARENT_WROTE_UNNAMED],
  ["the owner of hive's key moved there, and put under a parent that they made since,", { ...MOVED({ at: 3, by: ME, under: 4 }), parent: { ...PARENT, madeAt: "2026-01-01T00:02:00Z" } }, null],
  ["the owner of hive's key moved there after someone else made its parent", { ...MOVED(), parent: { ...PARENT, creator: SOMEONE } }, null],
  ["the owner of hive's key moved there, and someone else put under its parent since,", { ...MOVED({ at: 2, by: SOMEONE, under: 4 }), parent: PARENT }, PUT_UNDER],
  ["the owner of hive's key moved there, and someone that Linear doesn't name put under its parent since,", { ...MOVED({ at: 2, by: null, under: 4 }), parent: PARENT }, PUT_UNDER_UNNAMED],
  ["the owner of hive's key moved there, and put under its parent since,", { ...MOVED({ at: 2, by: ME, under: 4 }), parent: PARENT }, null],
  ["the owner of hive's key moved there, and put under its parent since, after someone else put it under another one,", { ...MOVED({ at: 2, by: SOMEONE, under: 6 }, { at: 3, by: ME, under: 4 }), parent: PARENT }, null],
  [
    "the owner of hive's key moved there after someone else put it under its parent and changed that one's title and description",
    { ...MOVED({ at: 0.5, by: SOMEONE, under: 4 }), parent: { ...PARENT, edits: [{ at: 0.5, by: SOMEONE, title: true, text: [SOMEONE] }] } },
    null,
  ],
  ["the owner of hive's key moved there, and someone else changed the title of since, and its parent's,", { ...MOVED({ at: 2, by: SOMEONE, title: true, under: 4 }), parent: { ...PARENT, edits: [{ at: 2, by: SOMEONE, title: true }] } }, CHANGED],
];

for (const [what, told, why] of PUT) {
  test(`an issue in Todo that ${what} ${why === null ? "starts" : "isn't started, and the watch says why once over two passes"}`, async (t) => {
    const { checkout, watch, said } = todoRepo(t);
    const { asked, changes } = fakeTodo(t, [{ told }]);
    await pass(watch);
    await idle(watch);
    const first = asked().length;
    await pass(watch);
    await idle(watch);
    if (why === null) {
      assert.deepEqual(said, [STARTED(checkout), "LAB-5 is now In Progress."]);
      assert.equal(histories(asked()).length, 1);
      return;
    }
    assert.deepEqual(said, [NOT_OWNERS(why)]);
    assert.deepEqual(didFor(checkout, "LAB-5"), [`LAB-5: Not started, since ${why}`]);
    assert.deepEqual([changes(), worktreesOf(checkout).worktrees], [[], []]);
    // One that someone else put there or changed isn't read again until it changes. One that Linear names no one for is asked about again.
    const again = asked().slice(first);
    const isNamed = !why.startsWith("Linear doesn't say who");
    assert.deepEqual([aboutIt(again).length, ofParent(again).length], [isNamed ? 0 : 2, [PARENT_CHANGED_UNNAMED, PARENT_WROTE_UNNAMED].includes(why) ? 1 : 0]);
    // The fake gives what Linear gives only when it is asked for.
    const { query } = histories(asked())[0]!;
    for (const field of ["updatedAt", "toTitle", "updatedDescription", "descriptionUpdatedBy { id }", "toParent { id }"]) assert.ok(query.includes(` ${field} `), `${field} is asked for`);
    const [ofIssue] = query.split("history("); // Each entry has a time too, so the issue's own is looked for before them.
    for (const field of ["createdAt", "parent { id identifier }"]) assert.ok(ofIssue!.includes(` ${field}\n`), `${field} of the issue is asked for`);
  });
}

test("an issue that has left Todo by the time that it is read isn't started, and the watch says nothing of it", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const { asked, changes } = fakeTodo(t, [{ told: { ...FREE, state: "backlog" } }]);
  await pass(watch);
  await pass(watch);
  await idle(watch);
  assert.equal(histories(asked()).length, 2, "each pass asks who put it in its status");
  assert.deepEqual([said, didFor(checkout, "LAB-5"), changes(), worktreesOf(checkout).worktrees], [[], [], [], []]);
});

/** Each row is an issue in Todo that the watch leaves, and why. The change is at no whole minute, so that it stays an entry of its own once there are more moves. */
const LEFT: [what: string, told: Told, why: string][] = [
  ["someone else moved there", { ...FREE, moves: [["backlog", ME], ["unstarted", SOMEONE]] }, OTHERS],
  ["someone else changed after the owner of hive's key moved it there", MOVED({ at: 1.5, by: SOMEONE, title: true, text: [SOMEONE] }), CHANGED],
  ["someone else changed the parent of after the owner of hive's key moved it there", UNDER({ at: 1.5, by: SOMEONE, title: true, text: [SOMEONE] }), PARENT_CHANGED],
  ["someone else put under its parent after the owner of hive's key moved it there", { ...MOVED({ at: 1.5, by: SOMEONE, under: 4 }), parent: PARENT }, PUT_UNDER],
];

for (const [what, told, why] of LEFT) {
  test(`an issue in Todo that ${what} starts on the first pass after the owner of hive's key moves it there anew`, async (t) => {
    const { checkout, watch, said } = todoRepo(t);
    const issue: InTodo = { told: structuredClone(told) };
    fakeTodo(t, [issue]);
    await pass(watch);
    await pass(watch);
    assert.deepEqual(said, [NOT_OWNERS(why)]);
    issue.told.moves!.push(["backlog", ME], ["unstarted", ME]);
    issue.updatedAt = "2026-01-02T00:00:00.000Z";
    await pass(watch);
    await idle(watch);
    assert.deepEqual(said.slice(1), [STARTED(checkout), "LAB-5 is now In Progress."]);
  });
}

test("an issue in Todo that is taken out of its parent just as the watch looks at it isn't started, and the watch says nothing of it and looks at it anew on the next pass", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const { asked, changes } = fakeTodo(t, [{ told: UNDER() }]);
  const inner = globalThis.fetch;
  let isOut = true;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const response = await inner(url, init);
    if (!isOut || !(init.body as string).includes("history(")) return response;
    const { data } = (await response.json()) as { data: { issue: object } };
    return new Response(JSON.stringify({ data: { ...data, issue: { ...data.issue, parent: null } } }));
  });
  await pass(watch);
  await idle(watch);
  assert.equal(histories(asked()).length, 1);
  assert.deepEqual([said, changes(), worktreesOf(checkout).worktrees], [[], [], []]);
  isOut = false;
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said, [STARTED(checkout), "LAB-5 is now In Progress."]);
});

test("when who put an issue in Todo can't be read, the watch doesn't start it, says why once, and starts it on the first pass that can read it", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const { asked } = fakeTodo(t, [{ told: FREE, unread: 2 }]);
  await pass(watch);
  await pass(watch);
  assert.equal(said.length, 1, said.join("\n"));
  assert.match(said[0]!, /^hive couldn't read who moved LAB-5 to its status or made it there, and who changed its text or any issue that it is part of since, so it didn't start it, and tries again on a later pass:\nLinear couldn't say who moved LAB-5 to its status and who changed its text since: It is down\./);
  assert.deepEqual(didFor(checkout, "LAB-5"), ["LAB-5: Who moved it to its status or made it there, and who changed its text or any issue that it is part of since couldn't be read, so it wasn't started: Linear couldn't say who moved LAB-5 to its status and who changed its text since: It is down."]);
  assert.deepEqual(worktreesOf(checkout).worktrees, []);
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said.slice(1), [STARTED(checkout), "LAB-5 is now In Progress."]);
  assert.equal(histories(asked()).length, 3);
});

/** The group Space, as the whole workspace's. */
const WORKSPACE_GROUP: InLinear = { id: "group-all", name: "Space", isGroup: true };
/** The line that the watch says when it made `label`, the space's by default, and its group too when `group` is so. */
const MADE = (group = false, label = "Space/acme") => `hive made the label ${label} in the team LAB${group ? `, and its group ${label.split("/")[0]}` : ""}, since an issue in Todo needs it to start.`;

/** Each row is the labels that Linear has, what each label that the watch makes is given, in order, and what it says of that, if anything. */
const SPACE_LABELS: [what: string, labels: InLinear[], made: object[], line: string | null][] = [
  ["the label is there, as the team's", LABELLED(), [], null],
  ["the label is there, as the workspace's", [WORKSPACE_GROUP, { id: "acme-all", name: "acme", group: "Space" }], [], null],
  ["only the group is there, as the team's", [{ id: "group-team", name: "Space", isGroup: true, team: true }], [{ name: "acme", group: "group-team", team: TEAM }], MADE()],
  ["only the group is there, as the workspace's", [WORKSPACE_GROUP], [{ name: "acme", group: "group-all" }], MADE()],
  [
    "neither is there, but for a label of that name in another group and one called Space that isn't a group",
    [{ id: "acme-flow", name: "acme", group: "Flow", team: true }, { id: "plain", name: "Space", team: true }],
    [{ name: "Space", team: TEAM, isGroup: true }, { name: "acme", group: "made-Space", team: TEAM }],
    MADE(true),
  ],
];

for (const [what, labels, made, line] of SPACE_LABELS) {
  test(`when ${what}, the watch makes what is missing of the space's label, says so once over two passes, and starts the issue in Todo`, async (t) => {
    const { checkout, watch, said } = todoRepo(t);
    const linear = fakeTodo(t, [{ told: FREE }], false, { labels: structuredClone(labels), refuses: null });
    await pass(watch);
    await idle(watch);
    await pass(watch);
    await idle(watch);
    assert.deepEqual(linear.made(), made);
    assert.deepEqual(said, [...(line === null ? [] : [line]), STARTED(checkout), "LAB-5 is now In Progress."]);
    const did = line === null ? [] : [`LAB: Made the label Space/acme${made.length === 2 ? " and its group Space" : ""}`];
    assert.deepEqual(didFor(checkout, "LAB"), did);
  });
}

test("while Linear refuses to make the space's label, the watch reads no issue in Todo, says each reason once, and starts them on the first pass after the label is made", async (t) => {
  const { checkout, watch, said } = todoRepo(t);
  const linear: Labels = { labels: [], refuses: "It may not." };
  const { asked } = fakeTodo(t, [{ told: FREE }], false, linear);
  for (const [i, why] of ["It may not.", "It is down."].entries()) {
    linear.refuses = why;
    await pass(watch);
    await pass(watch);
    assert.equal(said.length, i + 1, said.join("\n"));
    assert.ok(said[i]!.startsWith("hive starts none of the issues in Todo of the team LAB, since it couldn't make the label Space/acme there:\n"), said[i]);
    assert.ok(said[i]!.includes(why), said[i]);
    const did = didFor(checkout, "LAB");
    assert.equal(did.length, i + 1, did.join("\n"));
    assert.ok(did[i]!.startsWith("LAB: None of its issues in Todo is started, since the label Space/acme couldn't be made: ") && did[i]!.includes(why), did.join("\n"));
  }
  assert.ok(!asked().some(({ query }) => query.includes('"unstarted"')), "Linear isn't asked for the list");
  assert.deepEqual(worktreesOf(checkout).worktrees, []);

  linear.refuses = null;
  await pass(watch);
  await idle(watch);
  assert.deepEqual(said.slice(2), [MADE(true), STARTED(checkout), "LAB-5 is now In Progress."]);
});

/** The labels of a team that has the space's label and the `Repo/` label of each of `checkouts`, with both groups. */
const REPO_LABELLED = (...checkouts: string[]): InLinear[] => [
  ...LABELLED(),
  { id: "group-repo", name: "Repo", isGroup: true, team: true },
  ...checkouts.map((checkout) => ({ id: `repo-${linkName(checkout)}`, name: linkName(checkout), group: "Repo", team: true })),
];

/** Has each of `watches` pass twice, in turn. */
async function passTwice(...watches: ReturnType<typeof newWatch>[]): Promise<void> {
  for (const watch of [...watches, ...watches]) {
    await pass(watch);
    await idle(watch);
  }
}

for (const [what, again] of [["the name of its link", false], ["the name of a second link to it", true]] as const) {
  test(`of two repos in a space, only the one whose Repo label an issue in Todo has starts it, by ${what}, and the other's watch says nothing of it`, async (t) => {
    const [other, own] = twoRepos(t);
    if (again) symlinkSync(own.checkout, path.join(acmeFolder(), "repos/zz-again"));
    const name = again ? "zz-again" : linkName(own.checkout);
    const { changes } = fakeTodo(t, [{ told: { ...FREE, labels: [SPACE, { name, group: "Repo" }] } }], false, { labels: REPO_LABELLED(other.checkout, own.checkout), refuses: null });
    await passTwice(other.watch, own.watch);
    assert.deepEqual(own.said, [STARTED(own.checkout), "LAB-5 is now In Progress."]);
    assert.deepEqual(changes(), [{ issue: "id-5", state: "progress" }]);
    assert.deepEqual([other.said, didFor(other.checkout, "LAB-5"), worktreesOf(other.checkout).worktrees], [[], [], []]);
  });
}

test("of 7 free issues in Todo, a pass starts 5 and the next one the other 2, and those that the watch leaves alone don't count", async (t) => {
  const [other, { checkout, watch, said }] = twoRepos(t);
  const labelsOf = (repo: string) => [SPACE, { name: linkName(repo), group: "Repo" }];
  const own = (number: number): Told => ({ number, title: "Free card", state: "unstarted", labels: labelsOf(checkout) });
  const free = [11, 12, 13, 14, 15, 16, 17];
  const left: Told[] = [
    { ...own(5), moves: [["backlog", ME], ["unstarted", SOMEONE]] },
    { ...own(6), labels: labelsOf(other.checkout) },
  ];
  const { asked, changes } = fakeTodo(t, [...left, ...free.map(own)].map((told) => ({ told })), false, { labels: REPO_LABELLED(other.checkout, checkout), refuses: null });
  const worktrees = () => worktreesOf(checkout).worktrees.map(({ folder }) => folder).sort();
  const foldersOf = (numbers: number[]) => numbers.map((number) => folderOf(checkout, cardName(`LAB-${number} Free card`)));
  const started = () => said.flatMap((line) => /^(\S+) has started, since it is in Todo/.exec(line)?.[1] ?? []);
  const names = (numbers: number[]) => numbers.map((number) => `LAB-${number}`);

  await pass(watch);
  await idle(watch);
  assert.deepEqual(started(), names(free.slice(0, 5)));
  assert.deepEqual(worktrees(), foldersOf(free.slice(0, 5)));
  for (const number of free.slice(5)) {
    const name = `LAB-${number}`;
    assert.deepEqual([said.filter((line) => line.includes(name)), didFor(checkout, name)], [[], []], `it says nothing of ${name}`);
    assert.ok(!changes().some(({ issue }) => issue === `id-${number}`), `${name} stays in Todo`);
    assert.ok(!asked().some(({ variables }) => variables.id === name), `${name} isn't read in full`);
  }

  await pass(watch);
  await idle(watch);
  assert.deepEqual(started(), names(free));
  assert.deepEqual(worktrees(), foldersOf(free));
  assert.equal(said.filter((line) => line.startsWith("hive didn't start")).length, 1, "it says so only of the one that someone else moved");
});

/** Each row is an issue in Todo whose Repo label, or lack of one, has no watch of the space start it, whether the space has two repos, and why, by the name of the repo whose watch says it. */
const NO_REPO: [what: string, repo: string | null, two: boolean, why: (name: string) => string][] = [
  ["no Repo label, in a space with two repos", null, true, (name) => `it has no Repo label, and the space acme has several repos: give it Repo/${name} to start it here`],
  ["a Repo label that names no repo of its space, which has two", "gone", true, () => "it has the label Repo/gone, and the space acme has no repo of that name"],
  ["a Repo label that names no repo of its space, which has one", "gone", false, () => "it has the label Repo/gone, and the space acme has no repo of that name"],
];

for (const [what, repo, two, why] of NO_REPO) {
  test(`an issue in Todo with ${what}, isn't started, and each watch says why once over two passes`, async (t) => {
    const repos = two ? twoRepos(t) : [todoRepo(t)];
    symlinkSync(path.join(repos[0]!.checkout, "gone"), path.join(acmeFolder(), "repos/gone")); // A link that leads nowhere makes no repo of that name.
    const labels = repo === null ? [SPACE] : [SPACE, { name: repo, group: "Repo" }];
    const { asked } = fakeTodo(t, [{ told: { ...FREE, labels } }], false, { labels: REPO_LABELLED(...repos.map(({ checkout }) => checkout)), refuses: null });
    await passTwice(...repos.map(({ watch }) => watch));
    for (const { checkout, said } of repos) {
      const reason = why(linkName(checkout));
      assert.deepEqual(said, [`hive didn't start LAB-5 from Todo, since ${reason}: ${LINK}`]);
      assert.deepEqual(didFor(checkout, "LAB-5"), [`LAB-5: Not started from Todo, since ${reason}`]);
      assert.deepEqual(worktreesOf(checkout).worktrees, []);
    }
    assert.ok(asked().every(({ variables }) => variables.id === undefined), "it isn't read in full");
  });
}

/** Gives the repo's link in the space acme a name that starts with a dot, as hive names it for a folder such as ~/.dotfiles, and puts a stray file beside it that counts for nothing. */
function dotLink(checkout: string): string {
  const repos = path.join(acmeFolder(), "repos");
  renameSync(path.join(repos, linkName(checkout)), path.join(repos, ".dotfiles"));
  writeFileSync(path.join(repos, ".DS_Store"), "");
  return ".dotfiles";
}

/** Each row is what the space of one repo has in its repos/, and what makes it so. */
const ONE_REPO: [what: string, make: (checkout: string) => void][] = [
  [
    "a second link to the repo and one that leads nowhere",
    (checkout) => {
      symlinkSync(checkout, path.join(acmeFolder(), "repos/again"));
      symlinkSync(path.join(checkout, "gone"), path.join(acmeFolder(), "repos/gone"));
    },
  ],
  ["only a link whose name starts with a dot, and a stray .DS_Store", dotLink],
];

for (const [what, make] of ONE_REPO) {
  test(`a space with ${what} has one repo, so the watch makes no Repo label, and starts an issue without one`, async (t) => {
    const { checkout, watch, said } = todoRepo(t);
    make(checkout);
    const { made } = fakeTodo(t, [{ told: FREE }]);
    await passTwice(watch);
    assert.deepEqual(made(), []);
    assert.deepEqual(said, [STARTED(checkout), "LAB-5 is now In Progress."]);
  });
}

for (const dot of [false, true]) test(`each watch of two repos in a space${dot ? ", one with a link whose name starts with a dot," : ""} makes its own Repo label, and the group where that is missing, and says so once over two passes`, async (t) => {
  const [first, second] = twoRepos(t);
  const [one, two] = [linkName(first.checkout), dot ? dotLink(second.checkout) : linkName(second.checkout)];
  const { made } = fakeTodo(t, [{ told: { ...FREE, labels: [{ name: "other", group: "Space" }] } }]); // One that neither watch says anything of.
  await passTwice(first.watch, second.watch);
  assert.deepEqual(made(), [{ name: "Repo", team: TEAM, isGroup: true }, { name: one, group: "made-Repo", team: TEAM }, { name: two, group: "made-Repo", team: TEAM }]);
  assert.deepEqual(first.said, [MADE(true, `Repo/${one}`)]);
  assert.deepEqual(second.said, [MADE(false, `Repo/${two}`)]);
  assert.deepEqual(didFor(first.checkout, "LAB"), [`LAB: Made the label Repo/${one} and its group Repo`]);
  assert.deepEqual(didFor(second.checkout, "LAB"), [`LAB: Made the label Repo/${two}`]);
});

test("while Linear refuses to make the repo's label, the watch reads no issue in Todo, says why once, and starts them on the first pass after the label is made", async (t) => {
  const [{ checkout, watch, said }] = twoRepos(t);
  const name = linkName(checkout);
  const linear: Labels = { labels: LABELLED(), refuses: "It may not." };
  const { asked } = fakeTodo(t, [{ told: { ...FREE, labels: [SPACE, { name, group: "Repo" }] } }], false, linear);
  await passTwice(watch);
  assert.equal(said.length, 1, said.join("\n"));
  assert.ok(said[0]!.startsWith(`hive starts none of the issues in Todo of the team LAB, since it couldn't make the label Repo/${name} there:\n`) && said[0]!.includes("It may not."), said[0]);
  assert.ok(!asked().some(({ query }) => query.includes('"unstarted"')), "Linear isn't asked for the list");

  linear.refuses = null;
  await passTwice(watch);
  assert.deepEqual(said.slice(1), [MADE(true, `Repo/${name}`), STARTED(checkout), "LAB-5 is now In Progress."]);
});
