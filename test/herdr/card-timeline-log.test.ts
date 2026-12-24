// Starts hive: none
// What card-timeline-log.ts reads of the log of a repo in a temporary folder, for the tile
// Card timeline of hive-v3, and what it prints.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { readTimeline } from "../../herdr/mods/hive/card-timeline-log.ts";
import { clonedRepo } from "../fake-claude.ts";

const [OLD, NEW] = ["2026-12-22T09:00:00.000Z", "2026-12-23T09:00:00.000Z"];
/** A line of the log, as hive writes it. */
const line = (step: string, event: string, more: object = {}) => ({ time: "2026-12-23T10:00:00.000Z", card: "a", run: NEW, step, event, ...more });
/** The same as the reader gives it. */
const given = (step: string, event: string, more: object = {}) => ({ time: "2026-12-23T10:00:00.000Z", step, event, ...more });
const textOf = (...lines: object[]) => lines.map((one) => `${JSON.stringify(one)}\n`).join("");
const logIn = (checkout: string) => path.join(checkout, ".git/hive-log.jsonl");

test("the reader of Card timeline gives the lines of the newest run of the card, with its send-backs marked, and skips those that can't be read", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  assert.deepEqual(readTimeline(checkout, "a"), { lines: [] }, "with no log yet");
  const { card: _, ...routines } = line("flaky-tests/tests", "passed");
  const damaged = `{"time":"2026-12-2\nnull\n7\n${textOf(line("lost", "done", { time: "yesterday" }), line("lost", "done", { run: undefined }), line("lost", "done", { run: 9 }), line("lost", "done", { step: undefined }), line("lost", "done", { event: 1 }))}`;
  writeFileSync(logIn(checkout), [
    textOf(line("build", "done", { run: OLD, next: "review" }), line("build", "started"), line("build", "done", { next: "review", seconds: 60, cost: 0.5, session: "s" })),
    damaged,
    textOf(line("review", "started", { card: "b", run: "2026-12-24T09:00:00.000Z" }), routines, line("review", "done", { next: "build", seconds: 9 })),
    textOf(line("old", "started", { run: OLD }), line("build", "crashed", { why: "It broke.", seconds: 1 })),
    '{"time":"20',
  ].join(""));
  assert.deepEqual(JSON.parse(JSON.stringify(readTimeline(checkout, "a"))), { // As the tile gets it, without what a line doesn't have.
    lines: [
      given("build", "started"),
      given("build", "done", { next: "review", seconds: 60, cost: 0.5 }),
      given("review", "done", { next: "build", seconds: 9, sentBack: true }),
      given("build", "crashed", { why: "It broke.", seconds: 1 }),
    ],
  });
  assert.deepEqual(readTimeline(checkout, "c"), { lines: [] }, "a card with no line");
});

test("card-timeline-log.ts prints the lines, or why the log can't be read", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const prints = (folder: string) => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/card-timeline-log.ts"), folder, "a"], { encoding: "utf8" }));
  writeFileSync(logIn(checkout), textOf(line("plan", "started")));
  assert.deepEqual(prints(checkout), { lines: [given("plan", "started")] });
  assert.deepEqual(Object.keys(prints(path.join(checkout, "gone"))), ["problem"]);
  const broken = clonedRepo(t, { space: false }).checkout;
  mkdirSync(logIn(broken)); // Which no one can read as a file.
  assert.match(prints(broken).problem, /^EISDIR: /);
});
