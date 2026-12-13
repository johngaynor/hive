import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { git, isLocked, lockRun } from "../src/store.ts";
import { clonedRepo } from "./fake-claude.ts";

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
