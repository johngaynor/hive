// Starts hive: none
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { ChangedRun, isTrialByRecord, noteTrial, readRun, recordOf, saveRun, trialRepoOf, unprovenRun } from "../../src/card/run-file.ts";
import { HiveError } from "../../src/error.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { dropWorktree, makeWorktree } from "../../src/git/worktree.ts";
import { clonedRepo, closeRecords, newRun, spoilRecords } from "../fake-claude.ts";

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

test("a run that hive saved and that is gone isn't taken for none, also once its worktree is moved, until its record is deleted", (t) => {
  const { checkout, folder, file } = saved(t);
  const isGone = (error: unknown) => error instanceof ChangedRun && error.message.startsWith(`The run that hive saved in ${file} is gone`);
  rmSync(file);
  assert.throws(() => readRun(folder), isGone);
  const moved = `${folder}-moved`;
  git(checkout, "worktree", "move", folder, moved);
  assert.throws(() => readRun(moved), isGone);
  recordOf(moved).drop();
  assert.equal(readRun(moved), null);
});

/** Each row is what something other than hive did to a run so that its file is there but can't be read. */
const UNREADABLE: [what: string, spoil: (file: string) => void][] = [
  ["is a folder now", (file) => (rmSync(file), mkdirSync(file))],
  ["nobody may read", (file) => chmodSync(file, 0)],
  ["is a pipe now, which a read would wait for", (file) => (rmSync(file), execFileSync("mkfifo", [file]))],
];
for (const [what, spoil] of UNREADABLE) {
  test(`a run that hive saved and that ${what} counts as changed, and one with no record as one that can't be read`, (t) => {
    const { folder, file } = saved(t);
    spoil(file);
    assert.throws(() => readRun(folder), (error) => error instanceof ChangedRun && error.message.startsWith(`The run that hive saved in ${file} can't be read, so this card can't go on.`));
    assert.equal(unprovenRun(folder), null);
    recordOf(folder).drop();
    assert.throws(() => readRun(folder), (error) => !(error instanceof ChangedRun) && error instanceof HiveError && error.message.startsWith(`The run in ${file} can't be read`));
  });
}

const TRIAL = { stopBefore: ["build"], repo: "/code/re\npo" };

/** Where hive keeps its record of the run in `file`. */
const recordAt = (file: string) => path.join(homedir(), ".hive/saved-runs", createHash("sha256").update(realpathSync.native(path.dirname(file))).digest("hex"));

/** Each row is a run that hive saved, whether it is a benchmark's trial, what is done to it then, if anything, and whether hive can tell afterwards that it is one, and of which repo. */
const BY_RECORD: [what: string, isTrial: boolean, act: (file: string, t: TestContext) => void, tells: boolean][] = [
  ["a trial", true, () => {}, true],
  ["a trial whose run something else changed to be a card's", true, (file) => writeFileSync(file, JSON.stringify(newRun("A card", "/repo"))), true],
  ["a trial whose run something else removed", true, (file) => rmSync(file), true],
  ["a trial, while the folder of hive's records can't be read", true, (_, t) => spoilRecords(t), false],
  ["a trial whose record is cut off in the line that says so", true, (file) => writeFileSync(recordAt(file), readFileSync(recordAt(file), "utf8").trimEnd().slice(0, -3)), false],
  ["a card", false, () => {}, false],
  ["a card whose run something else changed to be a trial's", false, (file) => writeFileSync(file, JSON.stringify({ ...newRun("A card", "/repo"), trial: TRIAL })), false],
];
for (const [what, isTrial, act, tells] of BY_RECORD) {
  test(`hive's record ${tells ? "says" : "doesn't say"} that it is a trial, of ${what}`, (t) => {
    const { folder, run, file } = saved(t);
    if (isTrial) saveRun({ ...run, trial: TRIAL });
    act(file, t);
    assert.equal(isTrialByRecord(folder), tells);
    assert.equal(trialRepoOf(folder), tells ? TRIAL.repo : null);
  });
}

test("a repo that hive noted as a benchmark's has no run, and hive knows of which repo it is until the record is dropped", (t) => {
  const { checkout } = clonedRepo(t);
  const record = recordOf(checkout);
  noteTrial(checkout, TRIAL.repo);
  assert.equal(readRun(checkout), null);
  assert.equal(trialRepoOf(checkout), TRIAL.repo);
  record.drop();
  assert.equal(record.isThere(), false);
  assert.equal(trialRepoOf(checkout), null);
});

/** Each row is why hive can't keep the record of a run, how that comes about, given the file of the record, and what the reason names. */
const UNKEPT: [what: string, spoil: (record: string, t: TestContext) => void, why: RegExp][] = [
  ["the folder of its records can't be read", (_, t) => spoilRecords(t), /\bENOTDIR\b/],
  ["the record can't be read", (record) => (rmSync(record), mkdirSync(record)), /\bEISDIR\b/],
  ["the record can't be written", (record) => mkdirSync(`${record}.new`), /\bEISDIR\b/],
  ["there is no record and one can't be written", (record) => (rmSync(record), mkdirSync(`${record}.new`)), /\bEISDIR\b/],
  ["there is no record and the folder of its records can't be written", (record, t) => (rmSync(record), closeRecords(t)), /\bEACCES\b/],
  ["there is no record, a save was cut off, and the folder of its records can't be written", (record, t) => (renameSync(record, `${record}.new`), closeRecords(t)), /\bEACCES\b/],
];
for (const [what, spoil, why] of UNKEPT) {
  test(`a save says so when ${what}, and leaves the run as it was`, (t) => {
    const { run, file } = saved(t);
    const before = readFileSync(file, "utf8");
    const record = recordAt(file);
    spoil(record, t);
    assert.throws(
      () => saveRun({ ...run, card: "Another" }),
      (error) => error instanceof HiveError && error.message.startsWith(`hive can't keep a record of the run in ${file}, since it can't read or write ${record}. `) && why.test(error.message),
    );
    assert.equal(readFileSync(file, "utf8"), before);
  });
}

test("the record of a worktree that was removed by hand says nothing of a new one there, also when the first save in that is cut off", (t) => {
  const { checkout, folder, run, file } = saved(t);
  const record = recordOf(folder);
  git(checkout, "worktree", "remove", "--force", folder);
  assert.ok(record.isThere(), "git doesn't know of it");
  git(checkout, "worktree", "add", "--quiet", "-b", "my-branch", folder);
  assert.equal(readRun(folder), null);

  mkdirSync(`${file}.new`);
  assert.throws(() => saveRun(run), /EISDIR/);
  assert.equal(readRun(folder), null);
  rmdirSync(`${file}.new`);
  saveRun(run);
  assert.deepEqual(readRun(folder), run);
  rmSync(file);
  assert.throws(() => readRun(folder), ChangedRun);

  git(checkout, "worktree", "remove", "--force", folder);
  git(checkout, "branch", "-D", "card/a-card");
  assert.equal(makeWorktree(checkout, "A card").folder, folder);
  assert.equal(record.isThere(), false, "a card's new worktree takes it away");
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
