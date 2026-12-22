// Starts hive: run
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { logOf, logTests, readLog } from "../../src/card/log.ts";
import { filesChanged, latestOf } from "../../src/git/origin.ts";
import { cutOffStart, dropWorktree, makeThrowaway, makeWorktree, pullDefaultBranch, removeThrowaway, removeWorktree } from "../../src/git/worktree.ts";
import type { Worktree } from "../../src/git/worktree.ts";
import { changedAreas } from "../../src/runner/changed.ts";
import { clonedRepo, fakeClaude, newRun } from "../fake-claude.ts";
import { FACTORY, asks, hive } from "../fake-cli.ts";

/** Runs git as anyone does, and not as hive does, so that it obeys what the tests plant. The last setting lets it clone a submodule from a folder. */
function plain(folder: string, ...args: string[]): string {
  const settings = ["user.name=Test", "user.email=test@example.com", "commit.gpgsign=false", "protocol.file.allow=always"].flatMap((setting) => ["-c", setting]);
  return execFileSync("git", [...settings, ...args], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Makes a repo in `folder` with a file and a commit. */
function repoIn(folder: string): void {
  plain(path.dirname(folder), "init", "--quiet", "--initial-branch=main", folder);
  writeFileSync(path.join(folder, "a.txt"), "One\n");
  plain(folder, "add", "a.txt");
  plain(folder, "commit", "--quiet", "--message=One");
}

/** A script beside `checkout` that only notes that it ran, in the file `marker`. */
function marking(checkout: string): { script: string; marker: string } {
  const [script, marker] = ["marks.sh", "marker"].map((name) => path.join(path.dirname(checkout), name)) as [string, string];
  writeFileSync(script, `#!/bin/sh\necho "$0 $*" >> "${marker}"\n`, { mode: 0o755 });
  return { script, marker };
}

/** What ran of what was planted. */
const ran = (marker: string) => (existsSync(marker) ? readFileSync(marker, "utf8") : "");

/** A clonedRepo whose tests take areas, for changedAreas. */
function areasRepo(t: TestContext) {
  const repo = clonedRepo(t);
  repo.commitToOrigin("justfile", "test *areas:\n    @true\n");
  repo.commitToOrigin("test/changed.yaml", "all: []\n");
  return repo;
}

/** Logs a run of the tests that passed, with the tree of what `folder` has. */
async function logged(folder: string): Promise<void> {
  await logTests(folder, newRun("A card", folder), "build", async () => ({ code: 0, stopped: false, seconds: 1, tests: 1 }));
  assert.match(readLog(logOf(folder)).at(-1)!.tree!, /^[0-9a-f]{40}$/, "the tree was made");
}

/** Each row is a repo inside a card's worktree, how it is made there, and its folder. */
const NESTED: [what: string, make: (worktree: string) => void, folder: string][] = [
  ["a nested repo that isn't staged", (worktree) => repoIn(path.join(worktree, "nested")), "nested"],
  ["a nested repo that is staged", (worktree) => (repoIn(path.join(worktree, "nested")), plain(worktree, "add", "nested")), "nested"],
  [
    "a submodule",
    (worktree) => {
      const from = path.join(path.dirname(worktree), "from");
      repoIn(from);
      plain(worktree, "submodule", "--quiet", "add", from, "sub");
      plain(worktree, "commit", "--quiet", "--message=A submodule");
    },
    "sub",
  ],
];

/** Each row is what hive does that has its git look at all of a card's worktree. */
const LOOKS: [what: string, look: (worktree: Worktree, checkout: string) => unknown][] = [
  ["logs a run of the tests", ({ folder }) => logged(folder)],
  ["picks the areas of what changed", ({ folder }) => assert.match(changedAreas(folder).says, /(nested\/?|sub) can't be placed|\.gitmodules and sub can't be placed/)],
  ["drops an unused worktree", ({ folder }) => dropWorktree(folder)],
  ["removes the worktree of a merged card", (worktree) => removeWorktree(worktree, plain(worktree.folder, "rev-parse", "HEAD"))],
  ["tells what a start that was cut off left", (worktree, checkout) => assert.match(cutOffStart(checkout, worktree)!.text, /it has no run/)],
];

for (const [nested, make, name] of NESTED) {
  for (const [what, look] of LOOKS) {
    test(`hive's own git runs no core.fsmonitor of ${nested} as it ${what}`, async (t) => {
      const { checkout } = areasRepo(t);
      const worktree = makeWorktree(checkout, "A card");
      make(worktree.folder);
      const { script, marker } = marking(checkout);
      const inside = path.join(worktree.folder, name);
      plain(inside, "config", "core.fsmonitor", script);
      plain(inside, "status");
      assert.notEqual(ran(marker), "", "a git that obeys the config runs it");
      rmSync(marker);
      await look(worktree, checkout);
      assert.equal(ran(marker), "");
    });
  }
}

/** The hooks that git may run at what hive has it do. */
const HOOKS = ["post-checkout", "reference-transaction", "post-merge", "pre-push", "post-index-change", "pre-auto-gc"];

/** Each row is where a repo has its hooks, and has git find them there. */
const PLACES: [where: string, folderOf: (checkout: string) => string][] = [
  [".git/hooks", (checkout) => path.join(checkout, ".git/hooks")],
  [
    "a folder that core.hooksPath names",
    (checkout) => {
      const folder = path.join(checkout, "hooks");
      plain(checkout, "config", "core.hooksPath", folder);
      return folder;
    },
  ],
];

/** Each row is what hive has git do, as what gets it ready before there are hooks, which gives back what does it. */
const DOES: [what: string, ready: (t: TestContext, repo: ReturnType<typeof clonedRepo>) => () => unknown][] = [
  [
    "starts a card with hive run",
    (t, { checkout }) => {
      fakeClaude(t, [asks]);
      return () => {
        const { stderr } = hive(checkout, "run", FACTORY, "A card");
        assert.ok(existsSync(path.join(`${checkout}-worktrees`, "a-card/.git")), stderr);
      };
    },
  ],
  [
    "makes and removes a routine's checkout",
    (_, { checkout }) => () => {
      const folder = path.join(`${checkout}-worktrees`, "routine");
      makeThrowaway(checkout, folder, latestOf(checkout).commit);
      assert.equal(removeThrowaway(checkout, folder), null);
    },
  ],
  [
    "brings the default branch up to date",
    (_, { checkout, commitToOrigin }) => {
      commitToOrigin("a.txt");
      return async () => assert.equal(await pullDefaultBranch(checkout), "main");
    },
  ],
  [
    "removes a merged card's worktree, and its branch here and on origin",
    (_, { checkout, origin }) => {
      const worktree = makeWorktree(checkout, "A card");
      plain(worktree.folder, "push", "--quiet", "origin", worktree.branch);
      return () => {
        assert.equal(removeWorktree(worktree, plain(worktree.folder, "rev-parse", "HEAD")), null);
        assert.equal(plain(origin, "branch", "--list", worktree.branch), "");
      };
    },
  ],
  [
    "logs a run of the tests",
    (_, { checkout }) => {
      const { folder } = makeWorktree(checkout, "A card");
      writeFileSync(path.join(folder, "new.txt"), "New\n");
      return () => logged(folder);
    },
  ],
];

for (const [where, folderOf] of PLACES) {
  for (const [what, ready] of DOES) {
    test(`hive's own git runs no hook in ${where} as it ${what}`, async (t) => {
      const repo = clonedRepo(t);
      const act = ready(t, repo);
      const { script, marker } = marking(repo.checkout);
      const hooks = folderOf(repo.checkout);
      mkdirSync(hooks, { recursive: true });
      for (const hook of HOOKS) writeFileSync(path.join(hooks, hook), readFileSync(script), { mode: 0o755 });
      plain(repo.checkout, "update-ref", "refs/heads/other", "HEAD");
      assert.notEqual(ran(marker), "", "a git that obeys the config runs them");
      rmSync(marker);
      await act();
      assert.equal(ran(marker), "");
    });
  }
}

/** The worktree of a card in a repo whose default branch has a submodule in sub, which .gitmodules has git ignore, and that is checked out in the worktree. */
function withSubmodule(t: TestContext): { checkout: string; worktree: Worktree; sub: string } {
  const { checkout } = areasRepo(t);
  const from = path.join(path.dirname(checkout), "from");
  repoIn(from);
  plain(checkout, "pull", "--quiet", "--ff-only");
  plain(checkout, "submodule", "--quiet", "add", from, "sub");
  plain(checkout, "config", "--file", ".gitmodules", "submodule.sub.ignore", "all");
  plain(checkout, "add", ".gitmodules");
  plain(checkout, "commit", "--quiet", "--message=A submodule");
  plain(checkout, "push", "--quiet", "origin", "main");
  const worktree = makeWorktree(checkout, "A card");
  plain(worktree.folder, "submodule", "--quiet", "update", "--init");
  return { checkout, worktree, sub: path.join(worktree.folder, "sub") };
}

/** Each row is what hive asks its git of a worktree whose submodule is at another commit, and what it has to find. */
const MOVED: [what: string, finds: (worktree: Worktree, checkout: string) => void][] = [
  ["hive test --changed", ({ folder }) => assert.equal(changedAreas(folder).says, "hive test --changed runs all the tests, since sub can't be placed by its path.")],
  [
    "the files that a pull request changes",
    ({ folder }, checkout) => {
      // Not with git add, which can pass over a submodule that is ignored.
      plain(folder, "update-index", "--cacheinfo", `160000,${plain(path.join(folder, "sub"), "rev-parse", "HEAD")},sub`);
      plain(folder, "commit", "--quiet", "--message=Move the submodule");
      assert.deepEqual(filesChanged(checkout, latestOf(checkout), plain(folder, "rev-parse", "HEAD")), ["sub"]);
    },
  ],
  ["the removal of an unused worktree", ({ folder }) => assert.equal(dropWorktree(folder), "it has changes that aren't committed")],
  ["the removal of a merged card's worktree", (worktree) => assert.equal(removeWorktree(worktree, plain(worktree.folder, "rev-parse", "HEAD")), "it has changes that aren't committed")],
];

for (const [what, finds] of MOVED) {
  test(`a submodule at another commit counts as a change for ${what}, though .gitmodules has git ignore it`, (t) => {
    const { checkout, worktree, sub } = withSubmodule(t);
    plain(sub, "commit", "--quiet", "--allow-empty", "--message=Two");
    finds(worktree, checkout);
    assert.ok(existsSync(sub), "it is still there");
  });
}

/** Each row is a way that hive removes a worktree. */
const REMOVES: [what: string, remove: (worktree: Worktree) => string | null][] = [
  ["an unused worktree", ({ folder }) => dropWorktree(folder)],
  ["a merged card's worktree", (worktree) => removeWorktree(worktree, plain(worktree.folder, "rev-parse", "HEAD"))],
];

for (const [what, remove] of REMOVES) {
  test(`${what} whose submodule has edits that aren't committed is kept, with them`, (t) => {
    const { worktree, sub } = withSubmodule(t);
    writeFileSync(path.join(sub, "a.txt"), "Mine\n");
    assert.match(remove(worktree)!, /^git can't remove it: ./);
    assert.equal(readFileSync(path.join(sub, "a.txt"), "utf8"), "Mine\n");
  });
}
