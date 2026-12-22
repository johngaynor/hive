// Starts hive: log
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { NOTHING_LOGGED, summary } from "../../src/card/log-summary.ts";
import type { Entry } from "../../src/card/log.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { clonedRepo, inSpace, linkSecondRepo } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";

const CLI = path.join(import.meta.dirname, "../../src/cli.ts");

/** A line of the log, with the time that every line has. */
function line(entry: Partial<Entry> & Pick<Entry, "step" | "event">): string {
  return JSON.stringify({ time: "2026-12-20T09:00:00.000Z", ...entry });
}

/** The done lines of `card` as it goes through `steps`, the last of which is only where it goes. They have no seconds, so the steps get no line. */
function moves(card: string, steps: string[]): string[] {
  return steps.slice(1).map((next, i) => line({ card, run: "1", step: steps[i]!, event: "done", next }));
}

/** No send-back, finding, question, failed run of the tests or flaky run. */
const NONE = ["", "Sent back to an earlier step: 0 times, on 0 cards", "Findings: 0", "Asked the human: 0 times, on 0 cards", "Test runs that failed: 0, on 0 cards", "Flaky runs: 0"];

/** The trees of two contents of a checkout. */
const [T1, T2] = ["a".repeat(40), "b".repeat(40)];

/** Each row is what the log has, and what hive log says of it. The steps' lines are what the README's jq line gave, with the dollars always in cents. */
const LOGS: [what: string, lines: string[], said: string[]][] = [
  [
    "steps with and without a cost, one of 0 seconds, lines that only started, the tests of a step, and minutes and cents that are a half",
    [
      line({ card: "a", run: "1", step: "plan", event: "started" }),
      line({ card: "a", run: "1", step: "plan", event: "done", next: "build", seconds: 90, cost: 0.125 }),
      line({ card: "a", run: "1", step: "plan", event: "done", next: "build", seconds: 0, cost: 0.25 }),
      line({ card: "a", run: "1", step: "build", event: "started" }),
      line({ card: "a", run: "1", step: "build/tests", event: "started" }),
      line({ card: "a", run: "1", step: "build/tests", event: "passed", seconds: 600, tests: 12 }),
      line({ card: "a", run: "1", step: "build", event: "killed", seconds: 29 }),
      line({ card: "a", run: "1", step: "review", event: "done", next: "pr", seconds: 120, cost: 1 }),
    ],
    ["build: 1 runs, 0 minutes, $0.00", "build/tests: 1 runs, 10 minutes, $0.00", "plan: 2 runs, 2 minutes, $0.38", "review: 1 runs, 2 minutes, $1.00", ...NONE],
  ],
  [
    "send-backs, questions and failed tests, on runs of one card name, one of which never finished build, and a routine",
    [
      line({ card: "a", run: "1", step: "build", event: "done", next: "review" }),
      line({ card: "a", run: "2", step: "build", event: "done", next: "review" }),
      line({ card: "a", run: "3", step: "review", event: "done", next: "build" }),
      line({ card: "a", run: "1", step: "review", event: "done", next: "build", seconds: 60, cost: 0.5 }),
      line({ card: "a", run: "2", step: "review", event: "done", next: "build", seconds: 60, cost: 0.5 }),
      line({ card: "a", run: "2", step: "review", event: "done", next: "pr", seconds: 60, cost: 0.5 }),
      line({ card: "b", run: "1", step: "plan", event: "needs-human", seconds: 60 }),
      line({ card: "b", run: "1", step: "build", event: "needs-human", seconds: 60 }),
      line({ card: "a", run: "1", step: "build/tests", event: "failed", seconds: 60 }),
      line({ step: "flaky-tests/tests", event: "failed", seconds: 60 }),
    ],
    [
      "build: 1 runs, 1 minutes, $0.00",
      "build/tests: 1 runs, 1 minutes, $0.00",
      "flaky-tests/tests: 1 runs, 1 minutes, $0.00",
      "plan: 1 runs, 1 minutes, $0.00",
      "review: 3 runs, 3 minutes, $1.50",
      "",
      "Sent back from review to build: 2 times, on 2 cards",
      "Findings: 0",
      "Asked the human: 2 times, on 1 card",
      "Test runs that failed: 2, on 1 card",
      "Flaky runs: 0",
    ],
  ],
  [
    "two docs cards sent back from proofread to draft, and on again",
    ["x", "y"].flatMap((card) => moves(card, ["draft", "proofread", "draft", "proofread", "publish", "end"])),
    ["", "Sent back from proofread to draft: 2 times, on 2 cards", ...NONE.slice(2)],
  ],
  [
    "a card of the default factory sent back from review twice, from qa and from pr, and on again each time",
    moves("a", ["build", "review", "build", "review", "build", "review", "qa", "build", "review", "qa", "pr", "review", "qa", "pr", "end"]),
    [
      "",
      "Sent back from review to build: 2 times, on 1 card",
      "Sent back from pr to review: 1 time, on 1 card",
      "Sent back from qa to build: 1 time, on 1 card",
      ...NONE.slice(2),
    ],
  ],
  [
    "a card sent back from one step to two others, as often to each",
    moves("a", ["a", "b", "c", "b", "c", "a", "end"]),
    ["", "Sent back from c to a: 1 time, on 1 card", "Sent back from c to b: 1 time, on 1 card", ...NONE.slice(2)],
  ],
  [
    "one flaky run",
    [
      line({ card: "a", run: "1", step: "build/tests", event: "started", tree: T1 }),
      line({ card: "a", run: "1", step: "build/tests", event: "failed", seconds: 60, tree: T1, failedTests: [{ name: "a test", file: "test/a.test.ts" }] }),
      line({ card: "a", run: "1", step: "build/tests", event: "started", tree: T1 }),
      line({ card: "a", run: "1", step: "build/tests", event: "passed", seconds: 60, tree: T1 }),
    ],
    ["build/tests: 2 runs, 2 minutes, $0.00", "", "Sent back to an earlier step: 0 times, on 0 cards", "Findings: 0", "Asked the human: 0 times, on 0 cards", "Test runs that failed: 1, on 1 card", "Flaky runs: 1, on 1 card"],
  ],
  [
    "flaky runs on a card, in a routine and twice before one pass, beside runs that aren't flaky",
    [
      // Flaky: a failure, then a pass on the same tree, in another step of the same run.
      line({ card: "a", run: "1", step: "build/tests", event: "failed", seconds: 60, tree: T1 }),
      line({ card: "a", run: "1", step: "pr/tests", event: "passed", seconds: 60, tree: T1 }),
      // In a routine.
      line({ step: "flaky-tests/tests", event: "failed", seconds: 60, tree: T1 }),
      line({ step: "flaky-tests/tests", event: "passed", seconds: 60, tree: T1 }),
      // Twice before one pass.
      line({ card: "b", run: "1", step: "build/tests", event: "failed", seconds: 60, tree: T2 }),
      line({ card: "b", run: "1", step: "build/tests", event: "failed", seconds: 60, tree: T2 }),
      line({ card: "b", run: "1", step: "build/tests", event: "passed", seconds: 60, tree: T2 }),
      // Not flaky: a failure of areas then a pass, and a failure then a pass of areas.
      line({ card: "c", run: "1", step: "build/tests", event: "failed", seconds: 60, tree: T1, areas: ["tests"] }),
      line({ card: "c", run: "1", step: "build/tests", event: "passed", seconds: 60, tree: T1 }),
      line({ card: "d", run: "1", step: "build/tests", event: "failed", seconds: 60, tree: T1 }),
      line({ card: "d", run: "1", step: "build/tests", event: "passed", seconds: 60, tree: T1, areas: ["tests"] }),
      // A pass with another tree.
      line({ card: "e", run: "1", step: "build/tests", event: "failed", seconds: 60, tree: T1 }),
      line({ card: "e", run: "1", step: "build/tests", event: "passed", seconds: 60, tree: T2 }),
      // A pass in another run of the same card name, and a pass of another routine.
      line({ card: "f", run: "1", step: "build/tests", event: "failed", seconds: 60, tree: T1 }),
      line({ card: "f", run: "2", step: "build/tests", event: "passed", seconds: 60, tree: T1 }),
      line({ step: "other/tests", event: "failed", seconds: 60, tree: T2 }),
      line({ card: "g", run: "1", step: "build/tests", event: "passed", seconds: 60, tree: T2 }),
      // A pass before the failure, and a run that was stopped, which has only its started line.
      line({ card: "h", run: "1", step: "build/tests", event: "passed", seconds: 60, tree: T1 }),
      line({ card: "h", run: "1", step: "build/tests", event: "failed", seconds: 60, tree: T1 }),
      line({ card: "h", run: "1", step: "build/tests", event: "started", tree: T1 }),
      // Lines from before the tree was logged.
      line({ card: "i", run: "1", step: "build/tests", event: "failed", seconds: 60 }),
      line({ card: "i", run: "1", step: "build/tests", event: "passed", seconds: 60 }),
    ],
    [
      "build/tests: 17 runs, 17 minutes, $0.00",
      "flaky-tests/tests: 2 runs, 2 minutes, $0.00",
      "other/tests: 1 runs, 1 minutes, $0.00",
      "pr/tests: 1 runs, 1 minutes, $0.00",
      "",
      "Sent back to an earlier step: 0 times, on 0 cards",
      "Findings: 0",
      "Asked the human: 0 times, on 0 cards",
      "Test runs that failed: 11, on 8 cards",
      "Flaky runs: 4, on 2 cards",
    ],
  ],
  [
    "the tests of a step that waited for a machine, on some of its lines, beside a routine's that have no wait, and waiting minutes that are a half",
    [
      line({ card: "a", run: "1", step: "build/tests", event: "passed", seconds: 120, waited: 0, cpu: 200 }),
      line({ card: "a", run: "1", step: "build/tests", event: "failed", seconds: 240, waited: 90, cpu: 150.5 }),
      line({ card: "a", run: "1", step: "build/tests", event: "passed", seconds: 60 }),
      line({ step: "flaky-tests/tests", event: "passed", seconds: 60, cpu: 80 }),
    ],
    [
      "build/tests: 3 runs, 7 minutes, 2 of them waiting, $0.00",
      "flaky-tests/tests: 1 runs, 1 minutes, $0.00",
      "",
      "Sent back to an earlier step: 0 times, on 0 cards",
      "Findings: 0",
      "Asked the human: 0 times, on 0 cards",
      "Test runs that failed: 1, on 1 card",
      "Flaky runs: 0",
    ],
  ],
  [
    "one kind of finding, in two spellings on two cards, beside a line of an older hive with none and lines whose findings are malformed",
    [
      line({ card: "a", run: "1", step: "review", event: "done", next: "build", seconds: 60, findings: [{ grade: "Important", class: "missing error check" }] }),
      line({ card: "b", run: "1", step: "review", event: "done", next: "build", seconds: 60, findings: [{ grade: "important", class: "Missing Error Check" }] }),
      line({ card: "c", run: "1", step: "review", event: "done", next: "pr", seconds: 60 }),
      JSON.stringify({ time: "2026-12-20T09:00:00.000Z", card: "d", run: "1", step: "review", event: "done", seconds: 60, findings: "missing error check" }),
      JSON.stringify({ time: "2026-12-20T09:00:00.000Z", card: "e", run: "1", step: "review", event: "done", seconds: 60, findings: [null, ["Important", "x"], { grade: 1, class: "x" }, { grade: "Minor" }] }),
    ],
    [
      "review: 5 runs, 5 minutes, $0.00",
      "",
      "Sent back to an earlier step: 0 times, on 0 cards",
      "Findings: 2, on 2 cards",
      "  2 Important: missing error check",
      "Asked the human: 0 times, on 0 cards",
      "Test runs that failed: 0, on 0 cards",
      "Flaky runs: 0",
    ],
  ],
  [
    "kinds of finding that tie on count, given out of order",
    [
      line({
        card: "a",
        run: "1",
        step: "review",
        event: "done",
        next: "build",
        seconds: 60,
        findings: [
          { grade: "Minor", class: "B" },
          { grade: "Important", class: "z" },
          { grade: "Not met", class: "test missing" },
          { grade: "minor", class: "a" },
          { grade: "important", class: "a" },
          { grade: "Not met", class: "test missing" },
        ],
      }),
    ],
    [
      "review: 1 runs, 1 minutes, $0.00",
      "",
      "Sent back to an earlier step: 0 times, on 0 cards",
      "Findings: 6, on 1 card",
      "  2 Not met: test missing",
      "  1 important: a",
      "  1 Important: z",
      "  1 minor: a",
      "  1 Minor: B",
      "Asked the human: 0 times, on 0 cards",
      "Test runs that failed: 0, on 0 cards",
      "Flaky runs: 0",
    ],
  ],
  [
    "11 kinds of finding",
    [
      line({
        card: "a",
        run: "1",
        step: "review",
        event: "done",
        next: "build",
        seconds: 60,
        findings: Array.from({ length: 11 }, (_, i) => ({ grade: "Minor", class: `kind ${String(i + 1).padStart(2, "0")}` })),
      }),
    ],
    [
      "review: 1 runs, 1 minutes, $0.00",
      "",
      "Sent back to an earlier step: 0 times, on 0 cards",
      "Findings: 11, on 1 card",
      ...Array.from({ length: 10 }, (_, i) => `  1 Minor: kind ${String(i + 1).padStart(2, "0")}`),
      "  and 1 more kind",
      "Asked the human: 0 times, on 0 cards",
      "Test runs that failed: 0, on 0 cards",
      "Flaky runs: 0",
    ],
  ],
  [
    "findings that say who found them first, one finder in two spellings, beside findings that don't say it or whose by is no text",
    [
      line({
        card: "a",
        run: "1",
        step: "review",
        event: "done",
        next: "build",
        seconds: 60,
        findings: [
          { grade: "Minor", class: "x", by: "tests" },
          { grade: "Important", class: "x", by: "tests" },
          { grade: "Important", class: "x", by: "defects" },
          { grade: "Important", class: "x", by: "defects" },
          { grade: "Important", class: "x" },
        ],
      }),
      line({ card: "b", run: "1", step: "review", event: "done", next: "build", seconds: 60, findings: [{ grade: "important", class: "x", by: "Defects" }] }),
      JSON.stringify({
        time: "2026-12-20T09:00:00.000Z",
        card: "c",
        run: "1",
        step: "review",
        event: "done",
        seconds: 60,
        findings: [1, null, " "].map((by) => ({ grade: "Important", class: "x", by })),
      }),
    ],
    [
      "review: 3 runs, 3 minutes, $0.00",
      "",
      "Sent back to an earlier step: 0 times, on 0 cards",
      "Findings: 9, on 3 cards",
      "  8 Important: x",
      "  1 Minor: x",
      "  Found first by defects: 3 Important, on 2 cards",
      "  Found first by tests: 1 Important, on 1 card",
      "  Found first by tests: 1 Minor, on 1 card",
      "Asked the human: 0 times, on 0 cards",
      "Test runs that failed: 0, on 0 cards",
      "Flaky runs: 0",
    ],
  ],
  ["no line", [], [NOTHING_LOGGED]],
  ["only blank lines", ["", "  ", ""], [NOTHING_LOGGED]],
  ["only a line that was cut off", ['{"time":"2026-12-1'], [NOTHING_LOGGED, "", "1 line of the log couldn't be read, and was skipped."]],
  [
    "lines that are no entry, beside one that is",
    ['{"time":"2026-12-1', "[1]", '"text"', "null", '{"step":1,"event":"done"}', line({ card: "a", run: "1", step: "plan", event: "done", seconds: 60, cost: 2 })],
    ["plan: 1 runs, 1 minutes, $2.00", ...NONE, "", "5 lines of the log couldn't be read, and were skipped."],
  ],
];

for (const [what, lines, said] of LOGS) {
  test(`hive log sums up a log with ${what}`, () => {
    assert.equal(summary([...lines, ""].join("\n")), said.join("\n"));
  });
}

test("hive log, in a card's worktree, says that nothing is logged until there is a log in git's common folder, and then sums it up", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const log = () => spawnSync(process.execPath, [CLI, "log"], { cwd: folder, encoding: "utf8" });
  const before = log();
  assert.deepEqual([before.status, before.stdout], [0, `${NOTHING_LOGGED}\n`]);
  const lines = [
    line({ card: "a-card", run: "1", step: "plan", event: "needs-human", seconds: 120, cost: 0.5 }),
    line({ card: "a-card", run: "1", step: "build", event: "done", next: "review" }),
    line({ card: "a-card", run: "1", step: "review", event: "done", next: "build", seconds: 60, cost: 1, findings: [{ grade: "Minor", class: "unclear name", by: "defects" }] }),
  ];
  writeFileSync(path.join(checkout, ".git/hive-log.jsonl"), `${lines.join("\n")}\n`);
  const { status, stdout } = log();
  assert.deepEqual([status, stdout.split("\n")], [0, ["plan: 1 runs, 2 minutes, $0.50", "review: 1 runs, 1 minutes, $1.00", "", "Sent back from review to build: 1 time, on 1 card", "Findings: 1, on 1 card", "  1 Minor: unclear name", "  Found first by defects: 1 Minor, on 1 card", "Asked the human: 1 time, on 1 card", "Test runs that failed: 0, on 0 cards", "Flaky runs: 0", ""]]);
});

/** Each row is how many repos a space has, and what hive log prints in its folder, given what it prints in the main folder of each repo, in the order of their names, and the name of the first one linked. */
const SPACES: [repos: string, count: number, prints: (said: string[], own: string) => string][] = [
  ["one repo, what it prints in that repo's main folder", 1, ([own]) => own!],
  ["two repos, what it prints in the main folder of each, by name, under its name, also when one has nothing logged", 2, ([api, own], name) => `api:\n${api}\n${name}:\n${own}`],
];
for (const [what, count, prints] of SPACES) {
  test(`hive log prints, in the folder of a space with ${what}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    writeFileSync(path.join(checkout, ".git/hive-log.jsonl"), `${line({ card: "a-card", run: "1", step: "plan", event: "done", seconds: 60, cost: 2 })}\n`);
    const space = inSpace(t, checkout); // Its link is called hive-…, so api comes before it, though it is linked after it.
    const repos = count === 1 ? [checkout] : linkSecondRepo(t, space, checkout);
    const said = repos.map((repo) => hive(repo, "log").stdout);
    assert.match(said.at(-1)!, /^plan: 1 runs, 1 minutes, \$2\.00\n/);
    if (count === 2) assert.equal(said[0], `${NOTHING_LOGGED}\n`);
    const { status, stdout, stderr } = hive(space, "log");
    assert.deepEqual([status, stdout, stderr], [0, prints(said, path.basename(path.dirname(checkout))), ""]);
  });
}
