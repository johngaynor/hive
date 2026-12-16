import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git, lockRun, saveRun } from "../src/store.ts";
import { takeTestsScript } from "../src/tests.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CLI, NONE_RUNS, hiveTest, logOf, ownHome, repoWithFile, startTest } from "./dispatching.ts";
import { commands, newRun, until } from "./fake-claude.ts";
import { freeHere, onRun, otherMachine } from "./fake-machines.ts";
import { remember } from "./leftovers.ts";

test("with a run going here, the tests run on the machine in HIVE_TESTS_ON, on the checkout as it stands, and only those of the areas it is given", (t) => {
  const home = otherMachine(t, "git status --porcelain; git log --format=%s; ls; cat kept 'a new file'; exit 3");
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, ".gitignore"), "ignored\n");
  for (const name of ["kept", "gone"]) writeFileSync(path.join(checkout, name), "as committed\n");
  git(checkout, "add", "-A");
  git(checkout, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "Some files");
  rmSync(path.join(checkout, "gone"));
  for (const name of ["kept", "a new file", "ignored"]) writeFileSync(path.join(checkout, name), `${name}, not committed\n`);
  const before = git(checkout, "status", "--porcelain");

  const { status, stdout, stderr } = hiveTest(checkout, "check", "step"); // The first is also what take-tests.sh is given when it is to run none.
  assert.deepEqual([status, stderr], [3, `${NONE_RUNS}Running the tests on mini.\n`]);
  assert.equal(stdout, "test check step on mini\nThe checkout as it stood\na new file\njustfile\nkept\nkept, not committed\na new file, not committed\n");
  assert.equal(git(checkout, "status", "--porcelain"), before);
  assert.deepEqual(readdirSync(path.join(home, "hive-tests")), [], "it leaves nothing there");
});

test("a hive from before an update, which gives take-tests.sh only the machine's name, has it run all the tests", async (t) => {
  ownHome(t, 'echo "just was given: $*"; exit 3');
  const { checkout } = repoWithFile(t);
  const files = execFileSync("tar", ["-czf", "-", "-C", checkout, "justfile"]);
  const script = spawn("bash", ["-c", takeTestsScript(), "hive", "mini"], { stdio: ["pipe", "pipe", "pipe"] });
  let said = "";
  for (const output of [script.stdout, script.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
  script.stdin.on("error", () => {}); // It may end without reading it all.
  script.stdin.write(`${files.length}\n`);
  script.stdin.write(files); // It stays open, since the script stops the tests when it ends.
  const [code] = await once(script, "close");
  assert.equal(code, 3, said);
  assert.match(said, /^just was given: test$/m);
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

test("tests that exit with ssh's own code for a lost connection have failed, and don't run again here", (t) => {
  otherMachine(t, "exit 255");
  const { status, stdout } = hiveTest(repoWithFile(t).checkout);
  assert.deepEqual([status, stdout], [1, "test on mini\n"]);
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
