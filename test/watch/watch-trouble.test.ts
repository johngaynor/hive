// Starts hive: carry-on
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { git } from "../../src/git/git.ts";
import { lockRun, readRun, recordOf, runnerOf, saveRun } from "../../src/card/run-file.ts";
import { pass } from "../../src/watch/watch.ts";
import { makeThrowaway, makeWorktree, worktreesOf } from "../../src/git/worktree.ts";
import { breakPs, commands, copyOfFactory, ghPull, newRun, setEnv, until } from "../fake-claude.ts";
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

/** Each row is something that goes wrong with one card, and how the card stands then, or null when it is no card any more. */
const WRONG: [what: string, spoil: (folder: string, t: TestContext) => void, text: RegExp | null][] = [
  ["hive can't tell is running, since ps fails,", (folder, t) => (t.after(lockRun(folder)!), breakPs(t)), /^Couldn't tell whether this card is running, since ps failed: ps: no more processes$/],
  ["has a damaged run", (folder) => writeRun(folder, '{ "factory"'), /^The run in .*hive-run\.json can't be read/],
  ["has a run that hive trips over", (folder) => writeRun(folder, "{}"), /^hive itself went wrong: ./],
  ["has a run that something else changed", (folder) => writeFileSync(runFile(folder), JSON.stringify({ ...readRun(folder)!, card: "Another card" })), /^The run in .*hive-run\.json was changed by something other than hive, .* delete .* and go on with the card\. Otherwise, start it again once its worktree and branch are gone\.$/],
  ["has a run whose record can't be read", (folder) => unreadRecord(folder), /^hive can't tell whether the run in .*hive-run\.json is as it saved it, .* EISDIR/],
  ["has a run that is gone and whose record can't be read", (folder) => (unreadRecord(folder), rmSync(runFile(folder))), /^hive can't tell whether the run in .*hive-run\.json is as it saved it, .* EISDIR/],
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

test("while the commondir of one card's worktree is a named pipe, hive makes and removes no other worktree, and says what to put right", async (t) => {
  const { checkout, folder, gh, watch } = watched(t, [opened]);
  const other = makeWorktree(checkout, "Other");
  saveRun({ ...newRun("Other", other.folder), handoffs: [opened] });
  gh.set({ [BRANCH]: ghPull(), [other.branch]: ghPull({ state: "MERGED", headRefOid: git(other.folder, "rev-parse", "HEAD") }) });
  const file = commondirOf(folder);
  rmSync(file);
  execFileSync("mkfifo", [file]);
  const shared = path.join(checkout, ".git");
  const why = `git can't go through the worktrees of the repo, since the commondir of ${path.dirname(file)} can't be read as a path (it is no regular file), and should lead to ${shared}. To put it right, make ${file} a file with only this line: "${shared}".`;

  const stands = async () => (await pass(watch)).find(({ card }) => card === "other");
  assert.equal((await stands())!.text, `merged, but its worktree is still there, since git can't remove it: ${why}`);
  assert.throws(() => makeWorktree(checkout, "Third"), (error) => (error as Error).message === why);
  assert.equal(git(checkout, "branch", "--list", "card/third"), "", "or the card couldn't be started again");
  const routine = `${checkout}-worktrees/routine`;
  assert.throws(() => makeThrowaway(checkout, routine, "HEAD"), (error) => (error as Error).message.endsWith(why));
  assert.deepEqual(worktreesOf(checkout), { repo: checkout, worktrees: [{ folder, branch: BRANCH }, other] });

  rmSync(file);
  writeFileSync(file, `${shared}\n`);
  assert.equal(await stands(), undefined);
  assert.equal(existsSync(other.folder), false);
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
