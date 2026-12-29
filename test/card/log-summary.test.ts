// Starts hive: log
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { NOTHING_LOGGED, summary } from "../../src/card/log-summary.ts";
import type { Entry } from "../../src/card/log.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { clonedRepo, commands, inSpace, linkLost, linkSecondRepo, whyRefused } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";

const CLI = path.join(import.meta.dirname, "../../src/cli.ts");

/** Runs hive log in `cwd`, as a person would. */
function hiveLog(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, "log", ...args], { cwd, encoding: "utf8" });
}

/** A line of the log, with the time that every line has. */
function line(entry: Partial<Entry> & Pick<Entry, "step" | "event">): string {
  return JSON.stringify({ time: "2026-12-20T09:00:00.000Z", ...entry });
}

/** A log with one step. */
const LOGGED = `${line({ card: "a-card", run: "1", step: "plan", event: "done", seconds: 60, cost: 2 })}\n`;

/** The done lines of `card` as it goes through `steps`, the last of which is only where it goes. They have no seconds, so the steps get no line. */
function moves(card: string, steps: string[]): string[] {
  return steps.slice(1).map((next, i) => line({ card, run: "1", step: steps[i]!, event: "done", next }));
}

/** No send-back, finding, question, failed run of the tests or flaky run. */
const NONE = ["", "Sent back to an earlier step: 0 times, on 0 cards", "Findings: 0", "Asked the human: 0 times, on 0 cards", "Test runs that failed: 0, on 0 cards", "Flaky runs: 0"];

/** The trees of two contents of a checkout. */
const [T1, T2] = ["a".repeat(40), "b".repeat(40)];

/** Two commits that an import file named, one after the other. */
const [OLDER, NEWER] = [`9f0c2aa${"0".repeat(33)}`, `2431b93${"0".repeat(33)}`];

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
    "a step that the human has taken over four times and has now, beside its own runs, a send-back, a question and a failed run of its tests",
    [
      line({ card: "a", run: "1", step: "build", event: "done", next: "review", seconds: 600, cost: 1 }),
      line({ card: "a", run: "1", step: "review", event: "done", next: "build", seconds: 60, cost: 0.5 }),
      line({ card: "a", run: "1", step: "build/tests", event: "failed", seconds: 120 }),
      line({ card: "a", run: "1", step: "build", event: "needs-human", seconds: 300, cost: 0.25 }),
      line({ card: "a", run: "1", step: "build/taken", event: "started" }),
      line({ card: "a", run: "1", step: "build/taken", event: "ended", seconds: 1200, session: "main" }),
      line({ card: "a", run: "1", step: "build/taken", event: "started" }),
      line({ card: "a", run: "1", step: "build/taken", event: "ended", seconds: 1230, session: "main" }),
      line({ card: "a", run: "1", step: "build/taken", event: "started" }),
      line({ card: "a", run: "1", step: "build/taken", event: "killed", seconds: 30 }),
      line({ card: "a", run: "1", step: "build/taken", event: "started" }),
    ],
    [
      "build: 2 runs, 15 minutes, $1.25",
      "build/taken: 3 runs, 41 minutes, $0.00",
      "build/tests: 1 runs, 2 minutes, $0.00",
      "review: 1 runs, 1 minutes, $0.50",
      "",
      "Sent back from review to build: 1 time, on 1 card",
      "Findings: 0",
      "Asked the human: 1 time, on 1 card",
      "Test runs that failed: 1, on 1 card",
      "Flaky runs: 0",
    ],
  ],
  [
    "two docs cards sent back from proofread to draft, and on again",
    ["x", "y"].flatMap((card) => moves(card, ["draft", "proofread", "draft", "proofread", "publish", "end"])),
    ["", "Sent back from proofread to draft: 2 times, on 2 cards", ...NONE.slice(2)],
  ],
  [
    "a card sent back from review twice, from qa and from pr, and on again each time",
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
    "the tests of a step that waited for a machine, for their turn with no dispatcher and for nothing, beside a routine's that waited only for their turn",
    [
      line({ card: "a", run: "1", step: "build/tests", event: "passed", seconds: 240, waited: 60, cpu: 200 }),
      line({ card: "a", run: "1", step: "build/tests", event: "passed", seconds: 600, turn: 240, cpu: 200 }),
      line({ card: "a", run: "1", step: "build/tests", event: "passed", seconds: 60, cpu: 200 }),
      line({ step: "flaky-tests/tests", event: "passed", seconds: 180, turn: 120, cpu: 80 }),
    ],
    [
      "build/tests: 3 runs, 15 minutes, 5 of them waiting, $0.00",
      "flaky-tests/tests: 1 runs, 3 minutes, 2 of them waiting, $0.00",
      "",
      "Sent back to an earlier step: 0 times, on 0 cards",
      "Findings: 0",
      "Asked the human: 0 times, on 0 cards",
      "Test runs that failed: 0, on 0 cards",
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
  [
    "the scores of two scorers, in two rounds and under two import commits, the older of which sorts last, beside a scorer with no import",
    [
      line({ card: "a", run: "1", step: "build/score", event: "scored", scorer: "Tone", round: 1, passed: false }),
      line({ card: "a", run: "1", step: "plan/score", event: "started", scorer: "Plan quality", round: 1, imports: { base: NEWER } }),
      line({ card: "a", run: "1", step: "plan/score", event: "scored", scorer: "Plan quality", round: 1, imports: { base: OLDER }, passed: false }),
      line({ card: "a", run: "1", step: "plan/score", event: "scored", scorer: "Plan quality", round: 2, imports: { base: OLDER }, passed: true }),
      line({ card: "b", run: "1", step: "plan/score", event: "scored", scorer: "Plan quality", round: 1, imports: { base: NEWER }, passed: true }),
      line({ card: "c", run: "1", step: "plan/score", event: "scored", scorer: "Plan quality", round: 1, imports: { base: NEWER }, passed: true }),
    ],
    [
      ...NONE.slice(0, 3),
      "Scores: 5, on 3 cards",
      "  Plan quality: 3 of 4 passed, 75%, 2 of 3 in round 1",
      "    under base 9f0c2aa: 1 of 2 passed",
      "    under base 2431b93: 2 of 2 passed",
      "  Tone: 0 of 1 passed, 0%, 0 of 1 in round 1",
      ...NONE.slice(3),
    ],
  ],
  [
    "scores of one scorer in two steps and under two import files, one from before hive kept the round, beside a scorer whose name differs only in its capitals",
    [
      line({ card: "a", run: "1", step: "plan/score", event: "scored", scorer: "Tone", round: 1, imports: { team: NEWER, base: OLDER }, passed: true }),
      line({ card: "b", run: "1", step: "build/score", event: "scored", scorer: "Tone", round: 1, imports: { base: OLDER }, passed: true }),
      line({ card: "c", run: "1", step: "plan/score", event: "scored", scorer: "Tone", passed: false }),
      line({ card: "a", run: "1", step: "plan/score", event: "scored", scorer: "tone", round: 1, passed: false }),
    ],
    [
      ...NONE.slice(0, 3),
      "Scores: 4, on 3 cards",
      "  Tone: 2 of 3 passed, 67%, 2 of 2 in round 1",
      "    under base 9f0c2aa: 2 of 2 passed",
      "    under team 2431b93: 1 of 1 passed",
      "  tone: 0 of 1 passed, 0%, 0 of 1 in round 1",
      ...NONE.slice(3),
    ],
  ],
  [
    "a score beside scored lines with no scorer or that don't say whether it passed, and scores whose imports are malformed",
    [
      line({ card: "a", run: "1", step: "plan/score", event: "scored", scorer: "Tone", round: 1, imports: { base: OLDER }, passed: true }),
      line({ card: "b", run: "1", step: "plan/score", event: "scored", round: 1, passed: true }),
      line({ card: "c", run: "1", step: "plan/score", event: "scored", scorer: "Tone", round: 1 }),
      ...[
        { card: "d", passed: "yes" },
        { card: "e", passed: true, imports: [NEWER] },
        { card: "f", passed: true, imports: "base" },
        { card: "g", passed: true, imports: null },
        { card: "h", passed: false, imports: { base: 1, team: NEWER } },
      ].map((entry) => JSON.stringify({ time: "2026-12-20T09:00:00.000Z", run: "1", step: "plan/score", event: "scored", scorer: "Tone", round: 1, ...entry })),
    ],
    [
      ...NONE.slice(0, 3),
      "Scores: 5, on 5 cards",
      "  Tone: 4 of 5 passed, 80%, 4 of 5 in round 1",
      "    under base 9f0c2aa: 1 of 1 passed",
      "    under team 2431b93: 0 of 1 passed",
      ...NONE.slice(3),
    ],
  ],
  [
    "a score of a scorer whose name has a line break and a tab, which stays on its line",
    [line({ card: "a", run: "1", step: "plan/score", event: "scored", scorer: "Tone\nFlaky runs:\t0", round: 1, passed: true })],
    [...NONE.slice(0, 3), "Scores: 1, on 1 card", "  Tone␊Flaky runs:␉0: 1 of 1 passed, 100%, 1 of 1 in round 1", ...NONE.slice(3)],
  ],
  [
    "two judges that crashed on one card, beside scores of the same scorer on two others, a judge that was killed and a step that crashed",
    [
      line({ card: "a", run: "1", step: "plan", event: "crashed", why: "It broke." }),
      line({ card: "a", run: "1", step: "plan/score", event: "scored", scorer: "Tone", round: 1, passed: false }),
      line({ card: "a", run: "1", step: "plan/score", event: "scored", scorer: "Tone", round: 2, passed: true }),
      line({ card: "b", run: "1", step: "plan/score", event: "scored", scorer: "Tone", round: 1, passed: true }),
      line({ card: "c", run: "1", step: "plan/score", event: "crashed", scorer: "Tone", round: 1, why: "It broke." }),
      line({ card: "c", run: "1", step: "plan/score", event: "crashed", scorer: "Tone", round: 2, why: "It broke." }),
      line({ card: "d", run: "1", step: "plan/score", event: "killed", scorer: "Tone", round: 1 }),
    ],
    [...NONE.slice(0, 3), "Scores: 3, on 2 cards", "  Tone: 2 of 3 passed, 67%, 1 of 2 in round 1", "  Judges that crashed: 2, on 1 card", ...NONE.slice(3)],
  ],
  [
    "a judge that crashed and one that was killed, and no score",
    [
      line({ card: "a", run: "1", step: "plan/score", event: "crashed", scorer: "Tone", round: 1, why: "It broke." }),
      line({ card: "a", run: "1", step: "build/score", event: "killed", scorer: "Tone", round: 1 }),
    ],
    NONE,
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
  const before = hiveLog(folder);
  assert.deepEqual([before.status, before.stdout], [0, `${NOTHING_LOGGED}\n`]);
  const lines = [
    line({ card: "a-card", run: "1", step: "plan", event: "needs-human", seconds: 120, cost: 0.5 }),
    line({ card: "a-card", run: "1", step: "build", event: "done", next: "review" }),
    line({ card: "a-card", run: "1", step: "review", event: "done", next: "build", seconds: 60, cost: 1, findings: [{ grade: "Minor", class: "unclear name", by: "defects" }] }),
  ];
  writeFileSync(path.join(checkout, ".git/hive-log.jsonl"), `${lines.join("\n")}\n`);
  const { status, stdout } = hiveLog(folder);
  assert.deepEqual([status, stdout.split("\n")], [0, ["plan: 1 runs, 2 minutes, $0.50", "review: 1 runs, 1 minutes, $1.00", "", "Sent back from review to build: 1 time, on 1 card", "Findings: 1, on 1 card", "  1 Minor: unclear name", "  Found first by defects: 1 Minor, on 1 card", "Asked the human: 1 time, on 1 card", "Test runs that failed: 0, on 0 cards", "Flaky runs: 0", ""]]);
});

/** Has git refuse the repo in `checkout`, as it does for one that another user owns. */
function gitRefuses(t: TestContext, checkout: string): void {
  const { PATH } = process.env;
  commands(t, { git: `case "$(pwd -P) $*" in "${checkout} "*--show-toplevel*) echo 'fatal: detected dubious ownership' >&2; exit 128 ;; esac\nPATH="${PATH}" exec git "$@"` });
}

/** Each row is what else holds of a space with two repos, what makes it so, given the space's folder and the main folders of its repos, by name, which may give back a function that undoes it, why hive can't open the first repo, api, given its main folder and the space's folder, or null when it can, and the exit code. */
const SPACES: [what: string, set: (t: TestContext, space: string, api: string, own: string) => (() => void) | void, closed: ((api: string, space: string) => string) | null, code: number][] = [
  ["one has nothing logged", () => {}, null, 0],
  ["one is linked again after both", (_, space, __, own) => symlinkSync(own, path.join(space, "repos/web")), null, 0],
  ["a third link leads to a folder that is gone", (_, space, __, own) => symlinkSync(path.join(own, "gone"), path.join(space, "repos/web")), null, 0],
  ["a third link leads to a folder that is no checkout", (_, space, __, own) => symlinkSync(path.dirname(own), path.join(space, "repos/web")), null, 0],
  [
    "the main folder of one can't be opened",
    (_, __, api) => {
      chmodSync(api, 0o000);
      return () => chmodSync(api, 0o755);
    },
    (api) => `EACCES: permission denied, lstat '${api}/.git'`,
    1,
  ],
  ["git refuses one, as for its owner", (t, _, api) => gitRefuses(t, api), () => "fatal: detected dubious ownership", 1],
  [
    "git refuses one, which is linked again after both",
    (t, space, api) => {
      symlinkSync(api, path.join(space, "repos/web"));
      gitRefuses(t, api);
    },
    () => "fatal: detected dubious ownership",
    1,
  ],
  ["one is a worktree whose .git is gone", (t, space) => linkLost(t, path.join(space, "repos/api")), (_, space) => whyRefused(path.join(space, "repos/api")), 1],
];
for (const [what, set, closed, code] of SPACES) {
  test(`hive log prints, in the folder of a space with two repos, what it prints in the main folder of each, or why it can't be opened, under its name and by name, when ${what}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    writeFileSync(path.join(checkout, ".git/hive-log.jsonl"), LOGGED);
    const space = inSpace(t, checkout); // Its link is called hive-…, so api comes before it, though it is linked after it, and web comes last.
    const [api] = linkSecondRepo(t, space, checkout) as [string, string];
    const own = hive(checkout, "log").stdout;
    assert.match(own, /^plan: 1 runs, 1 minutes, \$2\.00\n/);
    assert.equal(hive(api, "log").stdout, `${NOTHING_LOGGED}\n`);
    const undo = set(t, space, api, checkout);
    try {
      const { status, stdout, stderr } = hive(space, "log");
      const first = closed === null ? NOTHING_LOGGED : `hive can't open this repo: ${closed(api, space)}`;
      assert.deepEqual([status, stdout, stderr], [code, `api:\n${first}\n\n${path.basename(path.dirname(checkout))}:\n${own}`, ""]);
    } finally {
      undo?.(); // So that the repo can be cleared away.
    }
  });
}

/** Each row is a way that the links of a space with two good repos can't be read, what makes it so, given the space's repos folder, which may give back a function that undoes it, and why hive then says that it can't. */
const UNREAD: [what: string, set: (t: TestContext, repos: string) => (() => void) | void, why: (repos: string) => string][] = [
  ["a third link leads to itself", (_, repos) => symlinkSync("loop", path.join(repos, "loop")), (repos) => `ELOOP: too many symbolic links encountered, realpath '${repos}/loop'`],
  [
    "a third link leads through a folder that can't be opened",
    (t, repos) => {
      const { checkout } = clonedRepo(t, { space: false });
      symlinkSync(checkout, path.join(repos, "shop"));
      chmodSync(path.dirname(checkout), 0o000);
      return () => chmodSync(path.dirname(checkout), 0o755);
    },
    (repos) => `EACCES: permission denied, realpath '${repos}/shop'`,
  ],
  [
    "its repos folder can't be read",
    (_, repos) => {
      chmodSync(repos, 0o000);
      return () => chmodSync(repos, 0o755);
    },
    (repos) => `EACCES: permission denied, scandir '${repos}'`,
  ],
];
for (const [what, set, why] of UNREAD) {
  test(`hive log, in the folder of a space with two repos, sums up none and says why, when ${what}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout);
    linkSecondRepo(t, space, checkout);
    const repos = path.join(space, "repos");
    const undo = set(t, repos);
    try {
      const { status, stdout, stderr } = hive(space, "log");
      assert.deepEqual([status, stdout, stderr], [1, "", `hive can't read your spaces, so it can't tell which factory this repo's cards go through: ${why(repos)}\n`]);
    } finally {
      undo?.(); // So that the folders can be cleared away.
    }
  });
}

/** Where hive log is run: in the space's folder, in the main folder of its repo web, in a worktree of it or in none of these, and whether the space has the repo api too. */
type RunFrom = "the folder of a space with two repos" | "a checkout in a space with two repos" | "a worktree in a space with two repos" | "the folder of a space with one repo" | "a folder that is neither a checkout nor a space's";

/** The space acme, with the main folder of its repo web, and unless the space has one repo, that of api. Each has a log of its own. Unless the space has one repo, web is linked again as web-too, and gone is a link that leads nowhere. `from` is where to run hive. */
function acme(t: TestContext, where: RunFrom) {
  const { checkout: web } = clonedRepo(t, { space: false });
  const space = inSpace(t, web);
  const repos = path.join(space, "repos");
  renameSync(path.join(repos, path.basename(path.dirname(web))), path.join(repos, "web")); // The link that it is given is named at random.
  const api = where === "the folder of a space with one repo" ? null : linkSecondRepo(t, space, web)[0]!;
  const logs = (repo: string, step: string) => writeFileSync(path.join(repo, ".git/hive-log.jsonl"), `${line({ card: "a", run: "1", step, event: "done", seconds: 60, cost: 1 })}\n`);
  logs(web, "web-step");
  if (api !== null) {
    logs(api, "api-step");
    symlinkSync(web, path.join(repos, "web-too"));
    symlinkSync(path.join(path.dirname(web), "gone"), path.join(repos, "gone"));
  }
  const from = {
    "the folder of a space with two repos": space,
    "a checkout in a space with two repos": web,
    "a worktree in a space with two repos": where === "a worktree in a space with two repos" ? makeWorktree(web, "A card").folder : "",
    "the folder of a space with one repo": space,
    "a folder that is neither a checkout nor a space's": path.dirname(web),
  }[where];
  return { web, api, from };
}

/** Each row is where hive log is for the repo web, and its arguments there. */
const FOR_WEB: [where: RunFrom, args: string[]][] = [
  ["the folder of a space with two repos", ["--repo", "web"]],
  ["the folder of a space with two repos", ["--repo", "web-too"]],
  ["a checkout in a space with two repos", ["--repo", "web"]],
  ["a checkout in a space with two repos", ["--repo", "web-too"]],
  ["a worktree in a space with two repos", ["--repo", "web"]],
  ["the folder of a space with one repo", ["--repo", "web"]],
  ["the folder of a space with one repo", []],
];

for (const [where, args] of FOR_WEB) {
  test(`${["hive log", ...args].join(" ")} from ${where} prints just what hive log prints in the main folder of web`, (t) => {
    const { web, from } = acme(t, where);
    const there = hiveLog(web);
    assert.deepEqual([there.status, there.stdout], [0, `${["web-step: 1 runs, 1 minutes, $1.00", ...NONE].join("\n")}\n`]);
    const { status, stdout, stderr } = hiveLog(from, ...args);
    assert.deepEqual([status, stdout, stderr], [0, there.stdout, ""]);
  });
}

/** What hive says in a folder that is neither a checkout nor a space's. */
const NOWHERE = "Run this from a checkout of the card's repo. This folder isn't in one.\n";

/** Each row is the arguments that hive log refuses, where, and all that hive then says, by the main folders of web and of api. */
const REFUSED: [args: string[], where: RunFrom, says: (web: string, api: string) => string][] = [
  [["--repo", "web"], "a folder that is neither a checkout nor a space's", () => NOWHERE],
  [[], "a folder that is neither a checkout nor a space's", () => NOWHERE],
  [["--repo", "gone"], "the folder of a space with two repos", (web, api) => `The space acme has no repo named gone:\n  repos/api → ${api}\n  repos/web → ${web}\n`],
  [["--repo", "shop"], "the folder of a space with two repos", (web, api) => `The space acme has no repo named shop:\n  repos/api → ${api}\n  repos/web → ${web}\n`],
  [["--repo", "api"], "a checkout in a space with two repos", (_, api) => `This is the repo web, and not api. Run this from ${api}, or from the space's folder.\n`],
  [["--repo", "shop"], "a checkout in a space with two repos", (web, api) => `This is the repo web, and not shop. The space acme has no repo named shop:\n  repos/api → ${api}\n  repos/web → ${web}\n`],
  [["--repo", "shop"], "the folder of a space with one repo", (web) => `This is the repo web, and not shop. The space acme has no repo named shop:\n  repos/web → ${web}\n`],
];

for (const [args, where, says] of REFUSED) {
  test(`${["hive log", ...args].join(" ")} from ${where} is refused, with exit 1`, (t) => {
    const { web, api, from } = acme(t, where);
    const { status, stdout, stderr } = hiveLog(from, ...args);
    assert.deepEqual([status, stdout, stderr], [1, "", says(web, api ?? "")]);
  });
}

for (const args of [["--repo"], ["--repo", "web", "more"]]) {
  test(`hive log ${args.join(" ")} prints the usage, with exit 2`, (t) => {
    const { status, stdout, stderr } = hiveLog(acme(t, "the folder of a space with two repos").from, ...args);
    assert.deepEqual([status, stdout], [2, ""]);
    assert.match(stderr, /^Usage:\n/);
  });
}
