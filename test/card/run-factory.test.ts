// Starts hive: none
import assert from "node:assert/strict";
import { readFileSync, statSync, utimesSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { factoryFor, moveRun } from "../../src/card/run-factory.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { expanded } from "../../src/factory/expand.ts";
import { readFactory } from "../../src/factory/factory.ts";
import { fileOf } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import { FACTORY, clonedRepo, copyOfFactory, newRun } from "../fake-claude.ts";
import { handoff } from "../fake-watch.ts";

/** What a factory that extends an import expanded to, and that factory's own folder. */
function expandedFrom(t: TestContext): Required<Pick<Run, "factory" | "from">> {
  const { sha } = sharedDefault(t, () => {}, { ownHome: false });
  const from = strict(copyOfFactory(t), sha);
  return { factory: expanded(from), from };
}

test("a run isn't saved with what its factory has come to expand to while that lacks a step that the run names, and is once it has it, as saved when it was before", (t) => {
  const { sha } = sharedDefault(t, () => {}, { ownHome: false });
  const factory = copyOfFactory(t);
  const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
  const saved: Run = { ...newRun("A card", folder), factory, handoffs: [handoff("plan", "made-up")] };
  saveRun(saved);
  const at = new Date(Date.now() - 60 * 60_000);
  utimesSync(fileOf(folder), at, at);
  strict(factory, sha);
  const run = readRun(folder)!;
  assert.throws(() => moveRun(run), { message: "Strict has no step made-up any more, so this run can't go on. Start it again." });
  assert.deepEqual([run, readRun(folder)], [saved, saved]);

  const goesOn = { ...saved, handoffs: [handoff("plan", "build")] };
  saveRun(goesOn);
  utimesSync(fileOf(folder), at, at);
  const moved = readRun(folder)!;
  moveRun(moved);
  assert.deepEqual(readRun(folder), { ...goesOn, factory: expanded(factory), from: factory });
  assert.deepEqual(moved, readRun(folder));
  assert.ok(Math.abs(statSync(fileOf(folder)).mtimeMs - at.getTime()) < 1000);
});

/** Each row is a factory with nothing to expand, as a run is saved with it. */
const STAYS: [what: string, saved: (t: TestContext) => Pick<Run, "factory" | "from">][] = [
  ["whose factory extends nothing", () => ({ factory: FACTORY })],
  ["whose factory was expanded as it started", expandedFrom],
  ["that is saved with an expanded factory alone", (t) => ({ factory: expandedFrom(t).factory })],
];

for (const [what, saved] of STAYS) {
  test(`a run ${what} is read from the folder that it has, and isn't saved again`, (t) => {
    const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
    saveRun({ ...newRun("A card", folder), ...saved(t), handoffs: [handoff("plan", "build")] });
    const file = fileOf(folder);
    const stands = () => [readFileSync(file, "utf8"), statSync(file).ino, statSync(file).mtimeMs];
    const before = stands();
    const run = readRun(folder)!;
    const factory = readFactory(run.factory);
    assert.deepEqual(moveRun(run), factory);
    assert.deepEqual(factoryFor(run), factory);
    assert.deepEqual(run, readRun(folder));
    assert.deepEqual(stands(), before);
  });
}
