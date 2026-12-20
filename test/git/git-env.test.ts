// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { clonedRepo } from "../fake-claude.ts";

/** Each row is what git runs the tests from, and what to give git for that, in the worktree of a card whose repo is `checkout`. */
const FROM: [what: string, args: (tests: string, checkout: string) => string[]][] = [
  ["git rebase --exec", (tests) => ["rebase", "--exec", tests, "HEAD~1"]],
  [
    "a pre-push hook",
    (tests, checkout) => {
      const hooks = path.join(checkout, ".git/hooks");
      mkdirSync(hooks, { recursive: true });
      writeFileSync(path.join(hooks, "pre-push"), `#!/bin/sh\n${tests}\n`, { mode: 0o755 });
      return ["push", "origin", "card/a-card"];
    },
  ],
];

for (const [what, args] of FROM) {
  test(`hive's own tests leave the repo as it was when ${what} runs them in a linked worktree`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("a.txt"); // A rebase runs nothing when it has no commit to go over.
    const { folder } = makeWorktree(checkout, "A card");
    const report = path.join(path.dirname(checkout), "report.tap");
    // One file is enough. It makes its repos and commits as all the others do, with clonedRepo.
    const tests = `"${process.execPath}" --test --test-reporter=tap --test-reporter-destination="${report}" "${path.join(import.meta.dirname, "../lock.test.ts")}"`;
    const given = args(tests, checkout);
    const stands = () => [git(checkout, "for-each-ref", "refs/heads"), readFileSync(path.join(checkout, ".git/config"), "utf8")];
    const before = stands();

    const { NODE_TEST_CONTEXT: _, ...env } = process.env; // With it, node takes this for a test file of the run that it is in.
    const { status, stderr } = spawnSync("git", given, { cwd: folder, env, encoding: "utf8" });
    assert.deepEqual(stands(), before);
    assert.equal(status, 0, stderr);
    assert.match(readFileSync(report, "utf8"), /^# pass [1-9]/m, "the tests ran");
  });
}
