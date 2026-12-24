// What the watch says of the subagents that a card's agent has open. Which lines
// make their note one that can't be read is in herdr.test.ts, with the panel's line.
// Starts hive: none
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { limitWaitOf, limitWaitText, noteLimitWait } from "../../src/agent/limit-wait.ts";
import { noteSubagents } from "../../src/agent/subagents.ts";
import { lockRun } from "../../src/card/run-file.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { fileOf } from "../../src/git/git.ts";
import { thisProcess } from "../../src/lock.ts";
import { lockTests, noteTests, reportTests } from "../../src/runner/tests-report.ts";
import { pass } from "../../src/watch/watch.ts";
import { handoff, opened, watched } from "../fake-watch.ts";

const NOTE = "hive-subagents.txt";
const [DEFECTS, SECURITY, TESTS] = ["Read for defects", "Read for security", "Read for tests"];
/** The hand-offs of a card that goes on with review, and of one that goes on with pr, which the watch sent back. */
const [TO_REVIEW, TO_PR] = [[handoff("build", "review")], [{ ...opened, note: { problem: "conflicts with main", commit: "c1", text: "" } }]];
/** Long before the note of the subagents is written, so that a line with that note's time is told apart. */
const SINCE = new Date(2026, 0, 5, 14, 2);
/** In three days, so that its reset reads with its weekday. */
const LIMIT = limitWaitOf({ resets_at: Math.floor(Date.now() / 1000) + 3 * 24 * 3600, rate_limit_type: "seven_day" })!;

/** Notes that `count` subagents were started, of which those with these descriptions are open. */
const has = (count: number, ...open: string[]) => (folder: string) => noteSubagents(folder, { count, open: open.map((description, i) => ({ description, started: Date.now() + i })) });

/** Each row is what the card's agent has open, how that is noted, the card's hand-offs, the watch's line, and, when its hive is at something else too, what notes that and the file whose time the line then has. */
const OPEN: [what: string, note: (folder: string) => void, handoffs: Handoff[], text: string, at?: (folder: string) => void, file?: string][] = [
  ["no note", () => {}, TO_REVIEW, "review is running, since 14:02"],
  ["a note of a process that has ended", (folder) => writeFileSync(fileOf(folder, NOTE), `99999999 Mon Jan  1 00:00:00 2024\n1\n${JSON.stringify({ description: DEFECTS, started: 1 })}`), TO_REVIEW, "review is running, since 14:02"],
  ["a note that can't be read, with a folder in its place", (folder) => mkdirSync(fileOf(folder, NOTE)), TO_REVIEW, "review is running, since 14:02"],
  ["one open", has(1, DEFECTS), TO_REVIEW, "review is running 1 subagent: Read for defects, since 14:02"],
  ["several open", has(3, DEFECTS, SECURITY, TESTS), TO_REVIEW, "review is running 3 subagents: Read for defects, Read for security, Read for tests, since 14:02"],
  ["some ended", has(3, SECURITY), TO_REVIEW, "review is running 1 of 3 subagents: Read for security, since 14:02"],
  ["one open on a card that was sent back", has(1, DEFECTS), TO_PR, "pr is running 1 subagent: Read for defects, since 14:02, as its pull request conflicts with main"],
  ["two open while the tests run", has(2, DEFECTS, TESTS), TO_PR, "pr is running the tests on mini, since 14:02, as its pull request conflicts with main: 143 so far, 1 failed · 2 subagents", (folder) => {
    lockTests(folder);
    noteTests(folder, "running the tests on mini");
    reportTests(folder, { passed: 142, failed: 1 });
  }, "hive-tests.txt"],
  ["one of three open, with the note of a wait for services, as an older hive made it", has(3, DEFECTS), TO_REVIEW, "review is running 1 of 3 subagents: Read for defects, since 14:02", (folder) => writeFileSync(fileOf(folder, "hive-services-wait.txt"), `${thisProcess()}\nwaiting for services, 2nd in line`)],
  ["two open during a wait for a usage limit", has(2, DEFECTS, TESTS), TO_REVIEW, `review is waiting for ${limitWaitText(LIMIT)}, since 14:02 · 2 subagents`, (folder) => noteLimitWait(folder, LIMIT), "hive-limit-wait.txt"],
];
for (const [what, note, handoffs, text, at, file = "hive-run.json"] of OPEN) {
  test(`the watch's line of a running card says which subagents are open, or that none is, by their note: ${what}`, async (t) => {
    const { folder, watch } = watched(t, handoffs);
    t.after(lockRun(folder)!);
    note(folder);
    at?.(folder);
    utimesSync(fileOf(folder, file), SINCE, SINCE);
    assert.deepEqual((await pass(watch)).map((status) => status.text), [text]);
  });
}
