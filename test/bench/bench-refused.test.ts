// What hive bench refuses before it starts any trial.
// Starts hive: bench
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { git } from "../../src/git/git.ts";
import { nested } from "../factory/nested-shared.ts";
import { commands, copyOfFactory, fakeClaude, swap } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import { BENCHES, SUITE, benchRepo, done, inBenches, linesIn, oneTask, writeSuite } from "./suite-shared.ts";

type Repo = ReturnType<typeof benchRepo>;

const HASH = "0a1b".repeat(10);
const ONLY = "hive bench runs only a suite with scopeMode: task and no configurations yet\n";
const NO_STOP = "the suite has no x-hive.stop-before, and a trial has to stop before the step that opens the pull request\n";

const UNMERGED = /^The task one starts from [0-9a-f]{40}, which isn't on origin's default branch, main\. A trial takes the repo's settings and commands from that commit, so it has to be merged\.\n$/;
const SHALLOW = /^hive can't tell whether the commit that the task one starts from, [0-9a-f]{40}, is on origin's default branch, main, since this repo is a shallow clone\. To bring in the rest of its history:\n {2}git fetch --unshallow origin\n$/;
const UNTOLD = /^git can't tell whether the commit that the task one starts from, [0-9a-f]{40}, is on origin's default branch, main: fatal: bad object\n$/;

/** Makes a commit on top of main in the repo in `folder`, on no branch, and gives back its hash. */
const unmerged = (folder: string) => git(folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit-tree", "main^{tree}", "-p", "main", "-m", "Not merged");

/** Another factory, with steps triage, ship with build and check inside it, and release. Its folder has a line break in its name, which hive prints as a sign. */
const other = (t: TestContext) => nested(path.join(copyOfFactory(t), "ot\nher"));
const shown = (text: string) => text.replaceAll("\n", "␊");

/** Each row is what hive bench refuses, how the test makes it, with what hive bench is given then, and all that it says. */
const REFUSED: [what: string, make: (repo: Repo, t: TestContext) => string[], says: (repo: Repo, args: string[]) => string | RegExp][] = [
  ["a folder that is in no benchmarks/", ({ checkout }) => [checkout], ({ checkout }) => `${checkout} is no suite. hive bench takes the folder of a suite in the benchmarks/ of a factory.\n`],
  ["a folder in benchmarks/ that isn't there", ({ suite }) => [`${suite}\nout`], ({ suite }) => `${suite}␊out is no suite. hive bench takes the folder of a suite in the benchmarks/ of a factory.\n`],
  ["a suite in a folder that is no factory", ({ checkout }) => [path.join(path.dirname(checkout), "benchmarks/try-it")], ({ checkout }) => new RegExp(`^${path.dirname(checkout)} can't be used:\n- `)],
  ["a suite that fails hive's checks", (repo) => (writeSuite(repo.suite, { one: { commit: "short" } }), [repo.suite]), ({ factory }) => new RegExp(`^${factory} can't be used:\n- benchmarks/try-it/tasks/one\\.yaml startingRepoRefs`)],
  ["a suite with worker", (repo) => [oneTask(repo, SUITE.replace("scopeMode: task", "worker: reviewer"))], () => ONLY],
  ["a suite with stage", (repo) => [oneTask(repo, SUITE.replace("scopeMode: task", "stage: build"))], () => ONLY],
  ["a suite with configurations", (repo) => [oneTask(repo, `${SUITE}configurations: [{ name: as-is }]\n`)], () => ONLY],
  ["a suite with no stop-before", (repo) => [oneTask(repo, "name: Try\nscopeMode: task\n")], () => NO_STOP],
  ["a suite with an empty stop-before", (repo) => [oneTask(repo, SUITE.replace("[pr]", "[]"))], () => NO_STOP],
  ["a suite with no tasks", ({ suite }) => (writeSuite(`${suite}\nout`, {}), [`${suite}\nout`]), () => "The suite try-it␊out has no tasks.\n"],
  [
    "a --task that the suite doesn't have",
    ({ suite, commitToOrigin }) => {
      const commit = commitToOrigin();
      writeSuite(`${suite}\nout`, { one: { commit }, two: { commit }, three: { commit } });
      return [`${suite}\nout`, "--task", "two", "--task", "fo\nur"];
    },
    () => "The suite try-it␊out has no task fo␊ur. It has one, two and three.\n",
  ],
  ["a task of another repo", ({ suite }) => (writeSuite(suite, { one: { commit: HASH, repo: "acme/web" } }), [suite]), () => "The task one is of acme/web, and this repo's origin leads to acme/shop.\n"],
  ["a repo whose origin isn't on GitHub", (repo) => (git(repo.checkout, "config", "--unset", "remote.origin.pushurl"), [oneTask(repo)]), () => "The task one is of acme/shop, and this repo's origin isn't on github.com.\n"],
  ["a repo with no origin", (repo) => (git(repo.checkout, "remote", "remove", "origin"), [oneTask(repo)]), () => "The task one is of acme/shop, and this repo has no remote called origin.\n"],
  // The factory has ship only as a step with others inside it, which is enough to stop before, so that the commit is looked for.
  ["a task whose commit origin doesn't have either", ({ suite, factory }) => (nested(factory), writeSuite(suite, { one: { commit: HASH } }, SUITE.replace("[pr]", "[ship]")), [suite]), () => new RegExp(`^The task one starts from ${HASH}, which this repo doesn't have, also not after a fetch: GitHub couldn't be asked for it: .*not our ref ${HASH}`)],
  ["a task whose commit is in the checkout and hasn't been merged", ({ suite, checkout }) => (writeSuite(suite, { one: { commit: unmerged(checkout) } }), [suite]), () => UNMERGED],
  [
    "a task whose commit is on another branch of origin",
    ({ suite, origin }) => {
      const commit = unmerged(origin);
      git(origin, "update-ref", "refs/heads/card/a-card", commit);
      writeSuite(suite, { one: { commit } });
      return [suite];
    },
    () => UNMERGED,
  ],
  [
    "a task whose commit was merged before the history of a shallow clone begins",
    ({ suite, checkout, commitToOrigin }) => {
      const [merged, newest] = [commitToOrigin(), commitToOrigin()];
      git(checkout, "fetch", "--quiet", "origin");
      writeFileSync(path.join(checkout, ".git/shallow"), `${newest}\n`); // As git clone --depth=1 has it.
      writeSuite(suite, { one: { commit: merged } });
      return [suite];
    },
    () => SHALLOW,
  ],
  [
    "a task whose commit git can't place, as when an object of the repo is damaged",
    (repo, t) => {
      commands(t, { git: `case "$*" in *--is-ancestor*) echo "fatal: bad object" >&2; exit 128 ;; esac\nPATH="${process.env.PATH}" exec git "$@"` });
      return [oneTask(repo)];
    },
    () => UNTOLD,
  ],
  [
    "a repo whose origin has gone",
    (repo) => {
      const suite = oneTask(repo);
      rmSync(repo.origin, { recursive: true });
      return [suite];
    },
    () => /^GitHub couldn't be asked for the repo's default branch: /,
  ],
  ["a repo in no space", (repo) => (rmSync(path.join(repo.factory, "../../repos", path.basename(path.dirname(repo.checkout)))), [oneTask(repo)]), () => /is in no space, so hive can't tell which factory its cards go through/],
  ["a candidate that is no factory", (repo) => [oneTask(repo), "--candidate", repo.checkout], ({ checkout }) => new RegExp(`^${checkout} can't be used:\n- `)],
  [
    "a candidate for another repo",
    (repo, t) => {
      const candidate = other(t);
      swap(candidate, "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: web }]");
      return [oneTask(repo), "--candidate", candidate];
    },
    (_, args) => `${shown(args.at(-1)!)} is for acme/web, not for acme/shop\n`,
  ],
  ["a candidate with none of the steps in stop-before", (repo, t) => [oneTask(repo, SUITE.replace("[pr]", "[pr, qa]")), "--candidate", other(t)], (_, args) => `${shown(args.at(-1)!)} has none of the steps that the suite's x-hive.stop-before names, pr and qa, and a trial has to stop before the step that opens the pull request.\n`],
  ["a suite of another factory whose stop-before names no step of the space's", (repo, t) => [oneTask(repo, SUITE.replace("[pr]", "[ship]"), path.join(other(t), "benchmarks/try-it"))], ({ factory }) => `${factory} has none of the steps that the suite's x-hive.stop-before names, ship, and a trial has to stop before the step that opens the pull request.\n`],
];
for (const [what, make, says] of REFUSED) {
  test(`hive bench refuses ${what}, and starts no trial`, (t) => {
    rmSync(BENCHES, { recursive: true, force: true });
    const repo = benchRepo(t);
    const claude = fakeClaude(t, [done(1)]);
    const args = make(repo, t);
    const { status, stdout, stderr } = hive(repo.checkout, "bench", ...args);
    const expected = says(repo, args);
    if (typeof expected === "string") assert.equal(stderr, expected);
    else assert.match(stderr, expected);
    assert.equal(stdout, "");
    assert.equal(status, 1);
    assert.equal(claude.calls().length, 0);
    assert.deepEqual(readdirSync(path.join(repo.checkout, ".git")).filter((name) => name.startsWith("hive-bench")), []);
    assert.equal(inBenches(), null);
  });
}

/** Each row is what is in the way of what hive bench makes before its first trial, how the test puts it there, and what hive says. */
const IN_THE_WAY: [what: string, put: (git: string) => void, says: (git: string) => string][] = [
  ["a file at ~/hive-bench", () => writeFileSync(BENCHES, ""), () => `hive couldn't make the folder ${BENCHES}/`],
  ["a file at hive-bench in git's folder", (git) => writeFileSync(path.join(git, "hive-bench"), ""), (git) => `hive couldn't make the folder ${git}/hive-bench/`],
  ["a folder at hive-bench.jsonl in git's folder", (git) => mkdirSync(path.join(git, "hive-bench.jsonl")), (git) => `hive couldn't add this line to ${git}/hive-bench.jsonl: EISDIR`],
];
for (const [what, put, says] of IN_THE_WAY) {
  test(`hive bench starts no trial with ${what}, and leaves nothing that it made`, (t) => {
    rmSync(BENCHES, { recursive: true, force: true });
    t.after(() => rmSync(BENCHES, { recursive: true, force: true }));
    const repo = benchRepo(t);
    const claude = fakeClaude(t, [done(1)]);
    const suite = oneTask(repo, SUITE, path.join(path.dirname(repo.suite), "my\nsuite"));
    const folder = path.join(repo.checkout, ".git");
    put(folder);
    const { status, stderr } = hive(repo.checkout, "bench", suite);
    assert.ok(stderr.startsWith(says(folder)), stderr);
    assert.ok(!stderr.includes("my\nsuite"), stderr);
    assert.equal(status, 1);
    assert.equal(claude.calls().length, 0);
    for (const made of [BENCHES, path.join(folder, "hive-bench")]) assert.deepEqual(statSync(made, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(made) : [], [], made);
  });
}

/** Each row is a command line that hive bench can't take. */
const WRONG: string[][] = [[], ["a", "b"], ["a", "--runs", "0"], ["a", "--runs", "1.5"], ["a", "--runs"], ["a", "--runs", "2", "--runs", "3"], ["a", "--at-once", "two"], ["a", "--candidate", "--runs", "2"], ["a", "--candidate", "b", "--candidate", "c"], ["a", "--task"], ["a", "--fast"], ["--runs", "2"], ["show", "a", "b"], ["show", "--jsn"], ["show", "--json", "--json"]];
test("hive bench prints the usage for a command line that it can't take, and exits with 2", (t) => {
  const { checkout } = benchRepo(t);
  for (const args of WRONG) {
    const { status, stdout, stderr } = hive(checkout, "bench", ...args);
    assert.deepEqual([status, stdout, stderr.split("\n")[0]], [2, "", "Usage:"], args.join(" "));
  }
});
