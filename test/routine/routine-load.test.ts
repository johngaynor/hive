// Starts hive: test, dispatcher, worker
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { readLines } from "../../src/card/log.ts";
import type { Use } from "../../src/runner/compute.ts";
import { markReader } from "../../src/runner/marks.ts";
import type { Marks } from "../../src/runner/marks.ts";
import { keepRun } from "../../src/runner/runs.ts";
import { runRoutine } from "../../src/routine/routine.ts";
import { git } from "../../src/git/git.ts";
import { LIMIT, startDispatcher } from "../dispatching.ts";
import { fetchShipped, shippedRoutine } from "../factory/shipped-shared.ts";
import { answered, clonedRepo, commands, setEnv } from "../fake-claude.ts";

const CLI = path.join(import.meta.dirname, "../../src/cli.ts");

/** The runs of the tests that hive compute has counted. */
const uses = () => readLines<Use>(path.join(process.env.HOME!, ".hive/compute.jsonl"));

/** A just that keeps two processors busy for 4 seconds, then stops them for 2 and ends them. So every process lives until the end, and all of their time is seen. */
const BUSY = "while :; do :; done & a=$!; while :; do :; done & b=$!; sleep 4; kill -STOP $a $b; sleep 2; kill -KILL $a $b; wait; exit 0";

/**
 * A just that reports test files as they start and end, in the report that
 * HIVE_TESTS_REPORT names: a.test.ts for 2 seconds, then one with a mark in its
 * name for 3, then c.test.ts, which never ends. It notes in `noted` the second
 * that it began, and then the second of each line that it reports, a line each.
 */
function filesJust(noted: string): string {
  const say = (line: string) => `printf '${line}\\n' >> "$HIVE_TESTS_REPORT"; date +%s >> '${noted}/lines'`;
  return [`date +%s > '${noted}/began'`, say("started a.test.ts"), "sleep 2", say("ended a.test.ts"), say("started b\\036.test.ts"), "sleep 3", say("ended b\\036.test.ts"), say("started c.test.ts"), "exit 0"].join("; ");
}

/** A folder for filesJust to note in. */
function notedIn(t: TestContext): string {
  const noted = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-noted-")));
  t.after(() => rmSync(noted, { recursive: true }));
  return noted;
}

/** Each row is where the tests run, and what has them run there, with `just` as the tests. */
const WHERE: [where: string, start: (t: TestContext, just: string) => Promise<unknown>][] = [
  ["with no dispatcher", async () => {}],
  ["through the dispatcher", async (t, just) => fetchShipped((await startDispatcher(t, just)).home)], // It has a home of its own.
];

/** What the answer of a routine's agent that finds nothing says. */
const NOTHING = answered("s1", { report: "None is flaky.", card: null });

/** The files in the git folder of the checkout that the shell is in, as a command for the stand-in claude. */
const GIT_FILES = 'ls "$(git rev-parse --git-dir)" > "$here/git-files"';

for (const [where, start] of WHERE) {
  test(`${where}, a routine's run of the tests keeps how much processor time it had taken each second, beside its output and in the report's folder, and its agent is told of it`, { timeout: LIMIT }, async (t) => {
    setEnv(t, "HIVE_LOAD_EVERY", "1");
    await start(t, BUSY);
    const folder = commands(t, { just: BUSY, claude: `here=$(dirname "$0"); cat > "$here/message"; hive test >> "$here/said" 2>&1; cp -R .hive-runs "$here/given"; printf '%s' '${NOTHING}'` });
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("justfile");
    const report = (await runRoutine(shippedRoutine("flaky-tests"), checkout))!;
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
    const listed = readFileSync(path.join(folder, "given/runs.txt"), "utf8");
    assert.ok(listed.endsWith(`: run-1.txt, with ${cpu.toFixed(2)} processor seconds\n`), `the list has the run's cpu, ${cpu}: ${listed}`);
    const message = readFileSync(path.join(folder, "message"), "utf8");
    assert.ok(message.includes("run-1-load.txt"), "the agent is told of the file");
    assert.match(message, /`runs\.txt`[^\n]*ends with the run's processor time in seconds, such as `, with 3821\.40 processor seconds`[^\n]*counts every process that was waited for, also the short ones that the samples[^\n]* miss, and none that wasn't waited for\./, "the agent is told of the processor seconds in the list");
    for (const where of [path.dirname(report.file), path.join(folder, "given")]) assert.ok(!readdirSync(where).includes("run-1-files.txt"), `tests that report no files keep none in ${where}`);
  });

  test(`${where}, a routine's run of the tests keeps when each test file that ended ran, beside its output and in the report's folder, and its agent is told of it`, { timeout: LIMIT }, async (t) => {
    const noted = notedIn(t);
    const just = filesJust(noted);
    await start(t, just);
    const folder = commands(t, { just, claude: `here=$(dirname "$0"); cat > "$here/message"; hive test >> "$here/said" 2>&1; cp -R .hive-runs "$here/given"; printf '%s' '${NOTHING}'` });
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("justfile");
    const report = (await runRoutine(shippedRoutine("flaky-tests"), checkout))!;
    assert.ok(report.text.startsWith("1 run on "), report.text);

    const kept = readFileSync(path.join(path.dirname(report.file), "run-1-files.txt"), "utf8");
    assert.equal(readFileSync(path.join(folder, "given/run-1-files.txt"), "utf8"), kept, "the agent's copy is the report's");
    const lines = kept.trimEnd().split("\n").map((line) => {
      const [, start, end, file] = /^(\d+) (\d+) (.+)$/.exec(line) ?? assert.fail(`a line is <start> <end> <file>: ${kept}`);
      return { start: Number(start), end: Number(end), file };
    });
    assert.deepEqual(lines.map(({ file }) => file), ["a.test.ts", "b␞.test.ts"], "only the files that ended, in the order they started, with no mark in a name");
    const began = Number(readFileSync(path.join(noted, "began"), "utf8"));
    const [aStart, aEnd, bStart, bEnd] = readFileSync(path.join(noted, "lines"), "utf8").trimEnd().split("\n").map((second) => Number(second) - began) as [number, number, number, number];
    const truth = [[aStart, aEnd], [bStart, bEnd]];
    lines.forEach(({ start, end }, i) => {
      assert.ok(Math.abs(start - truth[i]![0]!) <= 5 && Math.abs(end - truth[i]![1]!) <= 5, `${kept} is within 5 seconds of ${JSON.stringify(truth)}`);
      assert.ok(start <= end, kept);
    });
    assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("run-1-files.txt"), "the agent is told of the file");
  });

  test(`${where}, a run that isn't a routine's keeps no load and prints no mark of it`, { timeout: LIMIT }, async (t) => {
    setEnv(t, "HIVE_LOAD_EVERY", "1");
    const just = filesJust(notedIn(t));
    await start(t, just);
    commands(t, { just });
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
    just: `printf 'started a.test.ts\\nended a.test.ts\\n' >> "$HIVE_TESTS_REPORT"; touch "$(dirname "$0")/began"; while :; do sleep 0.05; done`,
    claude: `here=$(dirname "$0"); hive test > /dev/null 2>&1 & tests=$!
until [ -e "$here/began" ]; do sleep 0.05; done; sleep 2; kill -TERM $tests; wait $tests
${GIT_FILES}; mkdir -p .hive-runs; ls .hive-runs > "$here/given"; printf '%s' '${NOTHING}'`,
  });
  const report = (await runRoutine(shippedRoutine("flaky-tests"), clonedRepo(t).checkout))!;
  assert.equal(report.runs, 0, report.text);
  assert.deepEqual(readdirSync(path.dirname(report.file)), ["report.md"]);
  assert.equal(readFileSync(path.join(folder, "given"), "utf8"), "");
  assert.doesNotMatch(readFileSync(path.join(folder, "git-files"), "utf8"), /hive-routine-load-/);
});

/** Each row is what a run hands keepRun of its load and of when its test files ran, with its cpu, what is kept of each, and how the run's line in runs.txt ends. */
const LOADS: [what: string, load: string | undefined, files: string | undefined, cpu: number | undefined, kept: string | undefined, ending: string][] = [
  ["an old worker's run, which hands none", undefined, undefined, 3, undefined, ", with 3.00 processor seconds"],
  ["a run whose samples pass its cpu, which go down to that", "processors 4\n1 2.00\n2 9.50\n", "0 2 a.test.ts\n1 3 b c.test.ts\n", 8, "processors 4\n1 2.00\n2 8.00\n", ", with 8.00 processor seconds"],
  ["a run whose cpu isn't known", "processors 4\n1 2.00\n", undefined, undefined, "processors 4\n1 2.00\n", ""],
];

for (const [what, load, files, cpu, kept, ending] of LOADS) {
  test(`keepRun keeps the output of ${what}, and ${kept === undefined ? "no load" : "its load beside it"}, and ${files === undefined ? "no times of its files" : "when its files ran"}, and lists it with ${ending === "" ? "no processor seconds" : "its processor seconds"}`, async (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(folder, { recursive: true }));
    const { run } = await keepRun(checkout, folder, async (out, give, giveFiles) => {
      writeSync(out, "printed\n");
      if (load !== undefined) give(load);
      if (files !== undefined) giveFiles(files);
      return { code: 0, stopped: false, seconds: 1, on: "mini", cpu };
    });
    assert.equal(run?.n, 1);
    assert.equal(readFileSync(path.join(checkout, ".hive-runs/runs.txt"), "utf8"), `Run 1 passed, in 1 second, on mini: run-1.txt${ending}\n`);
    for (const where of [folder, path.join(checkout, ".hive-runs")]) {
      assert.equal(readFileSync(path.join(where, "run-1.txt"), "utf8"), "printed\n");
      for (const [name, wanted] of [["run-1-load.txt", kept], ["run-1-files.txt", files]] as const) {
        assert.equal(wanted === undefined ? readdirSync(where).includes(name) : readFileSync(path.join(where, name), "utf8"), wanted ?? false, `${name} in ${where}`);
      }
    }
  });
}

/** Each row is a mark that markReader takes out, what it is told of it by, and what that is told. */
const MARKS: [name: keyof Marks & ("load" | "files"), mark: string, told: string][] = [
  ["load", "\x1eload\nprocessors 10\n1 0.50\n2 1.25\n\x1e", "processors 10\n1 0.50\n2 1.25\n"],
  ["files", "\x1efiles\n0 2 a.test.ts\n3 7 test/b␞ é.test.ts\n\x1e", "0 2 a.test.ts\n3 7 test/b␞ é.test.ts\n"],
];

for (const [name, mark, told] of MARKS) {
  test(`markReader takes the ${name} mark out of what the tests printed, also when it comes a byte at a time, and hands it on whole`, () => {
    const heard: string[] = [];
    const { read, rest } = markReader({ count: () => {}, [name]: (text: string) => heard.push(text) });
    let text = "";
    for (const byte of Buffer.from(`before\n${mark}after\n`)) text += read(Buffer.from([byte]));
    assert.equal(text + rest(), "before\nafter\n");
    assert.deepEqual(heard, [told]);
  });
}
