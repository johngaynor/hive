// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import { HiveError } from "../../src/error.ts";
import { PATIENCE, askOrigin } from "../../src/git/origin.ts";
import { clonedRepo, fickleOrigin } from "../fake-claude.ts";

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

test("a stalled origin holds hive for less than three whole limits, and the last try has the whole limit", () => {
  const { limits, pause } = PATIENCE;
  const longest = Math.max(...limits);
  assert.equal(limits.length, 3);
  assert.equal(longest, 60);
  assert.deepEqual(limits.slice(0, -1).filter((seconds) => seconds === longest), [], "only the last try has the whole limit");
  assert.ok(limits.reduce((sum, seconds) => sum + seconds, 0) + pause * (limits.length - 1) < 3 * longest);
});
