// Starts hive: test
import assert from "node:assert/strict";
import { lockRun, saveRun } from "../../src/card/run-file.ts";
import { git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { hiveTest, test } from "../dispatching.ts";
import { clonedRepo, commands, fakeGhIssues, ghLink, newRun } from "../fake-claude.ts";

/** A just whose tests fail with one test on their first run, and pass on each after it, with nothing changed in between. */
const FAILS_ONCE = `ran="$(dirname "$0")/ran"
if [ -e "$ran" ]; then echo "passed a test" >> "$HIVE_TESTS_REPORT"; exit 0; fi
touch "$ran"
printf "failed a test\\n  test/a.test.ts:3\\n  it broke\\n" >> "$HIVE_TESTS_REPORT"
exit 1`;

const TITLE = "Fix the flaky test: a test";
/** What gh prints when asked for the open issues of acme/api, which has none, for the repo with its label Flow/research, and once it has made the issue 21. */
const NO_OPEN = JSON.stringify({ data: { repository: { nameWithOwner: "acme/api", viewerPermission: "WRITE", issues: { nodes: [], pageInfo: { hasNextPage: false } } } } });
const HOME = JSON.stringify({ data: { repository: { id: "home", nameWithOwner: "acme/api", viewerPermission: "WRITE", label: { id: "research", name: "Flow/research" } } } });
/** The issue's title as GitHub has it once someone has put control characters in it. */
const MADE = JSON.stringify({ data: { createIssue: { issue: { id: "id-21", number: 21, title: `${TITLE}\x1b[2J`, url: ghLink(21), state: "OPEN" } } } });

/** Each row is what gh does, and what the second run of the tests says of the flaky test on stderr, with a sign for each control character that others wrote. */
const FILED: [what: string, gh: (string | Error)[], said: RegExp][] = [
  ["gh makes the issue", [NO_OPEN, HOME, MADE], new RegExp(`^The tests failed on this same code in an earlier run, so test/a\\.test\\.ts > a test is flaky, and hive made it an issue: #21 ${TITLE}␛\\[2J, ${ghLink(21)}$`, "m")],
  ["gh fails", [new Error("It is \x1b[2J down.")], /^hive couldn't file the tests that failed on this same code in an earlier run as cards: .*It is ␛\[2J down\..*$/m],
];

for (const [what, gh, said] of FILED) {
  test(`when a card's tests fail and then pass on the same code, and ${what}, the second hive test says so, and ends as the tests did`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("justfile");
    commitToOrigin("hive.yaml", "issues: github\n");
    git(checkout, "pull", "--quiet");
    const card = makeWorktree(checkout, "A card");
    saveRun(newRun("A card", card.folder));
    t.after(lockRun(card.folder)!);
    commands(t, { just: FAILS_ONCE });
    const calls = fakeGhIssues(t, gh).calls;

    const first = hiveTest(card.folder);
    assert.equal(first.status, 1, first.stderr);
    assert.deepEqual(calls(), [], "a failed run files nothing");
    const second = hiveTest(card.folder);
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stderr, said);
    assert.equal(second.stderr.split("\n").filter((line) => /flaky|couldn't file/.test(line)).length, 1, second.stderr);
  });
}
