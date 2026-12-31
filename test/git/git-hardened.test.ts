// Starts hive: run
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { logOf, logTests, readLog } from "../../src/card/log.ts";
import { git, gitAside } from "../../src/git/git.ts";
import { filesChanged, latestOf } from "../../src/git/origin.ts";
import { cutOffStart, dropWorktree, makeThrowaway, makeWorktree, pullDefaultBranch, removeThrowaway, removeWorktree } from "../../src/git/worktree.ts";
import type { Worktree } from "../../src/git/worktree.ts";
import { changedAreas } from "../../src/runner/changed.ts";
import { clonedRepo, commands, fakeClaude, newRun } from "../fake-claude.ts";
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
  ["picks the areas of what changed", async ({ folder }) => assert.match((await changedAreas(folder)).says, /(nested\/?|sub) can't be placed|\.gitmodules and sub can't be placed/)],
  ["drops an unused worktree", ({ folder }) => dropWorktree(folder)],
  ["removes the worktree of a merged card", (worktree) => removeWorktree(worktree, plain(worktree.folder, "rev-parse", "HEAD"))],
  ["tells what a start that was cut off left", (worktree, checkout) => assert.match(cutOffStart(checkout, worktree)!.text, /it has no run/)],
];

/** The git that runs these tests, as "git version 2.54.0". */
const VERSION = execFileSync("git", ["--version"], { encoding: "utf8" }).trim();
const [major, minor] = /(\d+)\.(\d+)/.exec(VERSION)!.slice(1).map(Number) as [number, number];

/** Why the tests of a hook that git's config sets can't run here, or false when they can. Git runs such hooks from 2.54 on. */
const NO_CONFIG_HOOKS = major > 2 || (major === 2 && minor >= 54) ? false : `${VERSION} runs no hook that its config sets`;

/** Has the config of the repo in `folder` set a hook called `name` that runs `script` at each of `events`. */
function configHook(folder: string, name: string, script: string, events: string[]): void {
  plain(folder, "config", `hook.${name}.command`, script);
  for (const event of events) plain(folder, "config", "--add", `hook.${name}.event`, event);
}

/** Each row is what the config of a repo inside the worktree has git run, how it is set there, and why that can't be tried here, or false. */
const PLANTED: [what: string, plant: (inside: string, script: string) => void, skip: string | false][] = [
  ["core.fsmonitor", (inside, script) => plain(inside, "config", "core.fsmonitor", script), false],
  ["hook in the config", (inside, script) => configHook(inside, "planted", script, ["post-index-change"]), NO_CONFIG_HOOKS],
];

for (const [planted, plant, skip] of PLANTED) {
  for (const [nested, make, name] of NESTED) {
    for (const [what, look] of LOOKS) {
      test(`hive's own git runs no ${planted} of ${nested} as it ${what}`, { skip }, async (t) => {
        const { checkout } = areasRepo(t);
        const worktree = makeWorktree(checkout, "A card");
        make(worktree.folder);
        const { script, marker } = marking(checkout);
        const inside = path.join(worktree.folder, name);
        plant(inside, script);
        /** Has the next git status there write the index, which runs its hook. */
        const touch = (time: number) => utimesSync(path.join(inside, "a.txt"), time, time);
        touch(1_000_000_000);
        plain(inside, "status");
        assert.notEqual(ran(marker), "", "a git that obeys the config runs it");
        rmSync(marker);
        touch(1_100_000_000);
        const index = plain(inside, "rev-parse", "--path-format=absolute", "--git-path", "index");
        const before = readFileSync(index);
        await look(worktree, checkout);
        assert.equal(ran(marker), "");
        assert.ok(readFileSync(index).equals(before), "no git wrote the index there, at which it can run a hook that the config sets");
      });
    }
  }
}

/** The hooks that git may run at what hive has it do. */
const HOOKS = ["post-checkout", "reference-transaction", "post-merge", "pre-push", "post-index-change", "pre-auto-gc"];

/** Makes each of HOOKS in `folder`, as a file that does what `script` does. */
function hooksIn(folder: string, script: string): void {
  mkdirSync(folder, { recursive: true });
  for (const hook of HOOKS) writeFileSync(path.join(folder, hook), readFileSync(script), { mode: 0o755 });
}

/** Each row is where a repo has its hooks, how they get there, and why that can't be tried here, or false. */
const PLACES: [where: string, plant: (checkout: string, script: string) => void, skip: string | false][] = [
  [".git/hooks", (checkout, script) => hooksIn(path.join(checkout, ".git/hooks"), script), false],
  [
    "a folder that core.hooksPath names",
    (checkout, script) => {
      hooksIn(path.join(checkout, "hooks"), script);
      plain(checkout, "config", "core.hooksPath", path.join(checkout, "hooks"));
    },
    false,
  ],
  [
    "the repo's config",
    (checkout, script) => {
      configHook(checkout, "planted", script, HOOKS);
      configHook(checkout, "Also.this=that", script, HOOKS); // A name can have what ends one elsewhere.
    },
    NO_CONFIG_HOOKS,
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

for (const [where, plant, skip] of PLACES) {
  for (const [what, ready] of DOES) {
    test(`hive's own git runs no hook in ${where} as it ${what}`, { skip }, async (t) => {
      const repo = clonedRepo(t);
      const act = ready(t, repo);
      const { script, marker } = marking(repo.checkout);
      plant(repo.checkout, script);
      plain(repo.checkout, "update-ref", "refs/heads/other", "HEAD");
      assert.notEqual(ran(marker), "", "a git that obeys the config runs them");
      rmSync(marker);
      await act();
      assert.equal(ran(marker), "");
    });
  }
}

/** The names of hooks that a config sets. The last has in it what ends a name elsewhere, and what ends a setting that -c gives. */
const NAMES = ["planted", "Two.parts", "Also.this=that"];

/** Each row is a way that hive runs git, which gives back what git printed. */
const RUNS: [how: string, run: (folder: string, ...args: string[]) => string | Promise<string>][] = [
  ["git", git],
  ["gitAside", (folder, ...args) => gitAside(folder, {}, ...args)],
];

// This holds with any git, also one that is too old to run such a hook.
for (const [how, run] of RUNS) {
  test(`${how} has git take each hook that the repo's config sets for one that is off`, async (t) => {
    const { checkout } = clonedRepo(t);
    for (const name of NAMES) {
      configHook(checkout, name, "true", ["post-checkout"]);
      plain(checkout, "config", `hook.${name}.enabled`, "true");
    }
    for (const name of NAMES) assert.equal((await run(checkout, "config", "--get", `hook.${name}.enabled`)).trim(), "false", name);
  });
}

/** Each row is how the git that lists the hooks of the config ends without an answer. The 1 that it exits with when there are none isn't one. */
const UNLISTED: [how: string, ends: string][] = [
  ["fails", "exit 3"],
  ["is ended by a signal", "kill -TERM $$"],
];

for (const [name, run] of RUNS) {
  for (const [how, ends] of UNLISTED) {
    test(`${name} runs nothing when the git that lists the config's hooks ${how}`, async (t) => {
      const { checkout } = clonedRepo(t);
      const marker = path.join(path.dirname(checkout), "marker");
      commands(t, { git: `case "$*" in *--get-regexp*) echo "Can't list" >&2; ${ends} ;; esac\necho "$*" >> "${marker}"` });
      await assert.rejects(async () => run(checkout, "update-ref", "refs/heads/other", "HEAD"), /Can't list/);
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
const MOVED: [what: string, finds: (worktree: Worktree, checkout: string) => void | Promise<void>][] = [
  ["hive test --changed", async ({ folder }) => assert.equal((await changedAreas(folder)).says, "hive test --changed runs all the tests, since sub can't be placed by its path.")],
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
  test(`a submodule at another commit counts as a change for ${what}, though .gitmodules has git ignore it`, async (t) => {
    const { checkout, worktree, sub } = withSubmodule(t);
    plain(sub, "commit", "--quiet", "--allow-empty", "--message=Two");
    await finds(worktree, checkout);
    assert.ok(existsSync(sub), "it is still there");
  });
}

/** Each row is a way that hive removes a worktree. */
const REMOVES: [what: string, remove: (worktree: Worktree) => string | null][] = [
  ["an unused worktree", ({ folder }) => dropWorktree(folder)],
  ["a merged card's worktree", (worktree) => removeWorktree(worktree, plain(worktree.folder, "rev-parse", "HEAD"))],
];

/** Takes the submodule in `sub` out of its worktree again. Git keeps its repo in the worktree's own git folder. */
const takeOut = (sub: string) => plain(path.dirname(sub), "submodule", "--quiet", "deinit", "--force", "sub");

/** Leaves the submodule in `sub` as it is in a worktree where it was never checked out. */
function neverOut(sub: string): void {
  takeOut(sub);
  rmSync(plain(path.dirname(sub), "rev-parse", "--path-format=absolute", "--git-path", "modules"), { recursive: true });
}

/** Has git fail to check out the submodule in `sub`, where it never was, since what it clones is gone. */
function failOut(sub: string): void {
  neverOut(sub);
  rmSync(path.resolve(sub, "../../../from"), { recursive: true });
  assert.throws(() => plain(path.dirname(sub), "submodule", "--quiet", "update", "--init"), /from/);
}

/** Takes the submodule in `sub` out of the repo, in a commit that is on origin, in the card's branch and in the default one. */
function takeOutOfRepo(sub: string): void {
  const folder = path.dirname(sub);
  plain(folder, "rm", "--quiet", "sub");
  plain(folder, "commit", "--quiet", "--message=No submodule");
  assert.doesNotMatch(plain(folder, "ls-files", "--stage"), /^160000 /m);
  plain(folder, "push", "--quiet", "origin", "HEAD", "HEAD:main");
}

/** Why hive keeps a worktree whose git folder has a modules folder. */
const MODULES = "its git folder has a modules folder, where git keeps the repos of submodules, which may have commits that are only there";

/** Each row is a worktree with no changes that hive's status shows, which git refuses to remove all the same, and why hive says that it is kept. */
const KEPT: [how: string, change: (sub: string) => void, why: string][] = [
  ["whose submodule has edits that aren't committed", (sub) => writeFileSync(path.join(sub, "a.txt"), "Mine\n"), "it has a submodule that is checked out, which may have work in it"],
  ["whose submodule was taken out again", takeOut, MODULES],
  ["whose submodule was taken out of the repo", takeOutOfRepo, MODULES],
  ["whose submodule couldn't be cloned", failOut, MODULES],
  ["that is locked", (sub) => (neverOut(sub), plain(path.dirname(sub), "worktree", "lock", path.dirname(sub))), "it is locked, as by git worktree lock"],
];

for (const [what, remove] of REMOVES) {
  for (const [how, change, why] of KEPT) {
    test(`${what} ${how} is kept as it is, with its branch on origin`, (t) => {
      const { checkout, worktree, sub } = withSubmodule(t);
      plain(worktree.folder, "push", "--quiet", "origin", worktree.branch);
      change(sub);
      const text = () => (existsSync(path.join(sub, "a.txt")) ? readFileSync(path.join(sub, "a.txt"), "utf8") : null);
      const before = text();
      assert.throws(() => plain(checkout, "worktree", "remove", worktree.folder), "git refuses by itself");
      assert.equal(remove(worktree), why);
      assert.ok(existsSync(path.join(worktree.folder, ".git")));
      assert.equal(text(), before);
      assert.notEqual(plain(checkout, "ls-remote", "origin", `refs/heads/${worktree.branch}`), "");
    });
  }

  test(`${what} whose submodule was never checked out goes`, (t) => {
    const { worktree, sub } = withSubmodule(t);
    neverOut(sub);
    assert.equal(remove(worktree), null);
    assert.ok(!existsSync(worktree.folder));
  });
}

/** Each row is how the submodule stands in the worktree of a card whose start was cut off, and what hive says that clearing it away loses, which git doesn't refuse then. */
const LOSES: [how: string, change: (sub: string) => void, loses: RegExp][] = [
  ["has edits that aren't committed", (sub) => writeFileSync(path.join(sub, "a.txt"), "Mine\n"), /start the card again, but that loses its work in submodules, if there is any$/],
  ["is at another commit", (sub) => plain(sub, "commit", "--quiet", "--allow-empty", "--message=Two"), /start the card again, but that loses its changes that aren't committed and work in submodules, if there is any$/],
  ["can't be opened", (sub) => chmodSync(sub, 0), /but that loses its .*work in submodules, if there is any$/],
  ["was taken out again", takeOut, /start the card again, but that loses its work in submodules, if there is any$/],
  ["was taken out of the repo", takeOutOfRepo, /start the card again, but that loses its work in submodules, if there is any$/],
  ["couldn't be cloned", failOut, /start the card again, but that loses its work in submodules, if there is any$/],
  ["was never checked out", neverOut, /start the card again$/],
];

for (const [how, change, loses] of LOSES) {
  test(`what clears away a card whose start was cut off and whose submodule ${how} is given with what it loses`, (t) => {
    const { checkout, worktree, sub } = withSubmodule(t);
    change(sub);
    const { text } = cutOffStart(checkout, worktree)!;
    if (existsSync(sub)) chmodSync(sub, 0o755); // Or the folder couldn't be cleared away.
    assert.match(text, loses);
  });
}
