// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { readDid } from "../../src/card/log.ts";
import { git } from "../../src/git/git.ts";
import { isOutOfDate, keepWatch, newWatch, pass } from "../../src/watch/watch.ts";
import { clonedRepo, cutOffGit, didOf, whyBare } from "../fake-claude.ts";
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

type Cloned = ReturnType<typeof clonedRepo>;

const pull = ({ checkout }: Cloned) => git(checkout, "pull", "--quiet", "--ff-only");

/** Each row is a change to the repo of the hive that runs a watch, or to the one that it watches, whether these are the same, and whether the watch is out of date once it has looked. The watch pulls only the repo that it watches. */
const CHANGES: [what: string, change: (hives: Cloned, watched: Cloned) => void, own: boolean, outOfDate: boolean][] = [
  ["a merge that changes src", ({ commitToOrigin }) => commitToOrigin("src/a.ts"), true, true],
  ["a merge that changes schemas", ({ commitToOrigin }) => commitToOrigin("schemas/a.json"), true, true],
  ["a merge that changes src, which the human pulled", (hives) => (hives.commitToOrigin("src/a.ts"), pull(hives)), true, true],
  ["a merge that changes only the README", ({ commitToOrigin }) => commitToOrigin("README.md"), true, false],
  ["an edit in src that isn't committed", ({ checkout }) => writeFileSync(path.join(checkout, "src/a.ts"), "Mine"), true, false],
  ["a commit that changes src has reached its hive's checkout", (hives) => (hives.commitToOrigin("src/a.ts"), pull(hives)), false, true],
  ["a commit that changes schemas has reached its hive's checkout", (hives) => (hives.commitToOrigin("schemas/a.json"), pull(hives)), false, true],
  ["a commit that changes only the README has reached its hive's checkout", (hives) => (hives.commitToOrigin("README.md"), pull(hives)), false, false],
  ["an edit in src of its hive's checkout that isn't committed", ({ checkout }) => writeFileSync(path.join(checkout, "src/a.ts"), "Mine"), false, false],
  ["a merge that changes src in the watched repo alone", (_, { commitToOrigin }) => commitToOrigin("src/a.ts"), false, false],
];

for (const [what, change, own, outOfDate] of CHANGES) {
  test(`a watch of ${own ? "hive's own repo" : "another repo"} is ${outOfDate ? "" : "not "}out of date after ${what}`, async (t) => {
    const cloned = () => {
      const repo = clonedRepo(t);
      repo.commitToOrigin("src/a.ts", "Before");
      pull(repo);
      return repo;
    };
    const hives = cloned();
    const watched = own ? hives : cloned();
    const watch = newWatch(watched.checkout, {}, hives.checkout);
    assert.equal(isOutOfDate(watch), false);
    change(hives, watched);
    assert.deepEqual(await pass(watch), []);
    assert.equal(isOutOfDate(watch), outOfDate);
  });
}

/** Each row is why hive can't tell which commit its own code is from, and a folder for its code in which that is so. */
const UNTOLD: [why: string, hiveIn: (t: TestContext) => string][] = [
  [
    "hive runs no git in the checkout of its own code",
    (t) => {
      const { checkout } = clonedRepo(t);
      writeFileSync(path.join(checkout, ".git/commondir"), "");
      return checkout;
    },
  ],
  ["hive's own code is in no checkout", (t) => path.dirname(clonedRepo(t).checkout)],
];

for (const [why, hiveIn] of UNTOLD) {
  test(`a watch of another repo starts and goes on while ${why}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const watch = newWatch(checkout, {}, hiveIn(t));
    assert.deepEqual(await pass(watch), []);
    assert.equal(isOutOfDate(watch), false);
  });
}

/** Each row is why hive can't tell any more whether its own code has changed, and what makes it so in the checkout of that, which gives back what undoes it. */
const UNTOLD_LATER: [why: string, spoil: (checkout: string) => () => void][] = [
  [
    "hive has come to run no git in the checkout of its own code",
    (checkout) => {
      const commondir = path.join(checkout, ".git/commondir");
      writeFileSync(commondir, "");
      return () => rmSync(commondir);
    },
  ],
  [
    "git has come to fail in the checkout of hive's own code",
    (checkout) => {
      const [gitDir, away] = [path.join(checkout, ".git"), path.join(checkout, "away")];
      renameSync(gitDir, away);
      return () => renameSync(away, gitDir);
    },
  ],
];

for (const [why, spoil] of UNTOLD_LATER) {
  test(`a watch of another repo goes on while ${why}, and is out of date once that is put right`, async (t) => {
    const [hives, { checkout }] = [clonedRepo(t), clonedRepo(t)];
    const watch = newWatch(checkout, {}, hives.checkout);
    hives.commitToOrigin("src/a.ts");
    pull(hives);
    const undo = spoil(hives.checkout);
    assert.deepEqual(await pass(watch), []);
    assert.equal(isOutOfDate(watch), false);
    undo();
    assert.equal(isOutOfDate(watch), true);
  });
}

/** Keeps a watch going from `checkout`, whose hive changes after the first look at the cards. `after` is called after each look, with which one it was and what stops the watch. The next look comes at once. It gives back whether the watch is to start again, after how many looks it ended, and what it said and noted. */
async function keptAsHiveChanges(t: TestContext, checkout: string, after: (look: number, end: () => void) => void) {
  const hives = clonedRepo(t);
  const said: string[] = [];
  const watch = newWatch(checkout, { chained: (text) => said.push(text), outOfDate: () => said.push("starts again") }, hives.checkout);
  // As a card whose step has just ended, so that no look waits a minute.
  watch.working.set("a-card", Promise.resolve());
  watch.apart.add("a-card");
  const stop = new AbortController();
  const end = () => {
    watch.working.delete("a-card");
    stop.abort();
  };
  let looks = 0;
  const show = () => {
    looks++;
    if (looks === 1) {
      hives.commitToOrigin("src/a.ts");
      pull(hives);
    }
    after(looks, end);
  };
  const again = await keepWatch(watch, show, stop.signal);
  assert.equal(isOutOfDate(watch), true);
  return { again, looks, said, repo: watch.repo, noted: didOf(watch.repo).map((line) => line.replace(`${path.basename(watch.repo)}: `, "")) };
}

/** Each row is a repo in whose main folder git never finds a checkout, and what makes it and gives back a checkout of it to start the watch from. */
const NO_CHECKOUT: [what: string, make: (cloned: Cloned) => string][] = [
  [
    "a bare repo",
    ({ origin, checkout }) => {
      const [bare, worktree] = [`${checkout}-bare.git`, `${checkout}-by-hand`];
      git(path.dirname(checkout), "clone", "--quiet", "--bare", origin, bare);
      git(bare, "worktree", "add", "--quiet", "--detach", worktree);
      return worktree;
    },
  ],
  [
    "a repo whose git folder is kept elsewhere",
    ({ origin, checkout }) => {
      git(path.dirname(checkout), "clone", "--quiet", `--separate-git-dir=${checkout}-git`, origin, `${checkout}-files`);
      return `${checkout}-files`;
    },
  ],
];

for (const [what, make] of NO_CHECKOUT) {
  test(`the watch of ${what} goes on when hive changes, since the new code couldn't start there, and says so once`, async (t) => {
    const { again, looks, said, repo, noted } = await keptAsHiveChanges(t, make(clonedRepo(t)), (look, end) => {
      if (look === 2) end();
    });
    assert.deepEqual([again, looks], [false, 2]);
    assert.deepEqual(said, [
      `hive itself has changed, but the watch can't start itself again, since the new code would start in ${repo}, where git finds no checkout. It goes on with the code that it has. To have the new code, stop it and start it again from a checkout of the repo.`,
    ]);
    assert.deepEqual(noted, ["The watch started", "hive itself has changed, but the watch can't start itself again, since git finds no checkout in the repo's main folder", "The watch stopped"]);
  });
}

test("a watch goes on when hive changes while core.bare is on for its repo, says once how to put that right, and starts again once it is off", async (t) => {
  const { checkout } = clonedRepo(t);
  const { again, looks, said, noted } = await keptAsHiveChanges(t, checkout, (look, end) => {
    if (look === 1) git(checkout, "config", "core.bare", "true");
    if (look === 3) git(checkout, "config", "core.bare", "false");
    if (look === 4) end(); // Only a watch that doesn't start again comes to this.
  });
  assert.deepEqual([again, looks], [true, 3]);
  assert.deepEqual(said, [
    `hive itself has changed, but the watch can't start itself again, since the new code would start in the repo's main folder: ${whyBare(checkout)} The watch goes on with the code that it has, and starts itself again once core.bare is off.`,
    "starts again",
  ]);
  assert.deepEqual(noted, [
    "The watch started",
    "hive itself has changed, but the watch can't start itself again, since git finds no checkout in the repo's main folder, where core.bare is on",
    "hive itself has changed, so the watch starts again",
    "The watch stopped",
  ]);
});

test("a Ctrl-C that also ends the git that looks for a checkout isn't taken as there being none", async (t) => {
  const { again, looks, said, noted } = await keptAsHiveChanges(t, clonedRepo(t).checkout, (_, end) => {
    cutOffGit(t, "rev-parse --show-toplevel");
    setImmediate(end); // The watch hears the stop only once that git has ended.
  });
  assert.ok(existsSync(path.join(process.env.PATH!.split(path.delimiter)[0]!, "git-was-cut-off")), "the git that looks for a checkout was ended");
  assert.deepEqual([again, looks], [false, 1]);
  assert.deepEqual(said, []);
  assert.deepEqual(noted, ["The watch started", "The watch stopped"]);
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
  assert.ok(!did.some((line) => "tests" in line), "only the dispatcher marks a line as on a test run");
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
