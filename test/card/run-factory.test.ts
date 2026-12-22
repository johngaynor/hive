// Starts hive: none
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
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
