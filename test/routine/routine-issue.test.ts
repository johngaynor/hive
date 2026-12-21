// Starts hive: do
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { KEY, linearIssue } from "../fake-claude.ts";
import { FIX, FROM, afterReport, endedIn, ghOpen, hive, withPlace } from "./routine-shared.ts";
import type { Place } from "./routine-shared.ts";

/** Linear with an open issue that an earlier run of the routine made. */
const OPEN = { "issues(": { data: { issues: { nodes: [{ ...linearIssue({ number: 7, title: "Fix the flaky tests", text: `One is flaky.\n\n${FROM}` }), createdAt: "2026-01-01T10:00:00.000Z" }] } } } };

/** Does flaky-tests as withPlace has it, not in a chat, and gives back what it said and asked the tracker. For a card that is put in an issue without a start, or none. */
function makesIssue(t: TestContext, has: Record<string, object> = {}, key: string | undefined = KEY, card: typeof FIX | null = FIX, place: Place = "LAB") {
  const { checkout, asked } = withPlace(t, has, key, card, place);
  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  return { status, stderr, ...afterReport(stdout), asked, became: endedIn(checkout).card };
}

/** What hive asked the tracker to make, such as `issueCreate`. */
const madeOf = (asked: { query: string }[]) => asked.flatMap(({ query }) => /\w+Create|createIssue|addComment/.exec(query)?.[0] ?? []);

test("when the routine's issue is still open, hive do adds the card to it as a comment, prints its link, and makes no issue", (t) => {
  const { status, stderr, after, kept, asked, became } = makesIssue(t, OPEN);
  assert.deepEqual([status, stderr], [0, ""]);
  assert.deepEqual(became, { what: "added", issue: { name: "LAB-7", title: "Fix the flaky tests", link: "https://linear.app/acme/issue/LAB-7" } });
  assert.equal(after, "\nhive added what it found to the routine's open issue, as a comment: LAB-7 Fix the flaky tests, https://linear.app/acme/issue/LAB-7\n");
  assert.deepEqual(madeOf(asked()), ["commentCreate"]);
  const { issue, text } = asked().at(-1)!.variables;
  assert.equal(issue, "id-7");
  assert.ok(String(text).startsWith(`${FIX.text}\n\n`) && String(text).includes(kept), String(text));
});

const DOWN = { errors: [{ message: "It is down." }] };
/** Each row is why the card can't be put in an issue: what the tracker says, the key for Linear, what hive says, and what it had asked the tracker to make. It is for Linear, unless `place` says otherwise. */
const NOT_PUT: [what: string, has: Record<string, object>, key: string | undefined, why: RegExp, made: string[], place?: "github"][] = [
  ["there is no key", {}, "", /LINEAR_API_KEY isn't set/, []],
  ["Linear can't be asked for the open issue", { "issues(": DOWN }, KEY, /It is down\./, []],
  ["Linear gives an error for the comment", { ...OPEN, "commentCreate(": DOWN }, KEY, /LAB-7 Fix the flaky tests, https:\/\/linear\.app\/acme\/issue\/LAB-7: It is down\./, ["commentCreate"]],
  ["Linear doesn't add the comment", { ...OPEN, "commentCreate(": { data: { commentCreate: { success: false } } } }, KEY, /LAB-7 Fix the flaky tests, https:\/\/linear\.app\/acme\/issue\/LAB-7: it gave no reason/, ["commentCreate"]],
  ["Linear has no such team", { "teams(": { data: { teams: { nodes: [] } } } }, KEY, /no team with the key LAB/, []],
  ["Linear doesn't make the issue", { "issueCreate(": DOWN }, KEY, /It is down\./, ["issueCreate"]],
  ["the account that gh is signed in as may only read the repo", { "issues(": ghOpen("READ") }, KEY, /can't manage the issues of acme\/api/, [], "github"],
];

for (const [what, has, key, why, made, place] of NOT_PUT) {
  test(`when ${what}, hive do says why the card is in no issue, prints it, keeps the report and fails`, (t) => {
    const { status, stderr, after, kept, asked, became } = makesIssue(t, has, key, FIX, place);
    assert.equal(status, 1);
    assert.equal(became?.what, "failed");
    assert.match((became as { why: string }).why, why);
    assert.match(stderr, /^hive couldn't put the card in an issue, so do that yourself, as a comment if this routine has an open one\. /);
    assert.match(stderr, why);
    assert.ok(after.startsWith(`\nThe card to make, with the label Flow/research:\n\n${FIX.title}\n\n${FIX.text}\n\n`) && after.includes(kept), after);
    assert.deepEqual(madeOf(asked()), made);
  });
}

test("when the agent finds nothing to do, hive do says in one line that there is no card to make, and asks Linear nothing", (t) => {
  const { status, stderr, after, asked, became } = makesIssue(t, OPEN, KEY, null);
  assert.deepEqual([status, stderr, became], [0, "", { what: "none" }]);
  assert.equal(after, "\nThere is no card to make.\n");
  assert.deepEqual(asked(), []);
});
