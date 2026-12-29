// What hive bench keeps and prints of a trial by how it ended, with the tests that it runs on what the trial left.
// Starts hive: bench, test
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { summary } from "../../src/card/log-summary.ts";
import { TAKES_AREAS, answered, commands, fakeClaude } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import { atStart, benchRepo, claudeThat, done, inBenches, keptIn, linesIn, printedIn, secondsIn, textIn, writeSuite } from "./suite-shared.ts";

interface Ended {
  what: string;
  /** What the steps answer, in turn. */
  outputs: string[];
  /** The exit code of the tests. */
  tests: number;
  /** What the trial's line has, but for each step's seconds. */
  line: { ended: string; why?: string; cost: number; steps: Record<string, number>; sentBack: number; asks: number; testsPassed: boolean };
  /** What the trial's printed line has after its run. */
  prints: string;
  /** Lines of hive log on the log that hive kept. */
  counts: string[];
  /** What hive bench show --json has in its rows of the trial, but for its minutes and what `line` has as it is, and whether it counts as failed. */
  shows: { reviewDollars?: number; sentBackByReview: number; asked: number; failed: number };
}
const ENDED: Ended[] = [
  {
    what: "done after a question that hive answers and two reviews that send it back",
    outputs: [
      answered("main", { status: "needs-human", handoff: "Shall I?", ...{ recommends: true } }, 0.5),
      done(1.1),
      done(2.1),
      done(0.3, "build", "first"),
      done(2.4),
      done(0.4, "build", "second"),
      done(2.8),
      done(0.6, "qa", "third"),
      done(4.8, "pr"),
    ],
    tests: 0,
    line: { ended: "done", cost: 6.1, steps: { plan: 1.1, build: 1.7, review: 1.3, qa: 2 }, sentBack: 2, asks: 1, testsPassed: true },
    prints: "done, $6.10, under 1 minute, tests passed",
    counts: ["Sent back from review to build: 2 times, on 1 card", "Asked the human: 1 time, on 1 card"],
    shows: { reviewDollars: 1.3, sentBackByReview: 2, asked: 1, failed: 0 },
  },
  {
    what: "asked, with tests that fail",
    outputs: [answered("main", { status: "needs-human", handoff: "Which one?" }, 0.7)],
    tests: 3,
    line: { ended: "asked", cost: 0.7, steps: { plan: 0.7 }, sentBack: 0, asks: 1, testsPassed: false },
    prints: "asked, $0.70, under 1 minute, tests failed",
    counts: ["Sent back to an earlier step: 0 times, on 0 cards", "Asked the human: 1 time, on 1 card"],
    shows: { sentBackByReview: 0, asked: 1, failed: 0 },
  },
  {
    what: "failed at a step that says so",
    outputs: [done(0.9), answered("main", { status: "failed", handoff: "It can't be built." }, 1.2)],
    tests: 0,
    line: { ended: "failed", cost: 1.2, steps: { plan: 0.9, build: 0.3 }, sentBack: 0, asks: 0, testsPassed: true },
    prints: "failed, $1.20, under 1 minute, tests passed",
    counts: ["Sent back to an earlier step: 0 times, on 0 cards", "Asked the human: 0 times, on 0 cards"],
    shows: { sentBackByReview: 0, asked: 0, failed: 1 },
  },
  {
    what: "failed since it went round too often",
    outputs: [done(1), ...[1, 2, 3].flatMap((n) => [done(1 + n), done(0.1, "build", `review ${n}`)]), done(5), done(0.1, "qa", "review 4"), done(6, "build"), done(7), done(0.1, "qa", "review 5"), done(8, "build")],
    tests: 0,
    line: { ended: "failed", why: "build has run 5 times with no answer in between, so the trial stopped", cost: 8.5, steps: { plan: 1, build: 5, review: 0.5, qa: 2 }, sentBack: 5, asks: 0, testsPassed: true },
    prints: "failed, $8.50, under 1 minute, tests passed. build has run 5 times with no answer in between, so the trial stopped",
    counts: ["Sent back from review to build: 3 times, on 1 card", "Sent back from qa to build: 2 times, on 1 card", "Asked the human: 0 times, on 0 cards"],
    shows: { reviewDollars: 0.5, sentBackByReview: 3, asked: 0, failed: 1 },
  },
];
for (const { what, outputs, tests, line, prints, counts, shows: { failed, ...rows } } of ENDED) {
  test(`after a trial that ends as ${what}, hive runs all the tests once on what it left, and adds its line, with what hive log counts, and hive bench show has it`, (t) => {
    const { checkout, commitToOrigin, factory, suite } = benchRepo(t);
    const box = path.dirname(checkout);
    writeSuite(suite, { one: { commit: commitToOrigin(), labels: [] } });
    const claude = claudeThat(t, outputs, 'echo made >> made.txt\ncase "$message" in *"Do only the plan step"*) sleep 1.1 ;; esac'); // So that not every step has 0 seconds.
    commands(t, { just: `${TAKES_AREAS}${atStart("exit 0")}echo "$* in $(basename "$PWD") with $(wc -l < made.txt | tr -d ' ')" >> "${box}/just.log"\nexit ${tests}` });
    const { status, stdout, stderr } = hive(checkout, "bench", suite);
    assert.equal(stderr, "");
    assert.equal(status, 0);
    assert.equal(claude.calls().length, outputs.length);
    assert.equal(textIn(path.join(box, "just.log")), `test in lab-1-the-card-one with ${outputs.length}\n`);
    const [id] = keptIn(checkout);
    const { seconds, of } = secondsIn(checkout, id!, "one-as-is-1");
    assert.ok(seconds >= 1, "the steps took a while");
    const steps = Object.fromEntries(Object.entries(line.steps).map(([step, cost]) => [step, { cost, seconds: of(step) }]));
    assert.deepEqual(linesIn(checkout, "hive-bench", id!, "trials.jsonl"), [{ task: "one", side: "as-is", factory, n: 1, ...line, seconds, steps }]);
    assert.equal(printedIn(stdout).others[1], `one, as it is, run 1 of 1: ${prints}`);
    const counted = summary(textIn(path.join(checkout, ".git/hive-bench", id!, "one-as-is-1/hive-log.jsonl"))).split("\n");
    for (const count of counts) assert.ok(counted.includes(count), counted.join("\n"));

    const shown = hive(checkout, "bench", "show", "--json");
    assert.equal(shown.stderr, "");
    const figures = JSON.parse(shown.stdout) as { id: string; failed: object; endedAsked: object; withoutLog: object; ended: string; rows: Record<string, { "as-is": number }> };
    assert.deepEqual([figures.id, figures.failed, figures.endedAsked, figures.withoutLog, figures.ended], [id, { "as-is": failed }, { "as-is": line.ended === "asked" ? 1 : 0 }, { "as-is": 0 }, "done"]);
    const { minutes, ...others } = Object.fromEntries(Object.entries(figures.rows).map(([name, row]) => [name, row["as-is"]]));
    assert.deepEqual(others, { dollars: line.cost, ...rows, testsPassed: line.testsPassed ? 1 : 0 });
    assert.ok(Math.abs(minutes! * 60 - seconds) < 1e-6, `${minutes} minutes are ${seconds} seconds`);
  });
}

test("a trial whose card can't start and one whose step crashes each get a line that says why, and the others go on", (t) => {
  const { checkout, commitToOrigin, factory, suite } = benchRepo(t);
  const good = commitToOrigin();
  const bad = commitToOrigin("hive.yaml", "commands: 5\nissue: LAB\n");
  commitToOrigin("hive.yaml", "commands: []\n");
  writeSuite(suite, { unusable: { commit: bad }, crashes: { commit: good }, works: { commit: good } });
  const claude = fakeClaude(t, [new Error("It broke.\nBadly."), done(1.5)]);
  commands(t, { just: TAKES_AREAS });
  const { status, stdout, stderr } = hive(checkout, "bench", suite);
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(claude.calls().length, 2);
  const [id] = keptIn(checkout);
  const REFUSED = ["hive.yaml on origin's default branch can't be used:", "- hive doesn't know the key issue", "- it needs a list called commands", "Put it right there. hive reads it again each time."];
  const CRASHED = ["the session ended with no answer: It broke.", "Badly."];
  const seconds = (name: string) => secondsIn(checkout, id!, name).seconds;
  const line = (task: string, more: object) => ({ task, side: "as-is", factory, n: 1, ended: "failed", ...more });
  assert.deepEqual(linesIn(checkout, "hive-bench", id!, "trials.jsonl"), [
    line("unusable", { why: REFUSED.join("\n"), cost: 0, seconds: 0, steps: {}, sentBack: 0, asks: 0, testsPassed: null }),
    line("crashes", { why: CRASHED.join("\n"), cost: 0, seconds: seconds("crashes-as-is-1"), steps: { fast: { cost: 0, seconds: seconds("crashes-as-is-1") } }, sentBack: 0, asks: 0, testsPassed: true }),
    line("works", { ended: "done", cost: 1.5, seconds: seconds("works-as-is-1"), steps: { fast: { cost: 1.5, seconds: seconds("works-as-is-1") } }, sentBack: 0, asks: 0, testsPassed: true }),
  ]);
  assert.deepEqual(printedIn(stdout).others.slice(1, 4), [
    `unusable, as it is, run 1 of 1: failed, $0.00, under 1 minute, tests not run. ${REFUSED.join(" ")}`,
    `crashes, as it is, run 1 of 1: failed, $0.00, under 1 minute, tests passed. ${CRASHED.join(" ")}`,
    "works, as it is, run 1 of 1: done, $1.50, under 1 minute, tests passed",
  ]);
  assert.deepEqual(readdirSync(path.join(checkout, ".git/hive-bench", id!)).sort(), ["crashes-as-is-1", "crashes-start", "starts.jsonl", "trials.jsonl", "unusable-start", "works-as-is-1", "works-start"], "a trial that never started leaves nothing to keep");
  assert.deepEqual(inBenches(), []);
});
