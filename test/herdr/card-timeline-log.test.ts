// Starts hive: none
// What card-timeline-log.ts reads of the log of a repo in a temporary folder, for the tile
// Card timeline of hive-v3, what it prints, and the chart and the figures of a card with two
// runs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { readTimeline } from "../../herdr/mods/hive/card-timeline-log.ts";
import { chartOf, figuresOf, rowsOf, testsOf } from "../../herdr/mods/hive/card-timeline.js";
import { lockRun, saveRun } from "../../src/card/run-file.ts";
import type { Taken } from "../../src/card/run-types.ts";
import { fileOf } from "../../src/git/git.ts";
import { TAKE_OVERS, clonedRepo, gotAnHourAgo, takenOver } from "../fake-claude.ts";
import { cardAt, handoff } from "./herdr-shared.ts";

const [OLD, NEW] = ["2026-12-22T09:00:00.000Z", "2026-12-23T09:00:00.000Z"];
/** A line of the log, as hive writes it. */
const line = (step: string, event: string, more: object = {}) => ({ time: "2026-12-23T10:00:00.000Z", card: "a", run: NEW, step, event, ...more });
/** The same as the reader gives it. */
const given = (step: string, event: string, more: object = {}) => ({ time: "2026-12-23T10:00:00.000Z", step, event, ...more });
const textOf = (...lines: object[]) => lines.map((one) => `${JSON.stringify(one)}\n`).join("");
const logIn = (checkout: string) => path.join(checkout, ".git/hive-log.jsonl");

test("the reader of Card timeline gives the lines of the newest run of the card, those of its tests too, with its send-backs marked, and skips those on its scores and those that can't be read", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  assert.deepEqual(readTimeline(checkout, "a", checkout), { pid: null, lines: [] }, "with no log yet");
  const { card: _, ...routines } = line("flaky-tests/tests", "passed");
  const lost = [{ time: "yesterday" }, { run: undefined }, { run: 9 }, { step: undefined }, { event: 1 }, { event: "do\u001b[31mne" }].map((more) => line("lost", "done", more));
  writeFileSync(logIn(checkout), [
    textOf(line("build", "done", { run: OLD, next: "review" }), line("build", "started"), line("build", "done", { next: "review", seconds: 60, cost: 0.5, session: "s" })),
    textOf(line("build/score", "started", { scorer: "Tone" }), line("build/score", "scored", { scorer: "Tone", label: "kind", seconds: 4 }), line("build/score", "started"), line("build/score", "crashed", { why: "It broke." })),
    `{"time":"2026-12-2\nnull\n7\n${textOf(...lost)}`,
    textOf(line("review", "started", { card: "b", run: "2026-12-24T09:00:00.000Z" }), routines, line("review", "done", { next: "build", seconds: 9 })),
    textOf(line("old", "started", { run: OLD }), line("build", "crashed", { why: "It broke.", seconds: 1 }), line("build", "crashed", { why: 5, next: {} })),
    textOf(line("build/tests", "started"), line("build/tests", "passed", { seconds: 5, tests: 3 }), line("build/tests", "started"), line("build/tests", "failed", { seconds: 6 }), line("build/tests", "done"), line("build", "passed")),
    '{"time":"20',
  ].join(""));
  assert.deepEqual(JSON.parse(JSON.stringify(readTimeline(checkout, "a", checkout))), { // As the tile gets it, without what a line doesn't have.
    pid: null,
    lines: [
      given("build", "started"),
      given("build", "done", { next: "review", seconds: 60, cost: 0.5 }),
      given("review", "done", { next: "build", seconds: 9, sentBack: true }),
      given("build", "crashed", { why: "It broke.", seconds: 1 }),
      given("build", "crashed"),
      given("build/tests", "started"),
      given("build/tests", "passed", { seconds: 5 }),
      given("build/tests", "started"),
      given("build/tests", "failed", { seconds: 6 }),
    ],
  });
  assert.deepEqual(readTimeline(checkout, "c", checkout), { pid: null, lines: [] }, "a card with no line");
});

test("the chart of a card with two runs has only the newest, from its own first line on", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const older = [line("research", "started", { time: OLD, run: OLD }), line("research", "done", { time: "2026-12-22T09:30:00.000Z", run: OLD, seconds: 1800 })];
  writeFileSync(logIn(checkout), textOf(...older, line("plan", "started", { time: NEW }), line("plan", "done", { time: "2026-12-23T09:10:00.000Z", seconds: 600 })));
  const read = readTimeline(checkout, "a", checkout);
  assert.ok("lines" in read);
  const chart = chartOf(read, ["plan", "build"], read.lines as Parameters<typeof chartOf>[2], Date.parse("2026-12-23T09:20:00.000Z"), 200)!;
  assert.deepEqual(chart.lanes.map(({ step }) => step), ["plan", "build"]);
  assert.deepEqual(chart.bars.map(({ lane, left, width, words }) => [lane, left, width, words]), [[0, 0, 100, "10m"]]);
});

test("the figures of a card with two runs are of the newest one alone, though the older one waited and was sent back", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const at = (minute: number, more: object = {}) => ({ time: `2026-12-23T10:${minute}:00.000Z`, ...more });
  const old = (minute: number, more: object = {}) => ({ time: `2026-12-22T10:${minute}:00.000Z`, run: OLD, ...more });
  const figures = (...lines: object[]) => {
    writeFileSync(logIn(checkout), textOf(...lines));
    const read = readTimeline(checkout, "a", checkout);
    assert.ok("lines" in read);
    return figuresOf({ model: "", cost: null, steps: ["build", "review"], at: 0 }, JSON.parse(JSON.stringify(read.lines)), Date.parse("2026-12-23T10:30:00.000Z"));
  };
  const older = [
    line("build", "started", old(10)), line("build", "needs-human", old(11)), line("build", "started", old(20)), line("build", "done", old(21, { next: "review" })),
    line("review", "started", old(21)), line("review", "done", old(22, { next: "build" })),
  ];
  const newer = [line("build", "started", at(12)), line("build", "needs-human", at(15)), line("build", "started", at(18))];
  assert.deepEqual(figures(...older, ...newer), { inAll: "18m", waited: "3m", sentBack: "0", cost: "–", onNow: "build" });
  assert.deepEqual(figures(...older), { inAll: "1d", waited: "9m", sentBack: "1", cost: "–", onNow: "build" }, "with the older one alone");
});

/** The rows of TAKE_OVERS, each with whether something other than hive changed the run, which then says nothing of who has the step. */
const TIMED: [what: string, taken: Taken, isTheirs: boolean, isChanged: boolean][] = [
  ...TAKE_OVERS.map(([what, taken, isTheirs]): (typeof TIMED)[number] => [what, taken, isTheirs, false]),
  ["goes on, in a run that something else changed", takenOver(30), false, true],
];
for (const [what, taken, isTheirs, isChanged] of TIMED) {
  test(`the rows of Card timeline have a step that never said how it ended as ${isTheirs ? "stopped" : "running"} when the human's take-over of it ${what}, no row for the take-over, and the tests that run since as running`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const { folder, run } = cardAt(checkout, "A card", [handoff("plan", "build")]);
    saveRun({ ...run, taken: [taken] });
    if (isChanged) writeFileSync(fileOf(folder), JSON.stringify({ ...run, taken: [taken], card: "Another card" }));
    gotAnHourAgo(t, folder);
    const lines = [line("build", "started"), line("build/tests", "started"), line("build/taken", "started", { time: taken.from })];
    /** The process that the reader gives, how the steps ended by the rows, and how the runs of their tests went, with these lines in the log. */
    const said = (...lines: object[]) => {
      writeFileSync(logIn(checkout), textOf(...lines));
      const read = JSON.parse(JSON.stringify(readTimeline(checkout, "a", folder))); // As the tile gets it.
      return [read.pid, rowsOf(read, read.lines, Date.now()).map(({ step, ended }) => [step, ended]), testsOf(read, read.lines).map(({ went }) => went)];
    };
    const [pid, ended] = isTheirs ? [null, "stopped"] : [process.pid, "running"];
    assert.deepEqual(said(...lines), [pid, [["build", ended]], [ended]]);
    assert.deepEqual(said(...lines, line("build/tests", "started", { time: new Date().toISOString() })), [pid, [["build", ended]], ["stopped", "running"]], "with tests that run since");
  });
}

test("card-timeline-log.ts prints the lines and which hive runs the card in its worktree, or why the log can't be read", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const prints = (folder: string, worktree = checkout) => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/card-timeline-log.ts"), folder, "a", worktree], { encoding: "utf8" }));
  writeFileSync(logIn(checkout), textOf(line("plan", "started")));
  const lines = [given("plan", "started")];
  const free = lockRun(checkout)!;
  assert.deepEqual(prints(checkout), { pid: process.pid, lines });
  free();
  assert.deepEqual(prints(checkout), { pid: null, lines });
  assert.deepEqual(prints(checkout, path.join(checkout, "gone")), { pid: null, lines }, "a worktree that is gone");
  assert.deepEqual(Object.keys(prints(path.join(checkout, "gone"))), ["problem"]);
  const broken = clonedRepo(t, { space: false }).checkout;
  mkdirSync(logIn(broken)); // Which no one can read as a file.
  assert.match(prints(broken).problem, /^EISDIR: /);
});
