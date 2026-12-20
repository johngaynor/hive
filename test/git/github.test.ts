// Starts hive: none
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { HiveError } from "../../src/error.ts";
import { readPull, requiresCheck } from "../../src/git/github.ts";
import { CHECK_RULE, FREE_PLAN, UNPROTECTED, fakeGh, ghPull } from "../fake-claude.ts";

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

const RULESETS = "repos/{owner}/{repo}/rules/branches/release%2F2?per_page=100";
const PROTECTION = "repos/{owner}/{repo}/branches/release%2F2";
const REVIEW_RULE = { type: "pull_request", parameters: { required_approving_review_count: 1 } };
const protectedBy = (checks: object) => ({ protected: true, protection: { enabled: true, required_status_checks: { enforcement_level: "everyone", contexts: [], checks: [], ...checks } } });

/** Each row is what GitHub gives of a branch's rulesets and of its protection, or the error that it fails with, and whether a check is required there, or why that can't be told. */
const REQUIRES: [what: string, rules: object[] | string, protection: object | string, required: boolean | RegExp][] = [
  ["a ruleset with a check", [REVIEW_RULE, CHECK_RULE], UNPROTECTED, true],
  ["a ruleset without a check", [REVIEW_RULE], UNPROTECTED, false],
  ["a ruleset whose list of checks is empty", [{ ...CHECK_RULE, parameters: { required_status_checks: [] } }], UNPROTECTED, false],
  ["a branch protection rule with a check", [], protectedBy({ checks: [{ context: "tests", app_id: null }] }), true],
  ["a branch protection rule with a check by its context alone", [], protectedBy({ contexts: ["tests"] }), true],
  ["no rule", [], { ...UNPROTECTED, protected: false }, false],
  ["the free plan", FREE_PLAN, UNPROTECTED, false],
  ["an organization's plan", FREE_PLAN.replace("GitHub Pro", "GitHub Team"), UNPROTECTED, false],
  ["the free plan and a branch protection rule with a check", FREE_PLAN, protectedBy({ contexts: ["tests"] }), true],
  ["rulesets that can't be read and a branch protection rule with a check", "gh: Server Error (HTTP 502)", protectedBy({ contexts: ["tests"] }), true],
  ["rulesets that can't be read for another 403", "gh: API rate limit exceeded (HTTP 403)", UNPROTECTED, /^GitHub couldn't say whether release\/2 requires a check: gh: API rate limit exceeded \(HTTP 403\)$/],
  ["a branch protection that can't be read", [], "gh: Server Error (HTTP 502)", /^GitHub couldn't say whether release\/2 requires a check: gh: Server Error \(HTTP 502\)$/],
];

for (const [what, rules, protection, required] of REQUIRES) {
  test(`with ${what}, ${typeof required === "boolean" ? `a check ${required ? "is" : "isn't"} required` : "GitHub can't say whether a check is required"}`, async (t) => {
    const gh = fakeGh(t);
    gh.rule(rules, protection);
    const asked = requiresCheck(card, "release/2");
    if (typeof required === "boolean") assert.equal(await asked, required);
    else await assert.rejects(asked, (error) => error instanceof HiveError && required.test(error.message));
    assert.deepEqual(gh.ruleAsks(), what === "a ruleset with a check" ? [RULESETS] : [RULESETS, PROTECTION]);
  });
}
