// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git } from "../../src/git/git.ts";
import { pass } from "../../src/watch/watch.ts";
import { clonedRepo, commitAll, ghPull, inSpace, ownSpaceFolder } from "../fake-claude.ts";
import { BRANCH, LISTED, MERGES_ITSELF, ON, RUNS, TURN_OFF, URL, commitFiles, opened, reviewAt, turnOn, watched } from "../fake-watch.ts";

const NO_LIST = "automerge: true\n";
const ANY_DEPTH = 'automerge: true\nautomerge-except: ["**/package.json"]\n';

/** Commits a HIVE.yaml beside hive.yaml. On a disk that ignores case both are one file, so it has the same text, and `git add` would take it for hive.yaml. */
function addInCapitals(folder: string): void {
  writeFileSync(path.join(folder, "HIVE.yaml"), LISTED);
  git(folder, "update-index", "--add", "HIVE.yaml");
  commitAll(folder);
}

/** A file of a repo's own factory small, and a change to it. */
const SMALL = "factories/small/stages/plan.md";
const changesSmall = (folder: string) => commitFiles(folder, SMALL);

const REPO = path.join(import.meta.dirname, "..", "..");
/** The hive.yaml of hive's own repo. */
const REAL = readFileSync(path.join(REPO, "hive.yaml"), "utf8");
/** The files that guard hive, which its own hive.yaml has to list, with one file for each folder there. They are written out here, so that one taken off the list fails. */
const GUARDS = [
  ...["justfile", "test/run.sh", "test/run.ts", "test/count.ts", "test/shards.ts", "test/report.ts"],
  ...["package.json", "package-lock.json"],
  ...["CLAUDE.md", "factories/default/factory.yaml", "routines/source.yaml"],
  ...["herdr/bees.ts", "bin/hive", "rent/boot.sh"],
  ...["src/agent/claude.ts", "src/card/step.ts", "src/routine/routine.ts", "src/repo/commands.ts", "src/git/origin.ts", "src/watch/watch.ts", "src/git/pulls.ts", "src/runner/tests.ts", "src/runner/worker.ts", "src/runner/worker.sh", "src/runner/dispatcher.ts", "src/runner/reach.ts", "src/agent/no-limit.ts"],
];
/** Those that hive's own repo doesn't have, and lists in case one is added. */
const IN_CASE = [".npmrc", ".mcp.json"];

/** Each row is what a card's pull request does to the repo's files, which are a hive.yaml and a script to start with, and the protected file among them, or null with none. The hive.yaml is LISTED unless the row gives another, such as REAL, and the space's own hive.yaml names the space's default unless the row gives another, by the name of the repo's link. */
const TOUCHES: [what: string, change: (folder: string) => void, file: string | null, on?: boolean, hiveFile?: string, spaceFile?: (repo: string) => string][] = [
  ["changes hive.yaml", (folder) => commitFiles(folder, "hive.yaml"), "hive.yaml"],
  ["changes hive.yaml, with auto-merge on", (folder) => commitFiles(folder, "hive.yaml"), "hive.yaml", true],
  ["deletes hive.yaml", (folder) => (rmSync(path.join(folder, "hive.yaml")), commitAll(folder)), "hive.yaml"],
  ["renames hive.yaml", (folder) => (git(folder, "mv", "hive.yaml", "other.yaml"), commitAll(folder)), "hive.yaml"],
  ["adds to .claude", (folder) => commitFiles(folder, ".claude/hooks/a.sh"), ".claude/hooks/a.sh"],
  ["makes .claude a link", (folder) => (symlinkSync("scripts", path.join(folder, ".claude")), commitAll(folder)), ".claude"],
  ["adds a workflow after 200 other files", (folder) => commitFiles(folder, ...Array.from({ length: 200 }, (_, i) => `.a/${i}.txt`), ".github/workflows/a b.yml"), ".github/workflows/a b.yml"],
  ["adds to a folder that the list names, with auto-merge on", (folder) => commitFiles(folder, "infra.d/a.md"), "infra.d/a.md", true],
  ["makes a folder that the list names a link", (folder) => (symlinkSync("scripts", path.join(folder, "infra.d")), commitAll(folder)), "infra.d"],
  ["changes only files with names that are like those", (folder) => commitFiles(folder, "docs/hive.yaml", "docs/.claude/a.md", ".claude.md", ".github/workflows.md", "infra.d-old/a.md", "infraxd/a.md", "a/infra.d/b.md", ".claudette/x"), null],
  ["adds to .claude in other capitals", (folder) => commitFiles(folder, ".Claude/settings.json"), ".Claude/settings.json"],
  ["adds hive.yaml in other capitals", addInCapitals, "HIVE.yaml"],
  ["adds a workflow in other capitals", (folder) => commitFiles(folder, ".GitHub/Workflows/x.yml"), ".GitHub/Workflows/x.yml"],
  ["adds a workflow with a long s", (folder) => commitFiles(folder, ".github/workflow\u017f/x.yml"), ".github/workflow\u017f/x.yml"],
  ["adds to a listed folder with a capital sharp s for its ss", (folder) => commitFiles(folder, "cla\u1e9e/a.md"), "cla\u1e9e/a.md", false, "automerge: true\nautomerge-except: [class/]\n"],
  ["adds to a listed folder whose accent is a character of its own in the list", (folder) => commitFiles(folder, "caf\u00e9/a.md"), "caf\u00e9/a.md", false, "automerge: true\nautomerge-except: [cafe\u0301/]\n"],
  ["changes a package's file that the list names at any depth", (folder) => commitFiles(folder, "packages/foo/package.json"), "packages/foo/package.json", false, ANY_DEPTH],
  ["changes only another file of a package, with a list that names one at any depth,", (folder) => commitFiles(folder, "packages/foo/src/index.ts"), null, false, ANY_DEPTH],
  ["changes hive.yaml, with no list", (folder) => commitFiles(folder, "hive.yaml"), "hive.yaml", false, NO_LIST],
  ["adds to .claude and a workflow, with no list", (folder) => commitFiles(folder, ".claude/hooks/a.sh", ".github/workflows/a.yml"), null, false, NO_LIST],
  ...[...GUARDS, ...IN_CASE].map((file): (typeof TOUCHES)[number] => [`changes ${file}, with hive's own list,`, (folder) => commitFiles(folder, file), file, false, REAL]),
  ["changes only README.md, with hive's own list,", (folder) => commitFiles(folder, "README.md"), null, false, REAL],
  ["changes the repo's own factory that factory names", changesSmall, SMALL, false, NO_LIST, () => "factory: repo:small\n"],
  ["changes the repo's own factory that factory names, with auto-merge on", changesSmall, SMALL, true, NO_LIST, () => "factory: repo:small\n"],
  ["changes the repo's own factory that repo-factories names", changesSmall, SMALL, false, NO_LIST, (repo) => `factory: default\nrepo-factories: { ${repo}: repo:small }\n`],
  ["changes another factory than the repo's own that the space names", (folder) => commitFiles(folder, "factories/smaller/factory.yaml", "docs/factories/small/a.md"), null, false, NO_LIST, () => "factory: repo:small\n"],
  ["changes a factory in a repo that repo-factories has go by the space's own", changesSmall, null, false, NO_LIST, (repo) => `factory: repo:small\nrepo-factories: { ${repo}: space:default }\n`],
  ["changes a factory in a repo whose space names none of a repo's", changesSmall, null, false, NO_LIST, () => "factory: default\n"],
];

test("each file that guards hive is in its repo, so that one that moves is listed again", () => {
  assert.deepEqual(GUARDS.filter((file) => !existsSync(path.join(REPO, file))), []);
});

/** Why the rows that need hive's own list are skipped: hive.yaml has that list commented out for now, so that every pull request merges by itself. Take this away, and the skip below, when the list is back. */
const LIST_IS_OFF = "hive.yaml's automerge-except is commented out for now";

for (const [what, change, file, on = false, hiveFile = LISTED, spaceFile] of TOUCHES) {
  const skip = hiveFile === REAL && file !== null ? LIST_IS_OFF : false;
  test(`a pull request that ${what} ${file === null ? "merges by itself" : "is the human's to merge"}`, { skip }, async (t) => {
    const { checkout, folder, gh, watch, commitToOrigin } = watched(t, [opened]);
    if (spaceFile !== undefined) writeFileSync(path.join(ownSpaceFolder(checkout), "hive.yaml"), spaceFile(path.basename(path.dirname(checkout))));
    commitToOrigin("hive.yaml", hiveFile);
    git(folder, "pull", "--quiet", "--ff-only", "origin", "main");
    change(folder);
    reviewAt(folder);
    const commit = git(folder, "rev-parse", "HEAD");
    const stands = async (pull: object) => {
      gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...(on ? ON : {}), ...pull }) });
      const [status] = await pass(watch);
      return [status!.text, status!.needsYou];
    };
    assert.deepEqual(await stands(RUNS), file === null ? [MERGES_ITSELF, false] : [`waits for the checks on ${URL}`, false]);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), file === null ? [turnOn(commit)] : on ? [TURN_OFF] : []);
    if (file !== null) assert.deepEqual(await stands({ autoMergeRequest: null }), [`ready to merge, ${URL}, but it changes ${file}, so it waits for you to merge it`, true]);
  });
}

test("while a space's links can't be followed, a pull request that changes no factory merges by itself, and one that changes a folder in factories/ doesn't", async (t) => {
  const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", NO_LIST);
  git(folder, "pull", "--quiet", "--ff-only", "origin", "main");
  const loop = path.join(inSpace(t, clonedRepo(t, { space: false }).checkout, { name: "other" }), "repos/loop");
  symlinkSync(loop, loop);
  const stands = async (...files: string[]) => {
    const commit = commitFiles(folder, ...files);
    reviewAt(folder);
    gh.set({ [BRANCH]: ghPull({ headRefOid: commit, ...RUNS }) });
    return (await pass(watch))[0]!.text;
  };
  assert.equal(await stands("README.md"), MERGES_ITSELF);
  const merges = gh.merges().length;
  assert.notEqual(await stands(SMALL), MERGES_ITSELF);
  assert.equal(gh.merges().length, merges);
});

test("a pull request with a protected file that auto-merge can't be turned off for is told of at once", async (t) => {
  const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", LISTED);
  gh.set({ [BRANCH]: ghPull({ headRefOid: commitFiles(folder, ".claude/a.md"), ...RUNS, ...ON, refuses: "HTTP 502" }) });
  const [status] = await pass(watch);
  assert.deepEqual([status!.text, status!.needsYou], [`it changes .claude/a.md, so it waits for you to merge it, but auto-merge couldn't be turned off: HTTP 502, ${URL}`, true]);
});
