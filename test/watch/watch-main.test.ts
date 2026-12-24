// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { readDid } from "../../src/card/log.ts";
import { git } from "../../src/git/git.ts";
import { isOutOfDate, newWatch, pass } from "../../src/watch/watch.ts";
import { clonedRepo, cutOffGit, didOf } from "../fake-claude.ts";
import { commitOn } from "../fake-watch.ts";

test("the checkout's main follows origin's, whoever merged what, and keeps edits that aren't in the way", async (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  const watch = newWatch(checkout);
  const updated: string[] = [];
  watch.on.updated = (branch) => updated.push(branch);
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual(updated, [], "it has everything already");

  writeFileSync(path.join(checkout, "notes.txt"), "Mine");
  const latest = commitToOrigin("a.txt");
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual(updated, ["main"]);
  assert.equal(git(checkout, "rev-parse", "main"), latest);
  assert.ok(existsSync(path.join(checkout, "a.txt")));
  assert.equal(git(checkout, "status", "--porcelain"), "?? notes.txt");

  git(checkout, "update-ref", "HEAD", commitOn(checkout));
  assert.deepEqual(await pass(watch), [], "a commit of yours with nothing new on origin is no trouble");
  assert.deepEqual(didOf(checkout), ["repo: Has the latest main"]);
});

/** Each row is a change to a repo with hive's code in it, whether the watch runs that code, and whether it is out of date once it has looked. */
const CHANGES: [what: string, change: (repo: ReturnType<typeof clonedRepo>) => void, own: boolean, outOfDate: boolean][] = [
  ["a merge that changes src", ({ commitToOrigin }) => commitToOrigin("src/a.ts"), true, true],
  ["a merge that changes schemas", ({ commitToOrigin }) => commitToOrigin("schemas/a.json"), true, true],
  ["a merge that changes src, which the human pulled", ({ checkout, commitToOrigin }) => (commitToOrigin("src/a.ts"), git(checkout, "pull", "--quiet", "--ff-only")), true, true],
  ["a merge that changes only the README", ({ commitToOrigin }) => commitToOrigin("README.md"), true, false],
  ["an edit in src that isn't committed", ({ checkout }) => writeFileSync(path.join(checkout, "src/a.ts"), "Mine"), true, false],
  ["a merge that changes src, in a repo that its code isn't from,", ({ commitToOrigin }) => commitToOrigin("src/a.ts"), false, false],
];

for (const [what, change, own, outOfDate] of CHANGES) {
  test(`a watch is ${outOfDate ? "" : "not "}out of date after ${what}`, async (t) => {
    const repo = clonedRepo(t);
    repo.commitToOrigin("src/a.ts", "Before");
    git(repo.checkout, "pull", "--quiet", "--ff-only");
    const watch = own ? newWatch(repo.checkout, {}, repo.checkout) : newWatch(repo.checkout);
    assert.equal(isOutOfDate(watch), false);
    change(repo);
    assert.deepEqual(await pass(watch), []);
    assert.equal(isOutOfDate(watch), outOfDate);
  });
}

test("a watch of another repo starts and goes on while hive runs no git in the checkout of its own code", async (t) => {
  const [{ checkout }, own] = [clonedRepo(t), clonedRepo(t).checkout];
  writeFileSync(path.join(own, ".git/commondir"), "");
  const watch = newWatch(checkout, {}, own);
  assert.deepEqual(await pass(watch), []);
  assert.equal(isOutOfDate(watch), false);
});

/** Each row is a git command that asks whether main is up to date, where a failure means no. */
for (const command of ["cat-file -e", "merge-base --is-ancestor"]) {
  test(`a git ${command} that a signal ended isn't taken as main being behind`, async (t) => {
    const { checkout } = clonedRepo(t);
    const before = git(checkout, "rev-parse", "main");
    const watch = newWatch(checkout);
    cutOffGit(t, command);
    const [status, ...others] = await pass(watch);
    assert.deepEqual(didOf(checkout), [], "nothing was pulled");
    assert.deepEqual(others, []);
    assert.equal(status?.card, "repo");
    assert.ok(status.needsYou && status.text.includes(command), status.text);
    assert.equal(git(checkout, "rev-parse", "main"), before);
  });
}

test("what the watches did is kept when another starts, but only the newest 100 lines", async (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  const before = Array.from({ length: 100 }, (_, i) => ({ time: new Date(i).toISOString(), name: "repo", text: `${i}` }));
  writeFileSync(path.join(checkout, ".git/hive-watch.jsonl"), before.map((line) => `${JSON.stringify(line)}\n`).join(""));
  commitToOrigin();
  await pass(newWatch(checkout));
  const did = readDid(checkout);
  assert.equal(did.map(({ text }) => text).join(), [...before.slice(1).map(({ text }) => text), "Has the latest main"].join());
  assert.deepEqual(did[0], before[1]);
  assert.ok(Math.abs(Date.parse(did.at(-1)!.time) - Date.now()) < 60_000);
});

test("a watch that can't note what it did goes on all the same", async (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  mkdirSync(path.join(checkout, ".git/hive-watch.jsonl.new"));
  const latest = commitToOrigin();
  assert.deepEqual(await pass(newWatch(checkout)), []);
  assert.equal(git(checkout, "rev-parse", "main"), latest);
  assert.deepEqual(didOf(checkout), []);
});

test("a watch that can't save its look for the panel goes on, and says the same", async (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  git(checkout, "switch", "--quiet", "--create", "mine");
  commitToOrigin("a.txt");
  const watch = newWatch(checkout);
  const before = await pass(watch);
  assert.equal(before.length, 1);
  mkdirSync(path.join(checkout, ".git/hive-watch.json.new"));
  assert.deepEqual(await pass(watch), before);
});

/** Each row is a checkout whose main can't follow origin's: how it got so, and the reason given. */
const BEHIND: [what: string, spoil: (checkout: string) => void, reason: RegExp][] = [
  ["another branch", (checkout) => git(checkout, "switch", "--quiet", "--create", "mine"), /^main isn't up to date, since the checkout is on mine$/],
  ["another branch and no main", (checkout) => git(checkout, "branch", "--quiet", "--move", "main", "master"), /^main isn't up to date, since the checkout is on master$/],
  ["no branch", (checkout) => git(checkout, "switch", "--quiet", "--detach"), /^main isn't up to date, since the checkout is on no branch$/],
  ["commits of its own", (checkout) => git(checkout, "update-ref", "HEAD", commitOn(checkout)), /^main isn't up to date, since it has commits that aren't on GitHub$/],
  ["a new file in the way", (checkout) => writeFileSync(path.join(checkout, "a.txt"), "Mine"), /^main isn't up to date, since git can't pull it: [^]*a\.txt/],
  [
    "an ignored file in the way",
    (checkout) => {
      writeFileSync(path.join(checkout, ".git/info/exclude"), "a.txt");
      writeFileSync(path.join(checkout, "a.txt"), "Mine");
    },
    /^main isn't up to date, since git can't pull it: [^]*a\.txt/,
  ],
  ["no way to reach origin", (checkout) => git(checkout, "remote", "set-url", "origin", `${checkout}-gone`), /^GitHub couldn't be asked for the repo's default branch: ./],
];

for (const [what, spoil, reason] of BEHIND) {
  test(`a checkout with ${what} is left as it is, and the watch says why`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    spoil(checkout);
    commitToOrigin("a.txt");
    const file = path.join(checkout, "a.txt");
    const state = () => [git(checkout, "rev-parse", "HEAD"), git(checkout, "for-each-ref", "refs/heads"), git(checkout, "status", "--porcelain"), existsSync(file) && readFileSync(file, "utf8")];
    const before = state();
    const [status, ...others] = await pass(newWatch(checkout));
    assert.deepEqual(others, []);
    assert.equal(status!.card, "repo");
    assert.equal(status!.folder, checkout);
    assert.match(status!.text, reason);
    assert.ok(status!.needsYou && !status!.resume);
    assert.deepEqual(state(), before);
  });
}
