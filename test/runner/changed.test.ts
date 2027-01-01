// Starts hive: test
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { git } from "../../src/git/git.ts";
import { noteRoutine } from "../../src/routine/routine-note.ts";
import { CARRY_ON } from "../../src/card/detach.ts";
import { importersIn, pickedFor, readChanged } from "../../src/runner/changed.ts";
import type { Listed } from "../../src/runner/changed.ts";
import { inArea, readTimes } from "../../src/runner/times.ts";
import { RUNS_HERE, hiveTest } from "../dispatching.ts";
import { clonedRepo, commands, setEnv } from "../fake-claude.ts";

/** A test recipe that takes areas, and says which it was given. */
const ECHOES = "test *areas:\n    @echo {{areas}}\n";

/** What the checkout has, and origin's default branch too, before each row changes it. */
const BASE: Record<string, string> = {
  justfile: ECHOES,
  "test/changed.yaml": [
    "all:\n  - src/git/worktree.ts\n  - src/kept/\n",
    "commands:\n  run: [src/card/r.ts]\n  install worker: [src/watch/w.ts]\n  install notifier: [src/watch/n.ts]\n",
    "starts-cli:\n  - test/fake-cli.ts\n",
  ].join(""),
  "src/cli.ts": "one\n",
  "src/card/r.ts": 'import { q } from "./q.ts";\n',
  "src/card/q.ts": "export const q = 1;\n",
  "src/watch/w.ts": "export const w = 1;\n",
  "src/watch/n.ts": "export const n = 1;\n",
  "test/fake-cli.ts": "export const CLI = 1;\n",
  "test/cli/runs.test.ts": '// Starts hive: run\nimport { CLI } from "../fake-cli.ts";\n',
  "test/cli/installs.test.ts": '// Starts hive install worker and install notifier.\n\n// Starts hive: install\nimport { CLI } from "../fake-cli.ts";\n',
  "test/cli/none.test.ts": '// Starts hive: none\nimport { CLI } from "../fake-cli.ts";\n',
  "test/cli/bare.test.ts": 'import { CLI } from "../fake-cli.ts";\n// Starts hive: run\n',
  "test/cli/odd.test.ts": "// Starts hive: frob, run\n",
  "test/card/step.test.ts": 'const { b } = await import("../helper.ts");\n',
  "test/watch/watch-main.test.ts": "one\n",
  "test/git/worktree.test.ts": "one\n",
  "test/kept/kept.test.ts": 'import {\n  code,\n} from "../../src/code.ts";\n',
  "test/fake.ts": "one\n",
  "test/helper.ts": 'import "../src/watch/b.ts";\n',
  "src/watch/watch-main.ts": "one\n",
  "src/watch/b.ts": 'export { a } from "../git/a.ts";\n',
  "src/git/a.ts": "export const a = 1;\n",
  "src/git/worktree.ts": "one\n",
  "src/code.ts": 'import { a } from "./git/a.ts";\n',
  "herdr/x.js": 'import type { A } from "../src/git/a.ts";\n',
  "docs/a.md": "one\n",
  "docs/b.md": "one\n",
  "test/docs.test.ts": "one\n",
  "test/shards.test.ts": "one\n",
  "test/card/reads.test.ts": 'const doc = "docs/a.md";\n',
  "README.md": "one\n",
  "test/card/names.test.ts": 'const readme = "README.md";\n',
  "CLAUDE.md": "one\n",
  "test/card/guides.test.ts": 'const guide = "CLAUDE.md";\n',
  "test/card/lists.test.ts": 'const list = path.join("test", "changed.yaml");\n',
  "factories/default/build.md": "one\n",
  "test/factory/factory.test.ts": "one\n",
  "test/card/by-path.test.ts": 'const folder = "factories/default";\n',
  "test/card/by-name.test.ts": "const through = \"hive's factory default\";\n",
  "src/watch/hook.ts": 'import { h } from "./hooked.ts";\n',
  "src/watch/hooked.ts": "export const h = 1;\n",
  "test/card/starts.test.ts": "// Starts hive: none\n// Starts file: src/watch/n.ts, src/watch/hook.ts\n",
  "test/card/starts-late.test.ts": 'import "node:fs";\n// Starts file: src/watch/hook.ts\n',
  "package.json": "{}\n",
};

/** What a change to a file of factories/default runs beside the area factory: the test files that name it by its folder, and as hive calls it. */
const NAME_DEFAULT = [
  "card/by-name, for test/card/by-name.test.ts, which names factories/default",
  "card/by-path, for test/card/by-path.test.ts, which names factories/default",
];

/** What a change to src/git/a.ts runs, through each form of import: export … from, import "…", import("…"), import … from and import type … from. */
const REACH_A = [
  "card/step, for test/card/step.test.ts, whose imports reach src/git/a.ts",
  "git, for src/git/a.ts",
  "herdr, for herdr/x.js, whose imports reach src/git/a.ts",
  "kept/kept, for test/kept/kept.test.ts, whose imports reach src/git/a.ts",
  "watch, for src/watch/b.ts, whose imports reach src/git/a.ts",
];

const SETTINGS = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];

function write(checkout: string, file: string, text = "two\n"): void {
  mkdirSync(path.dirname(path.join(checkout, file)), { recursive: true });
  writeFileSync(path.join(checkout, file), text);
}

function commit(checkout: string): void {
  git(checkout, "add", "--all");
  git(checkout, ...SETTINGS, "commit", "--quiet", "--message=A change");
}

/** Changes only test/changed.yaml, by an empty line at its end, so that it says what it did. */
const listChanged = (checkout: string) => write(checkout, "test/changed.yaml", `${BASE["test/changed.yaml"]}\n`);

/** Has origin's default branch hold BASE, as the checkout does. */
function based(t: TestContext): string {
  const { checkout } = clonedRepo(t);
  for (const [file, text] of Object.entries(BASE)) write(checkout, file, text);
  commit(checkout);
  git(checkout, "push", "--quiet", "origin", "HEAD:main");
  return checkout;
}

/** Why test/cli/bare.test.ts, whose one header comes after an import, and test/cli/odd.test.ts count as starting every command. */
const NO_HEADER = "it starts hive through test/fake-cli.ts and names no commands";
const FROB = "it names hive frob, which test/changed.yaml doesn't map";

const all = (why: string) =>`hive test --changed runs all the tests, since ${why}`;
const runs = (...lines: string[]) => ["hive test --changed runs these areas:", ...lines.map((line) => `  ${line}`)].join("\n");

/** Each row is what changes in the checkout, the areas that the justfile is then given, and what hive says first on stderr. */
const PICKED: [what: string, change: (checkout: string) => void, areas: string, says: string][] = [
  ["a committed change to a source file", (c) => (write(c, "src/watch/watch-main.ts"), commit(c)), "watch", runs("watch, for src/watch/watch-main.ts")],
  ["a change to a test file that isn't committed", (c) => write(c, "test/card/step.test.ts"), "card/step", runs("card/step, for test/card/step.test.ts")],
  ["a change to a test file that is only staged", (c) => (write(c, "test/card/step.test.ts"), git(c, "add", "--all")), "card/step", runs("card/step, for test/card/step.test.ts")],
  ["a new test file that git doesn't follow yet", (c) => write(c, "test/runner/new.test.ts"), "runner/new", runs("runner/new, for test/runner/new.test.ts")],
  ["a source file and a test file", (c) => (write(c, "src/watch/watch-main.ts"), write(c, "test/card/step.test.ts")), "card/step watch", runs("card/step, for test/card/step.test.ts", "watch, for src/watch/watch-main.ts")],
  ["a file under herdr/", (c) => write(c, "herdr/mods/hive/cards.ts"), "herdr", runs("herdr, for herdr/mods/hive/cards.ts")],
  ["a test file in a folder whose area runs too", (c) => (write(c, "test/watch/watch-main.test.ts"), write(c, "src/watch/watch-main.ts")), "watch", runs("watch, for src/watch/watch-main.ts, test/watch/watch-main.test.ts")],
  ["a deleted test file", (c) => (git(c, "rm", "--quiet", "test/card/step.test.ts"), commit(c), write(c, "src/watch/watch-main.ts")), "watch", runs("watch, for src/watch/watch-main.ts")],
  ["a file that git ignores beside a source file", (c) => (write(c, ".git/info/exclude", "made/\n"), write(c, "made/out.txt"), write(c, "src/watch/watch-main.ts")), "watch", runs("watch, for src/watch/watch-main.ts")],
  ["package.json beside placed files", (c) => (write(c, "src/watch/watch-main.ts"), write(c, "test/card/step.test.ts"), write(c, "package.json")), "", all("package.json can't be placed by its path.")],
  ["a source file that others import, directly or through other files", (c) => write(c, "src/git/a.ts", "export const a = 2;\n"), "card/step git herdr kept/kept watch", runs(...REACH_A)],
  ["a source file in an import cycle", (c) => write(c, "src/git/a.ts", 'import { b } from "../watch/b.ts";\n'), "card/step git herdr kept/kept watch", runs(...REACH_A)],
  ["a source file and a file that imports it", (c) => (write(c, "src/git/a.ts"), write(c, "src/watch/b.ts", 'export { a } from "../git/a.ts";\n// Two\n')), "card/step git herdr kept/kept watch", runs("card/step, for test/card/step.test.ts, whose imports reach src/git/a.ts and src/watch/b.ts", ...REACH_A.slice(1, -1), "watch, for src/watch/b.ts")],
  ["a source file that the modules of a command named in a header reach through imports", (c) => write(c, "src/card/q.ts"), "card cli/bare cli/odd cli/runs", runs(
    "card, for src/card/q.ts, src/card/r.ts, whose imports reach src/card/q.ts",
    `cli/bare, for test/cli/bare.test.ts, which counts as starting hive run, whose modules reach src/card/q.ts, since ${NO_HEADER}`,
    `cli/odd, for test/cli/odd.test.ts, which counts as starting hive run, whose modules reach src/card/q.ts, since ${FROB}`,
    "cli/runs, for test/cli/runs.test.ts, which starts hive run, whose modules reach src/card/q.ts",
  )],
  ["a source file that is the module of a two-word command, named by its first word", (c) => write(c, "src/watch/w.ts"), "cli/bare cli/installs cli/odd watch", runs(
    `cli/bare, for test/cli/bare.test.ts, which counts as starting hive install worker, whose modules reach src/watch/w.ts, since ${NO_HEADER}`,
    "cli/installs, for test/cli/installs.test.ts, which starts hive install worker, whose modules reach src/watch/w.ts",
    `cli/odd, for test/cli/odd.test.ts, which counts as starting hive install worker, whose modules reach src/watch/w.ts, since ${FROB}`,
    "watch, for src/watch/w.ts",
  )],
  ["a source file that a test file says it starts", (c) => write(c, "src/watch/hook.ts"), "card/starts watch", runs("card/starts, for test/card/starts.test.ts, which starts src/watch/hook.ts", "watch, for src/watch/hook.ts")],
  ["a source file that one which a test file says it starts imports", (c) => write(c, "src/watch/hooked.ts"), "card/starts watch", runs(
    "card/starts, for test/card/starts.test.ts, which starts src/watch/hook.ts, whose imports reach src/watch/hooked.ts",
    "watch, for src/watch/hooked.ts, src/watch/hook.ts, whose imports reach src/watch/hooked.ts",
  )],
  ["a source file that a test file says it starts, and one that it imports", (c) => (write(c, "src/watch/hook.ts", `${BASE["src/watch/hook.ts"]}// Two\n`), write(c, "src/watch/hooked.ts")), "card/starts watch", runs(
    "card/starts, for test/card/starts.test.ts, which starts src/watch/hook.ts",
    "watch, for src/watch/hook.ts, src/watch/hooked.ts",
  )],
  ["src/cli.ts", (c) => write(c, "src/cli.ts"), "cli/bare cli/installs cli/odd cli/runs", runs(
    `cli/bare, for test/cli/bare.test.ts, which counts as starting every command of src/cli.ts, since ${NO_HEADER}`,
    "cli/installs, for test/cli/installs.test.ts, which starts hive install through src/cli.ts",
    `cli/odd, for test/cli/odd.test.ts, which counts as starting every command of src/cli.ts, since ${FROB}`,
    "cli/runs, for test/cli/runs.test.ts, which starts hive run through src/cli.ts",
  )],
  ["src/cli.ts beside package.json", (c) => (write(c, "src/cli.ts"), write(c, "package.json")), "", all("package.json can't be placed by its path.")],
  ["a helper in test/ that no file imports", (c) => write(c, "test/fake.ts"), "", all("no changed file is in a test area.")],
  ["a new .js helper in test/ that no file imports, beside a source file", (c) => (write(c, "test/made.js"), write(c, "src/watch/watch-main.ts")), "watch", runs("watch, for src/watch/watch-main.ts")],
  ["a file of the test factory", (c) => write(c, "test/fixture/factory/factory.yaml"), "", all("test/fixture/factory/factory.yaml can't be placed by its path.")],
  ["a helper in test/ that imports, and is imported", (c) => write(c, "test/helper.ts", 'import "../src/watch/b.ts";\n// Two\n'), "card/step", runs("card/step, for test/card/step.test.ts, whose imports reach test/helper.ts")],
  ["a deleted helper in test/ that a test file still imports, beside a source file", (c) => (rmSync(path.join(c, "test/helper.ts")), write(c, "src/watch/watch-main.ts")), "watch", runs("watch, for src/watch/watch-main.ts")],
  ["a .test.js file", (c) => write(c, "test/card/step.test.js"), "", all("test/card/step.test.js can't be placed by its path.")],
  ["the justfile and a file at the root of src/", (c) => (write(c, "justfile", `${ECHOES}\n`), write(c, "src/code.ts")), "", all("justfile and src/code.ts can't be placed by their paths.")],
  ["a source file whose folder has no tests", (c) => write(c, "src/agent/guard.ts"), "", all("src/agent/guard.ts can't be placed by its path.")],
  ["a doc that a test file names by its path", (c) => write(c, "docs/a.md"), "card/reads docs", runs("card/reads, for test/card/reads.test.ts, which names docs/a.md", "docs, for docs/a.md")],
  ["a doc that no test file names", (c) => write(c, "docs/b.md"), "docs", runs("docs, for docs/b.md")],
  ["a doc in a repo with no test/docs.test.ts", (c) => (git(c, "rm", "--quiet", "test/docs.test.ts"), commit(c), write(c, "docs/b.md")), "", all("docs/b.md can't be placed by its path.")],
  ["README.md, which a test file names", (c) => write(c, "README.md"), "card/names docs", runs("card/names, for test/card/names.test.ts, which names README.md", "docs, for README.md")],
  ["a deleted README.md", (c) => rmSync(path.join(c, "README.md")), "docs", runs("docs, for README.md")],
  ["README.md in a repo with no test/docs.test.ts", (c) => (git(c, "rm", "--quiet", "test/docs.test.ts"), commit(c), write(c, "README.md")), "", all("README.md can't be placed by its path.")],
  ["CLAUDE.md, which a test file names", (c) => write(c, "CLAUDE.md"), "card/guides docs", runs("card/guides, for test/card/guides.test.ts, which names CLAUDE.md", "docs, for CLAUDE.md")],
  ["a deleted CLAUDE.md", (c) => rmSync(path.join(c, "CLAUDE.md")), "docs", runs("docs, for CLAUDE.md")],
  ["the list of the tests' times", (c) => write(c, "test/times.txt"), "shards", runs("shards, for test/times.txt")],
  ["the list of the tests' times beside a new test file", (c) => (write(c, "test/times.txt"), write(c, "test/runner/new.test.ts")), "runner/new shards", runs("runner/new, for test/runner/new.test.ts", "shards, for test/times.txt")],
  ["the list of the tests' times in a repo with no test/shards.test.ts", (c) => (git(c, "rm", "--quiet", "test/shards.test.ts"), commit(c), write(c, "test/times.txt")), "", all("test/times.txt can't be placed by its path.")],
  ["test/changed.yaml, which a test file names without its folder", listChanged, "card/lists", runs("card/lists, for test/card/lists.test.ts, which names test/changed.yaml")],
  ["test/changed.yaml when no test file names it", (c) => (git(c, "rm", "--quiet", "test/card/lists.test.ts"), commit(c), listChanged(c)), "", all("no changed file is in a test area.")],
  ["test/changed.yaml when no test file names it, beside a source file", (c) => (git(c, "rm", "--quiet", "test/card/lists.test.ts"), commit(c), listChanged(c), write(c, "src/watch/watch-main.ts")), "watch", runs("watch, for src/watch/watch-main.ts")],
  ["a file of a factory under factories/, which test files name", (c) => write(c, "factories/default/build.md"), "card/by-name card/by-path factory", runs(...NAME_DEFAULT, "factory, for factories/default/build.md")],
  ["a deleted file of a factory", (c) => rmSync(path.join(c, "factories/default/build.md")), "card/by-name card/by-path factory", runs(...NAME_DEFAULT, "factory, for factories/default/build.md")],
  ["two files of a factory", (c) => (write(c, "factories/default/build.md"), write(c, "factories/default/factory.yaml")), "card/by-name card/by-path factory", runs(...NAME_DEFAULT, "factory, for factories/default/build.md, factories/default/factory.yaml")],
  ["a file of a factory in a repo with no test/factory/", (c) => (git(c, "rm", "--quiet", "test/factory/factory.test.ts"), commit(c), write(c, "factories/default/build.md")), "", all("factories/default/build.md can't be placed by its path.")],
  ["a test file whose area isn't a plain name", (c) => write(c, "test/card/a b.test.ts"), "", all("test/card/a b.test.ts can't be placed by its path.")],
  ["a file in the all: list", (c) => (write(c, "src/git/worktree.ts"), write(c, "src/watch/watch-main.ts")), "", all("test/changed.yaml says that src/git/worktree.ts needs them all.")],
  ["a file in a folder of the all: list", (c) => write(c, "src/kept/kept.ts"), "", all("test/changed.yaml says that src/kept/kept.ts needs them all.")],
  ...["always: docs", "always: [1]", 'always: ["a b"]'].map((always): (typeof PICKED)[number] => [`a list with ${always}`, (c) => write(c, "test/changed.yaml", `${BASE["test/changed.yaml"]}${always}\n`), "", all("the always: of test/changed.yaml isn't a list of areas.")]),
  ["no change", () => {},"", all("no file has changed against origin's default branch.")],
  ["no test/changed.yaml", (c) => (rmSync(path.join(c, "test/changed.yaml")), write(c, "src/watch/watch-main.ts")), "", all("this repo has no test/changed.yaml.")],
  ["no origin", (c) => (git(c, "remote", "remove", "origin"), write(c, "src/watch/watch-main.ts")), "", all("this repo has no origin to tell what changed against.")],
  ["a just test that takes no areas", (c) => write(c, "justfile", "test:\n    @echo all\n"), "all", all("this repo's just test takes no areas.")],
];

for (const [what, change, areas, says] of PICKED) {
  test(`hive test --changed says what it runs, and runs it, for ${what}`, (t) => {
    const checkout = based(t);
    change(checkout);
    const { status, stdout, stderr } = hiveTest(checkout, "--changed");
    assert.deepEqual([status, stdout, stderr], [0, `${areas}\n`, `${says}\n${RUNS_HERE}`]);
  });
}

/** What a change to src/cli.ts alone runs and says, in the row of PICKED for it. */
const [, , CLI_AREAS, CLI_SAYS] = PICKED.find(([what]) => what === "src/cli.ts")!;

/**
 * Each row is a file under src/cli/, where test/changed.yaml names src/cli/r.ts for run, and what a change to it alone
 * picks. A file that a command names runs the tests that start that command, and any other runs those that start any,
 * as src/cli.ts does. Neither is the area cli, though the checkout has a test/cli/ folder.
 */
const CLI_FILES: [file: string, areas: string, says: string][] = [
  ["src/cli/r.ts", "cli/bare cli/odd cli/runs", runs(
    `cli/bare, for test/cli/bare.test.ts, which counts as starting hive run, whose modules reach src/cli/r.ts, since ${NO_HEADER}`,
    `cli/odd, for test/cli/odd.test.ts, which counts as starting hive run, whose modules reach src/cli/r.ts, since ${FROB}`,
    "cli/runs, for test/cli/runs.test.ts, which starts hive run, whose modules reach src/cli/r.ts",
  )],
  ["src/cli/out.ts", CLI_AREAS, CLI_SAYS],
];

for (const [file, areas, says] of CLI_FILES) {
  test(`hive test --changed runs the tests that start the commands of ${file}, and no area of its own`, (t) => {
    const checkout = based(t);
    write(checkout, file);
    const listed = readChanged(checkout) as Listed;
    const own: Listed = { ...listed, commands: { ...listed.commands, run: ["src/cli/r.ts", "src/card/r.ts"] } };
    assert.deepEqual(pickedFor(checkout, [{ file, deleted: false }], own), { areas: areas.split(" "), says });
  });
}

/** What hive says before the areas of a pick that was `percent`% of the suite, and so was narrowed. */
const wasWide = (percent: number) => `hive test --changed picked ${percent}% of the tests by test/times.txt, so it runs only the changed files' own areas. The pull request's checks run the rest.`;
const ALWAYS = "which test/changed.yaml always runs";

/** The made-up list with areas that always run beside a narrowed pick, and one of times where the pick for src/git/a.ts is 51% of the suite. */
const WITH_ALWAYS = `${BASE["test/changed.yaml"]}always: [docs, shards]\n`;
const timesOf = (reads: number, picked: number) => `${reads} test/card/reads.test.ts\n${picked} test/watch/watch-main.test.ts\n`;
const AT_51 = timesOf(49, 51);
const NARROW_A = ["docs, " + ALWAYS, "git, for src/git/a.ts", "shards, " + ALWAYS];

/** What hive says when src/git/worktree.ts, which the made-up all: list has, isn't narrowed to its own area. */
const NEEDS_ALL = all("test/changed.yaml says that src/git/worktree.ts needs them all.");

/** Each row is the files that change in the made-up repo, where one that isn't there is deleted, its test/times.txt, or null for none, what hive says, and what else is changed in the checkout first. */
const WIDE: [what: string, files: string[], times: string | null, says: string, change?: (checkout: string) => void][] = [
  ["as today for a pick of exactly 50%", ["src/git/a.ts"], timesOf(50, 50), runs(...REACH_A)],
  ["narrowed for a pick of 50.4%, which it rounds only to say it", ["src/git/a.ts"], timesOf(49.6, 50.4), `${wasWide(50)}\n${runs(...NARROW_A)}`],
  ["as today with no list of times", ["src/git/a.ts"], null, runs(...REACH_A)],
  ["as today with an empty list of times", ["src/git/a.ts"], "", runs(...REACH_A)],
  ["as today with a list of times that adds up to 0 seconds", ["src/git/a.ts"], timesOf(0, 0), runs(...REACH_A)],
  ["as today with a bad line in the list of times", ["src/git/a.ts"], `${AT_51}soon test/watch/z.test.ts\n`, runs(...REACH_A)],
  ["as today with a list of times that can't be read", ["src/git/a.ts"], null, runs(...REACH_A), (c) => mkdirSync(path.join(c, "test/times.txt"))],
  ["narrowed to the own areas alone with no always:", ["src/git/a.ts"], AT_51, `${wasWide(51)}\n${runs("git, for src/git/a.ts")}`, (c) => write(c, "test/changed.yaml", BASE["test/changed.yaml"])],
  ["narrowed for a doc beside a source file, with the doc as what brought docs", ["docs/b.md", "src/git/a.ts"], AT_51, `${wasWide(51)}\n${runs("docs, for docs/b.md", ...NARROW_A.slice(1))}`],
  ["as today for a doc beside a helper, since docs always runs", ["docs/b.md", "test/helper.ts"], "40 test/card/reads.test.ts\n60 test/card/step.test.ts\n", runs("card/step, for test/card/step.test.ts, whose imports reach test/helper.ts", "docs, for docs/b.md")],
  ["as today for src/cli.ts when there is no test/cli.test.ts", ["src/cli.ts"], "49 test/card/reads.test.ts\n51 test/cli/runs.test.ts\n", CLI_SAYS],
  ["narrowed to cli too for a deleted file under src/cli/ that a command names", ["src/cli/r.ts", "src/git/a.ts"], AT_51, `${wasWide(51)}\n${runs("cli, for src/cli/r.ts", ...NARROW_A)}`, (c) => {
    write(c, "test/cli.test.ts", "// Starts hive: none\n");
    write(c, "test/changed.yaml", WITH_ALWAYS.replace("run: [", "run: [src/cli/r.ts, "));
  }],
  ["narrowed at 100% for a file in the all: list that has an own area, beside a source file and a helper that has none", ["src/git/worktree.ts", "src/watch/watch-main.ts", "test/fake.ts"], AT_51, `${wasWide(100)}\n${runs(`docs, ${ALWAYS}`, "git, for src/git/worktree.ts", `shards, ${ALWAYS}`, "watch, for src/watch/watch-main.ts")}`],
  ["all the tests for a file in the all: list with a bad line in the list of times", ["src/git/worktree.ts"], `${AT_51}soon test/watch/z.test.ts\n`, NEEDS_ALL],
  ["all the tests for a file in the all: list whose own area always runs", ["src/git/worktree.ts"], AT_51, NEEDS_ALL, (c) => write(c, "test/changed.yaml", WITH_ALWAYS.replace("[docs, shards]", "[docs, git]"))],
];

for (const [what, files, times, says, change] of WIDE) {
  test(`what hive test --changed picks is ${what}`, (t) => {
    const checkout = based(t);
    write(checkout, "test/changed.yaml", WITH_ALWAYS);
    if (times !== null) write(checkout, "test/times.txt", times);
    change?.(checkout);
    const changes = files.map((file) => ({ file, deleted: !existsSync(path.join(checkout, file)) }));
    const areas = says.split("\n").filter((line) => line.startsWith("  ")).map((line) => line.trim().split(",")[0]);
    assert.deepEqual(pickedFor(checkout, changes, readChanged(checkout) as Listed), { areas, says });
  });
}

test("hive test --changed says that its pick is 51% of the suite, and runs only the own areas and those that always run", (t) => {
  const checkout = based(t);
  write(checkout, "test/changed.yaml", WITH_ALWAYS);
  write(checkout, "test/times.txt", AT_51);
  commit(checkout);
  git(checkout, "push", "--quiet", "origin", "HEAD:main");
  write(checkout, "src/git/a.ts", "export const a = 2;\n");
  const { status, stdout, stderr } = hiveTest(checkout, "--changed");
  assert.deepEqual([status, stdout, stderr], [0, "docs git shards\n", `${wasWide(51)}\n${runs(...NARROW_A)}\n${RUNS_HERE}`]);
});

/**
 * Each row is a file of hive's own, and the areas that a change to it must pick, among others, before a pick of more
 * than half of the suite is narrowed. Only for
 * src/card/events.ts and src/notify/run.ts are they the areas that CLAUDE.md once gave in a table,
 * which hive test --changed took the place of, so those two rows keep that check. The table also gave cli and
 * herdr/chats for src/notify/run.ts, though neither runs it: test/cli.test.ts starts no command of hive notifier, and
 * herdr/chats neither imports nor starts it.
 */
const HIVES_OWN: [file: string, areas: string[]][] = [
  ["src/card/events.ts", ["card", "cli", "herdr/ended", "herdr/herdr", "herdr/settings", "log", "routine", "runner/stands", "runner/tests", "runner/tests-panel", "space/space", "watch"]],
  ["src/notify/run.ts", ["notify", "install"]],
  ["src/agent/gh-commands.ts", ["agent", "bench", "card", "routine", "watch"]],
  ["src/bench/run.ts", ["bench", "cli"]],
  ["src/bench/show.ts", ["bench", "cli"]],
  ["README.md", ["docs", "repo/commands", "watch/watch-main"]],
  ["CLAUDE.md", ["card/score", "card/step-guard", "card/step-told", "docs", "herdr/mod-check", "herdr/space-tab", "repo/commands", "runner/changed", "space/space", "watch/watch-protected"]],
  ["test/fake-telegram.ts", ["card/trial", "herdr/settings", "install", "notify/notifier", "notify/notifier-acts", "notify/notifier-brief", "notify/notifier-chats", "notify/notifier-events", "notify/notifier-merges"]],
  ["test/notify/notifier-shared.ts", ["card/trial", "notify/notifier-acts", "notify/notifier-brief", "notify/notifier-chats", "notify/notifier-events", "notify/notifier-merges"]],
  ["test/changed.yaml", ["git/git-hardened", "repo/commands", "runner/changed"]],
  ["factories/default/imports/base.yaml", ["card/cli-watch", "cli", "docs", "factory", "fixture", "herdr/factory-tile", "herdr/space-tab", "routine/routine-source", "routine/routine-stop", "runner/changed", "space/repo-factory", "space/space", "space/space-commands", "watch/watch-protected"]],
  ["factories/docs/factory.yaml", ["cli", "docs", "factory", "fixture", "herdr/factory-tile", "space/repo-factory", "space/space"]],
];

/** Whether an area runs among those picked, by its own name or by a folder area that holds it, as herdr holds herdr/chats. */
const runsAmong = (picked: string[], area: string) => picked.some((one) => one === area || area.startsWith(`${one}/`));

const HIVE = path.join(import.meta.dirname, "../..");

/** What hive's own test/changed.yaml says. */
const hivesList = () => readChanged(HIVE) as Listed;

for (const [file, areas] of HIVES_OWN) {
  test(`hive test --changed picks the areas that a change to hive's own ${file} must run`, () => {
    const { areas: picked, says } = pickedFor(HIVE, [{ file, deleted: false }], hivesList(), { narrows: false });
    assert.deepEqual(areas.filter((area) => !runsAmong(picked, area)), [], says);
  });
}

/** Each row is a hook of hive's own that judges what an agent or a chat asks to run, and all the areas that a change to it runs. */
const HOOKS: [file: string, areas: string[]][] = [
  ["src/agent/guard.ts", ["agent", "card/step-guard", "notify/notifier-asks"]],
  ["src/agent/chat-guard.ts", ["agent", "notify/notifier-asks"]],
];

for (const [file, areas] of HOOKS) {
  test(`hive test --changed runs only the own area of hive's own ${file} and the tests that start it`, () => {
    const picked = pickedFor(HIVE, [{ file, deleted: false }], hivesList());
    assert.deepEqual(picked.areas, areas, picked.says);
  });
}

test("each file that a test file of hive's own says it starts is there, and a change to it runs that test", () => {
  const { files } = importersIn(HIVE);
  const starts = files.filter((file) => file.endsWith(".test.ts")).flatMap((file) => {
    const line = /^\/\/ Starts file:(.*)$/m.exec(readFileSync(path.join(HIVE, file), "utf8"));
    return line === null ? [] : line[1]!.split(",").map((started): [test: string, started: string] => [file, started.trim()]);
  });
  assert.ok(starts.length > 0);
  assert.deepEqual(starts.filter(([, started]) => !files.includes(started)), []);
  for (const [file, started] of starts) {
    const { says } = pickedFor(HIVE, [{ file: started, deleted: false }], hivesList(), { narrows: false });
    assert.ok(says.includes(`${file}, which starts ${started}`), says);
  }
});

/** The areas of tests whose cards go through a factory of their space's own, so their test files name none that hive ships. */
const NAMES_NONE = ["card/cli-chat", "routine/routine-start", "watch/watch-automerge", "watch/watch-factory", "watch/watch-fixes", "watch/watch-todo", "watch/watching-space"];

/** Each row is a file of a factory that hive ships, and the areas that a change to it must not pick, since their test files don't name that factory. It is the pick before it is narrowed, since narrowing one that is too wide would leave them out. */
const NOT_PICKED: [file: string, areas: string[]][] = [
  ["factories/docs/factory.yaml", [...NAMES_NONE, "card/cli-watch"]], // That one names only the other.
  ["factories/default/imports/base.yaml", NAMES_NONE],
];

for (const [file, areas] of NOT_PICKED) {
  test(`hive test --changed doesn't pick the tests that don't name the factory for hive's own ${file}`, () => {
    const { areas: picked, says } = pickedFor(HIVE, [{ file, deleted: false }], hivesList(), { narrows: false });
    assert.ok(picked.includes("factory"), says); // A run of all the tests has no areas.
    assert.deepEqual(areas.filter((area) => runsAmong(picked, area)), [], says);
  });
}

test("a change to a file right in hive's own factories/, in no factory's folder, runs all the tests", () => {
  const picked = pickedFor(HIVE, [{ file: "factories/made.md", deleted: false }], hivesList());
  assert.deepEqual(picked, { areas: [], says: all("factories/made.md can't be placed by its path.") });
});

/** How much of hive's own suite, in %, the areas that a change to `files` picks are before they are narrowed, by its test/times.txt. No areas are all the tests. */
function hivesShare(files: string[]): number {
  const { areas } = pickedFor(HIVE, files.map((file) => ({ file, deleted: false })), hivesList(), { narrows: false });
  if (areas.length === 0) return 100;
  const times = [...readTimes(path.join(HIVE, "test/times.txt"))];
  const sum = (some: typeof times) => some.reduce((sum, [, seconds]) => sum + seconds, 0);
  return (100 * sum(times.filter(([test]) => areas.some((area) => inArea(test, area))))) / sum(times);
}

/** What hive says of a change that runs git and the areas that always run. */
const gitFor = (file: string) => [`docs, ${ALWAYS}`, `git, for ${file}`, `imports, ${ALWAYS}`, `runner/changed, ${ALWAYS}`, `shards, ${ALWAYS}`];

/**
 * Each row is a file of hive's own whose pick is more than half of the suite, and exactly the areas that a change to it
 * runs, each with why. From src/card/log.ts on, they are files in the all: list of its test/changed.yaml that have an
 * own area, which count as 100%.
 */
const NARROWED: [file: string, lines: string[]][] = [
  ["src/cli/usage.ts", ["cli, for src/cli/usage.ts", `docs, ${ALWAYS}`, `imports, ${ALWAYS}`, `runner/changed, ${ALWAYS}`, `shards, ${ALWAYS}`]],
  ["src/agent/claude.ts", ["agent, for src/agent/claude.ts", `docs, ${ALWAYS}`, `imports, ${ALWAYS}`, `runner/changed, ${ALWAYS}`, `shards, ${ALWAYS}`]],
  ["src/runner/reach.ts", [`docs, ${ALWAYS}`, `imports, ${ALWAYS}`, "runner, for src/runner/reach.ts", `shards, ${ALWAYS}`]],
  ["src/card/log.ts", ["card, for src/card/log.ts", `docs, ${ALWAYS}`, `imports, ${ALWAYS}`, `runner/changed, ${ALWAYS}`, `shards, ${ALWAYS}`]],
  ["src/git/code.ts", gitFor("src/git/code.ts")],
  ["src/git/git.ts", gitFor("src/git/git.ts")],
  ["src/git/place.ts", gitFor("src/git/place.ts")],
  ["src/git/worktree.ts", gitFor("src/git/worktree.ts")],
  ["src/runner/times.ts", [`docs, ${ALWAYS}`, `imports, ${ALWAYS}`, "runner, for src/runner/times.ts", `shards, ${ALWAYS}`]],
];

for (const [file, lines] of NARROWED) {
  test(`hive test --changed runs only the own area of hive's own ${file} and those that always run, since it picks more than half of the suite`, () => {
    const share = hivesShare([file]);
    assert.ok(share > 50, `${share}%`);
    const picked = pickedFor(HIVE, [{ file, deleted: false }], hivesList());
    assert.deepEqual(picked, { areas: lines.map((line) => line.split(",")[0]), says: `${wasWide(Math.round(share))}\n${runs(...lines)}` });
  });
}

test("a change to hive's own test/fake-claude.ts, which has no area of its own, runs all that it picks, though that is more than half of the suite", () => {
  const change = [{ file: "test/fake-claude.ts", deleted: false }];
  const share = hivesShare(["test/fake-claude.ts"]);
  assert.ok(share > 50, `${share}%`);
  assert.deepEqual(pickedFor(HIVE, change, hivesList()), pickedFor(HIVE, change, hivesList(), { narrows: false }));
});

test("each area that hive's own test/changed.yaml always runs has a test", () => {
  const { always } = hivesList();
  assert.ok(always.length > 0);
  assert.deepEqual(always.filter((area) => !existsSync(path.join(HIVE, `test/${area}.test.ts`)) && !existsSync(path.join(HIVE, "test", area))), []);
});

test("a change to hive's own CLAUDE.md picks docs and card/step-told, which names it, but neither cli nor watch/watch-main, which don't", () => {
  const { areas: picked, says } = pickedFor(HIVE, [{ file: "CLAUDE.md", deleted: false }], hivesList());
  const lines = says.split("\n");
  assert.ok(lines.includes("  card/step-told, for test/card/step-told.test.ts, which names CLAUDE.md"), says);
  assert.ok(lines.some((line) => line.startsWith("  docs, for CLAUDE.md")), says);
  assert.ok(picked.length > 0, says); // None would be all the tests.
  assert.deepEqual(["cli", "watch/watch-main"].filter((area) => runsAmong(picked, area)), [], says);
});

/** Files at the root of hive's own repo, and one at the root of its src/, that neither a rule nor the all: list of its test/changed.yaml places. */
for (const file of ["REVIEW.md", "hive.yaml", "justfile", "package.json", "src/lock.ts"]) {
  test(`a change to only hive's own ${file} runs all the tests, since it can't be placed`, () => {
    const picked = pickedFor(HIVE, [{ file, deleted: false }], hivesList());
    assert.deepEqual(picked, { areas: [], says: all(`${file} can't be placed by its path.`) });
  });
}

/**
 * Each row is a file of hive's own that needs all the tests, since the all: list of its test/changed.yaml has it and it
 * has no own area: one in test/ that runs the tests, that each test file's process loads, or that is in the test factory.
 * The files of that list that have an own area are rows of NARROWED.
 */
const HIVES_ALL = [
  "test/count.ts",
  "test/ends.ts",
  "test/fixture/factory/factory.yaml",
  "test/report.ts",
  "test/run.sh",
  "test/run.ts",
  "test/shards.ts",
];

for (const file of HIVES_ALL) {
  test(`a change to hive's own ${file} runs all the tests, as its test/changed.yaml says`, () => {
    const picked = pickedFor(HIVE, [{ file, deleted: false }], hivesList());
    assert.deepEqual(picked, { areas: [], says: all(`test/changed.yaml says that ${file} needs them all.`) });
  });
}

for (const file of [...HIVES_ALL, "package.json", "src/lock.ts"]) {
  test(`a change to hive's own ${file} beside src/card/log.ts, which has an own area, runs all the tests`, () => {
    const picked = pickedFor(HIVE, ["src/card/log.ts", file].map((one) => ({ file: one, deleted: false })), hivesList());
    const needing = HIVES_ALL.includes(file) ? `src/card/log.ts and ${file} need` : "src/card/log.ts needs";
    assert.deepEqual(picked, { areas: [], says: all(`test/changed.yaml says that ${needing} them all.`) });
  });
}

test("a change to hive's own test/real-claude.ts, which no file imports, runs all the tests, since it brings no area", () => {
  const picked = pickedFor(HIVE, [{ file: "test/real-claude.ts", deleted: false }], hivesList());
  assert.deepEqual(picked, { areas: [], says: all("no changed file is in a test area.") });
});

for (const deleted of [false, true]) {
  test(`hive test --changed picks shards and no other area for hive's own test/times.txt, ${deleted ? "deleted" : "changed"}`, () => {
    const picked = pickedFor(HIVE, [{ file: "test/times.txt", deleted }], hivesList());
    assert.deepEqual(picked, { areas: ["shards"], says: runs("shards, for test/times.txt") });
  });
}

test("a change to hive's own src/notify/run.ts picks install only through the header of test/install.test.ts, which starts hive notifier", () => {
  const change = [{ file: "src/notify/run.ts", deleted: false }];
  const { areas, says } = pickedFor(HIVE, change, hivesList());
  assert.ok(areas.includes("install"), says);
  assert.ok(says.includes("install, for test/install.test.ts, which starts hive notifier, whose modules reach src/notify/run.ts"), says);
  const ignored = pickedFor(HIVE, change, hivesList(), { headers: false });
  assert.ok(!ignored.areas.includes("install"), ignored.says);
});

test("hive's own test/changed.yaml maps each command that src/cli.ts handles, to modules that are there", () => {
  const { commands } = hivesList();
  const handled = new Set<string>();
  for (const line of readFileSync(path.join(HIVE, "src/cli.ts"), "utf8").split("\n")) {
    const command = /\bcommand === (?:"([^"]+)"|CARRY_ON\b)/.exec(line);
    if (command === null) continue;
    const name = command[1] ?? CARRY_ON;
    const subs = [...line.matchAll(/\bargs\[0\] === "([a-z][\w-]*)"/g)].map(([, sub]) => `${name} ${sub}`);
    for (const one of subs.length > 0 ? subs : [name]) handled.add(one);
  }
  assert.ok(handled.has("carry-on") && handled.has("install worker") && handled.has("uninstall notifier"), [...handled].join(", "));
  assert.deepEqual([...handled].filter((one) => !(one in commands) && !(one.split(" ")[0]! in commands)), []);
  assert.ok("dispatcher cancel" in commands, "dispatcher cancel is mapped by itself, since the modules of dispatcher aren't those that it calls");
  const missing = Object.entries(commands).flatMap(([command, modules]) => modules.filter((module) => !existsSync(path.join(HIVE, module))).map((module) => `${command}: ${module}`));
  assert.deepEqual(missing, []);
});

test("each of hive's own test files that starts the CLI names commands that test/changed.yaml maps, or none", () => {
  const { says } = pickedFor(HIVE, [{ file: "src/cli.ts", deleted: false }], hivesList(), { narrows: false });
  assert.match(says, / through src\/cli\.ts$/m); // It has the lines of the tests that start a command.
  assert.deepEqual(says.split("\n").filter((line) => line.includes("counts as starting every command")), []);
});

test("hive test --changed tells an agent the first areas of hive's own test/fake-claude.ts, which most tests import, and how many more it runs", () => {
  const change = [{ file: "test/fake-claude.ts", deleted: false }];
  const byHand = pickedFor(HIVE, change, hivesList());
  const { areas, says } = pickedFor(HIVE, change, hivesList(), { forAgent: true });
  assert.deepEqual(areas, byHand.areas, "the same areas run");
  const lines = byHand.says.split("\n");
  assert.ok(byHand.says.length > 10_000 && lines.length === areas.length + 1, byHand.says);
  const told = says.split("\n");
  const more = told.pop();
  assert.ok(says.length <= 1000 && told.length > 5, says);
  assert.deepEqual([told, more], [lines.slice(0, told.length), `And ${lines.length - told.length} more areas.`]);
});

/** Test files whose areas have so long a name that a line of what hive says of one is 231 characters, and four are what an agent is told at most. */
const longNamed = (count: number) => Array.from({ length: count }, (_, n) => `made/${n}${"x".repeat(99)}`);
const testOf = (area: string) => `test/${area}.test.ts`;
const lineOf = (area: string) => `${area}, for ${testOf(area)}`;
const MANY_WATCH = Array.from({ length: 60 }, (_, n) => `src/watch/made-${n}.ts`);
const MANY_UNPLACED = Array.from({ length: 60 }, (_, n) => `factories/made-${n}.md`);
const UNPLACED_SAYS = all(`${MANY_UNPLACED.slice(0, -1).join(", ")} and ${MANY_UNPLACED.at(-1)} can't be placed by their paths.`);

/** Each row is the changed files, and what an agent is told of them, which is 1,000 characters at most. */
const TOLD: [what: string, files: string[], says: string][] = [
  ["all of a list that is short enough", longNamed(4).map(testOf), runs(...longNamed(4).map(lineOf))],
  ["that one more area runs than the list has room for", longNamed(5).map(testOf), `${runs(...longNamed(4).map(lineOf))}\nAnd 1 more area.`],
  ["that its pick was narrowed, and then the first areas", ["src/cli/usage.ts", ...longNamed(3).map(testOf)], [
    wasWide(Math.round(hivesShare(["src/cli/usage.ts", ...longNamed(3).map(testOf)]))),
    runs("cli, for src/cli/usage.ts", `docs, ${ALWAYS}`, `imports, ${ALWAYS}`, ...longNamed(2).map(lineOf)),
    "And 3 more areas.",
  ].join("\n")],
  ["the start of what brought an area that many files did",MANY_WATCH, runs(`${`watch, for ${MANY_WATCH.join(", ")}`.slice(0, 297)}…`)],
  ["the start and the end of why all the tests run, when many files can't be placed", MANY_UNPLACED, `${UNPLACED_SAYS.slice(0, 747)} … ${UNPLACED_SAYS.slice(-250)}`],
];

for (const [what, files, says] of TOLD) {
  test(`hive test --changed tells an agent ${what}`, () => {
    const picked = pickedFor(HIVE, files.map((file) => ({ file, deleted: false })), hivesList(), { forAgent: true });
    assert.deepEqual([picked.says, says.length <= 1000], [says, true]);
  });
}

/** Tests that print more than an agent is given of a run that failed, one of which fails. */
const FAILS = `test *areas:
    @printf 'failed one\\n  a.test.ts:1\\n  no\\n' >> "$HIVE_TESTS_REPORT"
    @for n in $(seq 500); do echo "line $n of what the tests print"; done
    @exit 1
`;

for (const forAgent of [true, false]) {
  test(`when a run of many areas failed, hive test --changed prints ${forAgent ? "10,000 characters at most for an agent" : "all of it by hand"}, with the test that failed last`, (t) => {
    const checkout = based(t);
    write(checkout, "justfile", FAILS);
    for (let n = 0; n < 200; n++) write(checkout, `test/many/m-${n}.test.ts`, 'import "../helper.ts";\n');
    commit(checkout);
    git(checkout, "push", "--quiet", "origin", "HEAD:main");
    write(checkout, "test/helper.ts", 'import "../src/watch/b.ts";\n// Two\n');
    setEnv(t, "HIVE_FOR_AGENT", forAgent ? "yes" : undefined);
    const { status, stdout, stderr } = hiveTest(checkout, "--changed");
    assert.equal(status, 1, stderr);
    assert.ok(stdout.endsWith("\nThe tests that failed:\n  one\n    a.test.ts:1\n    no\n"), stdout);
    assert.ok(stderr.startsWith(runs("card/step, for test/card/step.test.ts, whose imports reach test/helper.ts", "many/m-0, for test/many/m-0.test.ts, whose imports reach test/helper.ts")), stderr);
    const listed = stderr.split("\n").filter((line) => line.startsWith("  ")).length;
    const said = stdout.length + stderr.length;
    if (forAgent) assert.ok(said <= 10_000 && stderr.endsWith(`\nAnd ${201 - listed} more areas.\n${RUNS_HERE}`), `${said} characters: ${stderr}`);
    else assert.ok(said > 10_000 && listed === 201, `${said} characters: ${stderr}`);
  });
}

/** Has just say why it fails, as it does of a justfile that it can't read. */
const SAYS_WHY = 'echo "error: a made-up line" >&2; ';

/** Each row is how just ends when hive asks it whether the tests take areas, the commands that end it so, who runs hive test --changed, and why it then says that all the tests run. */
const UNREAD: [how: string, ends: string, whose: string, forAgent: string | undefined, why: string][] = [
  ["can't read the justfile", `${SAYS_WHY}exit 1`, "an agent, without what just said", "yes", "just can't read this repo's justfile, so hive can't tell whether its just test takes areas."],
  ["can't read the justfile", `${SAYS_WHY}exit 1`, "a human, with what just said", undefined, "just can't say whether this repo's just test takes areas: error: a made-up line."],
  ["fails and says nothing", "exit 1", "a human, with its exit code", undefined, "just can't say whether this repo's just test takes areas: just ended with 1."],
  ["is killed", `${SAYS_WHY}kill -KILL $$`, "an agent, without what just said", "yes", "just can't say whether this repo's just test takes areas: just was ended by SIGKILL."],
  ["is killed and says nothing", "kill -KILL $$", "a human, with the signal", undefined, "just can't say whether this repo's just test takes areas: just was ended by SIGKILL."],
];

for (const [how, ends, whose, forAgent, why] of UNREAD) {
  test(`where just ${how}, hive test --changed runs all the tests, and says why to ${whose}`, (t) => {
    const checkout = based(t);
    write(checkout, "src/watch/watch-main.ts");
    commands(t, { just: `[ "$1" != --dump ] || { ${ends}; }\nshift\necho "\${*:-all}"` });
    setEnv(t, "HIVE_FOR_AGENT", forAgent);
    const { status, stdout, stderr } = hiveTest(checkout, "--changed");
    assert.deepEqual([status, stdout, stderr], [0, "all\n", `${all(why)}\n${RUNS_HERE}`]);
  });
}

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
