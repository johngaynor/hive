// Starts hive: remote
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there. It writes the record of a repo's routines itself,
// where this process stands in for a hive that does one.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { thisProcess } from "../../src/lock.ts";
import { test } from "../dispatching.ts";
import { commands, inSpace } from "../fake-claude.ts";
import { aRepo, listRoutines, newCard, spaced, startRemote } from "./remote-shared.ts";

const at = (minute: number) => new Date(Date.UTC(2026, 0, 5, 9, minute)).toISOString();

/** A process that has this one's id, and is gone. */
const GONE = `${process.pid} Thu Jan  1 00:00:00 2026`;

const recordOf = (checkout: string) => path.join(checkout, ".git/hive-routines.jsonl");
const reportOf = (checkout: string, id: string) => path.join(checkout, ".git/hive-reports", id, "report.md");

/** Writes the record of the repo's routines. */
const records = (checkout: string, lines: object[]) => writeFileSync(recordOf(checkout), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));

/** Keeps a report of the routine `id` in the repo. */
function reports(checkout: string, id: string, text: string): void {
  mkdirSync(path.dirname(reportOf(checkout, id)), { recursive: true });
  writeFileSync(reportOf(checkout, id), text);
}

/** The line of a routine as it begins, whose process is gone unless `by` says otherwise. Its id has its name in it. */
const began = (name: string, minute: number, by = GONE) => ({ time: at(minute), id: `id-${name}`, name, by });
/** The line of one that ended with a report. */
const reported = (name: string, minute: number, more: object = {}) => ({ time: at(minute), id: `id-${name}`, name, passed: 7, failed: 3, problem: null, ...more });
/** The line of one that ended with none. */
const cut = (name: string, minute: number, how: string, why: string | null = null) => ({ time: at(minute), id: `id-${name}`, name, how, runs: 4, why });
/** The line on what became of the card of one. */
const becomes = (name: string, card: object) => ({ time: at(59), id: `id-${name}`, card });
const issue = (name: string) => ({ name, title: "Fix it", link: "https://linear.app/acme/issue/LAB-12" });

test("list_routines gives those that run and the 10 that ended last, with when and how each ended, its report and its issue, and nothing else, and changes none", async (t) => {
  const { checkout, link } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  records(checkout, [
    ...[began("first", 1), reported("first", 2), began("second", 3), reported("second", 4)], // The 11th and the 12th that ended last.
    began("runs", 6, thisProcess()),
    ...[began("made", 5), reported("made", 20), becomes("made", { what: "made", issue: issue("LAB-12"), why: `It can't start in ${checkout}.` })],
    ...[began("added", 7), reported("added", 21), becomes("added", { what: "added", issue: issue("#7") })],
    ...[began("stopped", 8), cut("stopped", 22, "stopped")],
    ...[began("failed", 9), cut("failed", 23, "failed", `There is no just in ${checkout}.`)],
    began("gone", 24),
    ...[began("killed", 10), cut("killed", 25, "killed")],
    ...[began("deleted", 11), reported("deleted", 26), becomes("deleted", { what: "printed" })],
    reported("old", 27), // From a hive that noted no beginning.
    ...[began("elsewhere", 12), reported("elsewhere", 0, { time: "2026-01-05T10:28:00+01:00", card: { what: "none" } })],
    ...[began("unput", 13), reported("unput", 29), becomes("unput", { what: "failed", why: "Linear is down." })],
  ]);
  for (const name of ["first", "second", "made", "added", "old", "elsewhere", "unput"]) reports(checkout, `id-${name}`, `10 runs.\n\nWhat ${name} found.\n`);
  const before = readFileSync(recordOf(checkout), "utf8");
  const { isError, text, found } = await listRoutines(await startRemote(t));
  assert.equal(isError, false, text);
  const routine = (name: string, started: number | null, ended: number | null, how: string, card: string | null = null, report: string | null = how === "reported" ? `10 runs.\n\nWhat ${name} found.` : null) =>
    ({ space: "acme", repo: link, routine: name, started: started && at(started), ended: ended && at(ended), how, report, card });
  assert.deepEqual(found, {
    routines: [
      routine("runs", 6, null, "running"),
      routine("unput", 13, 29, "reported"),
      routine("elsewhere", 12, 28, "reported"),
      routine("old", null, 27, "reported"),
      routine("deleted", 11, 26, "reported", null, null),
      routine("killed", 10, 25, "killed"),
      routine("gone", 24, null, "killed"),
      routine("failed", 9, 23, "failed"),
      routine("stopped", 8, 22, "stopped"),
      routine("added", 7, 21, "reported", "#7"),
      routine("made", 5, 20, "reported", "LAB-12"),
    ],
    unread: [],
  });
  for (const hidden of [homedir(), tmpdir(), "id-"]) assert.ok(!text.includes(hidden), `${hidden} is in ${text}`);
  assert.equal(readFileSync(recordOf(checkout), "utf8"), before);
});

test("list_routines gives those that run in every space first, and the 10 of each repo that ended last, each the newest first, or those of one space", async (t) => {
  const [one, two] = [aRepo(t), aRepo(t)];
  inSpace(t, one.checkout, { name: "acme" });
  inSpace(t, two.checkout, { name: "beta" });
  const ended = (minutes: number[]) => minutes.map((minute) => reported(`at-${minute}`, minute));
  records(one.checkout, [began("runs-2", 2, thisProcess()), ...ended([10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30])]);
  records(two.checkout, [began("runs-1", 1, thisProcess()), began("runs-15", 15, thisProcess()), ...ended([5, 7, 21])]);
  const remote = await startRemote(t);
  const names = async (args?: object) => (await listRoutines(remote, args)).found!.routines.map(({ space, repo, routine }) => `${space} ${repo} ${routine}`);
  const [acme, beta] = [(name: string) => `acme ${one.link} ${name}`, (name: string) => `beta ${two.link} ${name}`];
  const newest = [30, 28, 26, 24, 22].map((minute) => acme(`at-${minute}`));
  const older = [20, 18, 16, 14, 12].map((minute) => acme(`at-${minute}`));
  assert.deepEqual(await names(), [beta("runs-15"), acme("runs-2"), beta("runs-1"), ...newest, beta("at-21"), ...older, beta("at-7"), beta("at-5")]);
  assert.deepEqual(await names({ space: "acme" }), [acme("runs-2"), ...newest, ...older]);
  assert.deepEqual(await names({ space: "beta" }), ["runs-15", "runs-1", "at-21", "at-7", "at-5"].map(beta));
});

test("list_routines gives a repo's routines once, and why they can't be read once, when a space links to a card's worktree and to its repo", async (t) => {
  const { checkout } = aRepo(t);
  const linked = newCard(checkout, "Linked");
  const space = inSpace(t, linked, { name: "acme" });
  symlinkSync(checkout, path.join(space, "repos/zz-main")); // The links are read by name, so this one comes last.
  records(checkout, [began("runs", 1, thisProcess()), reported("done", 2)]);
  const remote = await startRemote(t);
  const repo = path.basename(path.dirname(linked));
  const { found } = await listRoutines(remote);
  assert.deepEqual([found!.routines.map(({ repo, routine }) => [repo, routine]), found!.unread], [[[repo, "runs"], [repo, "done"]], []]);
  rmSync(recordOf(checkout));
  mkdirSync(recordOf(checkout));
  const { routines, unread } = (await listRoutines(remote)).found!;
  assert.deepEqual([routines, unread.map(({ repo, card }) => [repo, card])], [[], [[repo, null]]]);
});

test("list_routines hides a token and a path in a report, leaves its link whole, and cuts a long one", async (t) => {
  const checkout = spaced(aRepo(t).checkout);
  inSpace(t, checkout, { name: "acme" });
  const remote = await startRemote(t);
  const start = "See https://github.com/acme/api/pull/1 in ";
  records(checkout, [reported("long", 1)]);
  reports(checkout, "id-long", `${start}${checkout}/src with ${remote.token.trim()}\n${"x".repeat(5000)}`);
  const { found } = await listRoutines(remote);
  const whole = `${start}<path> with <token>\n${"x".repeat(5000)}`;
  assert.deepEqual(found!.routines.map(({ report }) => report), [`${whole.slice(0, 4000)} … (cut, ${whole.length.toLocaleString("en-US")} characters in all)`]);
});

const COUNTS = "No runs of the tests on abc1234.\n\n";
const PROBLEM = "The agent gave no report: the session ended with no answer: It is down.";
/** Each row is what a report has whose agent gave none, and what is given of it. */
const NO_ANSWER: [what: string, text: string, given: string][] = [
  ["with hive's counts before it", `${COUNTS}${PROBLEM}\nIf it is signed out, sign in with:\n  claude\n`, `${COUNTS}${PROBLEM}`],
  ["and not the rest of a report that was changed since", `${COUNTS}${PROBLEM}\nSign in with:\n  claude\nAnd more.\n`, PROBLEM],
];
for (const [what, text, given] of NO_ANSWER) {
  test(`list_routines gives only the first sentence of why an agent gave no report, ${what}`, async (t) => {
    const { checkout } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    records(checkout, [reported("none", 1, { problem: `${PROBLEM}\nIf it is signed out, sign in with:\n  claude` })]);
    reports(checkout, "id-none", text);
    const { found } = await listRoutines(await startRemote(t));
    assert.deepEqual(found!.routines.map(({ how, report }) => [how, report]), [["reported", given]]);
  });
}

/** Has something else be where the report of `id` is, made by `put`. */
function inPlaceOf(checkout: string, id: string, put: (file: string) => void): void {
  rmSync(reportOf(checkout, id));
  put(reportOf(checkout, id));
}

const makePipe = (file: string) => assert.equal(spawnSync("mkfifo", [file]).status, 0);

const ELSEWHERE = "a routine's report leads to somewhere else, so hive doesn't read it";
const ODD = "a routine's report is no ordinary file";
/** Each row is what can't be read of a repo whose routines a and b left a report, what makes it so, its why, and the routines that are still given, each with its report. */
const UNREAD: [what: string, spoil: (t: TestContext, checkout: string) => void, why: string | RegExp, given: [name: string, report: string | null][]][] = [
  ["a record that is a folder", (_, checkout) => (rmSync(recordOf(checkout)), mkdirSync(recordOf(checkout))), /^EISDIR: [^\n]*$/, []],
  ["a record that is a pipe", (_, checkout) => (rmSync(recordOf(checkout)), makePipe(recordOf(checkout))), "the record of the routines is no ordinary file", []],
  [
    "a record that is a link to another one",
    (_, checkout) => {
      const other = path.join(checkout, ".git/other.jsonl");
      renameSync(recordOf(checkout), other);
      symlinkSync(other, recordOf(checkout));
    },
    "the record of the routines leads to somewhere else, so hive doesn't read it",
    [],
  ],
  ["two reports that are folders", (_, checkout) => ["id-a", "id-b"].forEach((id) => inPlaceOf(checkout, id, mkdirSync)), /^EISDIR: [^\n]*$/, [["b", null], ["a", null]]],
  ["a report that is a pipe", (_, checkout) => inPlaceOf(checkout, "id-a", makePipe), ODD, [["b", "Of b."], ["a", null]]],
  ["a report that is a link to where nothing is", (_, checkout) => inPlaceOf(checkout, "id-a", (file) => symlinkSync("/Volumes/No such/report.md", file)), ELSEWHERE, [["b", "Of b."], ["a", null]]],
  [
    "reports whose folder is a link to where nothing is",
    (_, checkout) => {
      const all = path.join(checkout, ".git/hive-reports");
      rmSync(all, { recursive: true });
      symlinkSync("/Volumes/No such/reports", all);
    },
    ELSEWHERE,
    [["b", null], ["a", null]],
  ],
  ["a report that is a link to another file", (_, checkout) => inPlaceOf(checkout, "id-a", (file) => symlinkSync(path.join(checkout, ".git/config"), file)), ELSEWHERE, [["b", "Of b."], ["a", null]]],
  [
    "a report whose folder is a link to another one",
    (_, checkout) => {
      reports(checkout, "../elsewhere", "Not to be read.");
      const own = path.dirname(reportOf(checkout, "id-a"));
      rmSync(own, { recursive: true });
      symlinkSync(path.join(checkout, ".git/elsewhere"), own);
    },
    ELSEWHERE,
    [["b", "Of b."], ["a", null]],
  ],
  [
    "a routine whose id leads to another folder",
    (_, checkout) => {
      reports(checkout, "../elsewhere", "Not to be read.");
      records(checkout, [reported("a", 1, { id: "../elsewhere" }), reported("b", 2)]);
    },
    ELSEWHERE,
    [["b", "Of b."], ["a", null]],
  ],
  [
    "a routine whose process ps can't tell of",
    (t, checkout) => {
      records(checkout, [reported("a", 1), reported("b", 2), began("c", 3, thisProcess())]);
      const { PATH } = process.env;
      commands(t, { ps: `case "$*" in *"-p ${process.pid}") echo 'It is broken. Run ps yourself.' >&2; exit 1 ;; esac\nPATH="${PATH}" exec ps "$@"` });
    },
    "Couldn't tell whether a process is going, since ps failed: It is broken.",
    [["b", "Of b."], ["a", "Of a."]],
  ],
];
for (const [what, spoil, why, given] of UNREAD) {
  test(`list_routines names the repo of ${what} once, with why, and gives the other routines`, async (t) => {
    const [one, other] = [aRepo(t), aRepo(t)];
    inSpace(t, one.checkout, { name: "acme" });
    inSpace(t, other.checkout, { name: "beta" });
    for (const { checkout } of [one, other]) {
      records(checkout, [reported("a", 1), reported("b", 2)]);
      for (const name of ["a", "b"]) reports(checkout, `id-${name}`, `Of ${name}.\n`);
    }
    spoil(t, one.checkout);
    const { isError, found, text } = await listRoutines(await startRemote(t));
    assert.equal(isError, false, text);
    const of = (space: string) => found!.routines.filter((routine) => routine.space === space).map(({ routine, report }) => [routine, report]);
    assert.deepEqual([of("acme"), of("beta")], [given, [["b", "Of b."], ["a", "Of a."]]]);
    const [{ why: said, ...names }, ...others] = found!.unread;
    assert.deepEqual([names, others], [{ space: "acme", repo: one.link, card: null }, []]);
    if (typeof why === "string") assert.equal(said, why);
    else assert.match(said, why);
    assert.ok(!said.includes(homedir()) && !said.includes(tmpdir()), said);
  });
}
