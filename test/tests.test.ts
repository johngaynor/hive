import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import type { Entry } from "../src/log.ts";
import { readFactory } from "../src/factory.ts";
import { runCard } from "../src/run.ts";
import { git, saveRun, lockRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { answered, clonedRepo, fakeGh, newRun, setEnv } from "./fake-claude.ts";

const CLI = path.join(import.meta.dirname, "../src/cli.ts");
delete process.env.HIVE_TESTS_ON; // Whoever runs these tests may have it set.
const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));

/** Puts commands first on the PATH, each a shell script, and gives back the folder they are in. */
function commands(t: TestContext, scripts: Record<string, string>): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const [name, script] of Object.entries(scripts)) {
    writeFileSync(path.join(folder, name), `#!/bin/sh\n${script}\n`);
    chmodSync(path.join(folder, name), 0o755);
  }
  setEnv(t, "PATH", `${folder}${path.delimiter}${process.env.PATH}`);
  return folder;
}

async function until(what: string, isSo: () => boolean): Promise<void> {
  for (let tries = 0; !isSo(); tries++) {
    if (tries === 200) assert.fail(`waited too long until ${what}`);
    await setTimeout(50);
  }
}

const logOf = (checkout: string) => {
  const file = path.join(checkout, ".git/hive-log.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Entry) : [];
};

/** Each row is how just test ends, and how hive test does then. */
const ENDS: [what: string, script: string, status: number][] = [
  ["pass", 'echo "$@ in $PWD"; echo "a warning" >&2', 0],
  ["fail", 'echo "$@ in $PWD"; echo "a warning" >&2; exit 3', 3],
];

for (const [what, script, expected] of ENDS) {
  test(`hive test runs just test for the whole checkout, and says what it says when the tests ${what}`, (t) => {
    commands(t, { just: script });
    const { checkout } = clonedRepo(t);
    mkdirSync(path.join(checkout, "src"));
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "test"], { cwd: path.join(checkout, "src"), encoding: "utf8" });
    assert.deepEqual([status, stdout, stderr], [expected, `test in ${checkout}\n`, "a warning\n"]);
    assert.deepEqual(logOf(checkout), [], "a run by hand isn't a step's, so it isn't logged");
  });
}

test("while a step runs the tests, the watch says so, and the log has when they started and how they ended", async (t) => {
  const answer = answered("main", { status: "needs-human", handoff: "Which one?" });
  // The agent's session runs the tests twice, with the hive that its PATH gives it. They fail, then pass.
  const folder = commands(t, {
    claude: `hive test; hive test; echo '${answer}'`,
    just: 'here=$(dirname "$0"); n=$(ls "$here" | grep -c began); touch "$here/began$n"; until [ -e "$here/go$n" ]; do sleep 0.05; done; [ "$n" = 1 ]',
  });
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  const card = makeWorktree(checkout, "A card");
  const run = { ...newRun("A card", card.folder), handoffs: [{ step: "plan", text: "The plan.", next: "build", session: "main", answers: [] }] };
  saveRun(run);
  const watch = newWatch(checkout);
  const stands = async () => (await pass(watch))[0]!.text;

  const free = lockRun(card.folder)!;
  const running = runCard(factory, run);
  for (const n of [0, 1]) {
    await until("the tests run", () => existsSync(path.join(folder, `began${n}`)));
    assert.match(await stands(), /^build is running the tests, since \d\d:\d\d$/);
    const second = spawnSync(process.execPath, [CLI, "test"], { cwd: card.folder, encoding: "utf8" });
    assert.equal(second.status, 1);
    assert.match(second.stderr, /^The tests are running in this checkout already/);
    writeFileSync(path.join(folder, `go${n}`), "");
  }
  assert.equal(await running, "gate");
  free();
  assert.match(await stands(), /^build asks you/);

  assert.deepEqual(
    logOf(checkout).map(({ card: name, run: began, step, event, seconds }) => [name, began, step, event, typeof seconds]),
    [
      ["a-card", run.started, "build", "started", "undefined"],
      ["a-card", run.started, "build/tests", "started", "undefined"],
      ["a-card", run.started, "build/tests", "failed", "number"],
      ["a-card", run.started, "build/tests", "started", "undefined"],
      ["a-card", run.started, "build/tests", "passed", "number"],
      ["a-card", run.started, "build", "needs-human", "number"],
    ],
  );
});

test("stopping hive test stops the tests, and a run that was stopped neither passed nor failed", async (t) => {
  const folder = commands(t, { just: 'here=$(dirname "$0"); trap \'touch "$here/stopped"; exit 0\' TERM; touch "$here/began"; while :; do sleep 0.05; done' });
  const { checkout } = clonedRepo(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("A card", card.folder));
  const free = lockRun(card.folder)!;
  const tests = spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: "ignore" });
  await until("the tests run", () => existsSync(path.join(folder, "began")));
  tests.kill("SIGTERM");
  const [code] = await once(tests, "exit");
  free();
  assert.ok(existsSync(path.join(folder, "stopped")));
  assert.notEqual(code, 0);
  assert.deepEqual(logOf(checkout).map(({ step, event }) => [step, event]), [["plan/tests", "started"]]);
});

test("with no just, hive test says so", (t) => {
  const { checkout } = clonedRepo(t);
  const where = (name: string) => spawnSync("which", [name], { encoding: "utf8" }).stdout.trim();
  setEnv(t, "PATH", commands(t, Object.fromEntries(["git", "ps"].map((name) => [name, `exec "${where(name)}" "$@"`]))));
  const { status, stderr } = spawnSync(process.execPath, [CLI, "test"], { cwd: checkout, encoding: "utf8" });
  assert.deepEqual([status, stderr], [1, "just isn't installed, or isn't on your PATH\n"]);
});

/**
 * Puts an ssh on the PATH that runs what it is given here, as the machine "mini" with a home folder of its own, and
 * hive test sends runs there. just says which of the two it runs on, then runs `just` on mini, and exits with 4 here.
 * Gives back mini's home folder.
 */
function otherMachine(t: TestContext, just: string, ssh = 'exec sh -c "$command"'): string {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-mini-")));
  t.after(() => rmSync(home, { recursive: true }));
  commands(t, {
    ssh: `for command; do :; done; export HOME="${home}" SHELL="$(dirname "$0")/shell" MINI=1; ${ssh}`,
    shell: 'exec sh -c "$2"', // A real login shell would set the PATH again.
    just: `echo "$@ on \${MINI:-here}"; [ -n "$MINI" ] || exit 4; ${just}`,
  });
  setEnv(t, "HIVE_TESTS_ON", "mini");
  return home;
}

/** A clone with a file in it, as there is in any repo with tests. */
function repoWithFile(t: TestContext): { checkout: string } {
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("justfile");
  git(checkout, "pull", "--quiet");
  return { checkout };
}

const hiveTest = (checkout: string) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "test"], { cwd: checkout, encoding: "utf8" });
  return { status, stdout, stderr };
};

test("with HIVE_TESTS_ON, the tests run on that machine, on the checkout as it stands", (t) => {
  const home = otherMachine(t, "git status --porcelain; git log --format=%s; ls; cat kept 'a new file'; exit 3");
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, ".gitignore"), "ignored\n");
  for (const name of ["kept", "gone"]) writeFileSync(path.join(checkout, name), "as committed\n");
  git(checkout, "add", "-A");
  git(checkout, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "Some files");
  rmSync(path.join(checkout, "gone"));
  for (const name of ["kept", "a new file", "ignored"]) writeFileSync(path.join(checkout, name), `${name}, not committed\n`);
  const before = git(checkout, "status", "--porcelain");

  const { status, stdout, stderr } = hiveTest(checkout);
  assert.deepEqual([status, stderr], [3, "Running the tests on mini.\n"]);
  assert.equal(stdout, "test on 1\nThe checkout as it stood\na new file\njustfile\nkept\nkept, not committed\na new file, not committed\n");
  assert.equal(git(checkout, "status", "--porcelain"), before);
  assert.deepEqual(readdirSync(path.join(home, "hive-tests")), [], "it leaves nothing there");
});

/** Each row is why the tests can't run on the other machine, and the ssh that makes it so. */
const NOT_THERE: [why: string, ssh: string, says: RegExp][] = [
  ["can't be reached", 'echo "Connection refused" >&2; exit 255', /^Connection refused$/m],
  ["has no just", 'printf "#!/bin/sh\\nexit 1\\n" > "$SHELL"; exec sh -c "$command"', /^just isn't installed there/m],
  ["loses the connection partway", 'echo "half the tests" >&2; exit 255', /^half the tests$/m],
];

for (const [why, ssh, says] of NOT_THERE) {
  test(`when the other machine ${why}, the tests run here, and hive test says so`, (t) => {
    otherMachine(t, "exit 3", ssh);
    const { checkout } = repoWithFile(t);
    const { status, stdout, stderr } = hiveTest(checkout);
    assert.equal(status, 4);
    assert.match(stdout, /test on here\n$/);
    assert.match(stderr, says);
    assert.match(stderr, /The tests didn't run to their end on mini, so they run here, from the start\.\n$/);
  });
}

test("tests that exit with ssh's own code for a lost connection have failed, and don't run again here", (t) => {
  otherMachine(t, "exit 255");
  const { status, stdout } = hiveTest(repoWithFile(t).checkout);
  assert.deepEqual([status, stdout], [1, "test on 1\n"]);
});

test("runs on the other machine go one at a time, and one that was cut off there is cleared away", async (t) => {
  const home = otherMachine(t, 'touch "$HOME/began"; until [ -e "$HOME/go" ]; do sleep 0.05; done');
  const cutOff = path.join(home, "hive-tests/1000000000-1");
  mkdirSync(cutOff, { recursive: true });
  writeFileSync(path.join(cutOff, "holder"), "1 at some other time\n");

  const first = spawn(process.execPath, [CLI, "test"], { cwd: repoWithFile(t).checkout, stdio: "ignore" });
  await until("the first run's tests run", () => existsSync(path.join(home, "began")));
  assert.ok(!existsSync(cutOff));
  await setTimeout(1000); // Their order is by the second.
  rmSync(path.join(home, "began"));

  const second = spawn(process.execPath, [CLI, "test"], { cwd: repoWithFile(t).checkout, stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  second.stderr.on("data", (chunk: Buffer) => (said += chunk));
  await until("the second run waits", () => said.includes("Waiting there for the test runs ahead of this one: 1\n"));
  assert.ok(!existsSync(path.join(home, "began")));

  const ends = [once(first, "exit"), once(second, "exit")];
  writeFileSync(path.join(home, "go"), "");
  assert.deepEqual((await Promise.all(ends)).map(([code]) => code), [0, 0]);
  assert.ok(existsSync(path.join(home, "began")));
});

/** Each row is a way that hive test ends early. */
const CUT_SHORT: ["SIGTERM" | "SIGKILL", what: string][] = [
  ["SIGTERM", "stopping"],
  ["SIGKILL", "killing"],
];

for (const [signal, what] of CUT_SHORT) {
  test(`${what} hive test stops the tests on the other machine, with all they started`, async (t) => {
    const home = otherMachine(t, 'sleep 1000 & echo $! > "$HOME/began"; wait');
    const { checkout } = repoWithFile(t);
    const card = makeWorktree(checkout, "A card");
    saveRun(newRun("A card", card.folder));
    const free = lockRun(card.folder)!;
    const tests = spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: "ignore" });
    await until("the tests run", () => existsSync(path.join(home, "began")) && readFileSync(path.join(home, "began"), "utf8").endsWith("\n"));
    tests.kill(signal);
    const [code] = await once(tests, "exit");
    free();
    assert.notEqual(code, 0);
    const started = readFileSync(path.join(home, "began"), "utf8").trim();
    await until("they have stopped", () => spawnSync("kill", ["-0", started]).status !== 0 && readdirSync(path.join(home, "hive-tests")).length === 0);
    assert.deepEqual(logOf(checkout).map(({ step, event }) => [step, event]), [["plan/tests", "started"]], "they didn't run again here");
  });
}

test("the log says which machine a step's tests ran on", (t) => {
  otherMachine(t, "exit 0");
  const { checkout } = repoWithFile(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("A card", card.folder));
  const free = lockRun(card.folder)!;
  assert.equal(hiveTest(card.folder).status, 0);
  commands(t, { ssh: "exit 255" });
  assert.equal(hiveTest(card.folder).status, 4);
  free();
  assert.deepEqual(logOf(checkout).map(({ event, on }) => [event, on]), [["started", undefined], ["passed", "mini"], ["started", undefined], ["failed", undefined]]);
});

test("the hook takes any time limit off a command, and keeps it in the foreground", (t) => {
  setEnv(t, "BASH_MAX_TIMEOUT_MS", "2147483647");
  const tool_input = { command: "git status && hive test", description: "Run the tests", timeout: 5000, run_in_background: true };
  const { stdout } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../src/no-limit.ts")], { input: JSON.stringify({ tool_input }), encoding: "utf8" });
  assert.deepEqual(JSON.parse(stdout), {
    hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { command: tool_input.command, description: tool_input.description, timeout: 2147483647 } },
  });
});
