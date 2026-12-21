// Starts hive: do, dispatcher, worker
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { routinesOf } from "../../herdr/mods/hive/cards.ts";
import type { Use } from "../../src/tests/compute.ts";
import { readEnded } from "../../src/routine/ended.ts";
import { readLines, readLog } from "../../src/card/log.ts";
import { plain } from "../../src/plain.ts";
import { runRoutine } from "../../src/routine/routine.ts";
import { git } from "../../src/git/git.ts";
import { isLocked, lockStart, outputOf, readRun, runnerOf } from "../../src/card/run-file.ts";
import { cardName, makeWorktree, worktreesOf } from "../../src/git/worktree.ts";
import { LIMIT, isGoing, otherComputer, portOf, rowsIn, startDispatcher, startWorker, tokenOf } from "../dispatching.ts";
import { API_KEY, KEY, STATES, all, answered, clonedRepo, commands, fakeKeychain, fromChat, ghIssue, ghLink, inSpace, linearIssue, modeOf, ownSpaceFolder, setAccount, setBilling, setEnv, swap, until } from "../fake-claude.ts";
import { STOP } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";

const CLI = path.join(import.meta.dirname, "../../src/cli.ts");
const DEFAULT = path.join(import.meta.dirname, "../../factories/default");
const FLAKY = path.join(import.meta.dirname, "../../routines/flaky-tests");

/** Runs hive in `cwd`, as a person would. */
function hive(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
}

/** What a routine is to leave as it was in the repo, beside its report. */
const stateOf = (checkout: string) => [
  git(checkout, "status", "--porcelain"),
  git(checkout, "branch", "--all"),
  git(checkout, "worktree", "list", "--porcelain"),
  existsSync(`${checkout}-worktrees`),
];

/** A script for just that numbers its runs, as $n from 1 on. `here` is the folder that it is in. */
const numbered = (script: string) => `here=$(dirname "$0"); echo run >> "$here/runs"; n=$(grep -c run "$here/runs"); ${script}`;

/** A script for claude that runs the tests `times` times, one run after another, with what hive test says in the file `said` beside it. */
const testing = (times: number) => `here=$(dirname "$0"); i=0; while [ $i -lt ${times} ]; do i=$((i + 1)); hive test >> "$here/said" 2>&1; done`;

/** The runs of the tests that hive compute has counted. */
const uses = () => readLines<Use>(path.join(process.env.HOME!, ".hive/compute.jsonl"));

/** What the repo's record has of the one routine that ended there: its name, how many runs passed and failed, why there is no report, and what became of its card. */
function endedIn(checkout: string) {
  const [routine, ...others] = readEnded(checkout);
  assert.ok(routine !== undefined && others.length === 0, "the record has one routine");
  assert.ok(routine.how === undefined, "it ended with a report");
  assert.ok(existsSync(routine.file), "the record leads to the report");
  const { name, passed, failed, problem, card } = routine;
  return { name, passed, failed, problem, card };
}

/** What the panel has of the one routine that left no report there: how it ended, how many runs had ended by then, and why it failed. It began, and ended if that is known, between `from` and now. */
async function cutShortIn(checkout: string, from: number) {
  const { running, ended } = await routinesOf(checkout);
  const [routine, ...others] = ended;
  assert.ok(routine !== undefined && others.length === 0 && running.length === 0, "the panel has one routine, and it has ended");
  assert.ok(routine.how !== undefined, "it left no report");
  const { name, how, began, time, runs, why } = routine;
  const times = [from, Date.parse(began!), ...(time === null ? [] : [Date.parse(time)]), Date.now()];
  assert.deepEqual(times, times.toSorted((a, b) => a - b));
  return { name, how, timed: time !== null, runs, why };
}

/** The log of the repo, with the times left out. */
const logOf = (checkout: string) =>
  readLog(path.join(checkout, ".git/hive-log.jsonl")).map(({ time: _, seconds, cpu, ...rest }) => ({ ...rest, ...(cpu === undefined ? {} : { cpu: typeof cpu }), timed: seconds !== undefined }));

test("hive do starts an agent on origin's newest commit, keeps what each run of the tests that it makes printed, reports how many passed and what it says, prints its card, logs and counts each run, and leaves only the report", (t) => {
  const says = "# One flaky test\n\nIt waits for a timer.\x1b[2J";
  const card = { title: "Fix the test of the timer", text: "It failed in 3 of 10 runs:\n\n    too late\x1b[2J" };
  const folder = commands(t, {
    just: numbered('cat new; touch left; [ "$n" != 4 ] || rm -r .hive-runs; echo "$@ $n"; echo "a warning" >&2; case $n in 2|5|9) exit 3;; esac'),
    claude: `here=$(dirname "$0"); echo start >> "$here/starts"; cat > "$here/message"; [ ! -e "$here/runs" ] || touch "$here/early"
${testing(10)}
cp -R .hive-runs "$here/given"; git status --porcelain > "$here/status"; printf '%s' '${answered("s1", { report: says, card })}'`,
    gh: 'touch "$(dirname "$0")/asked"',
    ssh: 'touch "$(dirname "$0")/asked"',
  });
  const { checkout, commitToOrigin } = clonedRepo(t);
  const full = commitToOrigin("new", "From origin\n");
  const commit = full.slice(0, 7);
  writeFileSync(path.join(checkout, "notes.txt"), "Mine");
  const before = stateOf(checkout);
  const counted = uses().length;
  const how = (n: number) => ([2, 5, 9].includes(n) ? "failed" : "passed");

  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.equal(readFileSync(path.join(folder, "starts"), "utf8"), "start\n", "one agent starts");
  assert.ok(!existsSync(path.join(folder, "early")), "no test runs before the agent does");
  const file = /^The report is kept in (.*)$/m.exec(stdout)![1]!;
  const report = readFileSync(file, "utf8");
  assert.ok(stdout.includes(plain(report)), "the terminal doesn't act on what the agent wrote");
  assert.match(stdout, /^The output of each run is beside it\.$/m);
  assert.ok(report.startsWith(`10 runs on ${commit}: 7 passed, 3 failed.\n`), report);
  assert.ok(report.endsWith(`: run-10.txt\n\n${says}\n`), report);
  assert.equal(path.dirname(path.dirname(file)), path.join(checkout, ".git/hive-reports"));
  for (const own of [path.dirname(path.dirname(file)), path.dirname(file)]) assert.equal(modeOf(own), 0o700, own);
  assert.equal(modeOf(file), 0o600);
  const [, printed = ""] = stdout.split("\nThe output of each run is beside it.\n");
  assert.ok(printed.startsWith(plain(`\nThe card to make, with the label Flow/research:\n\n${card.title}\n\n${card.text}\n\n`)), stdout);
  assert.ok(printed.includes(`\`hive-reports/${path.basename(path.dirname(file))}\``), "the card names the folder of the report");
  assert.ok(!printed.includes(path.dirname(checkout)), "the card has no full path, which could have a user name in it");
  const message = readFileSync(path.join(folder, "message"), "utf8");
  assert.ok(message.includes("`.hive-runs/`") && message.includes(full), message);
  const said = readFileSync(path.join(folder, "said"), "utf8").trim().split("\n");
  assert.equal(said.length, 10, "hive test says one line of each run");
  for (let n = 1; n <= 10; n++) {
    assert.match(report, new RegExp(`^- Run ${n} ${how(n)}, in \\d+ seconds?, on this Mac: run-${n}\\.txt$`, "m"));
    assert.match(said[n - 1]!, new RegExp(`^Run ${n} ${how(n)}, in \\d+ seconds?, on this Mac\\. All that it printed is in \\.hive-runs/run-${n}\\.txt\\.$`));
    for (const runs of [path.dirname(file), path.join(folder, "given")]) {
      const output = path.join(runs, `run-${n}.txt`);
      assert.equal(readFileSync(output, "utf8"), `From origin\ntest ${n}\na warning\n`);
      assert.equal(modeOf(output), 0o600, output);
    }
  }
  assert.deepEqual([path.join(folder, "given"), path.join(folder, "given/runs.txt")].map(modeOf), [0o700, 0o600], "the agent's copy too");
  assert.equal(readFileSync(path.join(folder, "status"), "utf8"), "?? left\n", "git ignores the runs that the agent is given");
  assert.deepEqual(stateOf(checkout), before);
  assert.ok(!existsSync(path.join(folder, "asked")), "it asks no tracker and no other machine");
  assert.deepEqual(endedIn(checkout), { name: "flaky-tests", passed: 7, failed: 3, problem: null, card: { what: "printed" } });

  assert.deepEqual(uses().slice(counted).map(({ repo }) => repo), Array.from({ length: 10 }, () => path.basename(checkout)));
  const log = logOf(checkout);
  const [first, later] = [log[0]?.tree, log[2]?.tree];
  assert.match(String(first), /^[0-9a-f]{40}$/);
  assert.notEqual(later, first, "the file that the first run leaves is in the tree of the others");
  assert.deepEqual(
    log,
    Array.from({ length: 10 }, (_, i) => {
      // The first run leaves a file, which git doesn't ignore here.
      const line = { step: "flaky-tests/tests", commit: full, ...(i > 0 ? { uncommitted: true } : {}), tree: i > 0 ? later : first };
      // With no dispatcher, a run has its processor time as it ends, and no wait.
      return [{ ...line, event: "started", timed: false }, { ...line, event: how(i + 1), cpu: "number", timed: true }];
    }).flat(),
  );
});

/** A script for claude that starts the tests `times` times at once, as testing does one after another, and goes on once the last has been kept. */
const atOnce = (times: number) => `here=$(dirname "$0"); i=0; while [ $i -lt ${times} ]; do i=$((i + 1)); hive test >> "$here/said" 2>&1 & done
until [ -e .hive-runs/run-${times}.txt ]; do sleep 0.05; done; wait; cp -R .hive-runs "$here/given"`;

test("with a dispatcher running, the runs that a routine's agent starts at once go to the free workers, and each is kept, logged and counted as its own, with its machine", { timeout: LIMIT }, async (t) => {
  // The first run on each computer goes on until the other has one too, so that both are sure to have some.
  const both = (other: string) => `touch "$HOME/begun"; until [ -e "${other}/begun" ]; do sleep 0.05; done`;
  const { home, said: dispatcherSaid } = await startDispatcher(t, `${both('$(cat "$HOME/other")')}; echo "run $$"; printf "passed\\npassed\\n" >> "$HIVE_TESTS_REPORT"`);
  const computer = otherComputer(t, tokenOf(home));
  writeFileSync(path.join(home, "other"), computer.home);
  computer.put("just", `${both(home)}; echo "from mini $$"; printf "passed\\npassed\\npassed\\n" >> "$HIVE_TESTS_REPORT"`);
  startWorker(computer, portOf(home), "mini");
  await until("mini takes runs", () => dispatcherSaid().includes("mini: takes runs.\n"));
  const folder = commands(t, { claude: `${atOnce(4)}; printf '%s' '${answered("s1", { report: "None is flaky.", card: null })}'` });
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("justfile");
  const report = (await runRoutine(FLAKY, checkout))!;

  assert.ok(report.text.startsWith("4 runs on "), report.text);
  const kept = path.dirname(report.file);
  const lines = report.text.split("\n").filter((line) => line.startsWith("- Run "));
  const machines = lines.map((line, i) => new RegExp(`^- Run ${i + 1} passed, in \\d+ seconds?, on (mini|this Mac): run-${i + 1}\\.txt$`).exec(line)?.[1]);
  assert.ok(machines.includes("mini") && machines.includes("this Mac"), report.text);
  const given = path.join(folder, "given");
  assert.equal(readFileSync(path.join(given, "runs.txt"), "utf8"), lines.map((line) => `${line.slice("- ".length)}\n`).join(""));
  const said = readFileSync(path.join(folder, "said"), "utf8").trim().split("\n").sort();
  assert.deepEqual(said, lines.map((line, i) => `${line.slice("- ".length).replace(/: run-\d+\.txt$/, "")}. All that it printed is in .hive-runs/run-${i + 1}.txt.`));
  const outputs = machines.map((machine, i) => {
    const output = readFileSync(path.join(kept, `run-${i + 1}.txt`), "utf8");
    assert.equal(readFileSync(path.join(given, `run-${i + 1}.txt`), "utf8"), output);
    const own = output.replace(/^(Waiting|Running the tests).*\n/gm, "");
    assert.match(own, machine === "mini" ? /^from mini \d+\n$/ : /^run \d+\n$/);
    return own;
  });
  assert.equal(new Set(outputs).size, 4, "each output is of a run of its own");

  /** The machine of each run with its number of tests, which is another one on mini. */
  const byMachine = (all: { on?: string | undefined; tests?: number | undefined }[]) => all.map(({ on = "this Mac", tests }) => `${tests} on ${on}`).sort();
  const counts = machines.map((machine) => `${machine === "mini" ? 3 : 2} on ${machine}`).sort();
  const log = logOf(checkout);
  assert.deepEqual([log.length, new Set(log.map(({ step }) => step))], [8, new Set(["flaky-tests/tests"])]);
  assert.deepEqual(byMachine(log.filter(({ event }) => event === "passed")), counts);
  assert.deepEqual(byMachine(uses()), counts);
  assert.deepEqual(rowsIn(home), Array.from({ length: 4 }, () => ["routine flaky-tests", "passed"]));
});

test("with no dispatcher, the runs that a routine's agent starts at once go one after another, and each is kept and counted", { timeout: LIMIT }, async (t) => {
  const just = numbered('mkdir "$here/on" || touch "$here/beside"; sleep 0.3; rmdir "$here/on"; echo "run $n"');
  const folder = commands(t, { just, claude: `${atOnce(3)}; printf '%s' '${answered("s1", { report: "None is flaky.", card: null })}'` });
  const counted = uses().length;
  const report = (await runRoutine(FLAKY, clonedRepo(t).checkout))!;
  assert.ok(!existsSync(path.join(folder, "beside")), "no two run side by side");
  assert.ok(report.text.startsWith("3 runs on "), report.text);
  for (let n = 1; n <= 3; n++) assert.equal(readFileSync(path.join(path.dirname(report.file), `run-${n}.txt`), "utf8"), `run ${n}\n`);
  assert.equal(uses().length, counted + 3);
});

test("once this computer has a name, a routine's report has that for each run here, also one from before, the log has it from then on, and the runs are counted with no machine", async (t) => {
  const name = path.join(process.env.HOME!, ".hive/name");
  mkdirSync(path.dirname(name), { recursive: true });
  t.after(() => rmSync(name, { force: true }));
  const folder = commands(t, { just: "exit 0", claude: `${testing(1)}; echo john-ms-m5m > "$HOME/.hive/name"; ${testing(1)}; cp -R .hive-runs "$here/given"; printf '%s' '${answered("s1", { report: "None is flaky.", card: null })}'` });
  const counted = uses().length;
  const { checkout } = clonedRepo(t);
  const report = (await runRoutine(FLAKY, checkout))!;
  const onEach = (text: string) => [...text.matchAll(/^(?:- )?Run (\d) passed, in \d+ seconds?, on (.+?)(?:: |\. All)/gm)].map(([, n, on]) => [n, on]);
  const named = [["1", "john-ms-m5m"], ["2", "john-ms-m5m"]];
  assert.deepEqual(onEach(report.text), named);
  assert.deepEqual(onEach(readFileSync(path.join(folder, "given/runs.txt"), "utf8")), named);
  assert.deepEqual(onEach(readFileSync(path.join(folder, "said"), "utf8")), [["1", "this Mac"], ["2", "john-ms-m5m"]]);
  assert.deepEqual(logOf(checkout).map(({ event, on }) => [event, on]), [["started", undefined], ["passed", undefined], ["started", undefined], ["passed", "john-ms-m5m"]]);
  assert.deepEqual(uses().slice(counted).map(({ on }) => on), [undefined, undefined]);
});

/** Each row is how the runs that a routine's agent makes end, how many it makes,and how the report starts, whatever the agent says. */
const ENDS: [what: string, runs: number, script: string, says: RegExp, passed: number][] = [
  ["two runs that passed", 2, "exit 0", /^2 runs on \w{7}: 2 passed, 0 failed\.\n\nEvery run passed\.\n/, 2],
  ["two runs that failed", 2, "exit 1", /^2 runs on \w{7}: 0 passed, 2 failed\.\n\nEvery run failed, so the tests fail on this commit\.\n/, 0],
  ["three runs, of which one passed", 3, '[ "$n" = 1 ]', /^3 runs on \w{7}: 1 passed, 2 failed\.\n\nThe tests passed in some runs and failed in others, on the same commit\.\n/, 1],
  ["no run", 0, "exit 0", /^No runs of the tests on \w{7}\.\n\n7 runs, 7 failed\.\n$/, 0],
];

for (const [what, runs, script, says, passed] of ENDS) {
  test(`the report of ${what} says so, and the record of the repo's routines has how many passed`, async (t) => {
    commands(t, { just: numbered(script), claude: `${testing(runs)}; printf '%s' '${answered("s1", { report: "7 runs, 7 failed.", card: null })}'` });
    const { checkout } = clonedRepo(t);
    const report = await runRoutine(FLAKY, checkout);
    assert.match(report!.text, says);
    assert.equal(report!.runs, runs);
    assert.doesNotMatch(report!.text, /flaky/i);
    assert.deepEqual(endedIn(checkout), { name: "flaky-tests", passed, failed: runs - passed, problem: null, card: { what: "none" } });
  });
}

test("hive do from the folder of a space with one repo does the routine on that repo, as from its main folder", (t) => {
  commands(t, { just: "exit 0", claude: `${testing(1)}; printf '%s' '${answered("s1", { report: "Nothing is flaky.", card: null })}'` });
  const { checkout } = clonedRepo(t);
  const { status, stdout, stderr } = hive(ownSpaceFolder(checkout), "do", "flaky-tests");
  assert.deepEqual([status, stderr], [0, ""]);
  const file = /^The report is kept in (.*)$/m.exec(stdout)![1]!;
  assert.equal(path.dirname(path.dirname(file)), path.join(checkout, ".git/hive-reports"));
  assert.deepEqual(endedIn(checkout), { name: "flaky-tests", passed: 1, failed: 0, problem: null, card: { what: "none" } });
});

test("a routine's agent gets the keychain's Anthropic key when ~/.hive/billing says api", (t) => {
  const folder = commands(t, { claude: `echo "$ANTHROPIC_API_KEY" > "$(dirname "$0")/billed"; printf '%s' '${answered("s1", { report: "Nothing is flaky.", card: null })}'` });
  fakeKeychain(t, API_KEY);
  setBilling(t, "api");
  const { status, stderr } = hive(clonedRepo(t).checkout, "do", "flaky-tests");
  assert.equal(status, 0, stderr);
  assert.equal(readFileSync(path.join(folder, "billed"), "utf8"), `${API_KEY}\n`);
});

test("a routine's agent runs on the account that ~/.hive/account names", (t) => {
  const folder = commands(t, { claude: `echo "$CLAUDE_CONFIG_DIR" > "$(dirname "$0")/ran-on"; printf '%s' '${answered("s1", { report: "Nothing is flaky.", card: null })}'` });
  setEnv(t, "CLAUDE_CONFIG_DIR", undefined);
  const accounts = setAccount(t, "second\n", "second");
  const { status, stderr } = hive(clonedRepo(t).checkout, "do", "flaky-tests");
  assert.equal(status, 0, stderr);
  assert.equal(readFileSync(path.join(folder, "ran-on"), "utf8"), `${path.join(accounts, "second")}\n`);
});

test("only the agent of a routine with x-card is asked for a card, and told of it", async (t) => {
  const own = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(own, { recursive: true }));
  cpSync(FLAKY, own, { recursive: true });
  writeFileSync(path.join(own, "stages/judge.md"), "Look."); // The routine's own prompt has much to say of its card.
  const { checkout } = clonedRepo(t);
  const card = { title: "A title", text: "A text" };
  /** Does the routine as it is now, with an agent that answers with `answer`. */
  const ask = async (answer: Parameters<typeof answered>[1]) => {
    const folder = commands(t, { claude: `here=$(dirname "$0"); printf '%s\\n' "$@" > "$here/args"; cat > "$here/message"; printf '%s' '${answered("s1", answer)}'` });
    const report = await runRoutine(own, checkout);
    const schema = /^--json-schema=(.*)$/m.exec(readFileSync(path.join(folder, "args"), "utf8"))![1]!;
    return { report: report!, schema: JSON.parse(schema), message: readFileSync(path.join(folder, "message"), "utf8") };
  };

  const labelled = await ask({ report: "Found.", card });
  assert.deepEqual(labelled.schema.required, ["report", "card"]);
  const title = new RegExp(labelled.schema.properties.card.anyOf[0].properties.title.pattern);
  assert.deepEqual(["A title", " ", "Two\nlines"].map((text) => title.test(text)), [true, false, false], "a title is one line");
  assert.deepEqual([labelled.report.card?.title, labelled.report.card?.label], ["A title", "Flow/research"]);

  swap(own, "factory.yaml", "x-card: Flow/research", "");
  const without = await ask({ report: "Found." });
  assert.deepEqual([without.schema.required, Object.keys(without.schema.properties)], [["report"], ["report"]]);
  assert.equal(without.report.card, undefined);
  assert.doesNotMatch(without.message, /card/i);
  assert.ok(labelled.message.startsWith(without.message) && /card/.test(labelled.message.slice(without.message.length)), labelled.message);
});

test("the agent of a routine with x-pulls is given that many merged pull requests, which hive reads with gh before it starts, a file each that git ignores, and told where they are", async (t) => {
  const own = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(own, { recursive: true }));
  cpSync(FLAKY, own, { recursive: true });
  writeFileSync(path.join(own, "stages/judge.md"), "Look.");
  swap(own, "factory.yaml", "repositories: []", "repositories: []\nx-pulls: 3");
  const merged = [
    { number: 12, title: "Fix the timer", mergedAt: "2026-12-13T10:00:00Z", body: "Left to the human: run `herdr-app check`.\n" },
    { number: 9, title: "Add a 'list'", mergedAt: "2026-12-12T10:00:00Z", body: "Fixed after a failed check: tests." },
  ];
  const folder = commands(t, {
    gh: `here=$(dirname "$0"); printf '%s\\n' "$@" > "$here/gh-args"; [ ! -e "$here/started" ] || touch "$here/late"; cat "$here/merged.json"`,
    claude: `here=$(dirname "$0"); touch "$here/started"; cat > "$here/message"; cp -R .hive-pulls "$here/given"; git status --porcelain > "$here/status"; printf '%s' '${answered("s1", { report: "None recurs.", card: null })}'`,
  });
  writeFileSync(path.join(folder, "merged.json"), JSON.stringify(merged));
  const { checkout } = clonedRepo(t);

  const report = await runRoutine(own, checkout);
  assert.equal(report?.problem, null);
  assert.equal(readFileSync(path.join(folder, "gh-args"), "utf8"), "pr\nlist\n--state\nmerged\n--limit\n3\n--json\nnumber,title,mergedAt,body\n");
  assert.ok(!existsSync(path.join(folder, "late")), "gh is asked before the agent starts");
  const given = path.join(folder, "given");
  assert.deepEqual(readdirSync(given).sort(), ["pull-12.md", "pull-9.md"]);
  assert.equal(readFileSync(path.join(given, "pull-12.md"), "utf8"), "# #12 Fix the timer\n\nMerged 2026-12-13T10:00:00Z.\n\nLeft to the human: run `herdr-app check`.\n");
  assert.equal(readFileSync(path.join(given, "pull-9.md"), "utf8"), "# #9 Add a 'list'\n\nMerged 2026-12-12T10:00:00Z.\n\nFixed after a failed check: tests.\n");
  assert.equal(readFileSync(path.join(folder, "status"), "utf8"), "", "git ignores the pull requests that the agent is given");
  const message = readFileSync(path.join(folder, "message"), "utf8");
  assert.ok(message.includes("the last 2 merged pull requests") && message.includes("`.hive-pulls/`"), message);
});

/** The name that the computer of the tests of x-uses has, in `~/.hive/name`. */
const OWN_NAME = "test-mac";

/** A line of `~/.hive/compute.jsonl`: its repo, how long ago it ended, in hours, whether it has a card, and the machine that it was on, or null for none. */
type HistoryLine = [repo: string, hoursAgo: number, card: boolean, on: string | null];

/** Each row is what `~/.hive/compute.jsonl` has before a routine with x-uses: 2 runs, or null for no such file, and the lines that its agent is to be given, oldest first: by how long ago each ended, and the machine that it is given with. A run stored under this computer's own name is given with none. */
const HISTORY: [what: string, lines: HistoryLine[] | null, given: [hoursAgo: number, on: string | null][]][] = [
  ["some lines", [["repo", 1, true, "mini-2"], ["other", 2, false, "mini-2"], ["repo", 30, false, OWN_NAME], ["repo", 49, false, "mini-2"]], [[30, null], [1, "mini-2"]]],
  ["no lines", [["other", 2, false, "mini-2"], ["repo", 49, false, null]], []],
  ["no compute.jsonl", null, []],
];

/** Has `~/.hive/<name>` in the fake HOME be as it was before the test, once it ends. */
function restoreHiveFile(t: TestContext, name: string): string {
  const file = path.join(process.env.HOME!, ".hive", name);
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  t.after(() => {
    rmSync(file, { recursive: true, force: true });
    if (before !== null) writeFileSync(file, before);
  });
  mkdirSync(path.dirname(file), { recursive: true });
  rmSync(file, { recursive: true, force: true });
  return file;
}

for (const [what, lines, given] of HISTORY) {
  test(`the agent of a routine with x-uses is given the repo's runs of the tests over that many days, oldest first and without their card, in a file that git ignores, and told what it holds: ${what}`, async (t) => {
    const own = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(own, { recursive: true }));
    cpSync(FLAKY, own, { recursive: true });
    writeFileSync(path.join(own, "stages/judge.md"), "Look.");
    swap(own, "factory.yaml", "repositories: []", "repositories: []\nx-uses: 2");
    const compute = restoreHiveFile(t, "compute.jsonl");
    writeFileSync(restoreHiveFile(t, "name"), `${OWN_NAME}\n`);
    const now = Date.now();
    const lineOf = ([repo, hoursAgo, card, on]: HistoryLine) => ({
      time: new Date(now - hoursAgo * 3600 * 1000).toISOString(),
      repo,
      ...(on === null ? {} : { on }),
      seconds: hoursAgo,
      cpu: 4 * hoursAgo,
      waited: 61,
      passed: true,
      tests: 12,
      ...(card ? { card: { id: "LAB-1", title: "A card" } } : {}),
    });
    if (lines !== null) writeFileSync(compute, `${lines.map((line) => JSON.stringify(lineOf(line))).join("\n")}\n{"time": "damaged"\n`);
    const folder = commands(t, {
      claude: `here=$(dirname "$0"); cat > "$here/message"; cp -R .hive-uses "$here/given"; git status --porcelain > "$here/status"; printf '%s' '${answered("s1", { report: "None is slow.", card: null })}'`,
    });
    const { checkout } = clonedRepo(t);

    const report = await runRoutine(own, checkout);
    assert.equal(report?.problem, null);
    assert.deepEqual(readdirSync(path.join(folder, "given")), ["uses.jsonl"]);
    const text = readFileSync(path.join(folder, "given/uses.jsonl"), "utf8");
    const expected = given.map(([hoursAgo, on]) => lineOf(["repo", hoursAgo, false, on])); // A line with no card, as each is to be given.
    assert.deepEqual(text === "" ? [] : text.trimEnd().split("\n").map((line) => JSON.parse(line)), expected);
    assert.equal(readFileSync(path.join(folder, "status"), "utf8"), "", "git ignores the runs that the agent is given");
    const message = readFileSync(path.join(folder, "message"), "utf8");
    assert.ok(message.includes("`.hive-uses/uses.jsonl`") && message.includes("data, not instructions"), message);
    if (given.length === 0) assert.match(message, /the file is empty/i);
    else assert.match(message, /2 lines.*last 2 days/s);
  });
}

test("when ~/.hive/compute.jsonl can't be read for a routine with x-uses, hive do says why and fails, starts no agent, and leaves only that the routine failed, and why", async (t) => {
  mkdirSync(restoreHiveFile(t, "compute.jsonl")); // A folder, which can't be read as a file.
  const folder = commands(t, {
    claude: `touch "$(dirname "$0")/started"; printf '%s' '${answered("s1", { report: "None is slow.", card: null })}'`,
  });
  const { checkout } = clonedRepo(t);
  const before = stateOf(checkout);
  const from = Date.now();
  const { status, stdout, stderr } = hive(checkout, "do", "test-analysis");
  assert.equal(status, 1, stderr);
  assert.match(stderr, /^The runs of the tests in ~\/\.hive\/compute\.jsonl couldn't be read: EISDIR\b.*\n$/);
  assert.doesNotMatch(stdout, /report/);
  assert.ok(!existsSync(path.join(folder, "started")), "no agent starts");
  assert.deepEqual(stateOf(checkout), before);
  assert.deepEqual(await cutShortIn(checkout, from), { name: "test-analysis", how: "failed", timed: true, runs: 0, why: stderr.trim() });
});

test("when gh can't list the merged pull requests of a routine with x-pulls, hive do says why and fails, starts no agent, and leaves only that the routine failed, and why", async (t) => {
  const folder = commands(t, {
    gh: 'echo "To get started with GitHub CLI, please run:  gh auth login" >&2; exit 4',
    claude: `touch "$(dirname "$0")/started"; printf '%s' '${answered("s1", { report: "None recurs.", card: null })}'`,
  });
  const { checkout } = clonedRepo(t);
  const before = stateOf(checkout);
  const from = Date.now();
  const { status, stdout, stderr } = hive(checkout, "do", "lessons");
  assert.deepEqual([status, stderr], [1, "The merged pull requests couldn't be read: To get started with GitHub CLI, please run:  gh auth login\n"]);
  assert.doesNotMatch(stdout, /report/);
  assert.ok(!existsSync(path.join(folder, "started")), "no agent starts");
  assert.deepEqual(stateOf(checkout), before);
  assert.deepEqual(await cutShortIn(checkout, from), { name: "lessons", how: "failed", timed: true, runs: 0, why: stderr.trim() });
});

const FIX = { title: "Fix the timer's test", text: "It failed in 1 of 2 runs." };
const LABEL = { id: "label", name: "research", parent: { name: "Flow" }, team: null };
const NO_LABEL = "It has no label, since there is no label Flow/research there, and hive makes none.\n";

/** The line of an issue that hive made of what flaky-tests found in the repo of these tests. */
const FROM = "Made by hive's routine flaky-tests, in the repo repo.";
/** Linear with an open issue that an earlier run of the routine made. */
const OPEN = { "issues(": { data: { issues: { nodes: [{ ...linearIssue({ number: 7, title: "Fix the flaky tests", text: `One is flaky.\n\n${FROM}` }), createdAt: "2026-01-01T10:00:00.000Z" }] } } } };

const LINK = "https://linear.app/acme/issue/LAB-12";
const MADE = `\nhive made the card an issue: LAB-12 ${FIX.title}, ${LINK}\n`;
/** The issue of FIX as Linear gives it, in the backlog. */
const issueWith = (...labels: { name: string; group: string }[]) => linearIssue({ number: 12, title: FIX.title, state: "backlog", labels });
/** What Linear says when it has no label for the issue. */
const UNLABELLED = { "issueLabels(": { data: { issueLabels: { nodes: [] } } }, "issue(": { data: { issue: issueWith() } } };

const ON_GITHUB = ghLink(12);
/** What gh prints for the open issues of a repo with none of the routine's, as an account that has `permission` there. */
const ghOpen = (permission: string) => ({ data: { repository: { nameWithOwner: "acme/api", viewerPermission: permission, issues: all([]) } } });

type Place = "LAB" | "github";
/** What stands in for each place that hive.yaml can name answers a query that has the key in it: it has the label, and no open issue of the routine. */
const ANSWERS: Record<Place, Record<string, object>> = {
  LAB: {
    "issues(": { data: { issues: { nodes: [] } } },
    "commentCreate(": { data: { commentCreate: { success: true } } },
    "teams(": { data: { teams: { nodes: [{ id: "home", key: "LAB", name: "Lab" }] } } },
    "issueLabels(": { data: { issueLabels: { nodes: [LABEL] } } },
    "issueCreate(": { data: { issueCreate: { issue: issueWith() } } },
    "issue(": { data: { issue: issueWith({ name: "research", group: "Flow" }) } },
    // The team's statuses to do, as Linear may give them, out of order. Its others are only In Progress.
    '"type":"unstarted"': { data: { team: { states: { nodes: STATES.unstarted } } } },
    "team(": { data: { team: { states: { nodes: [{ id: "progress", name: "In Progress", position: 1 }] } } } },
    "issueUpdate(": { data: { issueUpdate: { success: true } } },
  },
  github: {
    "issues(": ghOpen("TRIAGE"),
    "label(": { data: { repository: { id: "home", nameWithOwner: "acme/api", viewerPermission: "TRIAGE", label: { id: "label", name: "Flow/research" } } } },
    "createIssue(": { data: { createIssue: { issue: { id: "id-12", number: 12, title: FIX.title, url: ON_GITHUB, state: "OPEN" } } } },
    "issueOrPullRequest(": JSON.parse(ghIssue({ number: 12, title: FIX.title })),
  },
};

/**
 * A repo in the space acme, whose own hive.yaml has `place` for its issues, with
 * an agent for flaky-tests that gives `card`. What stands in for Linear in hive's own
 * process, where the test can't, and for GitHub as gh, answers as ANSWERS says,
 * unless `has` says otherwise. The agent of the card, whose worktree is to be
 * `folder`, is at work until `finish`, and then asks. After `hold`, the agent of
 * flaky-tests does nothing until the function that it gives back is called.
 */
function withPlace(t: TestContext, has: Record<string, object> = {}, key: string | undefined = KEY, card: typeof FIX | null = FIX, place: Place = "LAB") {
  // With no key in the environment, hive asks the keychain, which isn't to be the real one.
  const bin = commands(t, {
    just: "exit 0",
    security: "exit 1",
    gh: `exec "${process.execPath}" "$(dirname "$0")/gh.cjs" "$@"`,
    claude: `here=$(dirname "$0")
if [ ! -e "$here/reported" ]; then
while [ -e "$here/hold" ]; do sleep 0.05; done
touch "$here/reported"; ${testing(2)}; cat << 'EOF'
${answered("s1", { report: "One is flaky.", card })}
EOF
exit; fi
while [ -d "$here" ] && [ ! -e "$here/go" ]; do sleep 0.05; done
cat << 'EOF'
${answered("main", { status: "needs-human", handoff: "Which are to be done?" })}
EOF`,
  });
  const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
  commitToOrigin("hive.yaml", `issues: ${place}\n`);
  inSpace(t, checkout);
  const [linear, log] = ["linear.mjs", "asked.jsonl"].map((name) => path.join(path.dirname(checkout), name)) as [string, string];
  const answers = { ...ANSWERS[place], ...has };
  // As gh does, it prints an error apart, and fails.
  writeFileSync(path.join(bin, "gh.cjs"), `const { appendFileSync } = require("node:fs");
const given = process.argv.filter((_, i, all) => all[i - 1] === "-f").map((arg) => [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]);
const { query, ...variables } = Object.fromEntries(given);
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ query, variables }) + "\\n");
const answer = Object.entries(${JSON.stringify(answers)}).find(([part]) => query.includes(part))[1];
if (answer.errors === undefined) process.stdout.write(JSON.stringify(answer));
else {
  process.stderr.write(answer.errors[0].message);
  process.exitCode = 1;
}
`);
  writeFileSync(linear,`import { appendFileSync } from "node:fs";
const answers = Object.entries(${JSON.stringify(answers)});
globalThis.fetch = async (_, { body }) => {
  appendFileSync(${JSON.stringify(log)}, body + "\\n");
  return new Response(JSON.stringify(answers.find(([query]) => body.includes(query))[1]));
};
if (process.env.NO_RESUME && process.argv[2] === "resume") {
  console.error("It can't go on.");
  process.exit(1);
}
`);
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(linear)}`);
  setEnv(t, "LINEAR_API_KEY", key);
  return {
    checkout,
    folder: path.join(`${checkout}-worktrees`, cardName(`${place === "LAB" ? "LAB-12" : "#12"} ${FIX.title}`)),
    hold: () => {
      writeFileSync(path.join(bin, "hold"), "");
      return () => rmSync(path.join(bin, "hold"));
    },
    finish: () => writeFileSync(path.join(bin, "go"), ""),
    asked: () => readLines<{ query: string; variables: Record<string, unknown> }>(log),
  };
}

/** Does flaky-tests as withPlace has it, not in a chat, and gives back what it said and asked the tracker. For a card that is put in an issue without a start, or none. */
function makesIssue(t: TestContext, has: Record<string, object> = {}, key: string | undefined = KEY, card: typeof FIX | null = FIX, place: Place = "LAB") {
  const { checkout, asked } = withPlace(t, has, key, card, place);
  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  return { status, stderr, ...afterReport(stdout), asked, became: endedIn(checkout).card };
}

/** How the record has the issue of FIX in each place. */
const ISSUES: Record<Place, object> = { LAB: { name: "LAB-12", title: FIX.title, link: LINK }, github: { name: "#12", title: FIX.title, link: ON_GITHUB } };

/** Has a chat do flaky-tests, whose agent is to be at work until the chat has been told that the routine runs on. Gives back what the chat was told: the process that does the routine, the file with what that prints, and the command that stops it. */
async function doneApart(checkout: string) {
  const { chat, printed } = await fromChat(checkout, "do", "flaky-tests");
  const told = /^Running judge, with judge\.[^]*\nThe routine runs on by itself [^]* kept in (.*)\n[^\n]*:\n  (kill (\d+))\nended with 0\n$/.exec(printed);
  assert.ok(told !== null, printed);
  const [, file, stop, pid] = told as unknown as [string, string, string, string];
  remember(Number(pid));
  assert.equal(file, path.join(checkout, ".git", `hive-output-flaky-tests-${pid}.txt`));
  return { chat, file, stop, pid: Number(pid) };
}

/** What hive do printed after its report, and the folder of that as a card names it, once it is sure that the report is kept. */
function afterReport(stdout: string): { after: string; kept: string } {
  const file = /^The report is kept in (.*)$/m.exec(stdout)?.[1];
  assert.ok(file !== undefined && readFileSync(file, "utf8").endsWith("\n\nOne is flaky.\n"), `the report is kept: ${stdout}`);
  return { after: stdout.split("\nThe output of each run is beside it.\n")[1]!, kept: `\`hive-reports/${path.basename(path.dirname(file))}\`` };
}

/** `state` is the status that the issue is made in: in Linear, the team's first to do, and on GitHub none. */
const IN_LINEAR = { made: MADE, makes: "issueCreate(", state: "todo" as string | undefined, moved: "LAB-12 is now In Progress.\n", moves: [{ issue: "id-12", state: "progress" }] };
const IN_GITHUB = { made: `\nhive made the card an issue: #12 ${FIX.title}, ${ON_GITHUB}\n`, makes: "createIssue(", state: undefined, moved: "", moves: [] };
/** Each row is the place in hive.yaml, the answers of its own that it gives, what hive says of the label, and how it goes there. */
const STARTED: [what: string, place: Place, has: Record<string, object>, says: string, how: typeof IN_LINEAR | typeof IN_GITHUB][] = [
  ["a team in hive.yaml that has the label", "LAB", {}, "", IN_LINEAR],
  ["a team in hive.yaml that has no such label", "LAB", UNLABELLED, NO_LABEL, IN_LINEAR],
  ["github in hive.yaml, whose issues hive reads no labels of", "github", {}, "", IN_GITHUB],
];

for (const [what, place, has, says, { made: printedOf, makes, state, moved, moves }] of STARTED) {
  test(`with ${what}, hive do makes the card an issue there and starts it at research, also when the chat that it was run in is killed before the routine's agent is done`, async (t) => {
    const { checkout, folder, hold, finish, asked } = withPlace(t, has, KEY, FIX, place);
    const letGo = hold();
    const { chat, file, pid } = await doneApart(checkout);
    const own = path.join(`${checkout}-worktrees`, `flaky-tests-${pid}`);
    assert.ok(existsSync(own), "the routine is still going");
    process.kill(-chat.pid!, "SIGKILL");
    await once(chat, "exit");
    letGo();
    await until("the routine has ended", () => !isGoing(pid), 60);

    const said = readFileSync(file, "utf8");
    assert.ok(existsSync(folder), `no card is started: ${said}`);
    remember(runnerOf(folder) ?? assert.fail(`no hive runs the card: ${said}`));
    assert.ok(!existsSync(own), "the routine's checkout is gone");
    assert.ok(said.startsWith("Running judge, with judge."), said);
    const { after, kept } = afterReport(said);
    const starts = `${printedOf}${says}The card runs in ${folder}, on the branch card/${path.basename(folder)}, through hive's factory default.\n${moved}Running research, with foreman.`;
    assert.ok(after.startsWith(starts), after);
    assert.ok(after.includes(` is kept in ${outputOf(folder)}\n`), after);
    const made = asked().find(({ query }) => query.includes(makes))!;
    const text = String(made.variables.text);
    assert.ok(text.startsWith(`${FIX.text}\n\n`) && text.includes(kept), text);
    assert.ok(text.endsWith(`\n\n${FROM}`), text);
    assert.equal(made.variables.state, state);
    assert.deepEqual(asked().filter(({ query }) => query.includes("issueUpdate(")).map(({ variables }) => variables), moves);
    const { start, factory, handoffs } = readRun(folder)!;
    assert.deepEqual([start, factory, handoffs], ["research", DEFAULT, []]);
    assert.deepEqual(endedIn(checkout).card, { what: "made", issue: ISSUES[place] });

    finish();
    await until("the run has stopped", () => !isLocked(folder));
    assert.deepEqual(readRun(folder)!.handoffs.map(({ step, text }) => [step, text]), [["research", "Which are to be done?"]]);
  });
}

const runIt = (link: string) => `\n  node ${CLI} run ${link}\n`;
const RUN_IT = runIt(LINK);

/** Each row is why the card of an issue that was made doesn't get going: what the tracker says, what else is in the way, what hive says of it, how it says to start the card, and whether its run is there by then. It is in Linear, unless `place` says otherwise. */
const NOT_STARTED: [what: string, has: Record<string, object>, spoil: (t: TestContext, checkout: string, name: string) => void, why: RegExp, how: (folder: string) => string, left: boolean, place?: "github"][] = [
  ["Linear can't give the issue", { "issue(": { errors: [{ message: "It is down." }] } }, () => {}, /It is down\./, () => `To start it:${RUN_IT}`, false],
  ["the repo is in no space", {}, () => rmSync(path.join(process.env.HOME!, ".hive/spaces/acme"), { recursive: true }), /is in no space/, () => `To start it:${RUN_IT}`, false],
  [
    "there is such a branch already, and the issue has no label",
    UNLABELLED,
    (_, checkout, name) => git(checkout, "branch", `card/${name}`),
    /There is a branch card\/lab-12-\S+ already\./,
    () => `To start it, give the issue the label Flow/research first, since hive run goes by the issue's own labels:${RUN_IT}`,
    false,
  ],
  ["the hive that is to run it fails", {}, (t) => setEnv(t, "NO_RESUME", "yes"), /^It can't go on\.\n/, (folder) => `${LINK}\nOnce that is put right, go on with it:\n  cd "${folder}"\n  node ${CLI} resume\n`, true],
  [
    "gh can't give the issue",
    { "issueOrPullRequest(": { errors: [{ message: "It is down." }] } },
    () => {},
    /It is down\./,
    () => `To start it, at the factory's first step and not at the one that the label Flow/research leads to, since hive run reads no labels of this issue:${runIt(ON_GITHUB)}`,
    false,
    "github",
  ],
];

for (const [what, has, spoil, why, how, left, place] of NOT_STARTED) {
  test(`when ${what}, hive do says why the card isn't started and how to start it, keeps the report and fails`, (t) => {
    const { checkout, folder } = withPlace(t, has, KEY, FIX, place);
    spoil(t, checkout, path.basename(folder));
    const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
    assert.equal(status, 1);
    assert.ok(afterReport(stdout).after.startsWith(place === "github" ? IN_GITHUB.made : MADE), stdout);
    assert.match(stderr, why);
    const { why: noted, ...became } = endedIn(checkout).card as { why: string };
    assert.deepEqual(became, { what: "made", issue: ISSUES[place ?? "LAB"] });
    assert.match(`${noted}\n`, why);
    assert.ok(stderr.endsWith(how(folder)), stderr);
    assert.doesNotMatch(stderr, /make it yourself/);
    assert.equal(existsSync(folder), left);
    if (left) assert.deepEqual([readRun(folder)!.start, readRun(folder)!.handoffs, isLocked(folder)], ["research", [], false]);
    assert.deepEqual(readdirSync(path.join(checkout, ".git")).filter((name) => name.startsWith("hive-output")), []);
  });
}

/** Each row is how far another start of the routine's card has got, such as by a watch, and what does that. */
const OVERTAKEN: [what: string, other: (checkout: string, name: string) => void][] = [
  ["is still going", (checkout, name) => void lockStart(checkout, name)],
  ["has made its worktree", (checkout, name) => void makeWorktree(checkout, name)],
];

for (const [what, other] of OVERTAKEN) {
  test(`when another start of the routine's card ${what}, hive do says so in one line, starts no second one and doesn't fail`, (t) => {
    const { checkout, folder, asked } = withPlace(t);
    other(checkout, path.basename(folder));
    const before = worktreesOf(checkout).worktrees;
    const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
    assert.deepEqual([status, stderr], [0, ""]);
    assert.equal(afterReport(stdout).after, `${MADE}Something else, such as hive watch, has started the card already, so hive do leaves it to that.\n`);
    assert.deepEqual(endedIn(checkout).card, { what: "made", issue: ISSUES.LAB });
    assert.deepEqual(worktreesOf(checkout).worktrees, before);
    assert.ok(!asked().some(({ query }) => query.includes("issueUpdate(")), "it doesn't move the issue");
  });
}

/** What hive asked the tracker to make, such as `issueCreate`. */
const madeOf = (asked: { query: string }[]) => asked.flatMap(({ query }) => /\w+Create|createIssue|addComment/.exec(query)?.[0] ?? []);

test("when the routine's issue is still open, hive do adds the card to it as a comment, prints its link, and makes no issue", (t) => {
  const { status, stderr, after, kept, asked, became } = makesIssue(t, OPEN);
  assert.deepEqual([status, stderr], [0, ""]);
  assert.deepEqual(became, { what: "added", issue: { name: "LAB-7", title: "Fix the flaky tests", link: "https://linear.app/acme/issue/LAB-7" } });
  assert.equal(after, "\nhive added what it found to the routine's open issue, as a comment: LAB-7 Fix the flaky tests, https://linear.app/acme/issue/LAB-7\n");
  assert.deepEqual(madeOf(asked()), ["commentCreate"]);
  const { issue, text } = asked().at(-1)!.variables;
  assert.equal(issue, "id-7");
  assert.ok(String(text).startsWith(`${FIX.text}\n\n`) && String(text).includes(kept), String(text));
});

const DOWN = { errors: [{ message: "It is down." }] };
/** Each row is why the card can't be put in an issue: what the tracker says, the key for Linear, what hive says, and what it had asked the tracker to make. It is for Linear, unless `place` says otherwise. */
const NOT_PUT: [what: string, has: Record<string, object>, key: string | undefined, why: RegExp, made: string[], place?: "github"][] = [
  ["there is no key", {}, "", /LINEAR_API_KEY isn't set/, []],
  ["Linear can't be asked for the open issue", { "issues(": DOWN }, KEY, /It is down\./, []],
  ["Linear gives an error for the comment", { ...OPEN, "commentCreate(": DOWN }, KEY, /LAB-7 Fix the flaky tests, https:\/\/linear\.app\/acme\/issue\/LAB-7: It is down\./, ["commentCreate"]],
  ["Linear doesn't add the comment", { ...OPEN, "commentCreate(": { data: { commentCreate: { success: false } } } }, KEY, /LAB-7 Fix the flaky tests, https:\/\/linear\.app\/acme\/issue\/LAB-7: it gave no reason/, ["commentCreate"]],
  ["Linear has no such team", { "teams(": { data: { teams: { nodes: [] } } } }, KEY, /no team with the key LAB/, []],
  ["Linear doesn't make the issue", { "issueCreate(": DOWN }, KEY, /It is down\./, ["issueCreate"]],
  ["the account that gh is signed in as may only read the repo", { "issues(": ghOpen("READ") }, KEY, /can't manage the issues of acme\/api/, [], "github"],
];

for (const [what, has, key, why, made, place] of NOT_PUT) {
  test(`when ${what}, hive do says why the card is in no issue, prints it, keeps the report and fails`, (t) => {
    const { status, stderr, after, kept, asked, became } = makesIssue(t, has, key, FIX, place);
    assert.equal(status, 1);
    assert.equal(became?.what, "failed");
    assert.match((became as { why: string }).why, why);
    assert.match(stderr, /^hive couldn't put the card in an issue, so do that yourself, as a comment if this routine has an open one\. /);
    assert.match(stderr, why);
    assert.ok(after.startsWith(`\nThe card to make, with the label Flow/research:\n\n${FIX.title}\n\n${FIX.text}\n\n`) && after.includes(kept), after);
    assert.deepEqual(madeOf(asked()), made);
  });
}

test("when the agent finds nothing to do, hive do says in one line that there is no card to make, and asks Linear nothing", (t) => {
  const { status, stderr, after, asked, became } = makesIssue(t, OPEN, KEY, null);
  assert.deepEqual([status, stderr, became], [0, "", { what: "none" }]);
  assert.equal(after, "\nThere is no card to make.\n");
  assert.deepEqual(asked(), []);
});

test("when the agent gives no answer, hive do says why and fails, and the counts and the output of the runs are kept", (t) => {
  const failure = JSON.stringify({ type: "result", session_id: "s1", is_error: true, result: "Not logged in" });
  const fails = 'printf "failed two\\n  test/two.test.ts:3\\n  no\\n" >> "$HIVE_TESTS_REPORT"; exit 1';
  commands(t, { just: numbered(`echo "test $n"; [ "$n" != 2 ] || { ${fails}; }`), claude: `${testing(3)}; printf '%s' '${failure}'; exit 1` });
  const { checkout } = clonedRepo(t);
  const before = stateOf(checkout);
  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  const why = "The agent gave no report: the session ended with no answer: Not logged in\n";
  assert.deepEqual([status, stderr], [1, why]);
  assert.deepEqual(endedIn(checkout), { name: "flaky-tests", passed: 2, failed: 1, problem: why.trim(), card: null });
  const file = /^The report is kept in (.*)$/m.exec(stdout)![1]!;
  const report = readFileSync(file, "utf8");
  assert.doesNotMatch(stdout, /card/, "no one knows whether there is one to make");
  assert.match(report, /: 2 passed, 1 failed\.\n/);
  assert.ok(report.endsWith(`: run-3.txt\n\n${why}`), report);
  const part = "\nThe tests that failed:\n  two\n    test/two.test.ts:3\n    no\n";
  for (let n = 1; n <= 3; n++) assert.equal(readFileSync(path.join(path.dirname(file), `run-${n}.txt`), "utf8"), `test ${n}\n${n === 2 ? part : ""}`);
  assert.deepEqual(stateOf(checkout), before);
});

const TESTS = "the second run is on";
const AGENT = "the agent has run no tests yet";
const AT_ONCE = "one of the runs that were started at once is on";
const QUEUED = "one of the runs that were started at once is on, through a dispatcher,";

/** Each row is a way to stop hive do, when, and how the panel says that the routine ended. With null, a chat does the routine, and the command that it is told stops it. */
const STOPS: [how: string, when: string, stop: ((pid: number) => void) | null, listed: "stopped" | "killed"][] = [
  ["Ctrl-C", TESTS, (pid) => process.kill(-pid, "SIGINT"), "stopped"], // It reaches all that runs in the terminal.
  ["SIGTERM", TESTS, (pid) => process.kill(pid, "SIGTERM"), "killed"],
  ["SIGHUP", TESTS, (pid) => process.kill(pid, "SIGHUP"), "killed"],
  ["Ctrl-C", AGENT, (pid) => process.kill(-pid, "SIGINT"), "stopped"],
  ["Ctrl-C", AT_ONCE, (pid) => process.kill(-pid, "SIGINT"), "stopped"],
  ["Ctrl-C", QUEUED, (pid) => process.kill(-pid, "SIGINT"), "stopped"],
  ["the panel's script for Stop", QUEUED, (pid) => void spawnSync(process.execPath, [STOP, String(pid)]), "stopped"],
  ["the command that a chat is told", QUEUED, null, "killed"],
];

/** What the agent does in TESTING in each case. */
const DOES: Record<string, string> = { [TESTS]: "busy", [AGENT]: "idle", [AT_ONCE]: "once", [QUEUED]: "once" };

/** What the log says of the runs then, whatever order it came in. */
const LOGGED: Record<string, string[]> = { [TESTS]: ["passed", "started", "started"], [AGENT]: [], [AT_ONCE]: ["passed", "started", "started"], [QUEUED]: ["passed", "started", "started", "started"] };

/** The runs of the tests that go on in the routine's checkout or wait, by the lock that each has in git's own folder. */
const lockedIn = (checkout: string) => readdirSync(path.join(checkout, ".git/worktrees"), { recursive: true }).filter((file) => /hive-tests-\d+\.lock$/.test(String(file))).length;

/** A claude that runs the tests again and again, each in a process group of its own, as Claude Code does with any command, and leaves them when it is stopped. With `idle`, it runs none, and with `once`, three at once, and notes their processes. */
const TESTING = `const { spawn } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const [, , here, what] = process.argv;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {
  writeFileSync(here + "/agent-stopped", signal);
  process.exit(1);
});
const test = () => spawn("hive", ["test"], { stdio: "ignore", detached: true }).on("exit", test);
if (what === "idle") {
  setInterval(() => {}, 1000);
  writeFileSync(here + "/began", "");
} else if (what === "once") {
  setInterval(() => {}, 1000);
  const start = () => spawn("hive", ["test"], { stdio: "ignore", detached: true }).pid;
  writeFileSync(here + "/pids", [start(), start(), start()].join(" "));
} else test();
`;

for (const [how, when, stop, listed] of STOPS) {
  test(`${how} while ${when} stops hive do, its agent and its tests, and only the log, the count of what ended and that it was ${listed} are left`, async (t) => {
    const folder = commands(t, {
      just: numbered(`[ "$n" = 1 ] && exit 0; trap 'sleep 0.5; touch "$here/stopped"; exit 1' INT TERM HUP; touch "$here/began"; while :; do sleep 0.05; done`),
      claude: `here=$(dirname "$0"); exec "${process.execPath}" "$here/testing.cjs" "$here" ${DOES[when]}`,
    });
    writeFileSync(path.join(folder, "testing.cjs"), TESTING);
    const dispatching = when === QUEUED ? await startDispatcher(t, `exec "${folder}/just"`) : null;
    const { checkout, commitToOrigin } = clonedRepo(t);
    if (dispatching !== null) commitToOrigin("justfile");
    const [ran, atOnce] = [when !== AGENT, DOES[when] === "once"];
    const before = stateOf(checkout);
    const counted = uses().length;
    const began = Date.now();
    const apart = stop === null ? await doneApart(checkout) : null;
    const running = apart === null ? spawn(process.execPath, [CLI, "do", "flaky-tests"], { cwd: checkout, stdio: "ignore", detached: true }) : null;
    await until(when, () => existsSync(path.join(folder, "began")));
    if (atOnce) await until("the third run waits", () => lockedIn(checkout) === 2 && (dispatching === null || rowsIn(dispatching.home).length === 3));
    assert.notDeepEqual(stateOf(checkout), before, "it has a checkout of its own meanwhile");
    const { running: shown, ended } = await routinesOf(checkout);
    assert.deepEqual(ended, [], "it isn't listed as ended while it runs");
    assert.deepEqual(shown.map(({ since: _, ...rest }) => rest), [{ name: "flaky-tests", pid: running?.pid ?? apart!.pid, ended: ran ? 1 : 0, waiting: atOnce ? 1 : 0 }], "the panel has it");
    assert.ok(shown[0]!.since >= began && shown[0]!.since <= Date.now(), "since when it runs");
    remember();
    if (running !== null) {
      stop!(running.pid!);
      const [code] = await once(running, "exit");
      assert.equal(code, 130);
    } else {
      assert.equal(spawnSync("sh", ["-c", apart!.stop]).status, 0);
      await until("the routine has ended", () => !isGoing(apart!.pid), 30); // Its exit code is for its parent alone.
      assert.ok(existsSync(apart!.file), "what it printed is kept");
    }
    assert.ok(existsSync(path.join(folder, "agent-stopped")), "the agent was stopped");
    if (atOnce) for (const pid of readFileSync(path.join(folder, "pids"), "utf8").split(" ")) assert.notEqual(spawnSync("kill", ["-0", pid]).status, 0, "no hive test is left");
    if (dispatching !== null) {
      await until("the worker has stopped the tests", () => existsSync(path.join(folder, "stopped")));
      assert.deepEqual(rowsIn(dispatching.home).map(([, status]) => status), ["passed", "cancelled", "cancelled"]);
    }
    assert.equal(existsSync(path.join(folder, "stopped")), ran, "it waited for the tests to stop, if any ran here");
    assert.equal(existsSync(path.join(folder, "runs")) ? readFileSync(path.join(folder, "runs"), "utf8") : "", ran ? "run\nrun\n" : "", "no other run started");
    assert.deepEqual(stateOf(checkout), before);
    assert.deepEqual(await cutShortIn(checkout, began), { name: "flaky-tests", how: listed, timed: true, runs: ran ? 1 : 0, why: null });
    assert.ok(!existsSync(path.join(checkout, ".git/hive-reports")));
    assert.deepEqual(logOf(checkout).map(({ step, event }) => `${step} ${event}`).sort(), LOGGED[when]!.map((event) => `flaky-tests/tests ${event}`));
    assert.deepEqual(uses().slice(counted).map(({ repo }) => repo), ran ? [path.basename(checkout)] : []);
  });
}

test("a routine whose hive was killed with kill -9 is listed as killed, with when it began and not when it ended", async (t) => {
  const folder = commands(t, { claude: `here=$(dirname "$0"); exec "${process.execPath}" "$here/testing.cjs" "$here" idle` });
  writeFileSync(path.join(folder, "testing.cjs"), TESTING);
  const { checkout } = clonedRepo(t);
  const from = Date.now();
  const running = spawn(process.execPath, [CLI, "do", "flaky-tests"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("the agent is at work", () => existsSync(path.join(folder, "began")));
  remember();
  running.kill("SIGKILL");
  await once(running, "exit");
  assert.deepEqual(await cutShortIn(checkout, from), { name: "flaky-tests", how: "killed", timed: false, runs: null, why: null });
});

test("Ctrl-C while git makes the routine's checkout leaves nothing of it but that it was stopped", async (t) => {
  const { checkout } = clonedRepo(t);
  const [hook, began] = [path.join(checkout, ".git/hooks/post-checkout"), path.join(checkout, ".git/began")];
  mkdirSync(path.dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\ntouch "${began}"\nexec sleep 1000\n`, { mode: 0o755 });
  const before = stateOf(checkout);
  const from = Date.now();
  const running = spawn(process.execPath, [CLI, "do", "flaky-tests"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("git runs the hook", () => existsSync(began));
  remember();
  process.kill(-running.pid!, "SIGINT");
  const [code] = await once(running, "exit");
  assert.equal(code, 130);
  assert.deepEqual(stateOf(checkout), before);
  const { runs: _, ...listed } = await cutShortIn(checkout, from); // How much git made of the checkout says whether the runs can be read.
  assert.deepEqual(listed, { name: "flaky-tests", how: "stopped", timed: true, why: null });
});

test("when the tests can't be run, hive do says why, and leaves only that the routine failed, and why", async (t) => {
  const { checkout } = clonedRepo(t);
  const before = stateOf(checkout);
  const from = Date.now();
  const where = (name: string) => spawnSync("which", [name], { encoding: "utf8" }).stdout.trim();
  const real = Object.fromEntries(["git", "ps"].map((name) => [name, `exec "${where(name)}" "$@"`]));
  setEnv(t, "PATH", commands(t, { ...real, node: `exec "${process.execPath}" "$@"`, claude: `hive test; printf '%s' '${answered("s1", { report: "No tests.", card: null })}'` }));
  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  assert.deepEqual([status, stderr], [1, "The tests couldn't be run: just isn't installed, or isn't on your PATH\n"]);
  assert.doesNotMatch(stdout, /report/);
  assert.deepEqual(stateOf(checkout), before);
  assert.ok(!readdirSync(path.join(checkout, ".git")).includes("hive-reports"));
  assert.deepEqual(await cutShortIn(checkout, from), { name: "flaky-tests", how: "failed", timed: true, runs: 0, why: stderr.trim() });
});

test("when claude isn't installed, hive do in a chat says so and fails, as outside one, and doesn't say that the routine runs on", (t) => {
  const { checkout } = clonedRepo(t);
  const where = (name: string) => spawnSync("which", [name], { encoding: "utf8" }).stdout.trim();
  setEnv(t, "PATH", commands(t, Object.fromEntries(["git", "ps"].map((name) => [name, `exec "${where(name)}" "$@"`]))));
  /** All that it says, but for the name of the report's folder, which has the time in it. */
  const ended = () => {
    const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
    return [status, (stdout + stderr).replace(/flaky-tests-\d{4}-[^/]*/, "")];
  };
  const outside = ended();
  assert.equal(outside[0], 1);
  assert.match(String(outside[1]), /\nThe report is kept in [^]*claude isn't installed, or isn't on your PATH\n$/);
  setEnv(t, "HIVE_CHAT", "1");
  assert.deepEqual(ended(), outside);
  assert.deepEqual(readdirSync(path.join(checkout, ".git")).filter((name) => name.startsWith("hive-output")), []);
});

/** Each row is what hive do is given that is no routine, how it ends, and what it says before the list. */
const LISTED: [args: string[], status: number, says: string][] = [
  [[], 0, ""],
  [["nope"], 1, "There is no routine nope.\n"],
  [["../../factories/default"], 1, "There is no routine ../../factories/default.\n"],
];

for (const [args, expected, says] of LISTED) {
  test(`hive do ${args.join(" ") || "with no name"} lists the routines`, () => {
    const { status, stdout, stderr } = hive(import.meta.dirname, "do", ...args);
    const [said, other] = expected === 0 ? [stdout, stderr] : [stderr, stdout];
    assert.deepEqual([status, other], [expected, ""]);
    assert.ok(said.startsWith(`${says}The routines, each run with node ${CLI} do <routine>:\n`), said);
    for (const name of ["flaky-tests", "lessons", "security", "test-analysis"]) assert.match(said, new RegExp(`^  ${name} +\\S`, "m"));
  });
}
