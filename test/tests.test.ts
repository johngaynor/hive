import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { readFactory } from "../src/factory.ts";
import { runCard } from "../src/run.ts";
import { git, lockRun, noteRoutine, saveRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CLI, RUNS_HERE, cardAt, hiveTest, logOf, startDispatcher, uses } from "./dispatching.ts";
import { answered, clonedRepo, commands, fakeGh, newRun, setEnv, until } from "./fake-claude.ts";
import { remember } from "./leftovers.ts";

const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));

/** Prints a line, and a warning in colour. */
const PRINTS = 'echo "$@ in $PWD"; printf "\\033[31ma warning\\033[0m\\r\\n" >&2';

/** Each row is how just test ends, and how hive test does then. */
const ENDS: [what: string, script: string, status: number][] = [
  ["pass", PRINTS, 0],
  ["fail", `${PRINTS}; exit 3`, 3],
  ["can't find a command", `${PRINTS}; exit 127`, 127],
];

for (const [what, script, expected] of ENDS) {
  test(`hive test runs just test for the whole checkout, and says what it says when the tests ${what}`, (t) => {
    commands(t, { just: script });
    const { checkout } = clonedRepo(t);
    mkdirSync(path.join(checkout, "src"));
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "test"], { cwd: path.join(checkout, "src"), encoding: "utf8" });
    assert.deepEqual([status, stdout, stderr], [expected, `test in ${checkout}\n`, `${RUNS_HERE}\u001b[31ma warning\u001b[0m\r\n`]);
    assert.deepEqual(logOf(checkout), [], "a run by hand isn't a step's, so it isn't logged");
  });
}

const OWN = readFileSync(path.join(import.meta.dirname, "../justfile"), "utf8");
const SETS_UP = "npm ci\nnpm run typecheck\n";

/** Each row is a justfile for the real just, the areas that hive test is given, and what the tests then print. npm says what it is given. */
const HANDED: [what: string, justfile: string, areas: string[], prints: string][] = [
  ["two areas to hive's own tests, one of them given twice", OWN, ["tests", "step", "tests"], `${SETS_UP}npm test -- tests step\n`],
  ["no areas to hive's own tests", OWN, [], `${SETS_UP}npm test --\n`],
  ["areas to tests that can't do without", "test +areas:\n    @echo {{areas}}\n", ["_a/b.c", "D-1"], "_a/b.c D-1\n"],
];

for (const [what, justfile, areas, prints] of HANDED) {
  test(`hive test hands ${what}`, (t) => {
    commands(t, { npm: 'echo "npm $@"' });
    const { checkout } = clonedRepo(t);
    writeFileSync(path.join(checkout, "justfile"), justfile);
    const { status, stdout, stderr } = hiveTest(checkout, ...areas);
    assert.deepEqual([status, stdout], [0, prints], stderr);
  });
}

/** A test recipe that takes areas, and one that takes none. */
const SOME = "test *areas:\n    touch ran\n";
const NONE = "test:\n    touch ran\n";

const notPlain = (area: string) => `${area} can't be the name of a test area. It can have only letters, digits, _, -, . and /, with no - at its start.\n`;

/** Each row is why hive test doesn't take the areas, what they are, the justfile, what hive says, and what makes it so. */
const REFUSED: [why: string, areas: string[], justfile: string, says: string | RegExp, set?: (t: TestContext, folder: string) => unknown][] = [
  ["just test takes none", ["tests"], NONE, "This repo's just test takes no areas. Run hive test with none, which runs all the tests.\n"],
  ["just can't read the justfile", ["tests"], "test *areas\n", /^just can't say whether this repo's just test takes areas: error: .*justfile/s],
  ...["-x", "a b", "a;b", "$(a)", "a=b"].map((area): [string, string[], string, string] => [`one is ${area}`, ["tests", area], SOME, notPlain(JSON.stringify(area))]),
  ["the checkout is a routine's", ["tests"], SOME, "The tests of a routine can't be run by area. Run hive test with no areas.\n", (_, folder) => noteRoutine(folder, { name: "flaky-tests", kept: folder })],
  ["a dispatcher runs", ["tests"], SOME, "The dispatcher can't run the tests by area yet. Run hive test with no areas, or stop the dispatcher first.\n", (t) => startDispatcher(t, "exit 0")],
  ["another machine may run them", ["tests"], SOME, "Other machines can't run the tests by area yet. Run hive test with no areas, or without HIVE_TESTS_ON.\n", (t) => setEnv(t, "HIVE_TESTS_ON", "mini")],
];

for (const [why, areas, justfile, says, set] of REFUSED) {
  test(`hive test refuses areas and runs nothing when ${why}`, async (t) => {
    const { repo, folder } = cardAt(t, "a");
    writeFileSync(path.join(folder, "justfile"), justfile);
    await set?.(t, folder);
    const before = uses().length;
    const { status, stdout, stderr } = hiveTest(folder, ...areas);
    assert.deepEqual([status, stdout], [1, ""]);
    if (typeof says === "string") assert.equal(stderr, says);
    else assert.match(stderr, says);
    assert.deepEqual([existsSync(path.join(folder, "ran")), logOf(repo), uses().length], [false, [], before]);
  });
}

const HEADING = "\nThe tests that failed:\n";

/** Each row is what the tests report, the code that they exit with, and what hive test prints after all that they printed. */
const PARTS: [what: string, report: string, code: number, part: string][] = [
  [
    "two failed, with their files and errors",
    "total 3\nfailed one\n  test/a.test.ts:3\n  1 is not 2\n  \n  failed to add\npassed two\n  not of a failed test\nfailed three\n  test/b.test.ts:7\n  no\n",
    3,
    `${HEADING}  one\n    test/a.test.ts:3\n    1 is not 2\n\n    failed to add\n  three\n    test/b.test.ts:7\n    no\n`,
  ],
  ["only their names are known", "failed one\nfailed two\n", 1, `${HEADING}  one\n  two\n`],
  ["one has no name", "failed one\nfailed\n", 1, `${HEADING}  one\nAnd 1 more failed.\n`],
  ["none has a name", "failed\nfailed\n", 1, ""],
  [
    "a hundred failed, with long errors",
    Array.from({ length: 100 }, (_, i) => `failed test ${i}\n  a.test.ts:1\n  ${"x".repeat(2000)}\n`).join(""),
    1,
    `${HEADING}${[0, 1, 2, 3, 4].map((i) => `  test ${i}\n    a.test.ts:1\n    ${"x".repeat(787)}…\n`).join("")}And 95 more failed.\n`,
  ],
  ["an error has colours and control characters", "failed one\n  a.test.ts:1\n  \x1b[31mred\x1b[39m\x07\rall is well\n", 1, `${HEADING}  one\n    a.test.ts:1\n    red␇␍all is well\n`],
  ["some failed, and yet the run passed", "failed one\npassed one\n", 0, ""],
];

for (const [what, report, code, part] of PARTS) {
  test(`what hive test prints last, when ${what}`, (t) => {
    commands(t, { just: `cat to-report >> "$HIVE_TESTS_REPORT"; echo "all of it"; exit ${code}` });
    const { checkout } = clonedRepo(t);
    writeFileSync(path.join(checkout, "to-report"), report);
    assert.deepEqual(hiveTest(checkout), { status: code, stdout: `all of it\n${part}`, stderr: RUNS_HERE });
  });
}

/** Each row is a run whose tests print a number of lines on stdout and as many on stderr, how it ends, whether an agent runs it, and whether some of the lines are left out. */
const PRINTED: [what: string, lines: number, code: number, forAgent: boolean, isCut: boolean][] = [
  ["a long run of an agent's that failed, less its middle", 500, 1, true, true],
  ["all of a long run of an agent's that passed", 500, 0, true, false],
  ["all of a short run of an agent's that failed", 5, 1, true, false],
  ["all of a long run by hand that failed", 500, 1, false, false],
];

for (const [what, lines, code, forAgent, isCut] of PRINTED) {
  test(`hive test prints ${what}`, (t) => {
    const says = (stream: string, n: number | string) => `${stream} ${n} ${"-".repeat(50)}\n`;
    commands(t, {
      just: `printf "failed one\\n  a.test.ts:1\\n  no\\n" >> "$HIVE_TESTS_REPORT"; echo "\${HIVE_FOR_AGENT-none}" > given
n=0; while [ $n -lt ${lines} ]; do printf '%s' "${says("out", "$n")}"; printf '%s' "${says("err", "$n")}" >&2; n=$((n + 1)); done; exit ${code}`,
    });
    const { checkout } = clonedRepo(t);
    setEnv(t, "HIVE_FOR_AGENT", forAgent ? "yes" : undefined);
    const { status, stdout, stderr } = hiveTest(checkout);
    assert.equal(status, code);
    const all = (...streams: string[]) => Array.from({ length: lines }, (_, n) => streams.map((stream) => says(stream, n)).join("")).join("");
    const part = code === 0 ? "" : `${HEADING}  one\n    a.test.ts:1\n    no\n`;
    if (isCut) {
      assert.ok(all("out", "err").length > 50_000 && stdout.length <= 10_000, `it printed ${stdout.length}`);
      const [, start = "", left, end = ""] = /^(.+)\n\n… hive left out (\d+) characters here …\n\n(.+)$/s.exec(stdout) ?? [];
      assert.ok(start.length > 1000 && all("out", "err").startsWith(start), start);
      assert.ok(end.endsWith(part) && all("out", "err").endsWith(end.slice(0, -part.length)), end);
      assert.ok(end.length > start.length);
      assert.equal(start.length + Number(left) + end.length - part.length, all("out", "err").length);
    } else if (forAgent) assert.deepEqual([stdout, stderr], [all("out", "err") + part, RUNS_HERE], "in the order that it was printed");
    else assert.deepEqual([stdout, stderr], [all("out") + part, RUNS_HERE + all("err")]);
    assert.equal(readFileSync(path.join(checkout, "given"), "utf8"), "none\n", "the tests aren't told whose run it is");
    assert.deepEqual(readdirSync(path.join(checkout, ".git")).filter((name) => name.includes("output")), []);
  });
}

test("hive test gives the tests none of the variables that git sets to say which repo it is in", (t) => {
  const { checkout } = clonedRepo(t);
  const names = git(checkout, "rev-parse", "--local-env-vars").split("\n");
  commands(t, { just: `for name in ${names.join(" ")}; do if printenv "$name" > /dev/null; then echo "$name"; fi; done` });
  // They name this same repo, so that hive would get as far as the tests with them.
  const set = Object.fromEntries(names.map((name) => [name, path.join(checkout, ".git")]));
  // These two are on git's list, but hold settings, which someone may have set on purpose.
  const settings = { GIT_CONFIG_COUNT: "0", GIT_CONFIG_PARAMETERS: "'hive.test=yes'" };
  const env = { ...process.env, ...set, GIT_WORK_TREE: checkout, ...settings };
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "test"], { cwd: checkout, env, encoding: "utf8" });
  assert.equal(status, 0, stderr);
  assert.deepEqual(stdout.trim().split("\n").sort(), Object.keys(settings));
});

test("while a step runs the tests, the watch says so, and the log has when they started and how they ended", async (t) => {
  const answer = answered("main", { status: "needs-human", handoff: "Which one?" });
  // The agent's session runs the tests twice, with the hive that its PATH gives it. They fail, then pass.
  const folder = commands(t, {
    claude: `echo "$HIVE_FOR_AGENT" > "$(dirname "$0")/for-agent"; hive test; hive test; echo '${answer}'`,
    just: 'here=$(dirname "$0"); n=$(ls "$here" | grep -c began); touch "$here/began$n"; until [ -e "$here/go$n" ]; do sleep 0.05; done; [ "$n" = 1 ]',
  });
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  const card = makeWorktree(checkout, "A card");
  const run = { ...newRun("A card", card.folder), handoffs: [{ step: "plan", text: "The plan.", next: "build", session: "main", answers: [] }] };
  saveRun(run);
  const watch = newWatch(checkout);
  const stands = async () => (await pass(watch))[0]!.text;
  const commit = git(card.folder, "rev-parse", "HEAD");
  appendFileSync(path.join(checkout, ".git/info/exclude"), "ignored\n");
  writeFileSync(path.join(card.folder, "ignored"), "");
  /** What changes in the checkout while each run goes on, which that run's lines say nothing of. */
  const changes = [
    () => writeFileSync(path.join(card.folder, "a new file"), ""),
    () => git(card.folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--quiet", "--allow-empty", "--message=Later"),
  ];

  const free = lockRun(card.folder)!;
  const running = runCard(factory, run);
  for (const n of [0, 1]) {
    await until("the tests run", () => existsSync(path.join(folder, `began${n}`)));
    assert.match(await stands(), /^build is running the tests, since \d\d:\d\d$/);
    const second = spawnSync(process.execPath, [CLI, "test"], { cwd: card.folder, encoding: "utf8" });
    assert.equal(second.status, 1);
    assert.match(second.stderr, /^The tests are running in this checkout already/);
    changes[n]!();
    writeFileSync(path.join(folder, `go${n}`), "");
  }
  assert.equal(await running, "gate");
  free();
  assert.match(await stands(), /^build asks you/);
  assert.equal(readFileSync(path.join(folder, "for-agent"), "utf8"), "yes\n", "hive test knows that an agent runs it");

  assert.deepEqual(
    logOf(checkout).map(({ card: name, run: began, step, event, seconds, commit: on, uncommitted }) => [name, began, step, event, typeof seconds, on, uncommitted]),
    [
      ["a-card", run.started, "build", "started", "undefined", undefined, undefined],
      ["a-card", run.started, "build/tests", "started", "undefined", commit, undefined],
      ["a-card", run.started, "build/tests", "failed", "number", commit, undefined],
      ["a-card", run.started, "build/tests", "started", "undefined", commit, true],
      ["a-card", run.started, "build/tests", "passed", "number", commit, true],
      ["a-card", run.started, "build", "needs-human", "number", undefined, undefined],
    ],
  );
});

for (const [whose, forAgent] of [["by hand", undefined], ["of an agent's", "yes"]] as const) {
  test(`stopping hive test stops the tests of a run ${whose}, which neither passed nor failed, and what they printed is there`, async (t) => {
    const folder = commands(t, { just: 'here=$(dirname "$0"); trap \'touch "$here/stopped"; exit 0\' TERM; echo "half the tests"; touch "$here/began"; while :; do sleep 0.05; done' });
    const { checkout } = clonedRepo(t);
    const card = makeWorktree(checkout, "A card");
    saveRun(newRun("A card", card.folder));
    const free = lockRun(card.folder)!;
    const before = uses().length;
    setEnv(t, "HIVE_FOR_AGENT", forAgent);
    const tests = spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: ["ignore", "pipe", "ignore"] });
    let said = "";
    tests.stdout.on("data", (chunk: Buffer) => (said += chunk));
    await until("the tests run", () => existsSync(path.join(folder, "began")));
    remember();
    tests.kill("SIGTERM");
    const [code] = await once(tests, "close");
    free();
    assert.equal(uses().length, before, "nor is it counted");
    assert.ok(existsSync(path.join(folder, "stopped")));
    assert.notEqual(code, 0);
    assert.equal(said, "half the tests\n");
    assert.deepEqual(logOf(checkout).map(({ step, event }) => [step, event]), [["plan/tests", "started"]]);
  });
}

for (const [what, areas, first] of [["", [], RUNS_HERE], [" also when it is given areas", ["tests"], ""]] as const) {
  test(`with no just, hive test says so${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const where = (name: string) => spawnSync("which", [name], { encoding: "utf8" }).stdout.trim();
    setEnv(t, "PATH", commands(t, Object.fromEntries(["git", "ps"].map((name) => [name, `exec "${where(name)}" "$@"`]))));
    const { status, stderr } = hiveTest(checkout, ...areas);
    assert.deepEqual([status, stderr], [1, `${first}just isn't installed, or isn't on your PATH\n`]);
  });
}

test("Ctrl-C stops the tests here, and hive waits for them to end", async (t) => {
  const folder = commands(t, { just: 'here=$(dirname "$0"); trap \'sleep 0.5; touch "$here/stopped"; exit 1\' INT; touch "$here/began"; while :; do sleep 0.05; done' });
  const { checkout } = clonedRepo(t);
  const tests = spawn(process.execPath, [CLI, "test"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("the tests run", () => existsSync(path.join(folder, "began")));
  remember();
  process.kill(-tests.pid!, "SIGINT"); // As Ctrl-C does, it reaches all of them.
  const [code] = await once(tests, "exit");
  assert.ok(existsSync(path.join(folder, "stopped")));
  assert.notEqual(code, 0);
});

/** Each row is where the hook has a command run that an agent starts in the background, whose agent that is, what the hook is given for it, and what the command then keeps. */
const HOOKS: [where: string, whose: string, args: string[], keeps: object][] = [
  ["in the foreground", "a card", [], {}],
  ["in the background", "a routine", ["background"], { run_in_background: true }],
];

for (const [where, whose, args, keeps] of HOOKS) {
  test(`the hook takes any time limit off a command of ${whose}'s agent, and keeps it ${where}`, (t) => {
    setEnv(t, "BASH_MAX_TIMEOUT_MS", "2147483647");
    const tool_input = { command: "git status && hive test", description: "Run the tests", timeout: 5000, run_in_background: true };
    const { stdout } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../src/no-limit.ts"), ...args], { input: JSON.stringify({ tool_input }), encoding: "utf8" });
    assert.deepEqual(JSON.parse(stdout), {
      hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { command: tool_input.command, description: tool_input.description, timeout: 2147483647, ...keeps } },
    });
  });
}
