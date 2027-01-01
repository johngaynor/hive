// Starts hive: answer
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, rmSync, statSync, utimesSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { factoryFor, moveRun } from "../../src/card/run-factory.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { startCard } from "../../src/card/start.ts";
import { expanded } from "../../src/factory/expand.ts";
import { readFactory } from "../../src/factory/factory.ts";
import { fileOf } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import { FACTORY, answered, clonedRepo, copyOfFactory, fakeClaude, inSpace, newRun, swap } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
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

test("a card that started through a factory that hive shipped, which is gone by now, goes on to its end, also when its space still names that one", (t) => {
  const { factory } = expandedFrom(t);
  const gone = path.join(import.meta.dirname, "../../factories/docs");
  assert.ok(!existsSync(gone), `${gone} is there`);
  const { checkout } = clonedRepo(t, { space: false });
  inSpace(t, checkout, { file: "factory: hive:docs\n" });
  const { folder } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), factory, from: gone, handoffs: [handoff("plan", "build"), handoff("build", "review"), handoff("review", "qa"), handoff("qa", "pr"), { ...handoff("pr", null), needsHuman: true, session: "main" }] });
  const claude = fakeClaude(t, [answered("main", { status: "done", handoff: "Opened it.", next: "end" })]);
  const { status, stderr } = hive(folder, "answer", "yes");
  assert.equal(status, 0, stderr);
  assert.equal(claude.calls().length, 1);
  const run = readRun(folder)!;
  assert.deepEqual([run.factory, run.from, run.handoffs.at(-1)!.next], [factory, gone, "end"]);
});

const NO_FOREMAN = "factory.yaml: no worker is the foreman, and one has to have workerRole: foreman";
const demote = (factory: string) => swap(factory, "workers/foreman/worker.md", "workerRole: foreman", "workerRole: custom");

/** What a factory expanded to on a hive that didn't check for a foreman, which has none, and that factory's own folder. */
function expandedBefore(t: TestContext): Required<Pick<Run, "factory" | "from">> {
  const { factory, from } = expandedFrom(t);
  const older = path.join(path.dirname(factory), "0".repeat(64));
  rmSync(older, { recursive: true, force: true });
  cpSync(factory, older, { recursive: true });
  t.after(() => rmSync(older, { recursive: true }));
  demote(older);
  return { factory: older, from };
}

/** A factory of its own with no foreman, which extends nothing. */
function plainBefore(t: TestContext): Pick<Run, "factory"> {
  const factory = copyOfFactory(t);
  demote(factory);
  return { factory };
}

/** Each row is a factory with no foreman, as a run was saved with it before hive checked for one, and whether a card can still start through it, as a sub-issue does through the one of its parent. */
const NOW_REFUSED: [what: string, saved: (t: TestContext) => Pick<Run, "factory" | "from">, starts: boolean][] = [
  ["its own, which extends nothing", plainBefore, false],
  ["its own, which has come to extend an import since", (t) => ({ factory: strict(copyOfFactory(t), sharedDefault(t, demote, { ownHome: false }).sha) }), false],
  ["one that was expanded as it started", expandedBefore, true],
  ["an expanded one alone", (t) => ({ factory: expandedBefore(t).factory }), true],
];

for (const [what, saved, starts] of NOW_REFUSED) {
  test(`a card under way goes on through a factory with no foreman: ${what}`, (t) => {
    const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
    saveRun({ ...newRun("A card", folder), ...saved(t), handoffs: [handoff("pr", "end")] });
    const run = readRun(folder)!;
    assert.equal(factoryFor(run).mainAgent, "foreman");
    assert.equal(moveRun(run).mainAgent, "foreman");
  });

  test(`a card ${starts ? "starts" : "can't start"} through the factory with no foreman of a card under way: ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const { factory, from } = saved(t);
    const start = () => startCard(checkout, factory, { card: "A card", labels: [] }, true, from);
    if (!starts) return assert.throws(start, { message: `${factory} can't be used:\n- ${NO_FOREMAN}` });
    const { run, free } = start();
    free();
    assert.deepEqual([run.factory, run.from], [factory, from]);
  });
}
