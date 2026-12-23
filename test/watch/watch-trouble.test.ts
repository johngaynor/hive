// Starts hive: carry-on
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { latestOf } from "../../src/git/origin.ts";
import { lockRun, readRun, recordOf, runnerOf, saveRun } from "../../src/card/run-file.ts";
import { pass } from "../../src/watch/watch.ts";
import { dropWorktree, makeThrowaway, makeWorktree, pullDefaultBranch, worktreesOf } from "../../src/git/worktree.ts";
import { breakPs, closeRecords, commands, copyOfFactory, ghPull, newRun, setEnv, spoilRecords, until } from "../fake-claude.ts";
import { BRANCH, CONFLICT, FAILED, ON, SLICE, handoff, idle, opened, runFile, waitingClaude, watched, writeRun } from "../fake-watch.ts";

test("a card whose worktree goes as the watch looks at it is no longer listed", async (t) => {
  const { folder, calls, watch } = watched(t, []);
  // This git removes the worktree once it has been asked where the run is, as a hive that breaks the card down can.
  const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const bin = path.join(path.dirname(folder), "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\n"${git}" "$@" || exit\ncase "$*" in *--git-path*) rm -rf "${folder}";; esac\n`, { mode: 0o755 });
  setEnv(t, "PATH", `${bin}${path.delimiter}${process.env.PATH}`);
  assert.deepEqual(await pass(watch), []);
  assert.equal(calls().length, 0);
});

test("the watch says when a card's sub-issues are being made", async (t) => {
  const { folder, watch } = watched(t, [handoff("plan", END, { slices: [SLICE] })]);
  const free = lockRun(folder)!;
  t.after(free);
  assert.deepEqual((await pass(watch)).map(({ text, needsYou }) => [text, needsYou]), [["its sub-issues are being made", false]]);
});

/** Puts a folder in the place of hive's record of the run of the card in `folder`. */
function unreadRecord(folder: string): void {
  const records = path.join(homedir(), ".hive/saved-runs");
  const [before, run] = [readdirSync(records), readRun(folder)!];
  recordOf(folder).drop();
  const [own] = before.filter((name) => !readdirSync(records).includes(name));
  mkdirSync(path.join(records, own!));
  assert.throws(() => saveRun(run), /EISDIR/);
}

const commondirOf = (folder: string) => path.join(git(folder, "rev-parse", "--absolute-git-dir"), "commondir");

/** Each row is a commondir with which git itself can't list the worktrees of the repo, what makes it so, and what hive says of where it leads. Git waits for good at the last. */
const NO_LIST: [what: string, spoil: (file: string) => void, leads: string][] = [
  ["names a folder whose parent folder is gone", (file) => writeFileSync(file, "/gone/too\n"), 'leads to "/gone/too"'],
  ["is empty", (file) => writeFileSync(file, ""), "leads to no git folder"],
  ["can't be opened", (file) => chmodSync(file, 0o000), "can't be read as a path \\(EACCES: .*\\)"],
  ["is a folder", (file) => (rmSync(file), mkdirSync(file)), "can't be read as a path \\(it is no regular file\\)"],
  ["is a link that leads nowhere", (file) => (rmSync(file), symlinkSync("gone", file)), "leads to no git folder"],
  ["is a named pipe", (file) => (rmSync(file), execFileSync("mkfifo", [file])), "can't be read as a path \\(it is no regular file\\)"],
];

/** What hive says of a run whose record can't be read, whether the run is there or not: the run's file, the record's, the error, and what you can do. */
const UNREAD_RECORD = /^hive can't tell whether the run in .*hive-run\.json is as it saved it, so this card can't go on, since its record .*\/\.hive\/saved-runs\/[0-9a-f]{64} can't be read\. EISDIR: .*\. Let hive read the record, and go on with the card if the run is as hive saved it\. If the run is there and right as it is, you can delete the record instead, and go on with the card\. Otherwise, start the card again once its worktree and branch, and then the record, are gone\.$/;

/** Each row is something that goes wrong with one card, and how the card stands then, or null when it is no card any more. */
const WRONG: [what: string, spoil: (folder: string, t: TestContext) => void, text: RegExp | null][] = [
  ["hive can't tell is running, since ps fails,", (folder, t) => (t.after(lockRun(folder)!), breakPs(t)), /^Couldn't tell whether this card is running, since ps failed: ps: no more processes$/],
  ["has a damaged run", (folder) => writeRun(folder, '{ "factory"'), /^The run in .*hive-run\.json can't be read/],
  ["has a run that hive trips over", (folder) => writeRun(folder, "{}"), /^hive itself went wrong: ./],
  ["has a run that something else changed", (folder) => writeFileSync(runFile(folder), JSON.stringify({ ...readRun(folder)!, card: "Another card" })), /^The run in .*hive-run\.json was changed by something other than hive, .* delete .* and go on with the card\. Otherwise, start it again once its worktree and branch are gone\.$/],
  ["has a run whose record can't be read", (folder) => unreadRecord(folder), UNREAD_RECORD],
  ["has a run that is gone and whose record can't be read", (folder) => (unreadRecord(folder), rmSync(runFile(folder))), UNREAD_RECORD],
  ["has a worktree whose .git was replaced",(folder) => writeFileSync(path.join(folder, ".git"), `gitdir: ${path.join(folder, "theirs")}\n`), /^hive runs no git in the worktree .*\/a-card, since its \.git leads to ".*\/a-card\/theirs", and should lead to .*\/\.git\/worktrees\/a-card\. /],
  ["has a worktree whose .git is a link that leads nowhere", (folder) => (rmSync(path.join(folder, ".git")), symlinkSync("gone", path.join(folder, ".git"))), null],
  ["lost its worktree, but for a folder that something made again", (folder) => (rmSync(folder, { recursive: true }), mkdirSync(`${folder}/node_modules`, { recursive: true })), null],
  ...NO_LIST.map(([what, spoil, leads]): [string, (folder: string) => void, RegExp] => [
    `has a worktree whose commondir ${what}`,
    (folder) => spoil(commondirOf(folder)),
    new RegExp(`^hive runs no git in the worktree .*/a-card, since the commondir of its git folder ${leads}, and should lead to .*/\\.git\\. `),
  ]),
];

for (const [what, spoil, text] of WRONG) {
  test(`a card that ${what} doesn't keep the watch from the others`, async (t) => {
    const { checkout, folder, gh, watch } = watched(t, [opened]);
    const other = makeWorktree(checkout, "Other");
    saveRun({ ...newRun("Other", other.folder), handoffs: [opened] });
    const merged = { state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") };
    gh.set({ [BRANCH]: ghPull(text === null ? merged : {}), [other.branch]: ghPull() });
    spoil(folder, t);
    const stands = await pass(watch);
    assert.match(stands.find(({ card }) => card === "other")!.text, /^ready to merge/);
    const wrong = stands.find(({ card }) => card === "a-card");
    if (text === null) assert.equal(wrong, undefined);
    else assert.match(wrong!.text, text);
    assert.ok(wrong?.needsYou ?? true);
  });
}

/** Each row is what is wrong with the folder of hive's records, so that no record in it can be read or deleted, or none deleted, how that comes about, and the error of the read. It holds for every card, so these are no rows of WRONG. */
const BAD_RECORDS: [what: string, spoil: (folder: string, t: TestContext) => void, code: string][] = [
  ["is a file", (_, t) => spoilRecords(t), "ENOTDIR"],
  ["can't be opened", (_, t) => (closeRecords(t), chmodSync(path.join(homedir(), ".hive/saved-runs"), 0)), "EACCES"],
  ["can't be written, and the card's record there can't be read", (folder, t) => (unreadRecord(folder), closeRecords(t)), "EISDIR"],
];
for (const [what, spoil, code] of BAD_RECORDS) {
  test(`when the folder of hive's records ${what}, the watch says to put that right first, and not to delete the record or start the card again`, async (t) => {
    const { folder, gh, watch } = watched(t, [opened]);
    gh.set({ [BRANCH]: ghPull() });
    const [run, records] = [fileOf(folder), path.join(homedir(), ".hive/saved-runs")];
    const record = path.join(records, createHash("sha256").update(realpathSync.native(path.dirname(run))).digest("hex"));
    spoil(folder, t);
    const { text, needsYou } = (await pass(watch)).find(({ card }) => card === "a-card")!;
    const start = `hive can't tell whether the run in ${run} is as it saved it, so this card can't go on, since its record ${record} can't be read. ${code}: `;
    const advice = `. Put the folder ${records} right first, such as what is in its place, or who may open it and write in it, since hive needs that for every card. Then go on with the card, if the run is as hive saved it.`;
    assert.ok(text.startsWith(start) && text.endsWith(advice), text);
    assert.doesNotMatch(text, /delete|start the card again/);
    assert.ok(needsYou);
  });
}

// Not the pipe, since the git that hive runs in such a worktree itself waits for good, as the doc says.
for (const [what, spoil, leads] of NO_LIST.filter(([what]) => what !== "is a named pipe")) {
  test(`a worktree made by hand, which has no note, whose commondir ${what} doesn't keep the watch from the cards`, async (t) => {
    const { checkout, gh, watch } = watched(t, [opened]);
    const byHand = path.join(path.dirname(checkout), "by-hand");
    git(checkout, "worktree", "add", "--quiet", "--detach", byHand);
    gh.set({ [BRANCH]: ghPull() });
    spoil(commondirOf(byHand));
    assert.match((await pass(watch)).find(({ card }) => card === "a-card")!.text, /^ready to merge/);
    assert.throws(() => makeWorktree(checkout, "Third"), new RegExp(`since the commondir of .*/worktrees/by-hand ${leads}, and should lead to `));
  });
}

/** Whether each card has merged at a commit that is here or that is only on origin, and what is wrong with the commondir of another one. git waits for good at the pipe. */
const MERGED: [at: string, isHere: boolean, what: string][] = [
  ["a commit that is here", true, "is empty"],
  ["a commit that is here", true, "is a named pipe"],
  ["a commit that isn't here yet", false, "is empty"],
  ["a commit that isn't here yet", false, "is a named pipe"],
];

for (const [at, isHere, what] of MERGED) {
  test(`while the commondir of one card's worktree ${what}, hive fetches nothing, makes no worktree, removes not that of a card that merged at ${at}, and says what to put right`, async (t) => {
    const { checkout, folder, gh, watch, commitToOrigin } = watched(t, [opened]);
    const other = makeWorktree(checkout, "Other");
    saveRun({ ...newRun("Other", other.folder), handoffs: [opened] });
    const moved = commitToOrigin(); // So that main has moved too.
    const merged = isHere ? git(other.folder, "rev-parse", "HEAD") : moved;
    const elsewhere = path.join(path.dirname(checkout), "other");
    git(elsewhere, "push", "--quiet", path.join(path.dirname(checkout), "origin.git"), `${merged}:refs/heads/${other.branch}`);
    gh.set({ [BRANCH]: ghPull(), [other.branch]: ghPull({ state: "MERGED", headRefOid: merged }) });
    const onOrigin = () => git(checkout, "ls-remote", "origin", `refs/heads/${other.branch}`).split("\t")[0];
    const file = commondirOf(folder);
    const [, spoil, leads] = NO_LIST.find(([one]) => one === what)!;
    spoil(file);
    const shared = path.join(checkout, ".git");
    const why = `git can't go through the worktrees of the repo, since the commondir of ${path.dirname(file)} ${leads.replaceAll("\\", "")}, and should lead to ${shared}. To put it right, make ${file} a file with only this line: "${shared}".`;
    const says = (message: string) => (error: unknown) => (assert.equal((error as Error).message, message), true);

    const stands = async () => (await pass(watch)).find(({ card }) => card === "other");
    assert.equal((await stands())!.text, `merged, but its worktree is still there, since git can't remove it: ${why}`);
    assert.equal(onOrigin(), merged, "its branch on origin stays too");
    assert.throws(() => latestOf(checkout), says(why));
    await assert.rejects(pullDefaultBranch(checkout), says(`Couldn't fetch from origin: ${why}`));
    assert.equal(dropWorktree(other.folder), why);
    assert.throws(() => makeWorktree(checkout, "Third"), says(why));
    assert.equal(git(checkout, "branch", "--list", "card/third"), "", "or the card couldn't be started again");
    const routine = `${checkout}-worktrees/routine`;
    assert.throws(() => makeThrowaway(checkout, routine, "HEAD"), says(`Couldn't make a worktree at ${routine}: ${why}`));
    assert.deepEqual(worktreesOf(checkout), { repo: checkout, worktrees: [{ folder, branch: BRANCH }, other] });

    rmSync(file);
    writeFileSync(file, `${shared}\n`);
    assert.equal(await stands(), undefined);
    assert.deepEqual([existsSync(other.folder), onOrigin()], [false, ""]);
    assert.equal(latestOf(checkout).commit, moved);
  });
}

test("what a file holds that a commondir is a link to is neither shown nor saved", async (t) => {
  const { checkout, folder, gh, watch } = watched(t, [opened]);
  const other = makeWorktree(checkout, "Other");
  saveRun({ ...newRun("Other", other.folder), handoffs: [opened] });
  gh.set({ [BRANCH]: ghPull(), [other.branch]: ghPull({ state: "MERGED", headRefOid: git(other.folder, "rev-parse", "HEAD") }) });
  const hidden = path.join(path.dirname(checkout), "hosts.yml");
  writeFileSync(hidden, "oauth_token: gho_hidden\n");
  const file = commondirOf(folder);
  rmSync(file);
  symlinkSync(hidden, file);
  const stands = await pass(watch);
  const saved = readFileSync(fileOf(other.folder, "hive-pull.json"), "utf8");
  const leads = `is a link that leads to "${hidden}", and should lead to ${checkout}/.git.`;
  for (const card of ["a-card", "other"]) assert.ok(stands.find((one) => one.card === card)!.text.includes(leads), JSON.stringify(stands));
  assert.ok((JSON.parse(saved) as { text: string }).text.includes(leads), saved);
  assert.doesNotMatch(JSON.stringify(stands) + saved, /gho_hidden/);
});

/** Each row is what goes wrong just as the watch takes a card up, what GitHub says of its pull request, the words of the gh command that it goes wrong at, the shell command that spoils it, given the card's run and its factory, and how the card stands then. */
const SPOILT: [what: string, pull: object, at: string, spoil: (run: string, factory: string) => string, text: RegExp][] = [
  ["its run is changed as it is to be sent back", { ...CONFLICT, ...ON }, "--disable-auto", (run) => `echo >> "${run}"`, /^The run in .*hive-run\.json was changed by something other than hive/],
  ["its run is changed as its branch is to be updated", { ...FAILED, behind: 2 }, "/compare/", (run) => `echo >> "${run}"`, /^The run in .*hive-run\.json was changed by something other than hive/],
  ["its run is removed as it is to be sent back", { ...CONFLICT, ...ON }, "--disable-auto", (run) => `rm "${run}"`, /^The run that hive saved in .*hive-run\.json is gone/],
  ["its factory goes as it is to be sent back", { ...CONFLICT, ...ON }, "--disable-auto", (_, factory) => `rm "${factory}/factory.yaml"`, /factory\.yaml/],
];
for (const [what, pull, at, spoil, text] of SPOILT) {
  test(`the watch lets go of a card when ${what}`, async (t) => {
    const { folder, gh, calls, watch } = watched(t, [opened]);
    const factory = copyOfFactory(t);
    saveRun({ ...readRun(folder)!, factory });
    gh.set({ [BRANCH]: ghPull(pull) });
    commands(t, { gh: `case "$*" in *${at}*) [ ! -e "${runFile(folder)}" ] || ${spoil(runFile(folder), factory)} ;; esac\nPATH="${process.env.PATH}" exec gh "$@"` });
    const [status] = await pass(watch);
    await idle(watch);
    assert.match(status!.text, text);
    assert.equal(status!.needsYou, true);
    const free = lockRun(folder);
    assert.notEqual(free, null, "or hive resume would say that the card is running already");
    free!();
    assert.equal(calls().length, 0);
  });
}

test("a session that hive trips over waits for the human, and leaves the watch and the card's lock be", async (t) => {
  const { folder, gh, watch } = watched(t, [opened], [`{"type":"assistant","message":{"content":[null]}}\n{"type":"result","session_id":"main","structured_output":{"status":"done"}}`]);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  await pass(watch);
  await idle(watch);
  const [status] = await pass(watch);
  assert.match(status!.text, /^pr stopped: hive itself went wrong: ./);
  assert.ok(status!.needsYou && status!.resume);
  assert.notEqual(lockRun(folder), null);
});

test("a card whose own hive is killed, so that it can't say why, needs you, and isn't tried again by itself", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened]);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  const { started, finish } = waitingClaude(t);
  await pass(watch);
  await until("its session is at work", started);
  const hive = runnerOf(folder)!;
  assert.notEqual(hive, process.pid, "it has a hive of its own");
  process.kill(hive, "SIGKILL");
  finish();
  await idle(watch);
  for (let look = 0; look < 2; look++) {
    const [status] = await pass(watch);
    await idle(watch);
    assert.deepEqual([status!.text, status!.needsYou, status!.resume], ["pr stopped: its hive ended without saying why, such as when it is killed", true, true]);
  }
  assert.equal(calls().length, 1);
});

test("a card whose repo was moved goes on from where it is now",async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened]);
  writeRun(folder, JSON.stringify({ ...readRun(folder)!, folder: `${folder}-before` }));
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  await pass(watch);
  await idle(watch);
  assert.deepEqual(calls().map(({ cwd }) => cwd), [folder]);
});

test("a card that another hive has is left alone", async (t) => {
  const { folder, gh, calls, watch } = watched(t, [opened]);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  const free = lockRun(folder)!;
  const [status] = await pass(watch);
  free();
  assert.equal(status!.needsYou, false);
  assert.equal(calls().length, 0);
});
