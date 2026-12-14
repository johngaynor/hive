import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { readPull } from "../src/github.ts";
import { fakeGh, ghPull } from "./fake-claude.ts";

const card = { folder: tmpdir(), branch: "card/a" };

const check = (name: string, state: string) => ({ name, state });

/** Each row is what GitHub lists of a pull request's checks, and what that comes to. */
const CHECKS: [what: string, listed: object[], checks: string, failed: string[]][] = [
  ["no check", [], "none", []],
  ["checks that passed or weren't needed", [check("a", "SUCCESS"), check("b", "SKIPPED"), check("ci/old", "NEUTRAL")], "passed", []],
  ["a failure while another check runs", [check("a", "FAILURE"), check("b", "IN_PROGRESS")], "running", []],
  ["a commit status that waits", [check("a", "SUCCESS"), check("ci/old", "PENDING")], "running", []],
  ["failures of each kind", [check("a", "TIMED_OUT"), check("b", "SUCCESS"), check("c", "CANCELLED"), check("ci/old", "ERROR")], "failed", ["a", "c", "ci/old"]],
  ["a job that passed for the push and failed for the pull request", [check("a", "SUCCESS"), check("a", "FAILURE")], "failed", ["a"]],
];

for (const [what, listed, checks, failed] of CHECKS) {
  test(`${what}: the checks are ${checks}`, async (t) => {
    fakeGh(t).set({ "card/a": ghPull({ checks: listed }) });
    const pull = await readPull(card);
    assert.deepEqual({ checks: pull!.checks, failed: pull!.failed }, { checks, failed });
  });
}

test("a branch with no pull request is told apart from GitHub not answering", async (t) => {
  const gh = fakeGh(t);
  assert.equal(await readPull(card), null);
  gh.set({ "card/a": "error connecting to api.github.com" });
  await assert.rejects(readPull(card), /couldn't be asked about its pull request: error connecting/);
});

test("GitHub may not know yet whether it conflicts", async (t) => {
  const gh = fakeGh(t);
  for (const [mergeable, conflicts] of [["UNKNOWN", null], ["CONFLICTING", true], ["MERGEABLE", false]] as const) {
    gh.set({ "card/a": ghPull({ mergeable }) });
    assert.equal((await readPull(card))!.conflicts, conflicts);
  }
});
