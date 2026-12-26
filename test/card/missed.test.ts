// Starts hive: log
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { NOTHING_LOGGED } from "../../src/card/log-summary.ts";
import type { Entry } from "../../src/card/log.ts";
import { treeOf } from "../../src/card/log.ts";
import { git, gitRaw } from "../../src/git/git.ts";
import { clonedRepo, commands, commitAll, cutOffGit, loseGit, setEnv } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";

/** The hash of nothing that any repo here has. */
const GONE = "a".repeat(40);

const LOG = ".git/hive-log.jsonl";

/** Writes the log of the repo in `checkout`, a line for each of `lines`, which is a card's failed run of some areas but for what it says. */
function logged(checkout: string, ...lines: Partial<Entry>[]): void {
  const whole = lines.map((line) => JSON.stringify({ time: "2026-12-26T09:00:00.000Z", card: "a-card", run: "1", step: "build/tests", event: "failed", areas: ["a"], ...line }));
  writeFileSync(path.join(checkout, LOG), whole.map((line) => `${line}\n`).join(""));
}

function write(checkout: string, ...files: string[]): void {
  for (const file of files) {
    mkdirSync(path.dirname(path.join(checkout, file)), { recursive: true });
    writeFileSync(path.join(checkout, file), "Mine\n");
  }
}

/** What a line has of the code in `checkout` as it is now. */
const codeOf = (checkout: string) => ({ commit: git(checkout, "rev-parse", "HEAD"), tree: treeOf(checkout) });

/** The same, once `files` have changed and nothing is committed. */
function changing(checkout: string, ...files: string[]) {
  write(checkout, ...files);
  return codeOf(checkout);
}

/** The same, once `files` have changed and are committed. */
function committing(checkout: string, ...files: string[]) {
  write(checkout, ...files);
  commitAll(checkout);
  return codeOf(checkout);
}

/** The same, once files in src/a/ have changed whose paths are over 1 MB together, which is more than Node takes from git by itself. They are only in the tree, not on disk. */
function changingMany(checkout: string) {
  const blob = gitRaw(checkout, { input: "Mine\n" }, "hash-object", "-w", "--stdin").trim();
  const inside = Array.from({ length: 6000 }, (_, n) => `100644 blob ${blob}\t${"x".repeat(200)}${n}.ts\n`).join("");
  const treeWith = (input: string) => gitRaw(checkout, { input }, "mktree").trim();
  return { commit: git(checkout, "rev-parse", "HEAD"), tree: treeWith(`040000 tree ${treeWith(`040000 tree ${treeWith(inside)}\ta\n`)}\tsrc\n`) };
}

/** Damages the object `hash` of the repo in `checkout`, so that git still has it and can't read it. */
function damage(checkout: string, hash: string): void {
  const file = path.join(checkout, ".git/objects", hash.slice(0, 2), hash.slice(2));
  rmSync(file);
  writeFileSync(file, "");
}

/** Tests that failed, one in each of `files`. */
const failing = (...files: string[]) => ({ failedTests: files.map((file) => ({ name: `a test of ${file}`, file })) });

/** What hive log --missed prints of one failed run, which is caught, missed with these files, or can't be judged for `why`. */
function saysOfOne(commit: string, { missed, why }: { missed?: string; why?: string }): string {
  return [
    "Runs of some areas of the tests, by cards: 1",
    "  Failed: 1, on 1 card",
    `  Failed only outside the changed files' own tests: ${missed === undefined ? "0, on 0 cards" : "1, on 1 card"}`,
    `  Can't be judged: ${why === undefined ? "0, on 0 cards" : "1, on 1 card"}`,
    ...(missed === undefined ? [] : ["", "Failed only outside the changed files' own tests:", `  a-card, ${commit}: ${missed}`]),
    ...(why === undefined ? [] : ["", "Can't be judged:", `  a-card, ${commit}: ${why}`]),
    "",
  ].join("\n");
}

/** Why a run can't be judged when git failed at it. What git says for GIT_SAID differs between its versions, so the test looks at that by itself. */
const GIT_SAID = "<what git said>";
const CANT_COMPARE = `git can't compare its tree: ${GIT_SAID}`;

/** Each row is a failed run, what its line has, and how it is judged: caught with neither, missed with the files listed, or why it can't be. For CANT_COMPARE, `names` gives the hash of the object that git can't read, which git names in what it says. */
const JUDGED: [what: string, line: (checkout: string, commitToOrigin: (file: string) => string, t: TestContext) => Partial<Entry>, judged: { missed?: string; why?: string; names?: (line: Partial<Entry>) => string }][] = [
  ["in the own folder of a file that only the tree has changed", (c) => ({ ...changing(c, "src/a/x.ts"), uncommitted: true, ...failing("test/a/x.test.ts") }), {}],
  ["outside the own folder of a file that only the tree has changed", (c) => ({ ...changing(c, "src/a/x.ts"), uncommitted: true, ...failing("test/b/x.test.ts") }), { missed: "test/b/x.test.ts" }],
  ["in the own folder of changed files whose paths are over 1 MB together", (c) => ({ ...changingMany(c), ...failing("test/a/x.test.ts") }), {}],
  ["in the own folder of a file that is committed", (c) => ({ ...committing(c, "src/a/x.ts"), ...failing("test/a/x.test.ts") }), {}],
  ["in the own folder of a file that only origin has changed since", (c, commitToOrigin) => (commitToOrigin("src/b/x.ts"), { ...committing(c, "src/a/x.ts"), ...failing("test/b/x.test.ts") }), { missed: "test/b/x.test.ts" }],
  ["in the own folder of a file that only the tree has changed, on a commit that origin's default branch has moved on from", (c, commitToOrigin) => (commitToOrigin("src/b/x.ts"), { ...changing(c, "src/a/x.ts"), ...failing("test/a/x.test.ts") }), {}],
  ["both in an own folder and outside", (c) => ({ ...changing(c, "src/a/x.ts"), ...failing("test/b/x.test.ts", "test/a/x.test.ts") }), {}],
  ["in an own folder, beside a test with no file", (c) => ({ ...changing(c, "src/a/x.ts"), failedTests: [{ name: "a test" }, ...failing("test/a/x.test.ts").failedTests] }), {}],
  ["in test/cli.test.ts, for src/cli.ts, in a checkout without that test", (c) => ({ ...changing(c, "src/cli.ts"), ...failing("test/cli.test.ts") }), {}],
  ["in test/docs.test.ts, for a doc, in a checkout without that test", (c) => ({ ...changing(c, "docs/x.md"), ...failing("test/docs.test.ts") }), {}],
  ["in a changed test file", (c) => ({ ...changing(c, "test/b/x.test.ts"), ...failing("test/b/x.test.ts") }), {}],
  ["beside a changed test file", (c) => ({ ...changing(c, "test/b/y.test.ts"), ...failing("test/b/x.test.ts") }), { missed: "test/b/x.test.ts" }],
  ["with no changed file that has an own area", (c) => ({ ...changing(c, "src/lock.ts"), ...failing("test/a/x.test.ts") }), { missed: "test/a/x.test.ts" }],
  ["only in an area that always runs", (c) => ({ ...changing(c, "src/a/x.ts"), ...failing("test/docs.test.ts") }), { missed: "test/docs.test.ts" }],
  ["in several files outside, one of them twice and one with a line break and an escape", (c) => ({ ...changing(c, "src/a/x.ts"), ...failing("test/c.test.ts", "test/b/x.test.ts", "test/c.test.ts", "test/d\n\x1b.test.ts") }), { missed: "test/b/x.test.ts, test/c.test.ts, test/d␊␛.test.ts" }],
  ["with no tree and no failed test", (c) => ({ commit: codeOf(c).commit }), { why: "its line has no tree" }],
  ["with no tree", (c) => ({ commit: codeOf(c).commit, ...failing("test/b/x.test.ts") }), { why: "its line has no tree" }],
  ["with no failed test, and a commit that is gone", (c) => ({ ...changing(c, "src/a/x.ts"), commit: GONE }), { why: "its line names no failed test" }],
  ["with an empty list of failed tests", (c) => ({ ...changing(c, "src/a/x.ts"), failedTests: [] }), { why: "its line names no failed test" }],
  ["with a commit and a tree that are gone", () => ({ commit: GONE, tree: GONE, ...failing("test/b/x.test.ts") }), { why: "its commit is gone from git" }],
  ["with no commit", (c) => ({ tree: treeOf(c), ...failing("test/b/x.test.ts") }), { why: "its commit is gone from git" }],
  ["with a commit that is no hash", (c) => ({ tree: treeOf(c), commit: "HEAD", ...failing("test/b/x.test.ts") }), { why: "its commit is gone from git" }],
  ["with a tree that is gone", (c) => ({ commit: codeOf(c).commit, tree: GONE, ...failing("test/b/x.test.ts") }), { why: "its tree is gone from git" }],
  [
    "with a commit that a merge commit took into the default branch, and a test with no file",
    (c) => {
      git(c, "checkout", "--quiet", "-b", "work");
      const code = committing(c, "src/a/x.ts");
      git(c, "checkout", "--quiet", "main");
      git(c, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "merge", "--quiet", "--no-ff", "--message=Merge", "work");
      git(c, "push", "--quiet", "origin", "main");
      return { ...code, failedTests: [{ name: "a test" }] };
    },
    { why: "its commit was merged as it is into the default branch" },
  ],
  [
    "with a tree that git can't compare, and a test with no file",
    (c) => ({ commit: codeOf(c).commit, tree: gitRaw(c, { input: `040000 tree ${GONE}\tsrc\n` }, "mktree", "--missing").trim(), failedTests: [{ name: "a test" }] }),
    { why: CANT_COMPARE, names: () => GONE },
  ],
  [
    "with a commit that shares no history with the default branch",
    (c) => {
      const { tree } = changing(c, "src/a/x.ts");
      return { commit: git(c, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit-tree", tree, "-m", "Apart"), tree, ...failing("test/b/x.test.ts") };
    },
    { why: "git can't compare its tree: it finds no commit that the run's commit and the default branch have in common" },
  ],
  [
    "with a commit whose parent is gone, for which an older git exits with 1, as for two commits with none in common",
    (c, _, t) => {
      const code = changing(c, "src/a/x.ts");
      commands(t, { git: `case "$*" in *" merge-base "*) echo "error: Could not read ${GONE}" >&2; exit 1 ;; esac\nPATH="${process.env.PATH}" exec git "$@"` });
      return { ...code, ...failing("test/b/x.test.ts") };
    },
    { why: CANT_COMPARE, names: () => GONE },
  ],
  [
    "with a commit that is there but damaged",
    (c) => {
      const code = committing(c, "src/a/x.ts");
      damage(c, code.commit);
      return { ...code, ...failing("test/b/x.test.ts") };
    },
    { why: CANT_COMPARE, names: ({ commit }) => commit! },
  ],
  [
    "with a tree that is there but damaged",
    (c) => {
      const code = changing(c, "src/a/x.ts");
      damage(c, code.tree);
      return { ...code, ...failing("test/b/x.test.ts") };
    },
    { why: CANT_COMPARE, names: ({ tree }) => tree! },
  ],
  ["with a test with no file, beside one outside", (c) => ({ ...changing(c, "src/a/x.ts"), failedTests: [...failing("test/b/x.test.ts").failedTests, { name: "a test" }] }), { why: "a test that failed has no file in the log" }],
];

for (const [what, lineOf, judged] of JUDGED) {
  const how = judged.missed !== undefined ? "is listed as missed" : judged.why !== undefined ? `can't be judged, since ${judged.why}` : "isn't missed";
  test(`a run that failed ${what} ${how}`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    const line = lineOf(checkout, commitToOrigin, t);
    logged(checkout, line);
    const { status, stdout, stderr } = hive(checkout, "log", "--missed");
    const says = saysOfOne(line.commit?.slice(0, 7) ?? "no commit", judged);
    if (judged.names === undefined) return assert.deepEqual([status, stdout, stderr], [0, says, ""]);
    const [before, after] = says.split(GIT_SAID) as [string, string];
    assert.deepEqual([status, stdout.slice(0, before.length), stdout.slice(-after.length), stderr], [0, before, after, ""]);
    const said = stdout.slice(before.length, -after.length);
    assert.ok(said.includes(judged.names(line)), said);
    assert.doesNotMatch(said, /^Command failed|\n/, "it is what git said, on one line, and not Node's words for a command that failed");
  });
}

test("hive log --missed counts the runs of some areas by cards, with the cards of each count, and lists those missed and those that can't be judged in the log's order", (t) => {
  const { checkout } = clonedRepo(t);
  const code = changing(checkout, "src/a/x.ts");
  const at = code.commit.slice(0, 7);
  const inside = { ...code, ...failing("test/a/x.test.ts") };
  const outside = { ...code, ...failing("test/b/x.test.ts") };
  logged(
    checkout,
    { ...outside, card: "z-card" },
    { ...outside, event: "started" },
    { event: "passed" },
    { ...code, event: "passed", card: "b-card" },
    inside,
    { ...outside, step: "review/tests", failedTests: failing("test/c.test.ts").failedTests },
    { ...outside, run: "2" },
    { ...outside, run: "2" },
    { ...outside, card: "b\tcard", tree: undefined },
    { ...code, failedTests: undefined },
    // None of these is a card's run of some areas that has ended.
    { ...outside, card: undefined, run: undefined, step: "flaky-tests/tests" },
    { ...outside, areas: undefined },
    { ...outside, areas: [] },
    { ...outside, step: "build" },
  );
  writeFileSync(path.join(checkout, LOG), '{"time":"2026-12-2', { flag: "a" });
  const { status, stdout, stderr } = hive(checkout, "log", "--missed");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.equal(
    stdout,
    [
      "Runs of some areas of the tests, by cards: 9",
      "  Failed: 7, on 4 cards",
      "  Failed only outside the changed files' own tests: 4, on 3 cards",
      "  Can't be judged: 2, on 2 cards",
      "",
      "Failed only outside the changed files' own tests:",
      `  z-card, ${at}: test/b/x.test.ts`,
      `  a-card, ${at}: test/c.test.ts`,
      `  a-card, ${at}: test/b/x.test.ts`,
      `  a-card, ${at}: test/b/x.test.ts`,
      "",
      "Can't be judged:",
      `  b␉card, ${at}: its line has no tree`,
      `  a-card, ${at}: its line names no failed test`,
      "",
      "1 line of the log couldn't be read, and was skipped.",
      "",
    ].join("\n"),
  );
});

/** What hive log --missed prints of `runs` that passed, with none that failed. */
const noneFailed = (runs: number, days = "") => `Runs of some areas of the tests, by cards${days}: ${runs}\n  Failed: 0, on 0 cards\n  Failed only outside the changed files' own tests: 0, on 0 cards\n  Can't be judged: 0, on 0 cards\n`;

/** Writes a log with only a line that was cut off. */
const logCutOff = (checkout: string) => writeFileSync(path.join(checkout, LOG), '{"time"');

/** Each row is a log for which no run has to be judged, in a repo with no origin, what hive says, and the days given, if any. */
const NO_ORIGIN_NEEDED: [what: string, write: (checkout: string) => void, says: string, days?: string[]][] = [
  ["no log", () => {}, `${NOTHING_LOGGED}\n`],
  ["a log with only a line that was cut off", logCutOff, `${NOTHING_LOGGED}\n\n1 line of the log couldn't be read, and was skipped.\n`],
  ["a log with only a line that was cut off, with a day given", logCutOff, `${NOTHING_LOGGED}\n\n1 line of the log couldn't be read, and was skipped.\n`, ["2026-12-21"]],
  ["a log with no run of some areas", (c) => logged(c, { areas: undefined }), noneFailed(0)],
  ["a log with only runs that passed", (c) => logged(c, { event: "passed" }, { event: "passed" }), noneFailed(2)],
];

for (const [what, write, says, days = []] of NO_ORIGIN_NEEDED) {
  test(`hive log --missed needs no origin for ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    git(checkout, "remote", "remove", "origin");
    write(checkout);
    const { status, stdout, stderr } = hive(checkout, "log", "--missed", ...days);
    assert.deepEqual([status, stdout, stderr], [0, says, ""]);
  });
}

/** Each row is the days given to hive log --missed, how its first line names them, and how many runs it counts of the log in the test. */
const SPANS: [days: string[], named: string, runs: number][] = [
  [["2026-12-21"], ", since 2026-12-21", 3],
  [["2026-12-21", "2026-12-25"], ", from 2026-12-21 to 2026-12-25", 2],
  [["2026-12-26"], ", since 2026-12-26", 1],
  [["2026-12-21", "2026-12-21"], ", from 2026-12-21 to 2026-12-21", 1],
  [["2027-01-01"], ", since 2027-01-01", 0],
];

for (const [days, named, runs] of SPANS) {
  test(`hive log --missed ${days.join(" ")} counts only the runs that ended on those days in UTC, and judges no other`, (t) => {
    setEnv(t, "TZ", "Pacific/Kiritimati"); // 14 hours ahead of UTC, so that the last run of a day in UTC is on the next day there.
    const { checkout } = clonedRepo(t);
    git(checkout, "remote", "remove", "origin"); // So that hive stops with an error when it judges the run that failed.
    const passed = (time: string | undefined) => ({ time, event: "passed" as const });
    logged(
      checkout,
      { ...changing(checkout, "src/a/x.ts"), ...failing("test/b/x.test.ts"), time: "2026-12-20T12:00:00.000Z" },
      passed("2026-12-20T23:59:59.999Z"),
      passed("2026-12-21T00:00:00.000Z"),
      passed("2026-12-25T23:59:59.999Z"),
      passed("2026-12-26T00:00:00.000Z"),
      passed(undefined),
      passed("soon"),
    );
    const { status, stdout, stderr } = hive(checkout, "log", "--missed", ...days);
    assert.deepEqual([status, stdout, stderr], [0, noneFailed(runs, named), ""]);
  });
}

/** Each row is the days given to hive log --missed, and what it says of the log in the test: how its first line names the days, its four counts, and the cards that it lists as missed and as not to be judged. */
const FAILED_SPANS: [days: string[], named: string, counts: [runs: number, failed: string, missed: string, unjudged: string], missed: string[], unjudged: string[]][] = [
  [["2026-12-21"], ", since 2026-12-21", [7, "6, on 6 cards", "3, on 3 cards", "2, on 2 cards"], ["first-day", "last-day", "after"], ["within", "after-too"]],
  [["2026-12-21", "2026-12-25"], ", from 2026-12-21 to 2026-12-25", [5, "4, on 4 cards", "2, on 2 cards", "1, on 1 card"], ["first-day", "last-day"], ["within"]],
];

for (const [days, named, [runs, failed, missed, unjudged], missedCards, unjudgedCards] of FAILED_SPANS) {
  test(`hive log --missed ${days.join(" ")} counts and lists the failed runs of those days and no others, and says how many lines of the whole log couldn't be read`, (t) => {
    const { checkout } = clonedRepo(t);
    const code = changing(checkout, "src/a/x.ts");
    const at = code.commit.slice(0, 7);
    const outside = { ...code, ...failing("test/b/x.test.ts") };
    logged(
      checkout,
      { ...outside, card: "before", time: "2026-12-20T09:00:00.000Z" },
      { ...outside, card: "before-too", time: "2026-12-20T09:00:00.000Z", tree: undefined },
      { ...outside, card: "first-day", time: "2026-12-21T09:00:00.000Z" },
      { event: "passed", time: "2026-12-22T09:00:00.000Z" },
      { ...outside, card: "within", time: "2026-12-23T09:00:00.000Z", tree: undefined },
      { ...code, ...failing("test/a/x.test.ts"), card: "caught", time: "2026-12-24T09:00:00.000Z" },
      { ...outside, card: "last-day", time: "2026-12-25T09:00:00.000Z" },
      { ...outside, card: "after", time: "2026-12-26T09:00:00.000Z" },
      { ...outside, card: "after-too", time: "2026-12-26T09:00:00.000Z", tree: undefined },
      { ...outside, card: "no-time", time: undefined },
    );
    writeFileSync(path.join(checkout, LOG), '{"time":"2026-12-2', { flag: "a" });
    const { status, stdout, stderr } = hive(checkout, "log", "--missed", ...days);
    assert.deepEqual([status, stderr], [0, ""]);
    assert.equal(
      stdout,
      [
        `Runs of some areas of the tests, by cards${named}: ${runs}`,
        `  Failed: ${failed}`,
        `  Failed only outside the changed files' own tests: ${missed}`,
        `  Can't be judged: ${unjudged}`,
        "",
        "Failed only outside the changed files' own tests:",
        ...missedCards.map((card) => `  ${card}, ${at}: test/b/x.test.ts`),
        "",
        "Can't be judged:",
        ...unjudgedCards.map((card) => `  ${card}, ${at}: its line has no tree`),
        "",
        "1 line of the log couldn't be read, and was skipped.",
        "",
      ].join("\n"),
    );
  });
}

/** Logs a failed run that would be missed. */
const logMissed = (checkout: string) => logged(checkout, { ...changing(checkout, "src/a/x.ts"), ...failing("test/b/x.test.ts") });

/** Each row is what hive log --missed can't go on with, what makes it so, the arguments after --missed, the exit code and what hive says. */
const REFUSED: [what: string, spoil: (checkout: string) => void, more: string[], code: number, says: RegExp][] = [
  ["the repo has no origin", (c) => git(c, "remote", "remove", "origin"), [], 1, /^This repo has no origin to tell what each run had changed against\.\n$/],
  ["origin can't be asked", (c) => git(c, "remote", "set-url", "origin", path.join(c, "gone.git")), [], 1, /^GitHub couldn't be asked for the repo's default branch: .*gone\.git/],
  ["the log can't be read", (c) => (rmSync(path.join(c, LOG)), mkdirSync(path.join(c, LOG))), [], 1, /^The log can't be read: EISDIR: .+\n$/],
  ["the day is a word", () => {}, ["web"], 1, /^web is no day\. Write one as in 2026-12-21\.\n$/],
  ["the day is a word and there is no log", (c) => rmSync(path.join(c, LOG)), ["web"], 1, /^web is no day\. Write one as in 2026-12-21\.\n$/],
  ["the day is in no month", () => {}, ["2026-13-40"], 1, /^2026-13-40 is no day\. Write one as in 2026-12-21\.\n$/],
  ["the day is past the end of its month", () => {}, ["2026-02-30"], 1, /^2026-02-30 is no day\. Write one as in 2026-12-21\.\n$/],
  ["the day has a time", () => {}, ["2026-12-21T09:00"], 1, /^2026-12-21T09:00 is no day\. Write one as in 2026-12-21\.\n$/],
  ["the day is empty", () => {}, [""], 1, /^ is no day\. Write one as in 2026-12-21\.\n$/],
  ["the day has a line break and an escape in it", () => {}, ["2026-12-21\n\x1b"], 1, /^2026-12-21␊␛ is no day\. Write one as in 2026-12-21\.\n$/],
  ["only the last day is none", () => {}, ["2026-12-21", "2026-12-32"], 1, /^2026-12-32 is no day\. Write one as in 2026-12-21\.\n$/],
  ["neither day is one", () => {}, ["web", "2026-12-32"], 1, /^web is no day\. Write one as in 2026-12-21\.\n$/],
  ["the last day is before the first", () => {}, ["2026-12-25", "2026-12-21"], 1, /^The last day, 2026-12-21, is before the first, 2026-12-25\. Give the first day first\.\n$/],
  ["there are three days", () => {}, ["2026-12-21", "2026-12-22", "2026-12-23"], 2, /^Usage:\n/],
];

for (const [what, spoil, more, code, says] of REFUSED) {
  test(`hive log --missed says so and exits with ${code} when ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    logMissed(checkout);
    spoil(checkout);
    const { status, stdout, stderr } = hive(checkout, "log", "--missed", ...more);
    assert.deepEqual([status, stdout], [code, ""]);
    assert.match(stderr, says);
  });
}

/** Each row is a git that gives no answer, what makes it so, which may give back whether it has come to that, and what hive says. */
const NO_ANSWER: [what: string, spoil: (t: TestContext) => (() => boolean) | void, says: RegExp][] = [
  ["can't be started once the log was found", (t) => loseGit(t, "rev-parse --path-format=absolute --git-common-dir").isGone, /spawnSync git ENOENT/],
  ["can't be started once the commit and the tree were found", (t) => loseGit(t, "cat-file -e", 2).isGone, /spawnSync git ENOENT/],
  ["can't be started as it is to look for the merge base", (t) => loseGit(t, "rev-list --first-parent").isGone, /spawnSync git ENOENT/],
  ["can't be started as it is to compare the tree", (t) => loseGit(t, "merge-base").isGone, /spawnSync git ENOENT/],
  ["is ended by a signal as it looks for the commit", (t) => cutOffGit(t, "cat-file -e"), /SIGINT/],
  ["is ended by a signal as it looks for the merge base", (t) => cutOffGit(t, "merge-base"), /SIGINT/],
  ["is ended by a signal as it compares the tree", (t) => cutOffGit(t, "diff --name-status"), /SIGINT/],
];

for (const [what, spoil, says] of NO_ANSWER) {
  test(`hive log --missed exits with 1 and judges no run when git ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    logMissed(checkout);
    const isSo = spoil(t);
    const { status, stdout, stderr } = hive(checkout, "log", "--missed");
    assert.ok(isSo?.() ?? true, "git is gone");
    assert.deepEqual([status, stdout], [1, ""]);
    assert.match(stderr, says);
  });
}
