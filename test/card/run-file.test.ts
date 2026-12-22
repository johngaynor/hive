// Starts hive: none
import assert from "node:assert/strict";
import { mkdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { ChangedRun, readRun, recordOf, saveRun } from "../../src/card/run-file.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { dropWorktree, makeWorktree } from "../../src/git/worktree.ts";
import { clonedRepo, newRun } from "../fake-claude.ts";

/** A card whose run hive has saved. */
function saved(t: TestContext) {
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const run = newRun("A card", folder);
  saveRun(run);
  return { checkout, folder, run, file: fileOf(folder) };
}

test("a save that was cut off leaves a run that hive goes on with, whether the new text got there or not, and the next save ends that", (t) => {
  const { folder, run, file } = saved(t);
  const next = { ...run, card: "A card\n\nMore." };
  // The run is written beside its file first, so a folder there cuts the save off after the record was written.
  mkdirSync(`${file}.new`);
  assert.throws(() => saveRun(next), /EISDIR/);
  rmdirSync(`${file}.new`);
  assert.deepEqual(readRun(folder), run);
  const text = (one: object) => `${JSON.stringify(one, null, 2)}\n`;
  writeFileSync(file, text(next));
  assert.deepEqual(readRun(folder), next);

  saveRun(next);
  writeFileSync(file, text(run));
  assert.throws(() => readRun(folder), ChangedRun, "an older text of hive's own is a change too");
});

test("a first save over a run with no record that was cut off leaves it with none", (t) => {
  const { folder, run, file } = saved(t);
  const record = recordOf(folder);
  record.drop();
  mkdirSync(`${file}.new`);
  assert.throws(() => saveRun({ ...run, card: "Another" }), /EISDIR/);
  assert.equal(record.isThere(), false);
  assert.deepEqual(readRun(folder), run);
});

test("a save that was cut off over a run that something else changed doesn't vouch for that change", (t) => {
  const { folder, run, file } = saved(t);
  writeFileSync(file, JSON.stringify({ ...run, card: "Forged" }));
  mkdirSync(`${file}.new`);
  assert.throws(() => saveRun({ ...run, card: "Another" }), /EISDIR/);
  assert.throws(() => readRun(folder), ChangedRun);
});

test("a run that hive saved and that is gone isn't taken for none, but the record of a worktree that was removed by hand doesn't outlast a new one", (t) => {
  const { checkout, folder, file } = saved(t);
  rmSync(file);
  assert.throws(() => readRun(folder), (error) => error instanceof ChangedRun && error.message.startsWith(`The run that hive saved in ${file} is gone`));

  const record = recordOf(folder);
  git(checkout, "worktree", "remove", "--force", folder);
  git(checkout, "branch", "-D", "card/a-card");
  assert.ok(record.isThere(), "git doesn't know of it");
  assert.equal(makeWorktree(checkout, "A card").folder, folder);
  assert.equal(readRun(folder), null);
});

test("a run still goes on once its worktree is moved, and its record goes with an unused worktree", (t) => {
  const { checkout, folder, run } = saved(t);
  const moved = `${folder}-moved`;
  git(checkout, "worktree", "move", folder, moved);
  assert.deepEqual(readRun(moved), { ...run, folder: moved });
  const record = recordOf(moved);
  assert.ok(record.isThere(), "it is still the one that hive saved");
  assert.equal(dropWorktree(moved), null);
  assert.equal(record.isThere(), false);
});
