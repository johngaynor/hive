// Starts hive: none
// Checks the test factory, test/fixture/factory, and the test routine,
// test/fixture/routine, and that no file under test/ but those on the list here
// names a factory that hive ships in its text. A test can still reach a shipped one
// without naming it, as one whose card starts through a space's `factory: default`
// does, and that isn't checked here.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readFactory, readRoutine } from "../src/factory/factory.ts";
import { FACTORY, ROUTINE } from "./fake-claude.ts";

/** Each file under test/ that names a factory that hive ships, by its path from there, and why it does. */
const NAMES_SHIPPED: Record<string, string> = {
  "card/cli-chat.test.ts": "cards that go through the factory that their space names",
  "card/cli-watch.test.ts": "what hive watching says of a space that names hive's factory",
  "cli.test.ts": "hive show of the shipped factories, a card through the docs one, cards through the factory that their space names, and one that was saved with the default one before that extended an import",
  "factory/expand.test.ts": "a path in a made-up repo that factories import from",
  "factory/factory.test.ts": "the files of the shipped factories, and what they import",
  "factory/imports-shared.ts": "a path in a made-up repo that factories import from, which holds a copy of the test factory",
  "factory/imports.test.ts": "a path in a made-up repo that factories import from",
  "factory/shipped-shared.ts": "what the shipped factories import, which it puts in the home folder of the tests",
  "fake-claude.ts": "DEFAULT and DOCS, the folders of the shipped factories, for the tests here",
  "fixture.test.ts": "this check itself",
  "herdr/factory-tile.test.ts": "what the Factory tile says of a made-up space that uses hive's factory",
  "herdr/space-tab.test.ts": "what the Space tile says of a made-up space that uses hive's factory",
  "routine/routine-source.test.ts": "a routine in a factory that hive ships",
  "routine/routine-start.test.ts": "a routine's card, which goes through the factory that its space names",
  "routine/routine-stop.test.ts": "a path that names no routine",
  "runner/changed.test.ts": "which tests hive test --changed picks for a file of a shipped factory",
  "space/repo-factory.test.ts": "a repo's own factory beside those that hive ships, which the space names for its other repos or has the same name",
  "space/space-commands.test.ts": "spaces that name hive's factory, and a path in a made-up shared repo that a space's own factory extends",
  "space/space.test.ts": "which factory a space's hive.yaml leads to, and the list of those that hive ships",
  "watch/watch-automerge.test.ts": "a card that went through the docs factory, whose reviewer has another name",
  "watch/watch-factory.test.ts": "a card that was saved with the default factory before that extended an import",
  "watch/watch-fixes.test.ts": "the card that hive starts for a failed check, which goes through the factory that its space names",
  "watch/watch-protected.test.ts": "a path that is only an example",
  "watch/watch-todo.test.ts": "cards that the watch starts, which go through the factory that their space names",
  "watch/watching-space.test.ts": "what hive watching says of a repo that goes through hive's factory, beside one that goes through the space's own",
};

/** How a file names a factory that hive ships: by its folder, or as hive calls it in what it prints. */
const SHIPPED = /factories\/(?:default|docs)|hive's factory (?:default|docs)/;

/** What is wrong with `list` for the files under `root`: each file that names a shipped factory and isn't on it, and each on it that names none or isn't there. */
function wrongWith(root: string, list: string[]): string[] {
  const naming = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => SHIPPED.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(root, file));
  return [
    ...naming.filter((file) => !list.includes(file)).map((file) => `${file} names a factory that hive ships, and isn't on the list`),
    ...list.filter((file) => !naming.includes(file)).map((file) => `${file} is on the list, and names no factory that hive ships`),
  ].sort();
}

test("only the tests on the list name a factory that hive ships, and each of them does", () => {
  const wrong = wrongWith(import.meta.dirname, Object.keys(NAMES_SHIPPED));
  assert.deepEqual(wrong, [], `A test of the engine uses FACTORY of test/fake-claude.ts, and one of what hive ships goes on the list in test/fixture.test.ts:\n${wrong.join("\n")}`);
});

/** Each row is the files of a made-up folder of tests, the list, and what is wrong with it. */
const MADE_UP: [what: string, files: Record<string, string>, list: string[], wrong: string[]][] = [
  ["holds each file that names one", { "a.test.ts": "factories/default", "card/b.ts": "through hive's factory docs", "c.ts": "fixture/factory" }, ["a.test.ts", "card/b.ts"], []],
  ["lacks a file that names factories/default", { "a.test.ts": "factories/docs", "card/b.ts": "../../factories/default" }, ["a.test.ts"], ["card/b.ts names a factory that hive ships, and isn't on the list"]],
  ["holds a file that names neither", { "a.test.ts": "factories/default", "b.ts": "fixture/factory" }, ["a.test.ts", "b.ts"], ["b.ts is on the list, and names no factory that hive ships"]],
  ["holds a file that is gone", { "a.test.ts": "factories/default" }, ["a.test.ts", "b.ts"], ["b.ts is on the list, and names no factory that hive ships"]],
];

for (const [what, files, list, wrong] of MADE_UP) {
  test(`the check says ${wrong.length === 0 ? "nothing" : "what is wrong"} when the list ${what}`, (t) => {
    const root = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(root, { recursive: true }));
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    assert.deepEqual(wrongWith(root, list), wrong);
  });
}

for (const [what, folder] of [["factory", FACTORY], ["routine", ROUTINE]] as const) {
  test(`the test ${what} has each of hive's keys under x-hive, and none flat`, () => {
    const keys = readFileSync(path.join(folder, "factory.yaml"), "utf8").match(/(?<![\w-])x-[\w-]+(?=["']?\s*:)/g) ?? [];
    assert.deepEqual([...new Set(keys)], ["x-hive"]);
  });
}

test("the test routine can be used, imports nothing, and has the step, the worker and hive's own keys that hive's tests count on", () => {
  assert.deepEqual(readdirSync(ROUTINE, { recursive: true }).sort(), ["factory.yaml", "stages", "stages/find.md", "workers", "workers/finder", "workers/finder/worker.md"]);
  const { step, agent, pulls, uses } = readRoutine(ROUTINE);
  assert.deepEqual([step.name, step.agent, step.model, step.subagents, step.card, step.web], ["find", "finder", "opus", true, "Flow/research", false]);
  assert.deepEqual([agent.name, agent.role, pulls, uses], ["finder", "foreman", 0, 0]);
});

test("the test factory can be used, and has the steps, workers, gates, starts and edges that hive's tests count on", () => {
  const factory = readFactory(FACTORY);
  assert.equal(factory.mainAgent, "foreman");
  assert.deepEqual(Object.values(factory.agents).map(({ name, role }) => [name, role]), [["foreman", "foreman"], ["reviewer", "review"]]);
  assert.equal(factory.first, "plan");
  assert.deepEqual(factory.labelled, [{ labels: ["Flow/research"], step: "research" }, { labels: ["Flow/fast"], step: "fast" }]);
  assert.deepEqual(
    Object.values(factory.steps).map(({ name, agent, gates, next }) => [name, agent, gates.map(({ name, label }) => [name, label]), next.map(({ step, when }) => [step, when])]),
    [
      ["research", "foreman", [], [["plan", "The human approved something."], ["end", "The human approved nothing."]]],
      ["fast", "foreman", [], [["pr", undefined]]],
      ["plan", "foreman", [["approve-plan", "Flow/approve-plan"]], [["build", undefined]]],
      ["build", "foreman", [], [["review", undefined]]],
      ["review", "reviewer", [], [["qa", "Nothing must be fixed."], ["build", "Something must be fixed."]]],
      ["qa", "foreman", [], [["pr", "Every item that shows in the app was seen to work, or there was nothing to try."], ["build", "An item didn't work."]]],
      ["pr", "foreman", [], [["end", "The pull request is open and has all of the work."], ["review", "You settled a conflict, fixed a failed check or made the changes of the human's review, and have not pushed it."]]],
    ],
  );
});
