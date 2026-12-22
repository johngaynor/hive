// Starts hive: carry-on
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { git } from "../../src/git/git.ts";
import { lockRun, readRun, runnerOf, saveRun } from "../../src/card/run-file.ts";
import { pass } from "../../src/watch/watch.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { breakPs, ghPull, newRun, setEnv, until } from "../fake-claude.ts";
import { BRANCH, CONFLICT, SLICE, handoff, idle, opened, runFile, waitingClaude, watched } from "../fake-watch.ts";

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

/** Each row is something that goes wrong with one card, and how the card stands then, or null when it is no card any more. */
const WRONG: [what: string, spoil: (folder: string, t: TestContext) => void, text: RegExp | null][] = [
  ["hive can't tell is running, since ps fails,", (folder, t) => (t.after(lockRun(folder)!), breakPs(t)), /^Couldn't tell whether this card is running, since ps failed: ps: no more processes$/],
  ["has a damaged run", (folder) => writeFileSync(runFile(folder), '{ "factory"'), /^The run in .*hive-run\.json can't be read/],
  ["has a run that hive trips over", (folder) => writeFileSync(runFile(folder), "{}"), /^hive itself went wrong: ./],
  ["has a worktree whose .git was replaced", (folder) => writeFileSync(path.join(folder, ".git"), `gitdir: ${path.join(folder, "theirs")}\n`), /^hive runs no git in the worktree .*\/a-card, since its \.git leads to ".*\/a-card\/theirs", and should lead to .*\/\.git\/worktrees\/a-card\. /],
  ["has a worktree whose .git is a link that leads nowhere", (folder) => (rmSync(path.join(folder, ".git")), symlinkSync("gone", path.join(folder, ".git"))), null],
  ["lost its worktree, but for a folder that something made again", (folder) => (rmSync(folder, { recursive: true }), mkdirSync(`${folder}/node_modules`, { recursive: true })), null],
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
  writeFileSync(runFile(folder), JSON.stringify({ ...readRun(folder)!, folder: `${folder}-before` }));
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
