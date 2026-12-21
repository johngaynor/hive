// Starts hive: test, dispatcher, worker
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { readLines } from "../../src/card/log.ts";
import type { Use } from "../../src/tests/compute.ts";
import { markReader } from "../../src/tests/marks.ts";
import { keepRun } from "../../src/tests/runs.ts";
import { runRoutine } from "../../src/routine/routine.ts";
import { git } from "../../src/git/git.ts";
import { LIMIT, startDispatcher } from "../dispatching.ts";
import { answered, clonedRepo, commands, setEnv } from "../fake-claude.ts";

const CLI = path.join(import.meta.dirname, "../../src/cli.ts");
const FLAKY = path.join(import.meta.dirname, "../../routines/flaky-tests");

/** The runs of the tests that hive compute has counted. */
const uses = () => readLines<Use>(path.join(process.env.HOME!, ".hive/compute.jsonl"));

/** A just that keeps two processors busy for 4 seconds, then stops them for 2 and ends them. So every process lives until the end, and all of their time is seen. */
const BUSY = "while :; do :; done & a=$!; while :; do :; done & b=$!; sleep 4; kill -STOP $a $b; sleep 2; kill -KILL $a $b; wait; exit 0";

/** Each row is where the tests run, and what has them run there. */
const WHERE: [where: string, start: (t: TestContext) => Promise<unknown>][] = [
  ["with no dispatcher", async () => {}],
  ["through the dispatcher", (t) => startDispatcher(t, BUSY)],
];

/** What the answer of a routine's agent that finds nothing says. */
const NOTHING = answered("s1", { report: "None is flaky.", card: null });

/** The files in the git folder of the checkout that the shell is in, as a command for the stand-in claude. */
const GIT_FILES = 'ls "$(git rev-parse --git-dir)" > "$here/git-files"';

for (const [where, start] of WHERE) {
  test(`${where}, a routine's run of the tests keeps how much processor time it had taken each second, beside its output and in the report's folder, and its agent is told of it`, { timeout: LIMIT }, async (t) => {
    setEnv(t, "HIVE_LOAD_EVERY", "1");
    await start(t);
    const folder = commands(t, { just: BUSY, claude: `here=$(dirname "$0"); cat > "$here/message"; hive test >> "$here/said" 2>&1; cp -R .hive-runs "$here/given"; printf '%s' '${NOTHING}'` });
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("justfile");
    const report = (await runRoutine(FLAKY, checkout))!;
    assert.ok(report.text.startsWith("1 run on "), report.text);

    const kept = readFileSync(path.join(path.dirname(report.file), "run-1-load.txt"), "utf8");
    assert.equal(readFileSync(path.join(folder, "given/run-1-load.txt"), "utf8"), kept, "the agent's copy is the report's");
    const [first, ...lines] = kept.trimEnd().split("\n");
    assert.equal(first, `processors ${spawnSync("getconf", ["_NPROCESSORS_ONLN"], { encoding: "utf8" }).stdout.trim()}`);
    const samples = lines.map((line) => {
      assert.match(line, /^\d+ \d+\.\d\d$/);
      const [second, spent] = line.split(" ").map(Number) as [number, number];
      return { second, spent };
    });
    assert.ok(samples.length >= 3, kept);
    for (let i = 1; i < samples.length; i++) {
      assert.ok(samples[i]!.second > samples[i - 1]!.second, `the seconds rise: ${kept}`);
      assert.ok(samples[i]!.spent >= samples[i - 1]!.spent, `the samples never drop: ${kept}`);
    }
    const last = samples.at(-1)!.spent;
    assert.ok(samples.slice(0, -1).some(({ spent }) => spent > 0 && spent < last), `it was sampled while the tests ran: ${kept}`);
    const { cpu } = uses().at(-1)!;
    assert.ok(last <= cpu && last >= 0.9 * cpu, `the last sample, ${last}, is within 10% of the run's cpu, ${cpu}`);
    assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("run-1-load.txt"), "the agent is told of the file");
  });

  test(`${where}, a run that isn't a routine's keeps no load and prints no mark of it`, { timeout: LIMIT }, async (t) => {
    setEnv(t, "HIVE_LOAD_EVERY", "1");
    await start(t);
    commands(t, { just: BUSY });
    const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
    commitToOrigin("justfile");
    git(checkout, "pull", "--quiet");
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "test"], { cwd: checkout, encoding: "utf8" });
    assert.equal(status, 0, stderr);
    assert.ok(!stdout.includes("\x1e") && !stdout.includes("processors"), stdout);
    assert.deepEqual(readdirSync(path.join(checkout, ".git")).filter((name) => name.startsWith("hive-routine-load-")), []);
  });
}

test("a routine's run of the tests that its agent stops keeps no load, as it keeps no output, and leaves no file of it in git's folder", { timeout: LIMIT }, async (t) => {
  setEnv(t, "HIVE_LOAD_EVERY", "1");
  const folder = commands(t, {
    just: 'touch "$(dirname "$0")/began"; while :; do sleep 0.05; done',
    claude: `here=$(dirname "$0"); hive test > /dev/null 2>&1 & tests=$!
until [ -e "$here/began" ]; do sleep 0.05; done; sleep 2; kill -TERM $tests; wait $tests
${GIT_FILES}; mkdir -p .hive-runs; ls .hive-runs > "$here/given"; printf '%s' '${NOTHING}'`,
  });
  const report = (await runRoutine(FLAKY, clonedRepo(t).checkout))!;
  assert.equal(report.runs, 0, report.text);
  assert.deepEqual(readdirSync(path.dirname(report.file)), ["report.md"]);
  assert.equal(readFileSync(path.join(folder, "given"), "utf8"), "");
  assert.doesNotMatch(readFileSync(path.join(folder, "git-files"), "utf8"), /hive-routine-load-/);
});

/** Each row is what a run hands keepRun of its load, with its cpu, and what is kept of that. */
const LOADS: [what: string, load: string | undefined, cpu: number | undefined, kept: string | undefined][] = [
  ["an old worker's run, which hands none", undefined, 3, undefined],
  ["a run whose samples pass its cpu, which go down to that", "processors 4\n1 2.00\n2 9.50\n", 8, "processors 4\n1 2.00\n2 8.00\n"],
  ["a run whose cpu isn't known", "processors 4\n1 2.00\n", undefined, "processors 4\n1 2.00\n"],
];

for (const [what, load, cpu, kept] of LOADS) {
  test(`keepRun keeps the output of ${what}, and ${kept === undefined ? "no load" : "its load beside it"}`, async (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(folder, { recursive: true }));
    const { run } = await keepRun(checkout, folder, async (out, give) => {
      writeSync(out, "printed\n");
      if (load !== undefined) give(load);
      return { code: 0, stopped: false, seconds: 1, cpu };
    });
    assert.equal(run?.n, 1);
    for (const where of [folder, path.join(checkout, ".hive-runs")]) {
      assert.equal(readFileSync(path.join(where, "run-1.txt"), "utf8"), "printed\n");
      const file = path.join(where, "run-1-load.txt");
      assert.equal(kept === undefined ? readdirSync(where).includes("run-1-load.txt") : readFileSync(file, "utf8"), kept ?? false, where);
    }
  });
}

test("markReader takes the load out of what the tests printed, also when it comes a byte at a time, and hands it on whole", () => {
  const loads: string[] = [];
  const { read, rest } = markReader({ count: () => {}, load: (text) => loads.push(text) });
  const load = "processors 10\n1 0.50\n2 1.25\n";
  let text = "";
  for (const byte of Buffer.from(`before\n\x1eload\n${load}\x1eafter\n`)) text += read(Buffer.from([byte]));
  assert.equal(text + rest(), "before\nafter\n");
  assert.deepEqual(loads, [load]);
});
