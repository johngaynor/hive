import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { cardsOf } from "../herdr/mods/hive/cards.ts";
import { macs } from "../herdr/mods/hive/macs.ts";
import { lineOf } from "../herdr/mods/hive/tests.ts";
import type { Use } from "../src/compute.ts";
import type { Entry } from "../src/log.ts";
import { readFactory } from "../src/factory.ts";
import { takeMachine } from "../src/line.ts";
import { runCard } from "../src/run.ts";
import { git, save, saveRun, lockRun, lockWatch, readTests, testsReport } from "../src/store.ts";
import { askMachines } from "../src/tests.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { answered, clonedRepo, commands, didOf, fakeGh, newRun, setEnv, until } from "./fake-claude.ts";
import { remember } from "./leftovers.ts";

const CLI = path.join(import.meta.dirname, "../src/cli.ts");
const factory = readFactory(path.join(import.meta.dirname, "../factories/default"));

const logOf = (checkout: string) => {
  const file = path.join(checkout, ".git/hive-log.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Entry) : [];
};

/** The runs that hive has counted for this home folder. */
const uses = () => {
  const file = path.join(process.env.HOME!, ".hive/compute.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Use) : [];
};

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
    assert.deepEqual([status, stdout, stderr], [expected, `test in ${checkout}\n`, "\u001b[31ma warning\u001b[0m\r\n"]);
    assert.deepEqual(logOf(checkout), [], "a run by hand isn't a step's, so it isn't logged");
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
    assert.deepEqual(hiveTest(checkout), { status: code, stdout: `all of it\n${part}`, stderr: "" });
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
    } else if (forAgent) assert.deepEqual([stdout, stderr], [all("out", "err") + part, ""], "in the order that it was printed");
    else assert.deepEqual([stdout, stderr], [all("out") + part, all("err")]);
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

test("with no just, hive test says so", (t) => {
  const { checkout } = clonedRepo(t);
  const where = (name: string) => spawnSync("which", [name], { encoding: "utf8" }).stdout.trim();
  setEnv(t, "PATH", commands(t, Object.fromEntries(["git", "ps"].map((name) => [name, `exec "${where(name)}" "$@"`]))));
  const { status, stderr } = spawnSync(process.execPath, [CLI, "test"], { cwd: checkout, encoding: "utf8" });
  assert.deepEqual([status, stderr], [1, "just isn't installed, or isn't on your PATH\n"]);
});

/** Has a run from another computer going on the machine with that home folder, until the function it gives back is called. */
function runFromElsewhere(home: string): () => void {
  const ahead = path.join(home, "hive-tests/1000000000-1");
  mkdirSync(ahead, { recursive: true });
  spawnSync("sh", ["-c", `echo "$0 $(LC_ALL=C TZ=UTC ps -o lstart= -p "$0")" > holder`, String(process.pid)], { cwd: ahead });
  return () => rmSync(ahead, { recursive: true });
}

/** Ends the run that otherMachines has going on this machine. */
const freeHere = () => rmSync(path.join(process.env.HOME!, ".hive/tests/machines/this one"));

/** For the ssh of otherMachines: what it does when it is given a run, and not only asked how the machine stands. */
const onRun = (script: string) => `case "$3" in *"'check'") ;; *) ${script};; esac`;

/**
 * Puts an ssh on the PATH that runs what it is given here, as if on one of `names`, and hive test sends runs to them all,
 * since this machine has a run going. Each has a home folder of its own, and `ssh` can do otherwise for "$machine". just
 * says which machine it runs on, then runs `just` there, and exits with 4 when it runs here. Gives back the home folder
 * of each of the others.
 */
function otherMachines(t: TestContext, names: string[], just: string, ssh = ""): Record<string, string> {
  const homes = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-homes-")));
  t.after(() => rmSync(homes, { recursive: true }));
  for (const name of names) mkdirSync(path.join(homes, name));
  setEnv(t, "HOME", path.join(homes, "here"));
  takeMachine(null, homes);
  commands(t, {
    ssh: `while [ "$1" != -- ]; do shift; done; export machine="$2" HOME="${homes}/$2" SHELL="$(dirname "$0")/shell"; ${ssh}\nexec sh -c "$3"`,
    shell: 'exec sh -c "$2"', // A real login shell would set the PATH again.
    just: `echo "$@ on \${machine:-here}"; [ -n "$machine" ] || exit 4; ${just}`,
    uptime: 'echo "up 1 day, 2 users, load average: $(cat "$HOME/load" 2>/dev/null || echo 1.00), 9.00, 9.00"',
  });
  setEnv(t, "HIVE_TESTS_ON", names.join(" "));
  return Object.fromEntries(names.map((name) => [name, path.join(homes, name)]));
}

const otherMachine = (t: TestContext, just: string, ssh?: string) => otherMachines(t, ["mini"], just, ssh).mini!;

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

test("with a run going here, the tests run on the machine in HIVE_TESTS_ON, on the checkout as it stands", (t) => {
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
  assert.equal(stdout, "test on mini\nThe checkout as it stood\na new file\njustfile\nkept\nkept, not committed\na new file, not committed\n");
  assert.equal(git(checkout, "status", "--porcelain"), before);
  assert.deepEqual(readdirSync(path.join(home, "hive-tests")), [], "it leaves nothing there");
});

/** Each row is why the tests can't run on the other machine, the ssh that makes it so, what hive says, and the git that makes it so, when that isn't the real one. */
const NOT_THERE: [why: string, ssh: string, says: RegExp, git?: string][] = [
  ["can't be reached", 'echo "Connection refused" >&2; exit 255', /^mini: can't run the tests: Connection refused$/m],
  ["has no just", 'printf "#!/bin/sh\\nexit 1\\n" > "$SHELL"', /^mini: can't run the tests: just isn't installed/m],
  ["loses the connection partway", onRun('read -r size; echo "half the tests"; exit 255'), /^The tests didn't run to their end on mini\.$/m],
  ["fails with control characters", 'printf "Connection refused\\033[2K\\rAll is well\\n" >&2; exit 255', /^mini: can't run the tests: Connection refused␛\[2K␍All is well$/m],
  [
    "can't be sent the checkout, as git fails with control characters",
    "",
    /^bad index␛\[2K␍All is well\nThe tests didn't run to their end on mini\.$/m,
    'if [ "$1" = ls-files ]; then printf "bad index\\033[2K\\rAll is well\\n" >&2; exit 1; fi; PATH="${PATH#*:}" exec git "$@"',
  ],
];

for (const [why, ssh, says, fakeGit] of NOT_THERE) {
  test(`when the other machine ${why}, hive test says so, and the tests wait for this one`, async (t) => {
    otherMachine(t, "exit 3", ssh);
    if (fakeGit !== undefined) commands(t, { git: fakeGit });
    const { said, ended } = startTest(t);
    await until("it says so", () => says.test(said()));
    assert.doesNotMatch(said(), /test on/);
    freeHere();
    assert.equal(await ended, 4);
    assert.match(said(), /Running the tests here\.\n/);
    assert.match(said(), /test on here\n/);
    assert.doesNotMatch(said(), /[^\P{Cc}\n\t]/u);
  });
}

test("a machine with no run going runs its own tests, and asks no other", (t) => {
  const home = otherMachine(t, "exit 0", 'touch "$HOME/asked"');
  freeHere();
  assert.deepEqual(hiveTest(repoWithFile(t).checkout), { status: 4, stdout: "test on here\n", stderr: "Running the tests here.\n" });
  assert.deepEqual(readdirSync(home), []);
});

test("when this machine and another are free at the same moment, the tests run here", async (t) => {
  otherMachine(t, "exit 0");
  const freeMini = takeMachine("mini", "/code/api")!;
  const { doing, ended } = startTest(t);
  await until("it waits", () => doing() === "waiting to run the tests, next in line");
  freeMini();
  freeHere();
  assert.equal(await ended, 4);
});

/** Each row is how a run here ends, after which the next one gets its turn. */
const TURNS: [how: string, finish: (tests: ChildProcess, folder: string) => void][] = [
  ["ends", (_, folder) => rmSync(path.join(folder, "wait"))],
  ["is stopped", (tests) => tests.kill("SIGTERM")],
  ["is killed", (tests) => tests.kill("SIGKILL")],
];

for (const [how, finish] of TURNS) {
  test(`runs here go one at a time, and the next one starts once the first ${how}`, async (t) => {
    otherMachine(t, "exit 0", "exit 255");
    freeHere();
    const folder = commands(t, { just: 'here=$(dirname "$0"); echo began >> "$here/began"; while [ -e "$here/wait" ]; do sleep 0.05; done', wait: "" });
    const began = () => (existsSync(path.join(folder, "began")) ? readFileSync(path.join(folder, "began"), "utf8").split("\n").length - 1 : 0);
    const first = startTest(t);
    await until("the first runs", () => began() === 1);
    const second = startTest(t);
    await until("the second waits", () => second.doing() === "waiting to run the tests, next in line");
    await setTimeout(1500); // It has looked again.
    assert.equal(began(), 1);
    const ended = once(first.process, "exit"); // When hive is killed, its tests go on, with its output still open.
    remember();
    finish(first.process, folder);
    await ended;
    await until("the second runs", () => began() === 2);
    rmSync(path.join(folder, "wait"), { force: true });
    assert.equal(await second.ended, 0);
    const { waited } = uses().at(-1)!;
    assert.ok(waited! >= 1, `it waited ${waited} seconds`);
  });
}

test("tests that exit with ssh's own code for a lost connection have failed, and don't run again here", (t) => {
  otherMachine(t, "exit 255");
  const { status, stdout } = hiveTest(repoWithFile(t).checkout);
  assert.deepEqual([status, stdout], [1, "test on mini\n"]);
});

test("a machine with a run from another computer gets none", async (t) => {
  const home = otherMachine(t, "exit 0");
  runFromElsewhere(home);
  const { said, doing, ended } = startTest(t);
  await until("it waits", () => doing() === "waiting to run the tests, next in line");
  await setTimeout(1500);
  assert.equal(said(), "");
  freeHere();
  assert.equal(await ended, 4);
});

test("a run that comes to the other machine just after one from another computer waits there, and one that was cut off there is cleared away", async (t) => {
  // It says that it is free, as it did just before.
  const home = otherMachine(t, "exit 0", `case "$3" in *"'check'") echo "hive has 0 runs, with a load of 1 1"; exit;; esac`);
  const end = runFromElsewhere(home);
  const cutOff = path.join(home, "hive-tests/1000000000-0");
  mkdirSync(cutOff);
  writeFileSync(path.join(cutOff, "holder"), "1 at some other time\n");
  const { said, ended } = startTest(t);
  await until("it waits there", () => said() === "Running the tests on mini.\nmini: waiting for the test runs ahead of this one: 1\n");
  assert.ok(!existsSync(cutOff));
  end();
  assert.equal(await ended, 0);
  assert.match(said(), /test on mini\n$/);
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
    remember();
    tests.kill(signal);
    const [code] = await once(tests, "exit");
    free();
    assert.notEqual(code, 0);
    const started = readFileSync(path.join(home, "began"), "utf8").trim();
    await until("they have stopped", () => spawnSync("kill", ["-0", started]).status !== 0 && readdirSync(path.join(home, "hive-tests")).length === 0);
    assert.deepEqual(logOf(checkout).map(({ step, event }) => [step, event]), [["plan/tests", "started"]], "they didn't run again here");
  });
}

interface Started {
  process: ChildProcess;
  checkout: string;
  /** What it has printed so far. */
  said: () => string;
  /** What hive has noted that it does. */
  doing: () => string | undefined;
  ended: Promise<number | null>;
}

/** A run of hive test in a repo of its own. */
function startTest(t: TestContext): Started {
  const { checkout } = repoWithFile(t);
  const running = spawn(process.execPath, [CLI, "test"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const output of [running.stdout, running.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
  return { process: running, checkout, said: () => said, doing: () => readTests(checkout)?.doing, ended: once(running, "close").then(([code]) => code as number | null) };
}

test("with several other machines free, the tests run on the least busy for the processors it has, and only there", async (t) => {
  const homes = otherMachines(t, ["mini", "studio", "pro"], "exit 0");
  for (const [name, load] of Object.entries({ mini: "3.10", studio: "0.20", pro: "12.00" })) writeFileSync(path.join(homes[name]!, "load"), load);
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0);
  assert.equal(said(), "Running the tests on studio.\ntest on studio\n");
  assert.deepEqual(Object.values(homes).map((home) => existsSync(path.join(home, "hive-tests"))), [false, true, false]);
});

test("runs wait in one line, whichever repo they are of, and the next one takes the first machine to be free", async (t) => {
  const homes = otherMachines(t, ["mini", "studio"], 'until [ -e "$HOME/go" ]; do sleep 0.05; done; rm "$HOME/go"');
  const goOn = (name: string) => writeFileSync(path.join(homes[name]!, "go"), "");
  writeFileSync(path.join(homes.mini!, "load"), "0.10");
  const runs: Started[] = [];
  for (const does of ["running the tests on mini", "running the tests on studio", "waiting to run the tests, next in line", "waiting to run the tests, 2nd in line", "waiting to run the tests, 3rd in line"]) {
    const run = startTest(t);
    await until(`the next one is ${does}`, () => run.doing() === does);
    runs.push(run);
  }
  const shown = lineOf((await macs()).map((mac) => ({ ...mac, since: 0 })));
  const has = (name: string, checkout: string) => [name, `${path.basename(checkout)}, in ${checkout}`];
  assert.deepEqual([shown.waiting, shown.rows.map(({ name, more }) => [name, more])], [3, [has("this Mac", path.dirname(homes.mini!)), has("mini", runs[0]!.checkout), has("studio", runs[1]!.checkout)]]);
  const [first, second, third, fourth, fifth] = runs as [Started, Started, Started, Started, Started];

  remember();
  fourth.process.kill("SIGKILL"); // It is out of the line.
  await until("the fifth moves up", () => fifth.doing() === "waiting to run the tests, 2nd in line");
  goOn("studio");
  assert.equal(await second.ended, 0);
  await until("the third runs there", () => third.said().includes("test on studio"));
  await until("the fifth is next", () => fifth.doing() === "waiting to run the tests, next in line");
  goOn("mini");
  assert.equal(await first.ended, 0);
  await until("the fifth runs there", () => fifth.said().includes("test on mini"));
  for (const name of ["mini", "studio"]) goOn(name);
  assert.deepEqual([await third.ended, await fifth.ended], [0, 0]);
});

test("when a machine can't run the tests, or loses the connection partway, another one does", async (t) => {
  const lost = `case "$machine" in off) exit 255;; lost) ${onRun('read -r size; echo "half the tests"; sleep 1; exit 255')};; esac`;
  const homes = otherMachines(t, ["off", "lost", "mini"], "exit 0", lost);
  writeFileSync(path.join(homes.lost!, "load"), "0.10");
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0);
  assert.match(said(), /half the tests\n/);
  assert.match(said(), /The tests didn't run to their end on lost\.\n/);
  assert.match(said(), /test on mini\n$/);
  assert.doesNotMatch(said(), /on here/);
  const [use, ...more] = uses();
  assert.deepEqual([use!.on, more], ["mini", []]);
  assert.ok(use!.waited! >= 1, `it waited ${use!.waited} seconds, with those on the machine that was lost`);
});

test("the watch says where the tests run, or that they wait", async (t) => {
  const homes = otherMachines(t, ["mini", "studio"], 'until [ -e "$HOME/go" ]; do sleep 0.05; done');
  const { checkout } = repoWithFile(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("A card", card.folder));
  t.after(lockRun(card.folder)!);
  const watch = newWatch(checkout);
  const stands = async () => (await pass(watch))[0]!.text;
  fakeGh(t);

  const free = ["mini", "studio"].map((name) => takeMachine(name, "/code/api")!);
  const tests = spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: "ignore" });
  const ended = once(tests, "close");
  const note = path.join(checkout, ".git/worktrees/a-card/hive-tests.txt");
  await until("the tests wait", () => existsSync(note));
  assert.match(await stands(), /^plan is waiting to run the tests, next in line, since \d\d:\d\d$/);
  free[1]!();
  await until("they run", () => readFileSync(note, "utf8").startsWith("running"));
  assert.match(await stands(), /^plan is running the tests on studio, since \d\d:\d\d$/);
  writeFileSync(path.join(homes.studio!, "go"), "");
  assert.equal((await ended)[0], 0);
  assert.match(await stands(), /^plan is running, since \d\d:\d\d$/);
});

/** Each row is where the tests run, and what puts them there. It gives back the PATH's folder or the machine's home, where `just` reads a file "totals" and waits for a file "go". */
const WHERE: [where: string, set: (t: TestContext, just: string) => string][] = [
  ["here", (t, just) => commands(t, { just: `HOME=$(dirname "$0"); ${just}` })],
  ["on another machine", otherMachine],
];

for (const [where, set] of WHERE) {
  test(`the watch says how many tests have ended ${where}, of how many they report, or else the last run that passed had`, async (t) => {
    const home = set(t, 'cat "$HOME/totals" >> "$HIVE_TESTS_REPORT"; printf "started a.test.ts\\npassed one\\nfailed two\\npassed three\\nended a.test.ts\\nstarted b.test.ts\\n" >> "$HIVE_TESTS_REPORT"; until [ -e "$HOME/go" ]; do sleep 0.05; done; echo passed >> "$HIVE_TESTS_REPORT"; exit "$(cat "$HOME/go")"');
    fakeGh(t);
    const { checkout } = repoWithFile(t);
    const card = makeWorktree(checkout, "A card");
    saveRun(newRun("A card", card.folder));
    t.after(lockRun(card.folder)!);
    const report = path.join(checkout, ".git/worktrees/a-card/hive-tests-report.txt");
    const watch = newWatch(checkout);
    const stands = async () => (await pass(watch))[0]!.text.replace(/ on mini|, since \d\d:\d\d/g, "");

    // The run that failed doesn't count, since it may have ended early.
    const runs = [["0", "", "3 so far, 1 failed"], ["1", "", "3 of about 4, 1 failed"], ["0", "", "3 of about 4, 1 failed"], ["0", "total 5\ntotal 2\n", "3 of 7, 1 failed"], ["0", "total 2\n", "3 so far, 1 failed"]] as const;
    for (const [code, totals, says] of runs) {
      rmSync(path.join(home, "go"), { force: true });
      writeFileSync(path.join(home, "totals"), totals);
      const tests = spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: "ignore" });
      const ended = once(tests, "close");
      await until("three have ended", () => existsSync(report) && readFileSync(report, "utf8").match(/^(passed|failed)/gm)?.length === 3);
      assert.equal(await stands(), `plan is running the tests: ${says}`);
      utimesSync(report, new Date(), new Date(2026, 0, 5, 14, 2));
      assert.equal(await stands(), `plan is running the tests: ${says}, none since 14:02`);
      writeFileSync(path.join(home, "go"), code);
      assert.equal((await ended)[0], Number(code));
    }
    assert.equal(await stands(), "plan is running");
    assert.deepEqual(logOf(checkout).map(({ event, tests }) => [event, tests]), ["passed", "failed", "passed", "passed", "passed"].flatMap((event) => [["started", undefined], [event, 4]]));
  });
}

/** Puts a date first on the PATH, whose clock is ahead by as many seconds as the function it gives back was last given. */
function clock(t: TestContext): (seconds: number) => void {
  const folder = commands(t, { date: 'echo "$(($(/bin/date "$@") + $(cat "$(dirname "$0")/ahead")))"' });
  const setAhead = (seconds: number) => save(path.join(folder, "ahead"), String(seconds));
  setAhead(0);
  return setAhead;
}

/** Leaves sleep 1003 in a process group of its own, and ends 3 seconds later. */
const LEAVER = `const left = require("node:child_process").spawn("sleep", ["1003"], { detached: true, stdio: "ignore" });
left.unref();
console.log(left.pid);
setTimeout(() => {}, 3000);`;

/** A just test that reports `reports`, and then waits for what its tests left running. It notes the processes in "left", and ends at once when there is a file "again". */
const wontEnd = (reports: string) => `[ ! -e "$HOME/again" ] || exit 0
printf "${reports}" >> "$HIVE_TESTS_REPORT"
sleep 1001 & echo $! >> "$HOME/left"
sh -c 'sleep 1002 & echo $!' >> "$HOME/left"
(trap "" TERM; exec sleep 1004) & echo $! >> "$HOME/left"
"${process.execPath}" -e '${LEAVER}' >> "$HOME/left"
touch "$HOME/waits"
wait`;

const NONE_FOR_LONG = "No test has reported for 10 minutes. So hive ends the run as failed, and stops these processes:\n";

const STILL_RUNNING = "These test files were still running:\n";

/** Each row is what a run hasn't done, what its tests report and how many that is, how many seconds later it still goes on and how many later it is ended, and what hive then says, with the files it names. */
const OVERDUE: [what: string, reports: string, tests: number, goesOn: number, ends: number, says: string, files: string[]][] = [
  ["hasn't ended a minute after its last test", "total 2\\nstarted test/hangs.test.ts\\npassed one\\npassed two\\n", 2, 30, 61, "Every test has reported, but a minute later the run still hadn't ended. So hive ends it as failed, and stops these processes:\n", []],
  [
    "has a test left and no report for 10 minutes",
    "total 2\\nstarted test/hangs.test.ts\\nstarted test/ends.test.ts\\nstarted test/also hangs.test.ts\\npassed one\\nended test/ends.test.ts\\n",
    1, 540, 601, NONE_FOR_LONG, ["test/hangs.test.ts", "test/also hangs.test.ts"],
  ],
];

for (const [where, set, what, reports, reported, goesOn, ends, says, files] of WHERE.flatMap((at) => OVERDUE.map((rule) => [...at, ...rule] as const))) {
  test(`a run ${where} that ${what} is stopped with all it started, and has failed`, async (t) => {
    const home = set(t, wontEnd(reports));
    const setAhead = clock(t);
    const before = uses().length;
    fakeGh(t);
    const { checkout } = repoWithFile(t);
    const card = makeWorktree(checkout, "A card");
    saveRun(newRun("A card", card.folder));
    t.after(lockRun(card.folder)!);
    const tests = spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    for (const output of [tests.stdout, tests.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
    let code: number | null | undefined;
    tests.on("close", (ended) => (code = ended));

    await until("only what the tests left is running", () => existsSync(path.join(home, "waits")));
    const left = readFileSync(path.join(home, "left"), "utf8").trim().split("\n");
    const running = () => left.filter((pid) => spawnSync("kill", ["-0", pid]).status === 0);
    t.after(() => {
      tests.kill("SIGKILL");
      for (const pid of running()) process.kill(Number(pid), "SIGKILL");
    });
    setAhead(goesOn);
    await setTimeout(2500); // It has looked again.
    assert.deepEqual([code, running()], [undefined, left]);
    assert.equal(left.length, 4);

    setAhead(ends);
    await until("the run ends", () => code !== undefined);
    assert.notEqual(code, 0);
    assert.ok(said.includes(says), said);
    await until("what the tests left is gone", () => running().length === 0); // The system may take a moment to clear them away.
    for (const n of [1001, 1002, 1003, 1004]) assert.match(said, new RegExp(`^  \\d+ sleep ${n}$`, "m"));
    const named = [...said.matchAll(new RegExp(`^${STILL_RUNNING}((?:  .+\n)*)`, "gm"))].map(([, list]) => list); // A shell may say after it that it was terminated.
    assert.deepEqual(named, files.length > 0 ? [files.map((file) => `  ${file}\n`).join("")] : [], said);
    assert.deepEqual(logOf(checkout).map(({ event, tests }) => [event, tests]), [["started", undefined], ["failed", reported]]);
    assert.equal(uses().length, before + 1, "it is counted");

    assert.equal(readTests(card.folder), null);
    assert.match((await pass(newWatch(checkout)))[0]!.text, /^plan is running, since \d\d:\d\d$/);
    const { rows } = lineOf((await macs()).map((mac) => ({ ...mac, since: 0 })));
    assert.notEqual(rows.find(({ name }) => name === "mini")?.state, "busy");
    if (where !== "here") assert.deepEqual(readdirSync(path.join(home, "hive-tests")), []);
    writeFileSync(path.join(home, "again"), "");
    assert.equal(hiveTest(card.folder).status, 0, "the next run goes there, and ends as its tests do"); // It would be 4 here, with another machine.
  });
}

const UNTIL_GO = "until [ -e go ]; do sleep 0.05; done";

/** Each row is another way to report that doesn't say that all the tests have ended. */
const REPORTS: [what: string, report: string][] = [
  ["they give no total", "passed\npassed\n"],
  ["more have ended than the total", "total 1\npassed\npassed\n"],
  ["only the total is reported", "total 2\n"],
];

test("a run in which no test has reported for 10 minutes is ended, whatever was reported before", async (t) => {
  commands(t, { just: UNTIL_GO });
  const setAhead = clock(t);
  const runs = REPORTS.map(([what, report]) => ({ what, report, ...startTest(t) }));
  for (const { what, doing } of runs) await until(`the tests run when ${what}`, () => doing() === "running the tests");
  for (const { report, checkout } of runs) appendFileSync(testsReport(checkout), report);
  await setTimeout(2500); // It has looked at them.
  setAhead(540);
  await setTimeout(2500);
  for (const { what, process: running } of runs) assert.equal(running.exitCode, null, what);
  setAhead(601);
  for (const { what, process: running, said } of runs) {
    await until(`the run ends when ${what}`, () => running.exitCode !== null);
    assert.notEqual(running.exitCode, 0, what);
    assert.ok(said().startsWith(NONE_FOR_LONG), `${what}: ${said()}`);
    assert.ok(!said().includes(STILL_RUNNING), `${what}: ${said()}`); // They report no files.
  }
});

/** Each row is what a run's tests report, 9 minutes apart. */
const GOES_ON: [what: string, reports: string[]][] = [
  ["each takes 9 minutes", ["total 4\npassed\n", "passed\n", "failed\n"]],
  ["they report nothing", []],
];

test("a run whose tests report within every 10 minutes, or never, is never stopped, however long it takes", async (t) => {
  commands(t, { just: UNTIL_GO });
  const setAhead = clock(t);
  const runs = GOES_ON.map(([what, reports]) => ({ what, reports, ...startTest(t) }));
  for (const { what, doing } of runs) await until(`the tests run when ${what}`, () => doing() === "running the tests");
  for (const turn of [0, 1, 2]) {
    for (const { reports, checkout } of runs) appendFileSync(testsReport(checkout), reports[turn] ?? "");
    await setTimeout(2500); // It has looked at them.
    setAhead((turn + 1) * 540);
    await setTimeout(2500);
  }
  for (const { what, process: running, checkout, said, ended } of runs) {
    assert.equal(running.exitCode, null, what);
    writeFileSync(path.join(checkout, "go"), "");
    assert.deepEqual([await ended, said()], [0, ""], what);
  }
});

test("what the tests print on another machine comes back byte for byte, without the counts", (t) => {
  // It prints for long enough that counts come in between, with a byte that is no text and marks like those of a count.
  const just = 'for n in 1 2 3 4 5 6; do echo passed >> "$HIVE_TESTS_REPORT"; printf "%s\\377\\036 7 \\0363" $n; sleep 0.4; done; printf "\\0369"';
  otherMachine(t, just);
  const { checkout } = repoWithFile(t);
  const { stdout } = spawnSync(process.execPath, [CLI, "test"], { cwd: checkout, encoding: "latin1" });
  assert.equal(stdout, `test on mini\n${[1, 2, 3, 4, 5, 6].map((n) => `${n}\xff\x1e 7 \x1e3`).join("")}\x1e9`);
  assert.equal(readFileSync(path.join(checkout, ".git/hive-tests-report.txt"), "utf8"), "passed\n".repeat(6));
});

test("a count that can't be saved here doesn't end the tests on the other machine", (t) => {
  const { checkout } = repoWithFile(t);
  otherMachine(t, `mkdir "${checkout}/.git/hive-tests-report.txt.new"; echo passed >> "$HIVE_TESTS_REPORT"; sleep 1.5; echo "to the end"`);
  const { status, stdout } = hiveTest(checkout);
  assert.deepEqual([status, stdout], [0, "test on mini\nto the end\n"]);
});

test("the count of an earlier run is gone before the checkout is packed for the next one", async (t) => {
  otherMachine(t, 'echo passed >> "$HIVE_TESTS_REPORT"');
  fakeGh(t);
  const { checkout } = repoWithFile(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("A card", card.folder));
  t.after(lockRun(card.folder)!);
  assert.equal(hiveTest(card.folder).status, 0);
  const folder = commands(t, { tar: 'touch "$(dirname "$0")/packs"; exec sleep 1000' });
  spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: "ignore" });
  await until("it packs", () => existsSync(path.join(folder, "packs")));
  assert.match((await pass(newWatch(checkout)))[0]!.text, /^plan is running the tests on mini, since \d\d:\d\d$/);
});

test("the watch says which machines can't run the tests, and why, until they can", async (t) => {
  const broken = 'case "$machine" in off) [ -e "$HOME/back" ] || { echo "a warning"; echo "Operation timed out" >&2; exit 255; };; bare) printf "#!/bin/sh\\nexit 1\\n" > "$SHELL";; esac';
  const homes = otherMachines(t, ["off", "mini"], "exit 0", broken);
  fakeGh(t);
  const { checkout } = repoWithFile(t);
  let watch = newWatch(checkout);
  const says = async () => (await pass(watch)).map(({ card, text, needsYou }) => [card, text, needsYou]);
  const down = [["off", "can't run the tests: Operation timed out", true]];
  let did = ["off: Can't run the tests"];

  t.after(lockWatch(checkout)!);
  assert.deepEqual(await says(), down);
  assert.deepEqual(cardsOf([checkout]).watch!.needs, [{ kind: "machine", name: "off", text: "Operation timed out" }], "the panel has it too");
  assert.ok(!existsSync(path.join(homes.mini!, "hive-tests")), "asking takes no place in the queue");
  assert.deepEqual(await says(), down);
  watch = newWatch(checkout);
  assert.deepEqual(await says(), down);
  assert.deepEqual(didOf(checkout), did, "the Dashboard is told once, also when the watch starts again");
  writeFileSync(path.join(homes.off!, "back"), "");
  assert.deepEqual([await says(), await says()], [[], []]);
  assert.deepEqual(didOf(checkout), did = [...did, "off: Can run the tests again"]);
  rmSync(path.join(homes.off!, "back"));
  assert.deepEqual(await says(), down);
  setEnv(t, "HIVE_TESTS_ON", "mini");
  assert.deepEqual(await says(), []);
  assert.deepEqual(didOf(checkout), [...did, "off: Can't run the tests"], "no one knows whether a machine that isn't asked can again");
  commands(t, { git: 'case "$machine" in mini) echo "xcrun: error: invalid active developer path" >&2; echo "More." >&2; exit 1;; esac; PATH="${PATH#*:}" exec git "$@"' });
  assert.deepEqual(await says(), [["mini", "can't run the tests: git doesn't work: xcrun: error: invalid active developer path", true]]);
  setEnv(t, "HIVE_TESTS_ON", "bare");
  assert.deepEqual(await says(), [["bare", "can't run the tests: just isn't installed, or isn't on the PATH of a login shell", true]]);
});

test("the panel says which machines are running tests, idle, or can't be reached", async (t) => {
  const homes = otherMachines(t, ["mini", "studio", "off"], 'until [ -e "$HOME/go" ]; do sleep 0.05; done', '[ "$machine" != off ] || { echo "Operation timed out" >&2; exit 255; }');
  const says = async () => (await macs()).map(({ name, state, text }) => `${name} is ${state}: ${text}`);
  const off = "off is unreachable: can't run the tests: Operation timed out";
  writeFileSync(path.join(homes.studio!, "load"), "9.00");
  const dead = path.join(homes.studio!, "hive-tests/1-1"); // As a power cut leaves a run.
  mkdirSync(dead, { recursive: true });
  writeFileSync(path.join(dead, "holder"), "1 some time ago\n");
  assert.deepEqual(await says(), ["mini is idle: idle", "studio is idle: idle", off]);

  const ended = once(spawn(process.execPath, [CLI, "test"], { cwd: repoWithFile(t).checkout, stdio: "ignore" }), "close");
  await until("only mini has the run", async () => (await says()).join() === ["mini is running: running tests", "studio is idle: idle", off].join());
  writeFileSync(path.join(homes.mini!, "go"), "");
  assert.equal((await ended)[0], 0);
  assert.deepEqual(await says(), ["mini is idle: idle", "studio is idle: idle", off]);
});

test("with no other machine named, the panel says that this computer is in use while tests run here, and the runs still go at once", async (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  setEnv(t, "HIVE_TESTS_ON", undefined);
  commands(t, { just: "touch began; until [ -e go ]; do sleep 0.05; done" });
  const began = ({ checkout }: Started) => existsSync(path.join(checkout, "began"));
  const goOn = ({ checkout }: Started) => writeFileSync(path.join(checkout, "go"), "");
  const here = () => lineOf([]).rows[0]!;
  assert.deepEqual([here().state, here().since], ["idle", null]);

  const first = startTest(t);
  await until("this computer is in use", () => here().state === "busy");
  assert.deepEqual([here().text, here().more], [path.basename(first.checkout), `${path.basename(first.checkout)}, in ${first.checkout}`]);
  assert.ok(here().since! > Date.now() - 60_000);
  await until("the first runs", () => began(first));
  const second = startTest(t);
  await until("the second runs, and doesn't wait", () => began(second));
  const bothRan = Date.now();
  goOn(first);
  assert.equal(await first.ended, 0);
  await until("this computer is in use by the second", () => here().more === `${path.basename(second.checkout)}, in ${second.checkout}`);
  assert.ok(here().state === "busy" && here().since! <= bothRan, "since it began, and not since the first ended");
  goOn(second);
  assert.equal(await second.ended, 0);
  assert.equal(here().state, "idle");
  assert.deepEqual(uses().map(({ waited }) => waited), [0, 0]);
});

test("the panel gets how busy each machine's processors and memory are, and one whose tools say nothing still stands as idle, while the watch asks for none", async (t) => {
  otherMachines(t, ["mini", "bare", "off"], "exit 0", '[ "$machine" != off ] || { echo "Operation timed out" >&2; exit 255; }');
  // As a machine of a kind that hive has no tools for.
  commands(t, { uname: '[ "$machine" != bare ] || { echo Plan9; exit; }; exec /usr/bin/uname "$@"' });
  const [mini, bare, off] = await macs(true);
  const { cpu, memory, pressure } = mini!.reading!;
  assert.deepEqual([mini!.state, bare!.state, off!.state], ["idle", "idle", "unreachable"]);
  assert.ok(cpu >= 0 && cpu <= 100 && memory > 0 && memory <= 100, `${cpu}% and ${memory}% are no shares`);
  assert.ok(process.platform === "darwin" ? ["normal", "warning", "critical"].includes(pressure!) : pressure === null);
  assert.deepEqual([bare!.reading, off!.reading], [null, null]);
  assert.deepEqual((await macs()).map(({ reading }) => reading), [undefined, undefined, undefined], "none unless asked");
  assert.ok((await askMachines()).every((asked) => !("readings" in asked)), "the watch asks for none");
});

/** A command that keeps a processor busy for half a second, in a process that another one waits for. */
const BUSY = `sh -c '"${process.execPath}" -e "while (Object.values(process.cpuUsage()).reduce((a, b) => a + b) < 500_000);"; true'`;

test("hive counts the processor time of each run, with all that it started, where it ran, how it ended, and the card when a step ran it", (t) => {
  otherMachine(t, `${BUSY}; sleep 1; printf "passed one\\npassed two\\n" >> "$HIVE_TESTS_REPORT"`);
  const { checkout } = repoWithFile(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("LAB-1 A title\n\nLink: https://linear.app/team/issue/LAB-1/a-title", card.folder));
  let free = lockRun(card.folder)!;
  assert.equal(hiveTest(card.folder).status, 0);
  free();
  freeHere();
  commands(t, { just: `${BUSY}; sleep 1; exit 1` });
  saveRun(newRun("A card of my own\n\nWith more to say.", card.folder));
  free = lockRun(card.folder)!;
  assert.equal(hiveTest(card.folder).status, 1);
  free();
  assert.equal(hiveTest(card.folder).status, 1); // By hand, since no step is running there.

  assert.deepEqual(uses().map(({ repo, on, passed, tests, card: its }) => [repo, on, passed, tests, its]), [
    ["repo", "mini", true, 2, { id: "LAB-1", title: "A title" }],
    ["repo", undefined, false, undefined, { id: null, title: "A card of my own" }],
    ["repo", undefined, false, undefined, undefined],
  ]);
  for (const { time, seconds, cpu } of uses()) {
    assert.equal(new Date(time).toISOString(), time);
    assert.ok(cpu > 0.45, `${cpu} seconds of processor time`); // Linux's sh rounds down, which can make it less than the half a second.
    assert.ok(seconds > cpu, `${seconds} seconds, for ${cpu} of processor time`);
  }
});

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

/** Each row is what hive can't save in its folder, and what is in the way of it there. */
const UNSAVED: [what: string, block: (folder: string) => void][] = [
  ["use can't be saved", (folder) => mkdirSync(path.join(folder, "compute.jsonl"))],
  ["note for the panel can't be saved", (folder) => writeFileSync(path.join(folder, "tests"), "")],
];

for (const [what, block] of UNSAVED) {
  test(`tests whose ${what} end as they would`, (t) => {
    commands(t, { just: "exit 3" });
    const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(home, { recursive: true }));
    setEnv(t, "HOME", home);
    setEnv(t, "HIVE_TESTS_ON", undefined);
    mkdirSync(path.join(home, ".hive"));
    block(path.join(home, ".hive"));
    assert.deepEqual(hiveTest(clonedRepo(t).checkout), { status: 3, stdout: "", stderr: "" });
  });
}

test("the log says which machine a step's tests ran on", (t) => {
  otherMachine(t, "exit 0");
  const { checkout } = repoWithFile(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("A card", card.folder));
  const free = lockRun(card.folder)!;
  assert.equal(hiveTest(card.folder).status, 0);
  freeHere();
  assert.equal(hiveTest(card.folder).status, 4);
  free();
  const commit = git(card.folder, "rev-parse", "HEAD");
  assert.deepEqual(
    logOf(checkout).map(({ event, on, commit: ranOn }) => [event, on, ranOn]),
    [["started", undefined, commit], ["passed", "mini", commit], ["started", undefined, commit], ["failed", undefined, commit]],
  );
});

test("the hook takes any time limit off a command, and keeps it in the foreground", (t) => {
  setEnv(t, "BASH_MAX_TIMEOUT_MS", "2147483647");
  const tool_input = { command: "git status && hive test", description: "Run the tests", timeout: 5000, run_in_background: true };
  const { stdout } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../src/no-limit.ts")], { input: JSON.stringify({ tool_input }), encoding: "utf8" });
  assert.deepEqual(JSON.parse(stdout), {
    hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { command: tool_input.command, description: tool_input.description, timeout: 2147483647 } },
  });
});
