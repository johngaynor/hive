import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { agentLeftIn, agentNote, git, isLocked, lockRun } from "../src/store.ts";
import { clonedRepo, setEnv } from "./fake-claude.ts";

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
