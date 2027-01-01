// Starts hive: none
// Checks the test factory, test/fixture/factory, and the test routine,
// test/fixture/routine, and that no file under test/ but those on the list here has
// the path factories/default in its text, which is where hive's own factory is, and
// also where a space's own default is in its folder. A test can still reach hive's
// own without that, through DEFAULT of test/fake-claude.ts, and that isn't checked
// here.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readFactory, readRoutine } from "../src/factory/factory.ts";
import { FACTORY, ROUTINE } from "./fake-claude.ts";

/** Each file under test/ that has the path factories/default, by its own path from there, and why it does. */
const NAMES_DEFAULT: Record<string, string> = {
  "cli.test.ts": "hive show of hive's own factory",
  "docs.test.ts": "the links of the docs, some of which lead to files of hive's own factory",
  "factory/expand.test.ts": "a path in a made-up repo that factories import from",
  "factory/factory.test.ts": "the files of hive's own factory, and what it imports",
  "factory/imports-shared.ts": "a path in a made-up repo that factories import from, which holds a copy of the test factory",
  "factory/imports.test.ts": "a path in a made-up repo that factories import from",
  "factory/shipped-shared.ts": "what hive's own factory imports, which it puts in the home folder of the tests, and the path of a space's own default and of the one in a made-up repo that it extends",
  "fake-claude.ts": "DEFAULT, the folder of hive's own factory, for the tests here, and the path of a space's own default",
  "fixture.test.ts": "this check itself",
  "herdr/space-tab.test.ts": "the folder of a made-up space's own default",
  "routine/routine-source.test.ts": "a path in a made-up repo that factories import from",
  "routine/routine-stop.test.ts": "a path that names no routine",
  "runner/changed.test.ts": "which tests hive test --changed picks for a file of hive's own factory",
  "space/space-commands.test.ts": "a space's own default, and a path in a made-up shared repo that it extends",
  "space/space.test.ts": "a space's own default, and a hive's checkout that has no factories",
  "watch/watch-protected.test.ts": "a path that is only an example",
};

/** What is wrong with `list` for the files under `root`: each file that has the path factories/default and isn't on it, and each on it that doesn't have it or isn't there. */
function wrongWith(root: string, list: string[]): string[] {
  const naming = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => readFileSync(file, "utf8").includes("factories/default"))
    .map((file) => path.relative(root, file));
  return [
    ...naming.filter((file) => !list.includes(file)).map((file) => `${file} names factories/default, and isn't on the list`),
    ...list.filter((file) => !naming.includes(file)).map((file) => `${file} is on the list, and doesn't name factories/default`),
  ].sort();
}

test("only the tests on the list name factories/default, and each of them does", () => {
  const wrong = wrongWith(import.meta.dirname, Object.keys(NAMES_DEFAULT));
  assert.deepEqual(wrong, [], `A test of the engine uses FACTORY of test/fake-claude.ts, and one of hive's own factory goes on the list in test/fixture.test.ts:\n${wrong.join("\n")}`);
});

/** Each row is the files of a made-up folder of tests, the list, and what is wrong with it. */
const MADE_UP: [what: string, files: Record<string, string>, list: string[], wrong: string[]][] = [
  ["holds each file that names it",{ "a.test.ts": "factories/default", "card/b.ts": "../../factories/default", "c.ts": "fixture/factory" }, ["a.test.ts", "card/b.ts"], []],
  ["lacks a file that names it", { "a.test.ts": "factories/default", "card/b.ts": "../../factories/default" }, ["a.test.ts"], ["card/b.ts names factories/default, and isn't on the list"]],
  ["holds a file that doesn't name it", { "a.test.ts": "factories/default", "b.ts": "fixture/factory" }, ["a.test.ts", "b.ts"], ["b.ts is on the list, and doesn't name factories/default"]],
  ["holds a file that is gone", { "a.test.ts": "factories/default" }, ["a.test.ts", "b.ts"], ["b.ts is on the list, and doesn't name factories/default"]],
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
