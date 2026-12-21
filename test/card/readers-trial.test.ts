// Starts hive: none
// Runs the commands that docs/the-log.md gives for judging the review's readers,
// as they stand there, on made logs, where jq is on the PATH.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Entry } from "../../src/card/log.ts";
import type { Finding } from "../../src/card/run-types.ts";
import { clonedRepo } from "../fake-claude.ts";

const DOC = path.join(import.meta.dirname, "../../docs/the-log.md");

/** When hive began to run with the readers, and when with who found each finding first. */
const TIMES = { readers: "2026-12-10T00:00:00Z", trial: "2026-12-12T00:00:00Z" };

/** The code blocks for the shell under the doc's heading on judging the readers: the one that sets the times, and then a command for each number. */
function blocks(): string[] {
  const [, after] = readFileSync(DOC, "utf8").split("\n## Judging the review's readers\n");
  assert.ok(after !== undefined, "docs/the-log.md has a part on judging the review's readers");
  return [...after.split("\n## ")[0]!.matchAll(/^```sh\n([^]*?)\n```$/gm)].map(([, block]) => block!);
}

/** The lines of a review of `card` that began on `day` of December at `minute` past noon, and ended a second later. */
function review(card: string, day: number, minute: number, cost: number, findings: Finding[] = [], more: Partial<Entry> = {}): string[] {
  const time = (second: number) => `2026-12-${String(day).padStart(2, "0")}T12:${String(minute).padStart(2, "0")}:0${second}.000Z`;
  const line = { card, run: "1", step: "review" };
  return [
    JSON.stringify({ time: time(0), ...line, ...more, event: "started" }),
    JSON.stringify({ time: time(1), ...line, event: "done", cost, ...(findings.length > 0 && { findings }), ...more }),
  ];
}

const found = (grade: string, by?: string): Finding => ({ grade, class: "x", ...(by !== undefined && { by }) });
const many = (count: number, lines: (i: number) => string[]) => Array.from({ length: count }, (_, i) => lines(i)).flat();

/** More than 20 cards on each side of the readers, and what each number has to leave out. */
const FULL = [
  // Before the readers: 2 cards that are too old to count, and then 20, of which 9 cost $1, one $2 in two rounds, and 10 $3.
  ...many(2, (i) => review(`old-${i}`, 1, i, 100)),
  ...many(9, (i) => review(`before-${i}`, 2, i, 1)),
  ...review("before-two-rounds", 3, 0, 0.5),
  ...review("before-two-rounds", 3, 1, 1.5),
  ...many(10, (i) => review(`before-more-${i}`, 4, i, 3)),
  // On neither side: a card with a review on each side of the readers, one between the two times, and one with a review on each side of the trial's start.
  ...review("across-readers", 9, 0, 100),
  ...review("across-readers", 10, 0, 100),
  ...review("between", 11, 0, 100, [found("Critical", "defects")]),
  ...review("across-trial", 11, 1, 100),
  ...review("across-trial", 12, 0, 100, [found("Critical", "defects")]),
  // The trial: a card on which readers found faults in two rounds, for $5, and another run of a card of that name.
  ...review("a", 13, 0, 2, [found("Important", "tests"), found("Critical", "defects")]),
  ...review("a", 13, 1, 3, [found("Important", "security")]),
  ...review("a", 13, 2, 5, [found("Critical", "security")], { run: "2" }),
  // Cards with nothing that a reader alone found and that counts.
  ...review("reviewers", 13, 3, 5, [found("Important", "reviewer")]),
  ...review("minor", 13, 4, 5, [found("Minor", "tests"), found("Not met", "tests")]),
  ...review("no-by", 13, 5, 5, [found("Important")]),
  // One whose review crashed and then asked the human, and one whose review has only crashed or started, which is no card yet.
  ...review("crashed", 13, 6, 1, [], { event: "crashed" }),
  ...review("crashed", 13, 7, 4, [found("Important", "defects")], { event: "needs-human" }),
  ...review("only-crashed", 13, 8, 100, [], { event: "crashed" }),
  review("only-started", 13, 9, 0)[0]!,
  // Another step's findings, a line that was cut off, and findings that are malformed.
  JSON.stringify({ time: "2026-12-13T12:10:00.000Z", card: "other", run: "1", step: "qa", event: "done", cost: 100, findings: [found("Critical", "defects")] }),
  '{"time":"2026-12-1',
  JSON.stringify({ time: "2026-12-13T12:11:00.000Z", card: "odd", run: "1", step: "review", event: "done", cost: 7, findings: ["x", null, ["y"], { grade: 1, by: 2 }] }),
  JSON.stringify({ time: "2026-12-13T12:12:00.000Z", card: "odder", run: "1", step: "review", event: "done", cost: 7, findings: "x" }),
  // 12 more make 20 with the 8 above, and the last 2 come after those.
  ...many(12, (i) => review(`trial-${i}`, 14, i, 7.004)),
  ...many(2, (i) => review(`late-${i}`, 15, i, 100, [found("Critical", "defects")])),
];

/** Each row is what the log has, and what the three commands print of it, in the doc's order. */
const LOGS: [what: string, lines: string[], said: string[]][] = [
  ["more than 20 cards on each side", FULL, ["3 of 20", "$7 over 20 cards", "$2.5 over 20 cards"]],
  ["no review yet", [JSON.stringify({ time: "2026-12-13T12:00:00.000Z", card: "a", run: "1", step: "plan", event: "done", cost: 1 })], ["0 of 0", "no cards yet", "no cards"]],
];

const noJq = spawnSync("jq", ["--version"]).error !== undefined;

for (const [what, lines, said] of LOGS) {
  test(`the commands of docs/the-log.md for judging the review's readers give their numbers of a log with ${what}`, { skip: noJq && "jq isn't on the PATH, so the doc's commands weren't run" }, (t) => {
    const { checkout } = clonedRepo(t);
    writeFileSync(path.join(checkout, ".git/hive-log.jsonl"), `${lines.join("\n")}\n`);
    const [times, ...commands] = blocks();
    assert.deepEqual(times!.split("\n").map((line) => line.split("=")[0]), Object.keys(TIMES), "the first block sets the two times that the commands read");
    const ran = commands.map((command) => spawnSync("sh", ["-c", command], { cwd: checkout, encoding: "utf8", env: { ...process.env, ...TIMES } }));
    assert.deepEqual(ran.map(({ stdout, stderr }) => stdout.trim() + stderr), said);
  });
}
