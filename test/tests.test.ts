import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readFactory } from "../src/factory.ts";
import { noteInUse } from "../src/in-use.ts";
import { runCard } from "../src/run.ts";
import { git, lockRun, noteRoutine, saveRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CLI, KEY_NAMES, RUNS_HERE, SAYS_KEYS, cardAt, hiveTest, logOf, uses } from "./dispatching.ts";
import { answered, clonedRepo, commands, fakeGh, modeOf, newRun, setEnv, until } from "./fake-claude.ts";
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

test("with no dispatcher, hive test runs the tests here at once, also beside another run and with the HIVE_TESTS_ON of an older hive set, and asks no machine over ssh", (t) => {
  const folder = commands(t, { just: "echo ran; exit 3", ssh: 'touch "$(dirname "$0")/asked"; exit 255' });
  setEnv(t, "HIVE_TESTS_ON", "mini-1");
  t.after(noteInUse("/code/api")!);
  assert.deepEqual(hiveTest(clonedRepo(t).checkout), { status: 3, stdout: "ran\n", stderr: RUNS_HERE });
  assert.ok(!existsSync(path.join(folder, "asked")));
});

test("only the user can read what hive keeps of a run of the tests in git's folder, and open ~/.hive, also when all could before", (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  setEnv(t, "HIVE_FOR_AGENT", "yes");
  const own = path.join(home, ".hive");
  mkdirSync(own);
  chmodSync(own, 0o755);
  commands(t, { just: 'cd "$(dirname "$HIVE_TESTS_REPORT")" && ls -l | grep hive-' });
  const { checkout } = clonedRepo(t);
  const { status, stdout, stderr } = hiveTest(checkout);
  assert.equal(status, 0, stderr);
  const seen = stdout.trim().split("\n").map((line) => [line.split(" ").at(-1), line.slice(0, 10)]);
  assert.deepEqual(seen, ["hive-tests-output.txt", "hive-tests-report.txt", "hive-tests.lock", "hive-tests.txt"].map((name) => [name, "-rw-------"]));
  assert.deepEqual([own, path.join(own, "compute.jsonl")].map(modeOf), [0o700, 0o600]);
});

const OWN = readFileSync(path.join(import.meta.dirname, "../justfile"), "utf8");
const SETS_UP = "npm ci --ignore-scripts\nnpm run typecheck\n";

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
const REFUSED: [why: string, areas: string[], justfile: string, says: string | RegExp, set?: (folder: string) => void][] = [
  ["just test takes none", ["tests"], NONE, "This repo's just test takes no areas. Run hive test with none, which runs all the tests.\n"],
  ["just can't read the justfile", ["tests"], "test *areas\n", /^just can't say whether this repo's just test takes areas: error: .*justfile/s],
  ...["-x", "a b", "a;b", "$(a)", "a=b"].map((area): [string, string[], string, string] => [`one is ${area}`, ["tests", area], SOME, notPlain(JSON.stringify(area))]),
  ["the checkout is a routine's", ["tests"], SOME, "The tests of a routine can't be run by area. Run hive test with no areas.\n", (folder) => noteRoutine(folder, { name: "flaky-tests", kept: folder })],
];

for (const [why, areas, justfile, says, set] of REFUSED) {
  test(`hive test refuses areas and runs nothing when ${why}`, (t) => {
    const { repo, folder } = cardAt(t, "a");
    writeFileSync(path.join(folder, "justfile"), justfile);
    set?.(folder);
    const before = uses().length;
    const { status, stdout, stderr } = hiveTest(folder, ...areas);
    assert.deepEqual([status, stdout], [1, ""]);
    if (typeof says === "string") assert.equal(stderr, says);
    else assert.match(stderr, says);
    assert.deepEqual([existsSync(path.join(folder, "ran")), logOf(repo), uses().length], [false, [], before]);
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

test("with no dispatcher, hive test gives the tests none of hive's keys", (t) => {
  for (const name of KEY_NAMES) setEnv(t, name, "made-up");
  commands(t, { just: SAYS_KEYS });
  const { checkout } = clonedRepo(t);
  assert.deepEqual(hiveTest(checkout), { status: 0, stdout: "keys:\n", stderr: RUNS_HERE });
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
