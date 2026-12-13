import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { readPull } from "../src/github.ts";
import { fakeGh, ghPull } from "./fake-claude.ts";

const card = { folder: tmpdir(), branch: "card/a" };

const run = (name: string, conclusion: string, startedAt = "2026-12-13T10:00:00Z") => ({
  name,
  workflowName: "CI",
  startedAt,
  status: conclusion === "" ? "IN_PROGRESS" : "COMPLETED",
  conclusion,
});

/** Each row is what GitHub lists of a pull request's checks, and what that comes to. */
const CHECKS: [what: string, checks: object[], checks: string, failed: string[]][] = [
  ["no check", [], "none", []],
  ["checks that passed or weren't needed", [run("a", "SUCCESS"), run("b", "SKIPPED"), { context: "ci/old", state: "SUCCESS" }], "passed", []],
  ["a failure while another check runs", [run("a", "FAILURE"), run("b", "")], "running", []],
  ["a commit status that waits", [run("a", "SUCCESS"), { context: "ci/old", state: "PENDING" }], "running", []],
  ["failures of both kinds", [run("a", "TIMED_OUT"), run("b", "SUCCESS"), { context: "ci/old", state: "ERROR" }], "failed", ["a", "ci/old"]],
  ["a failure that was run again and passed", [run("a", "SUCCESS", "2026-12-13T11:00:00Z"), run("a", "CANCELLED")], "passed", []],
];

for (const [what, statusCheckRollup, checks, failed] of CHECKS) {
  test(`${what}: the checks are ${checks}`, async (t) => {
    fakeGh(t).set({ "card/a": ghPull({ statusCheckRollup }) });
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
