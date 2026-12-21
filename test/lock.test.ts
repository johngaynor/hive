// Starts hive: none
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { HiveError } from "../src/error.ts";
import { git } from "../src/git/git.ts";
import { agentLeftIn, agentNote, isLocked, lockRun } from "../src/card/run-file.ts";
import { lockTests } from "../src/runner/tests-report.ts";
import { lockWatch, watchOf } from "../src/watch/watch-file.ts";
import { makeWorktree } from "../src/git/worktree.ts";
import { breakPs, clonedRepo, setEnv, until } from "./fake-claude.ts";

test("only one hive at a time has a card's run, and one that was stopped doesn't keep it", (t) => {
  const { checkout } = clonedRepo(t);
  assert.equal(isLocked(checkout), false);

  const free = lockRun(checkout)!;
  assert.equal(isLocked(checkout), true);
  assert.equal(lockRun(checkout), null);
  const file = git(checkout, "rev-parse", "--path-format=absolute", "--git-path", "hive-run.lock");
  const lock = readFileSync(file, "utf8");
  free();
  assert.equal(isLocked(checkout), false);

  // Since a process id is used again, the same id started at another time is another process.
  for (const left of ["999999 Sun Dec 13 10:00:00 2026", `${process.pid} Sun Dec 13 10:00:00 2020`, ""]) {
    writeFileSync(file, left);
    assert.equal(isLocked(checkout), false, `left behind: ${left}`);
  }
  lockRun(checkout)!();
  assert.match(lock, new RegExp(`^${process.pid} .*\\d{4}$`));
});

test("a card that an agent is still at work on goes to no hive, until the agent ends", async (t) => {
  const { checkout } = clonedRepo(t);
  const agent = spawn("sleep", ["60"]);
  t.after(() => agent.kill());
  agentNote(checkout)(agent.pid!);
  assert.equal(agentLeftIn(checkout), agent.pid);
  assert.equal(isLocked(checkout), true);
  assert.equal(lockRun(checkout), null);
  agent.kill();
  await once(agent, "exit");
  assert.equal(agentLeftIn(checkout), null);
  assert.equal(isLocked(checkout), false);
  lockRun(checkout)!();
});

test("a process that has ended keeps nothing, also when its parent never asks how it ended", async (t) => {
  const { checkout } = clonedRepo(t);
  // Its parent becomes a sleep, as a watch that starts itself again becomes one that knows of no child.
  const parent = spawn("sh", ["-c", "sleep 60 & echo $!; exec sleep 60"], { stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => parent.kill());
  const [said] = await once(parent.stdout, "data");
  const child = Number(String(said));
  agentNote(checkout)(child);
  assert.equal(isLocked(checkout), true);
  process.kill(child, "SIGKILL");
  await until("it no longer counts", () => !isLocked(checkout));
  const { stdout } = spawnSync("ps", ["-o", "stat=", "-p", String(child)], { encoding: "utf8" });
  assert.match(stdout, /^Z/, "ps still lists it");
});

test("a lock left behind goes to only one of two hives that find it at once", (t) => {
  const { origin, checkout } = clonedRepo(t);
  const file = git(checkout, "rev-parse", "--path-format=absolute", "--git-path", "hive-run.lock");
  const [left, other] = ["999999 Sun Dec 13 10:00:00 2026", "The other hive's"];
  writeFileSync(file, left);
  // The other hive gets there while this one asks ps about the process that left the lock.
  const bin = path.dirname(origin);
  const ps = spawnSync("which", ["ps"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(path.join(bin, "ps"), `#!/bin/sh\ncase "$*" in *999999) printf "%s" "${other}" > "${file}"; exit 1;; esac\nexec "${ps}" "$@"\n`);
  chmodSync(path.join(bin, "ps"), 0o755);
  setEnv(t, "PATH", `${bin}${path.delimiter}${process.env.PATH}`);
  assert.equal(lockRun(checkout), null);
  assert.equal(readFileSync(file, "utf8"), other);
});

/** Each row is a lock, the function that takes it, and its file in git's folder. */
const LOCKS: [what: string, take: (checkout: string) => (() => void) | null, file: string][] = [
  ["a card's run", lockRun, "hive-run.lock"],
  ["its tests", lockTests, "hive-tests.lock"],
  ["the watch", lockWatch, "hive-watch.lock"],
];

for (const [what, take, name] of LOCKS) {
  test(`the lock of ${what} is taken from no process that is going when ps fails`, (t) => {
    const { checkout } = clonedRepo(t);
    const file = path.join(checkout, ".git", name);
    take(checkout);
    const held = readFileSync(file, "utf8");
    breakPs(t);
    assert.throws(() => take(checkout), (error) => error instanceof HiveError && /^Couldn't tell whether .+, since ps failed: ps: no more processes$/.test(error.message));
    assert.equal(readFileSync(file, "utf8"), held);

    // A process that has ended still counts as ended, though this one can't note itself in its place.
    const left = "999999 Sun Dec 13 10:00:00 2026";
    writeFileSync(file, left);
    assert.equal(isLocked(checkout), false);
    assert.throws(() => take(checkout), /Couldn't note that .+, since ps failed: ps: no more processes$/);
    assert.equal(readFileSync(file, "utf8"), left);
  });
}

test("a repo has one watch at a time, whichever of its worktrees asks, and one that was killed doesn't count", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  assert.equal(watchOf(checkout), null);

  const before = Date.now() - 1000; // A file's time can be a little behind the clock.
  const free = lockWatch(folder)!;
  const { pid, since } = watchOf(checkout)!;
  assert.equal(pid, process.pid);
  assert.ok(since.getTime() >= before && since.getTime() <= Date.now() + 1000);
  assert.deepEqual(watchOf(folder), { pid, since });
  assert.equal(lockWatch(checkout), null);
  assert.equal(isLocked(folder), false, "a card's run is its own");
  free();
  assert.equal(watchOf(checkout), null);

  writeFileSync(path.join(checkout, ".git/hive-watch.lock"), "999999 Sun Dec 13 10:00:00 2026");
  assert.equal(watchOf(folder), null);
  lockWatch(checkout)!();
});
