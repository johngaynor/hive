// hive bench runs the tasks of a suite as trials, and keeps what each did. How it counts what a trial did is in
// bench-ended.test.ts, how the tests at a task's commit go in bench-starts.test.ts, what it refuses in
// bench-refused.test.ts, and how it is stopped in bench-stopped.test.ts.
// Starts hive: bench, test
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { recordIn } from "../../src/bench/record.ts";
import { readLog } from "../../src/card/log.ts";
import { git, works } from "../../src/git/git.ts";
import { holder } from "../../src/lock.ts";
import { readUses } from "../../src/runner/compute.ts";
import { TAKES_AREAS, commands, copyOfFactory, setEnv } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import { BENCHES, atStart, benchRepo, claudeThat, done, inBenches, keptIn, linesIn, oneTask, printedIn, promptOf, secondsIn, textIn, trialOf, writeSuite } from "./suite-shared.ts";

/** What hive bench prints last once all of its trials have ended. */
const lastLine = (checkout: string, id: string) => `${id} has ended. What it kept is in ${path.join(checkout, ".git/hive-bench", id)}. hive bench show '${id}' prints its figures.`;

test("hive bench runs each task of a suite as often as --runs says through the space's factory and the candidate, one at a time, each in a repo of its own at the task's commit and up to the step of stop-before, keeps what each did, and leaves nothing else", (t) => {
  setEnv(t, "TZ", "Pacific/Kiritimati"); // 14 hours ahead of UTC.
  const { origin, checkout, commitToOrigin, factory, suite } = benchRepo(t);
  const box = path.dirname(checkout);
  const one = commitToOrigin("base.txt", "of one\n");
  git(checkout, "pull", "--quiet", "--ff-only");
  const two = commitToOrigin("base.txt", "of two\n");
  commitToOrigin("base.txt", "of neither\n");
  assert.equal(works(checkout, "cat-file", "-e", two), false, "only origin has the commit of the second task");
  writeSuite(suite, { one: { commit: one }, two: { commit: two } });
  const candidate = copyOfFactory(t);
  // Each trial has a cost of its own, so that the lines show which trial each is of.
  const costs = [1.25, 2.5, 3.75, 0.5, 4.25, 5.5, 6.75, 7.05];
  const claude = claudeThat(
    t,
    costs.map((cost) => done(cost)),
    `echo "start $PWD $(cat base.txt)" >> "${box}/claude.log"
[ -e "${box}/first.jsonl" ] || cp "${checkout}/.git/hive-bench.jsonl" "${box}/first.jsonl"
printf 'caf\\351\\n' > committed.txt
git add committed.txt
git -c user.name=Test -c user.email=test@example.com -c commit.gpgsign=false commit --quiet --message=Mine
echo changed >> base.txt
printf 'a\\000\\377b' > new.bin`,
    `echo "end $PWD" >> "${box}/claude.log"`,
  );
  commands(t, { just: `${TAKES_AREAS}echo "$* in $PWD: $(tail -n 1 base.txt)" | tee -a "${box}/just.log"\necho "a warning" >&2` });
  const refs = () => [git(checkout, "for-each-ref"), git(checkout, "worktree", "list", "--porcelain")];
  const before = refs();

  const began = Date.now();
  const { status, stdout, stderr } = hive(checkout, "bench", suite, "--candidate", candidate, "--runs", "2");
  const over = Date.now();
  assert.equal(stderr, "");
  assert.equal(status, 0);

  const [start, end, ...more] = linesIn(checkout, "hive-bench.jsonl");
  const id = start!.id as string;
  const [, day, time, slug] = /^(\d{8})T(\d{6})Z-(.*)$/.exec(id) ?? [];
  assert.equal(slug, "try-it");
  const at = Date.parse(`${day!.replace(/(....)(..)(..)/, "$1-$2-$3")}T${time!.replace(/(..)(..)(..)/, "$1:$2:$3")}Z`);
  assert.ok(at >= began - 1000 && at <= over, `${id} has the time of the start in UTC`);
  assert.deepEqual(start, { time: start!.time, id, suite, factories: { "as-is": factory, candidate }, tasks: ["one", "two"], runs: 2 });
  assert.deepEqual(end, { time: end!.time, id, ended: "done" });
  assert.deepEqual(more, []);
  assert.deepEqual(textIn(path.join(box, "first.jsonl")), `${JSON.stringify(start)}\n`, "while the first trial ran, only the first line was there");

  const trials = [1, 2].flatMap((n) => ["one", "two"].flatMap((task) => (["as-is", "candidate"] as const).map((side) => ({ task, side, n, name: `${task}-${side}-${n}` }))));
  assert.deepEqual(
    linesIn(checkout, "hive-bench", id, "trials.jsonl"),
    trials.map(({ task, side, n, name }, i) => {
      const { seconds } = secondsIn(checkout, id, name);
      return { task, side, factory: side === "as-is" ? factory : candidate, n, ended: "done", cost: costs[i], seconds, steps: { fast: { cost: costs[i], seconds } }, sentBack: 0, asks: 0, testsPassed: true };
    }),
  );
  assert.deepEqual(linesIn(checkout, "hive-bench", id, "starts.jsonl"), [{ task: "one", testsPassed: true }, { task: "two", testsPassed: true }]);
  const printed = printedIn(stdout);
  assert.deepEqual(printed.starts, ["one, at its start: tests passed", "two, at its start: tests passed"]);
  assert.deepEqual(printed.others, [
    "2 tasks, 2 runs each, 2 factories: 8 trials. This repo's log has no run of a card with a cost, so hive can't say what they cost.",
    ...trials.map(({ task, side, n }, i) => `${task}, ${side === "as-is" ? "as it is" : "candidate"}, run ${n} of 2: done, $${costs[i]!.toFixed(2)}, under 1 minute, tests passed`),
    lastLine(checkout, id),
    "",
  ]);

  const worktreeOf = ({ task, name }: { task: string; name: string }) => path.join(BENCHES, id, name, "repo-worktrees", `lab-1-the-card-${task}`);
  assert.deepEqual(textIn(path.join(box, "claude.log")).trim().split("\n"), trials.flatMap((trial) => [`start ${worktreeOf(trial)} of ${trial.task}`, `end ${worktreeOf(trial)}`]), "each has a folder of its own at its task's commit, and one ends before the next starts");
  const tested = Object.groupBy(textIn(path.join(box, "just.log")).trim().split("\n"), (line) => (line.includes("-start/repo: ") ? "starts" : "trials"));
  assert.deepEqual(tested.trials, trials.map((trial) => `test in ${worktreeOf(trial)}: changed`));
  assert.deepEqual(tested.starts, ["one", "two"].map((task) => `test in ${path.join(BENCHES, id, `${task}-start`, "repo")}: of ${task}`), "once at each task's commit, with nothing changed");
  assert.deepEqual(readUses().map(({ repo, trial }) => [repo, trial]), Array.from({ length: 10 }, () => ["shop", true]), "hive counts each run of the tests as a trial's, under the real repo's name");
  const calls = claude.calls();
  assert.equal(calls.length, 8, "each trial runs one step, that of its label");
  for (const [i, { message }] of calls.entries()) {
    assert.ok(message.includes(promptOf(trials[i]!.task)), message);
    assert.ok(message.includes("Do only the fast step"), message);
  }

  assert.deepEqual(readdirSync(path.join(checkout, ".git/hive-bench", id)).sort(), [...trials.map(({ name }) => name), "trials.jsonl", "one-start", "two-start", "starts.jsonl"].sort());
  for (const { task, side, name } of trials) {
    const kept = path.join(checkout, ".git/hive-bench", id, name);
    assert.deepEqual(readdirSync(kept).sort(), ["change.patch", "hive-log.jsonl", "hive-run.json", "tests.txt"]);
    assert.deepEqual(readLog(path.join(kept, "hive-log.jsonl")).map(({ step, event }) => [step, event]), [["fast", "started"], ["fast", "done"]]);
    const run = JSON.parse(readFileSync(path.join(kept, "hive-run.json"), "utf8")) as { factory: string; trial: object };
    assert.equal(run.factory, side === "as-is" ? factory : candidate);
    assert.deepEqual(run.trial, { stopBefore: ["pr"], repo: checkout, ended: "done" });
    const tests = textIn(path.join(kept, "tests.txt")).split("\n");
    for (const line of [`test in ${worktreeOf({ task, name })}: changed`, "a warning"]) assert.ok(tests.includes(line), `tests.txt has what the tests of ${name} printed: ${line}`);
    const applied = path.join(box, `applied-${name}`);
    git(box, "clone", "--quiet", origin, applied);
    git(applied, "checkout", "--quiet", task === "one" ? one : two);
    git(applied, "apply", path.join(kept, "change.patch"));
    assert.deepEqual(readFileSync(path.join(applied, "committed.txt")), Buffer.from("caf\xe9\n", "latin1"));
    assert.equal(readFileSync(path.join(applied, "base.txt"), "utf8"), `of ${task}\nchanged\n`);
    assert.deepEqual(readFileSync(path.join(applied, "new.bin")), Buffer.from([0x61, 0, 0xff, 0x62]));
  }
  assert.deepEqual(inBenches(), []);
  for (const notes of ["saved-runs", "git-places"]) assert.deepEqual(readdirSync(path.join(homedir(), ".hive", notes)), [], `hive has none of the trials left in ${notes}`);
  assert.deepEqual(refs(), before, "the real repo has no new branch and no new worktree");
});

test("hive bench runs only the tasks that --task names, once each with no --runs, and as many at the same time as --at-once says, with the tests at their starts one at a time beside them", (t) => {
  const { checkout, commitToOrigin, suite } = benchRepo(t);
  const box = path.dirname(checkout);
  const commit = commitToOrigin();
  writeSuite(suite, Object.fromEntries(["one", "two", "three", "four"].map((slug) => [slug, { commit }])));
  // Each goes on only once two have started, and then stays a while, so that a third one that starts too early is seen. Of what is beside its trial, it counts neither a start's repo nor the file that is there while hive makes a repo.
  const claude = claudeThat(
    t,
    [done(1)],
    `mkdir -p "${box}/started" "${box}/at-work"
touch "${box}/started/$$" "${box}/at-work/$$"
until [ "$(ls "${box}/started" | wc -l)" -ge 2 ]; do sleep 0.05; done
sleep 1
echo "$(ls "${box}/at-work" | wc -l) $(ls ../../.. | grep -Evc -- '(-start|[.]hive-making)$')" >> "${box}/seen"`,
    `rm "${box}/at-work/$$"`,
  );
  // At a start, they pass only while no other start's repo is there, so each is removed before the next is made.
  commands(t, { just: `${TAKES_AREAS}${atStart(`[ "$(ls ../.. | grep -c -- '-start$')" -eq 1 ]; exit`)}` });
  const { status, stdout, stderr } = hive(checkout, "bench", suite, "--task", "four", "--at-once", "2", "--task", "one", "--task", "three");
  assert.equal(stderr, "");
  assert.equal(status, 0);
  const [start] = linesIn(checkout, "hive-bench.jsonl");
  assert.deepEqual([start!.tasks, start!.runs, Object.keys(start!.factories as object)], [["one", "three", "four"], 1, ["as-is"]]);
  const lines = linesIn(checkout, "hive-bench", start!.id as string, "trials.jsonl");
  assert.deepEqual(lines.map(({ task, side, n, ended }) => `${task} ${side} ${n} ${ended}`).sort(), ["four as-is 1 done", "one as-is 1 done", "three as-is 1 done"]);
  assert.deepEqual(linesIn(checkout, "hive-bench", start!.id as string, "starts.jsonl"), ["one", "three", "four"].map((task) => ({ task, testsPassed: true })));
  assert.deepEqual(printedIn(stdout).starts, ["one", "three", "four"].map((task) => `${task}, at its start: tests passed`));
  assert.equal(claude.calls().length, 3);
  const seen = textIn(path.join(box, "seen")).trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number));
  assert.equal(seen.length, 3);
  for (const [atWork, repos] of seen) assert.ok(atWork! <= 2 && repos! <= 2, `${atWork} at work in ${repos} trials' repos`);
  assert.match(stdout, /^3 tasks, 1 run each, 1 factory: 3 trials\. /);
});

/** Writes the suite with one task, whose name has a tab in it. With a line break there, no trial's repo can be made, since hive gives git a setting with the repo's path in its name, and git takes no line break in that. */
function tabbedTask({ suite, commitToOrigin }: ReturnType<typeof benchRepo>): string {
  writeSuite(suite, { "on\te": { commit: commitToOrigin(), prompt: promptOf("one") } });
  return suite;
}

/** Each row is what an agent does as it ends, as a shell script with the folder of what hive keeps in $kept, what hive says that it couldn't do, the files that it keeps of the trial all the same, how the trial's line ends, and a line of tests.txt, or null when there is none. */
const SPOILT: [what: string, script: string, says: RegExp, kept: string[], line: RegExp, tests: RegExp | null][] = [
  ["left a file that can't be read", "echo made > made.txt && chmod 000 made.txt", /^hive couldn't keep the change of on␉e-as-is-1 \([^\n]*made\.txt[^\n]*Permission denied[^\n]*\)\n$/, ["hive-log.jsonl", "hive-run.json", "tests.txt"], /: done, \$1\.00, under 1 minute, tests passed$/, /^all is well$/m],
  ["took its worktree away", 'rm -rf "$PWD"', /^hive couldn't keep the change of on␉e-as-is-1 \(/, ["hive-log.jsonl", "hive-run.json"], /: failed, \$1\.00, under 1 minute, tests not run\. \S/, null],
  ["put a folder in place of the trial's log", 'log=$(git rev-parse --path-format=absolute --git-common-dir)/hive-log.jsonl\nrm "$log" && mkdir "$log"', /^hive couldn't keep the log of on␉e-as-is-1 \(EISDIR[^\n]*\)\n$/, ["change.patch", "hive-run.json", "tests.txt"], /: done, \$0\.00, under 1 minute, tests passed$/, /^all is well$/m],
  ["put a folder in the way of trials.jsonl", 'mkdir "$kept/trials.jsonl"', /^hive couldn't add this line to \S+\/trials\.jsonl: EISDIR[^\n]*\n\{"task":"on\\te",.*\}\n$/, ["change.patch", "hive-log.jsonl", "hive-run.json", "tests.txt"], /: done, \$1\.00, under 1 minute, tests passed$/, /^all is well$/m],
  ["left a lock that has hive test refuse to run", `printf %s '${holder(process.pid)}' > "$(git rev-parse --git-path hive-tests.lock)"`, /^hive couldn't run the tests of on␉e-as-is-1\. Why is in \S+\/on␉e-as-is-1\/tests\.txt\n$/, ["change.patch", "hive-log.jsonl", "hive-run.json", "tests.txt"], /: done, \$1\.00, under 1 minute, tests not run$/, /^The tests are running in this checkout already\./m],
];
for (const [what, script, says, files, line, tests] of SPOILT) {
  test(`when an agent ${what}, hive bench says what it couldn't do, keeps the rest, and names hive bench show only when that has a trial to show`, (t) => {
    const repo = benchRepo(t);
    const { checkout } = repo;
    claudeThat(t, [done(1)], "", `kept=$(echo "${checkout}/.git/hive-bench/"*)\n${script}`);
    commands(t, { just: `${TAKES_AREAS}echo "all is well"` });
    const { status, stdout, stderr } = hive(checkout, "bench", tabbedTask(repo));
    assert.match(stderr, says);
    assert.equal(status, 0);
    const [, trial, last] = printedIn(stdout).others;
    assert.match(trial!, line);
    const [id] = keptIn(checkout);
    const { status: isRefused } = hive(checkout, "bench", "show", id!);
    assert.equal(isRefused, says.source.includes("trials") ? 1 : 0);
    assert.equal(last, isRefused === 1 ? lastLine(checkout, id!).replace(/ hive bench show .*/, "") : lastLine(checkout, id!));
    const kept = path.join(checkout, ".git/hive-bench", id!, "on\te-as-is-1");
    assert.deepEqual(readdirSync(kept).sort(), files);
    if (tests !== null) assert.match(textIn(path.join(kept, "tests.txt")), tests);
    assert.deepEqual(inBenches(), []);
  });
}

test("a shell gives hive the whole id from the command that hive bench prints last, and runs nothing in it, whatever the suite's folder is called", (t) => {
  const { checkout, commitToOrigin, suite } = benchRepo(t);
  const own = path.join(path.dirname(suite), "it's $(touch made)");
  writeSuite(own, { one: { commit: commitToOrigin("hive.yaml", "commands: 5\n") } }); // hive starts no card there, so that the trial ends at once.
  commands(t, { just: TAKES_AREAS });
  const { status, stdout, stderr } = hive(checkout, "bench", own);
  assert.deepEqual([status, stderr], [0, ""]);
  const [id] = keptIn(checkout);
  assert.ok(id!.endsWith("Z-it's $(touch made)"), id);
  const [, command] = /\. (hive bench show .*) prints its figures\.\n$/.exec(stdout) ?? assert.fail(stdout);
  const box = path.dirname(checkout);
  assert.equal(execFileSync("sh", ["-c", `hive() { printf '%s\\n' "$@"; }\n${command}`], { cwd: box, encoding: "utf8" }), `bench\nshow\n${id}\n`);
  assert.equal(existsSync(path.join(box, "made")), false);
});

test("hive bench prints a line break in the names of a suite's folder and of its task as a sign, and then no command with the id", (t) => {
  const { checkout, commitToOrigin, suite } = benchRepo(t);
  const own = path.join(path.dirname(suite), "my\nsuite");
  writeSuite(own, { "on\ne": { commit: commitToOrigin("hive.yaml", "commands: 5\n") } });
  commands(t, { just: TAKES_AREAS });
  const { status, stdout, stderr } = hive(checkout, "bench", own);
  assert.deepEqual([status, stderr], [0, ""]);
  const id = keptIn(checkout)[0]!.replace("\n", "␊");
  const { starts, others } = printedIn(stdout);
  assert.equal(starts.length, 1);
  assert.match(starts[0]!, /^on␊e, at its start: tests not run\. Couldn't make a trial's repo in \S+\/on␊e-start: \S/);
  const [, trial, ...last] = others;
  assert.match(trial!, /^on␊e, as it is, run 1 of 1: failed, /);
  assert.deepEqual(last, [`${id} has ended. What it kept is in ${path.join(checkout, ".git/hive-bench", id)}. hive bench show prints the figures of this repo's newest benchmark.`, ""]);
});

test("a line that hive can't add to trials.jsonl is told of with the file and why on one line, whatever the id holds", (t) => {
  const { checkout } = benchRepo(t);
  const line = trialOf("one", "as-is");
  assert.throws(
    () => recordIn(checkout, "my\nbench").trial(line), // Its folder isn't there.
    ({ message }: Error) => {
      const [said, ...rest] = message.split("\n");
      assert.match(said!, /^hive couldn't add this line to \S+\/hive-bench\/my␊bench\/trials\.jsonl: ENOENT.*\/my␊bench\//);
      assert.deepEqual(rest, [JSON.stringify(line)]);
      return true;
    },
  );
});

test("a trial's repo that hive can't remove is told of at the end, and the other trials go on", (t) => {
  const repo = benchRepo(t);
  const { checkout } = repo;
  const claude = claudeThat(t, [done(1)], "mkdir locked && touch locked/file && chmod 500 locked");
  commands(t, { just: TAKES_AREAS });
  const { status, stdout, stderr } = hive(checkout, "bench", oneTask(repo), "--runs", "2");
  const [id] = keptIn(checkout);
  const left = path.join(BENCHES, id!);
  t.after(() => rmSync(left, { recursive: true }));
  for (const n of [1, 2]) chmodSync(path.join(left, `one-as-is-${n}`, "repo-worktrees/lab-1-the-card-one.removed/locked"), 0o700);
  assert.match(stderr, /^hive couldn't remove all of \S+, so remove it yourself: E[A-Z]+[^\n]*\n$/);
  assert.ok(stderr.includes(` ${left}, `), stderr);
  assert.equal(status, 0);
  assert.equal(claude.calls().length, 2);
  assert.equal(linesIn(checkout, "hive-bench", id!, "trials.jsonl").length, 2);
  assert.ok(stdout.endsWith(`\n${lastLine(checkout, id!)}\n`), stdout);
});
