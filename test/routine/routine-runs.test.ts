// Starts hive: do, dispatcher, worker
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { plain } from "../../src/plain.ts";
import { runRoutine } from "../../src/routine/routine.ts";
import { LIMIT, otherComputer, portOf, rowsIn, startDispatcher, startWorker, tokenOf } from "../dispatching.ts";
import { fetchShipped, shippedRoutine } from "../factory/shipped-shared.ts";
import { SAYS_VERSION, answered, clonedRepo, commands, modeOf, until } from "../fake-claude.ts";
import { endedIn, hive, logOf, numbered, stateOf, testing, uses } from "./routine-shared.ts";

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
  fetchShipped(home); // The dispatcher's home is one of its own.
  const computer = otherComputer(t, tokenOf(home));
  writeFileSync(path.join(home, "other"), computer.home);
  computer.put("just", `${SAYS_VERSION}${both(home)}; echo "from mini $$"; printf "passed\\npassed\\npassed\\n" >> "$HIVE_TESTS_REPORT"`);
  startWorker(computer, portOf(home), "mini");
  await until("mini takes runs", () => dispatcherSaid().includes("mini: takes runs.\n"));
  const folder = commands(t, { claude: `${atOnce(4)}; printf '%s' '${answered("s1", { report: "None is flaky.", card: null })}'` });
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("justfile");
  const report = (await runRoutine(shippedRoutine("flaky-tests"), checkout))!;

  assert.ok(report.text.startsWith("4 runs on "), report.text);
  const kept = path.dirname(report.file);
  const lines = report.text.split("\n").filter((line) => line.startsWith("- Run "));
  const machines = lines.map((line, i) => new RegExp(`^- Run ${i + 1} passed, in \\d+ seconds?, on (mini|this Mac): run-${i + 1}\\.txt$`).exec(line)?.[1]);
  assert.ok(machines.includes("mini") && machines.includes("this Mac"), report.text);
  const given = path.join(folder, "given");
  assert.equal(readFileSync(path.join(given, "runs.txt"), "utf8").replace(/, with \d+\.\d\d processor seconds$/gm, ""), lines.map((line) => `${line.slice("- ".length)}\n`).join(""));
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
  const report = (await runRoutine(shippedRoutine("flaky-tests"), clonedRepo(t).checkout))!;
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
  const report = (await runRoutine(shippedRoutine("flaky-tests"), checkout))!;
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
    const report = await runRoutine(shippedRoutine("flaky-tests"), checkout);
    assert.match(report!.text, says);
    assert.equal(report!.runs, runs);
    assert.doesNotMatch(report!.text, /flaky/i);
    assert.deepEqual(endedIn(checkout), { name: "flaky-tests", passed, failed: runs - passed, problem: null, card: { what: "none" } });
  });
}
