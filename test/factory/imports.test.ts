// Starts hive: imports
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { FactoryError, readFactory, readRoutine } from "../../src/factory/factory.ts";
import { fetchImport, readImports } from "../../src/factory/imports.ts";
import type { Import } from "../../src/factory/imports.ts";
import { git } from "../../src/git/git.ts";
import { copyOfDefault, setEnv } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";

const SHA = "131a6e04ef01c287967a0470a55a9cf48b05b907";
const RIGHT = `source: acme/parts@${SHA}\n`;
const ONLY_A_COMMIT = "and hive fetches only a commit by its 40-character SHA, as in owner/repo@<sha>";

function tempFolder(t: TestContext): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  return folder;
}

/** Writes each of `files`, by its name in imports/, in `folder`, and gives back `folder`. */
function withImports(folder: string, files: Record<string, string>): string {
  mkdirSync(path.join(folder, "imports"));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(folder, "imports", name), text);
  return folder;
}

/** Each row is the import files of a factory, and the problems that they give. */
const WRONG: [what: string, files: Record<string, string>, problems: string[]][] = [
  ["that isn't YAML", { "base.yaml": "source: 'acme" }, ["imports/base.yaml: Missing closing 'quote at line 1, column 14:"]],
  ["with nothing in it", { "base.yaml": "" }, ["imports/base.yaml: must have required property 'source'"]],
  ["with a key that the spec doesn't have", { "base.yaml": `${RIGHT}branch: main\n` }, ["imports/base.yaml: must NOT have additional properties: branch"]],
  ...["warp", "team"].map((alias): [string, Record<string, string>, string[]] => [`called ${alias}`, { [`${alias}.yaml`]: RIGHT }, [`imports/${alias}.yaml: an import can't be named warp or team`]]),
  ["with a space in its name", { "my base.yml": RIGHT }, ["imports/my base.yml: the name of an import can't have a space in it"]],
  ["that is there with both endings", { "base.yml": RIGHT, "base.yaml": RIGHT }, ["imports/base.yml: imports/base.yaml is the same import"]],
  ["with no ref", { "base.yaml": "source: acme/parts" }, [`imports/base.yaml: its source names no commit, ${ONLY_A_COMMIT}`]],
  ["with no ref in a mapping", { "base.yaml": "source: { owner: acme, repo: parts }" }, [`imports/base.yaml: its source names no commit, ${ONLY_A_COMMIT}`]],
  ["with ref: null", { "base.yaml": "source: { owner: acme, repo: parts, ref: null }" }, [`imports/base.yaml: its source names no commit, ${ONLY_A_COMMIT}`]],
  ["with a tag", { "base.yaml": "source: acme/parts@v1.2.0" }, [`imports/base.yaml: its source names "v1.2.0", ${ONLY_A_COMMIT}`]],
  ["with a branch in a mapping", { "base.yaml": "source: { owner: acme, repo: parts, ref: main }" }, [`imports/base.yaml: its source names "main", ${ONLY_A_COMMIT}`]],
  ["with a short SHA", { "base.yaml": "source: acme/parts@131a6e0" }, [`imports/base.yaml: its source names "131a6e0", ${ONLY_A_COMMIT}`]],
  ["with a SHA in capitals", { "base.yaml": `source: acme/parts@${SHA.toUpperCase()}` }, [`imports/base.yaml: its source names "${SHA.toUpperCase()}", ${ONLY_A_COMMIT}`]],
  ["on another host", { "base.yaml": `source: gitlab.com:acme/group/parts@${SHA}` }, ["imports/base.yaml: its source is on gitlab.com, and hive can only fetch from github.com"]],
  ["with a codeForge", { "base.yaml": `source: { owner: acme, repo: parts, ref: ${SHA}, codeForge: github }` }, ["imports/base.yaml: its source names a codeForge, which hive can't read yet"]],
  ["with bundles", { "base.yaml": `${RIGHT}bundles: [all]\n` }, ["imports/base.yaml: it has bundles, which hive can't read yet"]],
  ...["settings", "runners", "automations", "scorers", "routers", "skills"].map((kind): [string, Record<string, string>, string[]] => [`with ${kind}`, { "base.yaml": `${RIGHT}${kind}: { include: [one] }\n` }, [`imports/base.yaml: it selects ${kind}, which hive can't read yet`]]),
  ["with .. in its owner", { "base.yaml": `source: a/../../../x/parts@${SHA}` }, ['imports/base.yaml: its source names "a/../../../x/parts", which can\'t be a repo of github.com']],
  ["with an owner in an owner", { "base.yaml": `source: { owner: acme/group, repo: parts, ref: ${SHA} }` }, ['imports/base.yaml: its source names "acme/group/parts", which can\'t be a repo of github.com']],
  ["with .. as its repo", { "base.yaml": `source: acme/..@${SHA}` }, ['imports/base.yaml: its source names "acme/..", which can\'t be a repo of github.com']],
  ["with two things wrong", { "base.yaml": "source: gitlab.com:acme/parts@main" }, ["imports/base.yaml: its source is on gitlab.com, and hive can only fetch from github.com", `imports/base.yaml: its source names "main", ${ONLY_A_COMMIT}`]],
  ["that fails the schema and has bundles", { "base.yaml": "bundles: [all]" }, ["imports/base.yaml: must have required property 'source'", "imports/base.yaml: it has bundles, which hive can't read yet"]],
];

for (const [what, files, problems] of WRONG) {
  test(`an import file ${what} is a problem`, (t) => {
    assert.deepEqual(readImports(withImports(tempFolder(t), files)).problems, problems);
  });
}

/** Takes from the user what `mode` leaves out for a file or folder, and gives it back, for the test to open again. */
function closed(file: string, mode = 0o000): string {
  chmodSync(file, mode);
  return file;
}

/** Each row is something of a factory's folder that can't be read, how it is made there, which gives what it closed by its mode, and the start of its problem. */
const UNREADABLE: [what: string, make: (folder: string) => string | void, start: string][] = [
  ["a factory's folder that is closed", (folder) => closed(folder), "imports: it can't be read: EACCES"],
  ["a factory's folder that can be listed but not opened", (folder) => closed(withImports(folder, { "base.yaml": RIGHT }), 0o600), "imports: it can't be read: EACCES"],
  ["an imports that is closed", (folder) => closed(path.join(withImports(folder, {}), "imports")), "imports: it can't be read: EACCES"],
  ["an import file that is closed", (folder) => closed(path.join(withImports(folder, { "base.yaml": RIGHT }), "imports/base.yaml")), "imports/base.yaml: it can't be read: EACCES"],
  ["an import file that is a folder", (folder) => mkdirSync(path.join(folder, "imports/base.yaml"), { recursive: true }), "imports/base.yaml: it can't be read: EISDIR"],
  ["an import file that is a link to nothing", (folder) => symlinkSync("nowhere", path.join(withImports(folder, {}), "imports/base.yaml")), "imports/base.yaml: it can't be read: ENOENT"],
  ["an imports that is a file", (folder) => writeFileSync(path.join(folder, "imports"), ""), "imports: it can't be read: ENOTDIR"],
  ["an imports that is a link to nothing", (folder) => symlinkSync("nowhere", path.join(folder, "imports")), "imports: it can't be read: ENOENT"],
];

for (const [what, make, start] of UNREADABLE) {
  test(`${what} is a problem`, (t) => {
    const folder = tempFolder(t);
    const shut = make(folder);
    try {
      const { imports, problems } = readImports(folder);
      assert.deepEqual(imports, []);
      assert.deepEqual(problems.map((problem) => problem.slice(0, start.length)), [start]);
      // As hive factories needs it, to go on with the other factories.
      assert.throws(() => readFactory(folder), (error) => error instanceof FactoryError && error.problems.includes(problems[0]!));
    } finally {
      if (typeof shut === "string") chmodSync(shut, 0o700); // So that it can be cleared away.
    }
  });
}

test("each way to write a source gives its import, in the order of the aliases", (t) => {
  const folder = withImports(tempFolder(t), {
    "base-2.yaml": `source: { owner: acme, repo: parts, ref: ${SHA}, codeForge: null }\npath: shared/one\n`,
    "base.yaml": `${RIGHT}blueprints: { include: [default] }\nworkers: { include: [foreman], exclude: [reviewer] }\n`,
    "with-host.yml": `source: "github.com : acme/parts.x@${SHA}"\n`,
    "notes.md": "Not an import.",
  });
  const from = { host: "github.com", owner: "acme", repo: "parts", commit: SHA };
  assert.deepEqual(readImports(folder), {
    imports: [
      { alias: "base", file: "imports/base.yaml", ...from },
      { alias: "base-2", file: "imports/base-2.yaml", ...from, path: "shared/one" },
      { alias: "with-host", file: "imports/with-host.yml", ...from, repo: "parts.x" },
    ],
    problems: [],
  });
});

const NOT_USED = "imports/base.yaml: hive can't use what a factory imports yet";
const NO_COMMIT = `imports/base.yaml: its source names no commit, ${ONLY_A_COMMIT}`;

/** Each row is a reader, what it reads a copy of, that copy's import file and what else is wrong with its spec, and the problems. */
const REFUSED: [what: string, read: (folder: string) => unknown, from: "factory" | "routine", text: string, spec: string, problems: string[]][] = [
  ["a factory with a right import", readFactory, "factory", RIGHT, "", [NOT_USED]],
  ["a factory with a wrong import", readFactory, "factory", "source: acme/parts", "", [NO_COMMIT]],
  ["a factory with an import and hooks", readFactory, "factory", RIGHT, "hooks: []\n", ["factory.yaml: it has hooks, which hive can't run yet", NOT_USED]],
  ["a routine with a right import", readRoutine, "routine", RIGHT, "", [NOT_USED]],
  ["a routine with a wrong import", readRoutine, "routine", "source: acme/parts", "", [NO_COMMIT]],
  ["a routine with an import and a key that the spec doesn't have", readRoutine, "routine", RIGHT, "more: true\n", ["factory.yaml: must NOT have additional properties: more", NOT_USED]],
];

for (const [what, read, from, text, spec, problems] of REFUSED) {
  test(`${what} is refused`, (t) => {
    let folder = from === "factory" ? copyOfDefault(t) : tempFolder(t);
    if (from === "routine") {
      folder = path.join(folder, "lessons");
      cpSync(path.join(import.meta.dirname, "../../routines/lessons"), folder, { recursive: true });
    }
    read(folder); // Without the import, it can be used.
    const file = path.join(folder, "factory.yaml");
    writeFileSync(file, `${readFileSync(file, "utf8").trimEnd()}\n${spec}`);
    withImports(folder, { "base.yaml": text });
    assert.throws(() => read(folder), (error) => {
      assert.ok(error instanceof FactoryError, String(error));
      assert.deepEqual(error.problems, problems);
      return true;
    });
  });
}

/**
 * Has git take a folder on disk for github.com, with the repo acme/parts there,
 * and gives this test a home folder of its own. `old` is a commit of the repo
 * that is the tip of no branch, and `tip` is the one after it.
 */
function fakeGithub(t: TestContext) {
  const folder = tempFolder(t);
  const [home, hub, work] = ["home", "hub", "work"].map((name) => path.join(folder, name)) as [string, string, string];
  for (const made of [home, hub]) mkdirSync(made);
  setEnv(t, "HOME", home);
  setEnv(t, "GIT_CONFIG_COUNT", "1");
  setEnv(t, "GIT_CONFIG_KEY_0", `url.${hub}/.insteadOf`);
  setEnv(t, "GIT_CONFIG_VALUE_0", "https://github.com/");
  git(folder, "init", "--quiet", "--initial-branch=main", work);
  const commit = (text: string) => {
    writeFileSync(path.join(work, "README.md"), text);
    git(work, "add", "--all");
    git(work, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--quiet", "--message=A commit");
    return git(work, "rev-parse", "HEAD");
  };
  mkdirSync(path.join(work, "shared"));
  writeFileSync(path.join(work, "shared/one.md"), "One.");
  symlinkSync("shared", path.join(work, "link"));
  const old = commit("Old.");
  writeFileSync(path.join(work, "new.md"), "New.");
  const tip = commit("Tip.");
  const repo = path.join(hub, "acme/parts.git");
  git(folder, "clone", "--quiet", "--bare", work, repo);
  const fetched = path.join(home, ".hive/sources/github.com/acme/parts");
  /** What is in the folder that holds the repo's commits, a fetch's own folder too. */
  const kept = () => (existsSync(fetched) ? readdirSync(fetched).sort() : []);
  return { repo, old, tip, fetched, kept };
}

const importOf = (commit: string, folder?: string): Import => ({ alias: "base", file: "imports/base.yaml", host: "github.com", owner: "acme", repo: "parts", commit, ...(folder === undefined ? {} : { path: folder }) });

test("a fetch keeps the files of its commit, which no branch ends at, and the next one needs no repo", (t) => {
  const { repo, old, fetched, kept } = fakeGithub(t);
  const folder = path.join(fetched, old);
  assert.deepEqual(fetchImport(importOf(old)), { folder });
  assert.deepEqual(readdirSync(folder).sort(), ["README.md", "link", "shared"], "with no .git, and no file of the tip");
  assert.equal(readFileSync(path.join(folder, "README.md"), "utf8"), "Old.");
  assert.equal(readFileSync(path.join(folder, "shared/one.md"), "utf8"), "One.");
  assert.deepEqual(kept(), [old], "the folder that it was fetched into is gone");
  rmSync(repo, { recursive: true });
  assert.deepEqual(fetchImport(importOf(old)), { folder });
});

test("a fetch that git fails is a problem, and leaves no folder", (t) => {
  const { kept } = fakeGithub(t);
  const result = fetchImport(importOf(SHA));
  assert.ok("problem" in result);
  const start = `imports/base.yaml: git couldn't fetch ${SHA} of acme/parts: `;
  assert.equal(result.problem.slice(0, start.length), start);
  assert.match(result.problem.slice(start.length), /^\S.*$/, "one line of git's");
  assert.deepEqual(kept(), []);
});

for (const [what, where] of [["~/.hive/sources", () => ""], ["the repo's folder", () => "github.com/acme/parts"], ["the commit's folder", (commit: string) => `github.com/acme/parts/${commit}`]] as const) {
  test(`a file in the place of ${what} is a problem of its own, not one of git's`, (t) => {
    const { old } = fakeGithub(t);
    const inTheWay = path.join(process.env.HOME!, ".hive/sources", where(old));
    mkdirSync(path.dirname(inTheWay), { recursive: true });
    writeFileSync(inTheWay, "Mine.");
    const result = fetchImport(importOf(old));
    assert.ok("problem" in result);
    assert.match(result.problem, /^imports\/base\.yaml: hive can't keep acme\/parts in ~\/\.hive\/sources: E[A-Z]+: /);
    assert.equal(readFileSync(inTheWay, "utf8"), "Mine.");
    if (where(old).endsWith(old)) assert.deepEqual(readdirSync(path.dirname(inTheWay)), [old], "the folder that it was fetched into is gone");
  });
}

for (const [what, folder] of [["isn't there", "none"], ["is a file", "shared/one.md"], ["is a link", "link"], ["goes through a file", "README.md/one"]] as const) {
  test(`an import whose path ${what} is a problem, also once its commit is fetched`, (t) => {
    const { old } = fakeGithub(t);
    const problem = `imports/base.yaml: acme/parts at ${old} has no folder ${folder}`;
    for (let times = 1; times <= 2; times++) assert.deepEqual(fetchImport(importOf(old, folder)), { problem });
  });
}

test("hive imports fetches each import and prints where it is, in the order of the aliases", (t) => {
  const { old, tip, fetched, kept } = fakeGithub(t);
  const folder = withImports(tempFolder(t), { "base-2.yaml": `source: acme/parts@${tip}\npath: shared\n`, "base.yml": `source: acme/parts@${old}\n` });
  const { status, stdout, stderr } = hive(folder, "imports", folder);
  assert.equal(stderr, "");
  assert.equal(stdout, `base: acme/parts at ${old}, in ${fetched}/${old}\nbase-2: acme/parts at ${tip}, its folder shared, in ${fetched}/${tip}\n`);
  assert.equal(status, 0);
  assert.deepEqual(kept(), [old, tip].sort());
});

test("hive imports says that a folder with no import files imports nothing, and that one isn't there or can't be read", (t) => {
  const folder = tempFolder(t);
  const none = hive(folder, "imports", folder);
  assert.deepEqual([none.status, none.stdout, none.stderr], [0, `${folder} imports nothing.\n`, ""]);
  const gone = hive(folder, "imports", "gone");
  assert.deepEqual([gone.status, gone.stdout, gone.stderr], [1, "", "There is no folder gone.\n"]);
  symlinkSync("loop", path.join(folder, "loop")); // Unlike a folder that its mode closes, not even root can read it.
  const loop = hive(folder, "imports", "loop");
  assert.deepEqual([loop.status, loop.stdout], [1, ""]);
  assert.match(loop.stderr, /^loop can't be read: ELOOP: .*\n$/, "one line, with no stack trace");
});

test("hive imports prints the problems of the files and fetches nothing, or else those of the fetches", (t) => {
  const { old, tip, kept } = fakeGithub(t);
  const folder = withImports(tempFolder(t), { "base.yaml": `source: acme/parts@${old}\n`, "wrong.yaml": "source: acme/parts@main\nbundles: [all]\n" });
  const wrong = hive(folder, "imports", folder);
  const said = `${folder}'s imports can't be used:\n- imports/wrong.yaml: its source names "main", ${ONLY_A_COMMIT}\n- imports/wrong.yaml: it has bundles, which hive can't read yet\n`;
  assert.deepEqual([wrong.status, wrong.stdout, wrong.stderr], [1, "", said]);
  assert.deepEqual(kept(), []);
  writeFileSync(path.join(folder, "imports/wrong.yaml"), `source: acme/parts@${tip}\npath: none\n`);
  const unfetched = hive(folder, "imports", folder);
  assert.deepEqual([unfetched.status, unfetched.stdout, unfetched.stderr], [1, "", `${folder}'s imports can't be used:\n- imports/wrong.yaml: acme/parts at ${tip} has no folder none\n`]);
});
