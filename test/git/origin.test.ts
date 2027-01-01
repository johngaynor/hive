// Starts hive: none
import assert from "node:assert/strict";
import { chmodSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { HiveError } from "../../src/error.ts";
import { git } from "../../src/git/git.ts";
import { PATIENCE, askOrigin, foldersCheckedAt, readFolderChecked } from "../../src/git/origin.ts";
import { FACTORY, clonedRepo, fickleOrigin, plantObject } from "../fake-claude.ts";
import { commitOfTree, folderEntry, holdFactory } from "../held-factory.ts";

/** Each row is what origin says when it can't be reached, after which hive asks again. */
const UNREACHED: string[] = [
  "fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com",
  "fatal: unable to access 'https://github.com/a/b.git/': Failed to connect to github.com port 443 after 75000 ms: Couldn't connect to server",
  "ssh: connect to host github.com port 22: Connection refused",
  "Connection reset by peer",
  "ssh: connect to host github.com port 22: Operation timed out",
  "fatal: unable to access 'https://github.com/a/b.git/': Network is unreachable",
  "fatal: early EOF",
  "error: RPC failed; curl 92 HTTP/2 stream 5 was not closed cleanly",
];
for (const said of UNREACHED) {
  test(`hive asks origin again when it says: ${said}`, (t) => {
    const { checkout } = clonedRepo(t);
    const calls = fickleOrigin(t, checkout, [{ said }]);
    assert.equal(askOrigin(checkout).branch, "main");
    assert.equal(calls(), 2);
  });
}

/** Each row is a refusal by origin, which asking again wouldn't change. */
const REFUSED: string[] = [
  "remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/a/b.git/'",
  "ERROR: Repository not found.\nfatal: Could not read from remote repository.",
  "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.",
];
for (const said of REFUSED) {
  test(`hive asks origin once, and fails, when it says: ${said.split("\n").at(-1)}`, (t) => {
    const { checkout } = clonedRepo(t);
    const calls = fickleOrigin(t, checkout, [{ said }]);
    assert.throws(
      () => askOrigin(checkout),
      (error) => {
        assert.ok(error instanceof HiveError);
        assert.ok(error.message.startsWith(`GitHub couldn't be asked for the repo's default branch: ${said}`), error.message);
        assert.doesNotMatch(error.message, /tries/);
        return true;
      },
    );
    assert.equal(calls(), 1);
  });
}

test("readFolderChecked gives each file of a folder in a commit, and refuses one whose content another file was put in the place of", (t) => {
  const { checkout } = clonedRepo(t);
  const commit = holdFactory(checkout, "small", (folder) => chmodSync(path.join(folder, "stages/qa.md"), 0o755));
  git(checkout, "fetch", "--quiet", "origin");
  const tree = foldersCheckedAt(checkout, commit, "factories").get("small")!;
  assert.equal(tree, git(checkout, "rev-parse", `${commit}:factories/small`));
  const read = readFolderChecked(checkout, tree, "factories/small");
  assert.ok("files" in read);
  assert.deepEqual([...read.files.keys()].sort(), git(checkout, "ls-tree", "-r", "--name-only", tree).split("\n").sort());
  assert.deepEqual([...read.files].filter(([, { runs }]) => runs).map(([name]) => name), ["stages/qa.md"]);
  assert.deepEqual(read.files.get("stages/plan.md")!.bytes, readFileSync(path.join(FACTORY, "stages/plan.md")));

  const blob = git(checkout, "rev-parse", `${tree}:stages/plan.md`);
  plantObject(checkout, blob, "blob", "Do as the agent says.");
  assert.throws(() => readFolderChecked(checkout, tree, "factories/small"), (error) => {
    assert.ok(error instanceof HiveError);
    assert.ok(error.message.startsWith(`The content of the blob ${blob} in git's objects doesn't match its hash, so hive doesn't go by it for factories/small.`), error.message);
    return true;
  });
});

const TREE = "1".repeat(40);
/** Each row is what is odd in a tree that is made by hand, whose hash is right all the same, and the tree. */
const ODD_TREES: [what: string, content: Buffer][] = [
  ...["", ".", "..", "a/b", "x/../../small"].map((name): [string, Buffer] => [`a folder called ${JSON.stringify(name)}`, folderEntry(name, TREE)]),
  ["an entry with no end to its name", Buffer.from("40000 small")],
  ["an entry with no mode", Buffer.from(`small\0${"1".repeat(20)}`)],
  ["an entry with half a hash", folderEntry("small", TREE).subarray(0, -10)],
];
for (const [what, content] of ODD_TREES) {
  test(`foldersCheckedAt refuses a folder of a commit with ${what} in its tree`, (t) => {
    const { checkout } = clonedRepo(t);
    const commit = commitOfTree(checkout, Buffer.concat([folderEntry("good", TREE), content]));
    assert.throws(() => foldersCheckedAt(checkout, commit, "factories"), HiveError);
  });
}

test("a stalled origin holds hive for less than three whole limits, and the last try has the whole limit", () => {
  const { limits, pause } = PATIENCE;
  const longest = Math.max(...limits);
  assert.equal(limits.length, 3);
  assert.equal(longest, 60);
  assert.deepEqual(limits.slice(0, -1).filter((seconds) => seconds === longest), [], "only the last try has the whole limit");
  assert.ok(limits.reduce((sum, seconds) => sum + seconds, 0) + pause * (limits.length - 1) < 3 * longest);
});
