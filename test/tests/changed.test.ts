import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { git, noteRoutine } from "../../src/store.ts";
import { RUNS_HERE, hiveTest } from "../dispatching.ts";
import { clonedRepo } from "../fake-claude.ts";

/** A test recipe that takes areas, and says which it was given. */
const ECHOES = "test *areas:\n    @echo {{areas}}\n";

/** What the checkout has, and origin's default branch too, before each row changes it. */
const BASE: Record<string, string> = {
  justfile: ECHOES,
  "test/changed.yaml": "all:\n  - src/git/worktree.ts\n  - src/kept/\n",
  "test/card/step.test.ts": "one\n",
  "test/watch/watch-main.test.ts": "one\n",
  "test/git/worktree.test.ts": "one\n",
  "test/kept/kept.test.ts": "one\n",
  "test/fake.ts": "one\n",
  "src/watch/watch-main.ts": "one\n",
  "src/git/worktree.ts": "one\n",
  "src/code.ts": "one\n",
  "package.json": "{}\n",
};

const SETTINGS = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];

function write(checkout: string, file: string, text = "two\n"): void {
  mkdirSync(path.dirname(path.join(checkout, file)), { recursive: true });
  writeFileSync(path.join(checkout, file), text);
}

function commit(checkout: string): void {
  git(checkout, "add", "--all");
  git(checkout, ...SETTINGS, "commit", "--quiet", "--message=A change");
}

/** Has origin's default branch hold BASE, as the checkout does. */
function based(t: TestContext): string {
  const { checkout } = clonedRepo(t);
  for (const [file, text] of Object.entries(BASE)) write(checkout, file, text);
  commit(checkout);
  git(checkout, "push", "--quiet", "origin", "HEAD:main");
  return checkout;
}

const all = (why: string) => `hive test --changed runs all the tests, since ${why}`;
const runs = (...lines: string[]) => ["hive test --changed runs these areas:", ...lines.map((line) => `  ${line}`)].join("\n");

/** Each row is what changes in the checkout, the areas that the justfile is then given, and what hive says first on stderr. */
const PICKED: [what: string, change: (checkout: string) => void, areas: string, says: string][] = [
  ["a committed change to a source file", (c) => (write(c, "src/watch/watch-main.ts"), commit(c)), "watch", runs("watch, for src/watch/watch-main.ts")],
  ["a change to a test file that isn't committed", (c) => write(c, "test/card/step.test.ts"), "card/step", runs("card/step, for test/card/step.test.ts")],
  ["a change to a test file that is only staged", (c) => (write(c, "test/card/step.test.ts"), git(c, "add", "--all")), "card/step", runs("card/step, for test/card/step.test.ts")],
  ["a new test file that git doesn't follow yet", (c) => write(c, "test/tests/new.test.ts"), "tests/new", runs("tests/new, for test/tests/new.test.ts")],
  ["a source file and a test file", (c) => (write(c, "src/watch/watch-main.ts"), write(c, "test/card/step.test.ts")), "card/step watch", runs("card/step, for test/card/step.test.ts", "watch, for src/watch/watch-main.ts")],
  ["a file under herdr/", (c) => write(c, "herdr/mods/hive/cards.ts"), "herdr", runs("herdr, for herdr/mods/hive/cards.ts")],
  ["a test file in a folder whose area runs too", (c) => (write(c, "test/watch/watch-main.test.ts"), write(c, "src/watch/watch-main.ts")), "watch", runs("watch, for src/watch/watch-main.ts, test/watch/watch-main.test.ts")],
  ["a deleted test file", (c) => (git(c, "rm", "--quiet", "test/card/step.test.ts"), commit(c), write(c, "src/watch/watch-main.ts")), "watch", runs("watch, for src/watch/watch-main.ts")],
  ["a file that git ignores beside a source file", (c) => (write(c, ".git/info/exclude", "made/\n"), write(c, "made/out.txt"), write(c, "src/watch/watch-main.ts")), "watch", runs("watch, for src/watch/watch-main.ts")],
  ["package.json beside placed files", (c) => (write(c, "src/watch/watch-main.ts"), write(c, "test/card/step.test.ts"), write(c, "package.json")), "", all("package.json can't be placed by its path.")],
  ["a helper in test/", (c) => write(c, "test/fake.ts"), "", all("test/fake.ts can't be placed by its path.")],
  ["the justfile and a file at the root of src/", (c) => (write(c, "justfile", `${ECHOES}\n`), write(c, "src/code.ts")), "", all("justfile and src/code.ts can't be placed by their paths.")],
  ["a source file whose folder has no tests", (c) => write(c, "src/agent/guard.ts"), "", all("src/agent/guard.ts can't be placed by its path.")],
  ["a file under factories/", (c) => write(c, "factories/default/build.md"), "", all("factories/default/build.md can't be placed by its path.")],
  ["a test file whose area isn't a plain name", (c) => write(c, "test/card/a b.test.ts"), "", all("test/card/a b.test.ts can't be placed by its path.")],
  ["a file in the all: list", (c) => (write(c, "src/git/worktree.ts"), write(c, "src/watch/watch-main.ts")), "", all("test/changed.yaml says that src/git/worktree.ts needs them all.")],
  ["a file in a folder of the all: list", (c) => write(c, "src/kept/kept.ts"), "", all("test/changed.yaml says that src/kept/kept.ts needs them all.")],
  ["no change", () => {}, "", all("no file has changed against origin's default branch.")],
  ["no test/changed.yaml", (c) => (rmSync(path.join(c, "test/changed.yaml")), write(c, "src/watch/watch-main.ts")), "", all("this repo has no test/changed.yaml.")],
  ["no origin", (c) => (git(c, "remote", "remove", "origin"), write(c, "src/watch/watch-main.ts")), "", all("this repo has no origin to tell what changed against.")],
];

for (const [what, change, areas, says] of PICKED) {
  test(`hive test --changed says what it runs, and runs it, for ${what}`, (t) => {
    const checkout = based(t);
    change(checkout);
    const { status, stdout, stderr } = hiveTest(checkout, "--changed");
    assert.deepEqual([status, stdout, stderr], [0, `${areas}\n`, `${says}\n${RUNS_HERE}`]);
  });
}

test("hive test --changed runs all the tests, and says why, where just test takes no areas", (t) => {
  const checkout = based(t);
  write(checkout, "justfile", "test:\n    @echo all\n");
  const { status, stdout, stderr } = hiveTest(checkout, "--changed");
  assert.deepEqual([status, stdout, stderr], [0, "all\n", `${all("this repo's just test takes no areas.")}\n${RUNS_HERE}`]);
});

test("hive test --changed runs all of a routine's tests, and says why", (t) => {
  const checkout = based(t);
  const kept = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-kept-")));
  t.after(() => rmSync(kept, { recursive: true, force: true }));
  noteRoutine(checkout, { name: "flaky-tests", kept });
  write(checkout, "src/watch/watch-main.ts");
  const { status, stderr } = hiveTest(checkout, "--changed");
  assert.equal(status, 0, stderr);
  assert.ok(stderr.startsWith(`${all("the tests of a routine can't be run by area.")}\n`), stderr);
});

for (const args of [["--changed", "tests"], ["tests", "--changed"], ["--changed", "--changed"]]) {
  test(`hive test ${args.join(" ")} is refused before anything runs`, (t) => {
    const checkout = based(t);
    write(checkout, "src/watch/watch-main.ts");
    const { status, stdout, stderr } = hiveTest(checkout, ...args);
    assert.deepEqual([status, stdout, stderr], [2, "", "hive test --changed picks the areas itself, so it takes nothing else. Run hive test --changed, or hive test with the names of areas.\n"]);
  });
}
