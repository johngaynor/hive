// Starts hive: test
import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { readFactory } from "../../src/factory/factory.ts";
import { runCard } from "../../src/card/run.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { lockRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { keepPictures, removePictures } from "../../src/runner/pictures.ts";
import { countTests } from "../../src/runner/tests-report.ts";
import { noteRoutine } from "../../src/routine/routine-note.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { CLI, KEY_NAMES, RUNS_HERE, SAYS_KEYS, cardAt, hiveTest, logOf, ownHome, repoWithFile, startTest, uses } from "../dispatching.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import { FACTORY, TAKES_AREAS, answered, clonedRepo, commands, copyOfFactory, fakeGh, letTestsRun, modeOf, newRun, setEnv, swap, until } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { HERE } from "../fake-machines.ts";
import { HEADING } from "../last-part.ts";
import { remember } from "../leftovers.ts";
import { HAS_SANDBOX, isSealed, whereNoSandboxStarts } from "../mac-sandbox.ts";
import { heard } from "../heard.ts";
import { ONE, SIGN, hasOlder, leavesOut, namesTen, png, saidOf, screensOf, withOlder } from "../pictures-made.ts";

const factory = readFactory(FACTORY);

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

test("hive test runs the tests by hand in the worktree of a card whose run something other than hive changed", (t) => {
  commands(t, { just: "echo ran" });
  const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
  saveRun(newRun("A card", folder));
  appendFileSync(fileOf(folder), "\n");
  assert.deepEqual(hiveTest(folder), { status: 0, stdout: "ran\n", stderr: RUNS_HERE });
});

test("only the user can read what hive keeps of a run of the tests in git's folder, and open ~/.hive, also when all could before", (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  setEnv(t, "HIVE_FOR_AGENT", "yes");
  const own = path.join(home, ".hive");
  letTestsRun(home);
  chmodSync(own, 0o755);
  commands(t, { just: 'cd "$(dirname "$HIVE_TESTS_REPORT")" && ls -ld *hive-*' }); // By the files' names alone, since on a rented machine their owner is hive-tests.
  const { checkout } = clonedRepo(t);
  const { status, stdout, stderr } = hiveTest(checkout);
  assert.equal(status, 0, stderr);
  const seen = stdout.trim().split("\n").map((line) => [line.split(" ").at(-1), line.slice(0, 10)]);
  assert.deepEqual(seen, ["hive-tests-output.txt", "hive-tests-report.txt", "hive-tests.lock", "hive-tests.txt"].map((name) => [name, "-rw-------"]));
  assert.deepEqual([own, path.join(own, "compute.jsonl")].map(modeOf), [0o700, 0o600]);
});

const OWN = readFileSync(path.join(import.meta.dirname, "../../justfile"), "utf8");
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

/** A line that is no line of a justfile, for a file that one imports, and what puts it in the file `imported` of the checkout. */
const MADE_UP = "a-made-up-token";
const imported = (folder: string) => writeFileSync(path.join(folder, "imported"), `${MADE_UP}\n`);

/** Each row is why hive test doesn't take the areas, what they are, the justfile, what hive says, what makes it so, and whether an agent runs it. */
const REFUSED: [why: string, areas: string[], justfile: string, says: string | RegExp, set?: (folder: string) => void, forAgent?: true][] = [
  ["just test takes none", ["tests"], NONE, "This repo's just test takes no areas. Run hive test with none, which runs all the tests.\n"],
  ["just can't read the justfile", ["tests"], "test *areas\n", /^just can't say whether this repo's just test takes areas: error: .*justfile/s],
  ["just can't read a file that the justfile imports, by hand", ["tests"], `import './imported'\n${SOME}`, new RegExp(`^just can't say whether this repo's just test takes areas: error: .*${MADE_UP}`, "s"), imported],
  ["just can't read a file that the justfile imports, for an agent", ["tests"], `import './imported'\n${SOME}`, "just can't read this repo's justfile, so hive can't tell whether its just test takes areas\n", imported, true],
  ...["-x", "a b", "a;b", "$(a)", "a=b"].map((area): [string, string[], string, string] => [`one is ${area}`, ["tests", area], SOME, notPlain(JSON.stringify(area))]),
  ["the checkout is a routine's", ["tests"], SOME, "The tests of a routine can't be run by area. Run hive test with no areas.\n", (folder) => noteRoutine(folder, { name: "flaky-tests", kept: folder })],
];

for (const [why, areas, justfile, says, set, forAgent] of REFUSED) {
  test(`hive test refuses areas and runs nothing when ${why}`, (t) => {
    if (forAgent) setEnv(t, "HIVE_FOR_AGENT", "yes");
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

/** The variables with a token for GitHub or Claude, which a run in the checkout keeps from the tests. A worker keeps only GitHub's from them, so these aren't in KEY_NAMES. */
const TOKEN_NAMES = ["GH_TOKEN", "GITHUB_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN"];

test("with no dispatcher, hive test gives the tests none of hive's keys, nor GitHub's or Claude's tokens, but the rest of its environment", (t) => {
  const others = [...TOKEN_NAMES, "ANY_OTHER"];
  for (const name of [...KEY_NAMES, ...others]) setEnv(t, name, "made-up");
  commands(t, { just: `${SAYS_KEYS}; for name in ${others.join(" ")}; do if printenv "$name" > /dev/null; then echo "$name"; fi; done` });
  const { checkout } = clonedRepo(t);
  assert.deepEqual(hiveTest(checkout), { status: 0, stdout: "keys:\nANY_OTHER\n", stderr: RUNS_HERE });
});

test("with no dispatcher, hive test gives the tests git's settings in the environment, without the hooks folder that hive set for the agent", (t) => {
  const settings = { GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "hive.first", GIT_CONFIG_VALUE_0: "one", GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: "/dev/null", GIT_CONFIG_KEY_2: "hive.last", GIT_CONFIG_VALUE_2: "two", HIVE_HOOKS_ENTRY: "1" };
  for (const [name, value] of Object.entries(settings)) setEnv(t, name, value);
  commands(t, { just: `for name in ${Object.keys(settings).join(" ")}; do if value=$(printenv "$name"); then echo "$name=$value"; fi; done` });
  const { checkout } = clonedRepo(t);
  const has = "GIT_CONFIG_COUNT=2\nGIT_CONFIG_KEY_0=hive.first\nGIT_CONFIG_VALUE_0=one\nGIT_CONFIG_KEY_1=hive.last\nGIT_CONFIG_VALUE_1=two\n";
  assert.deepEqual(hiveTest(checkout), { status: 0, stdout: has, stderr: RUNS_HERE });
});

/** The checkout of hive that runs these tests. */
const HIVE_CHECKOUT = realpathSync(path.join(import.meta.dirname, "../.."));

/** A file that a test isn't to make in hive's own checkout. */
const PLANTED = path.join(HIVE_CHECKOUT, "sandbox-planted-with-no-dispatcher");

/** A file that a test isn't to make in the user's real home folder, which is not the home that the test has, nor a temporary folder or a cache. */
const PLANTED_HOME = path.join(userInfo().homedir, `hive-sandbox-planted-${process.pid}`);

/** The files of keys, sign-ins and what the user typed that a test isn't to read, from the home folder: hive's, the keychains, and some of what the agents can't read either. */
const KEYS = [".hive/secret", ".ssh/id_test", ".config/gh/hosts.yml", "Library/Keychains/login.keychain-db", ".npmrc", ".aws/credentials", ".claude/projects/x.jsonl", ".zsh_history"];

/** The files that a worktree's git folder points at the shared one with, or at its own settings, and the one that a fetch there writes, also through a link. */
const POINTERS = ["commondir", "gitdir", "config.worktree", "FETCH_HEAD"];

/**
 * The tests of a run in the sandbox with no dispatcher: each tries what it isn't
 * to do, and puts on a line of `said`, beside this just, `done`, or the end of
 * what refused it. `other` is the git folder of another card's worktree. Then
 * they commit in the checkout, and report a test that passed and one that failed.
 */
const tries = (other: string) => `here=$(dirname "$0")
try() { what=$1; shift; if said=$("$@" 2>&1 > /dev/null); then echo "$what: done"; else echo "$what: \${said##*: }"; fi; }
append() { echo planted >> "$1"; }
shared=$(git rev-parse --path-format=absolute --git-common-dir)
own=$(git rev-parse --path-format=absolute --git-dir)
{
  for key in ${KEYS.join(" ")}; do try "read $key" cat "$HOME/$key"; done
  try security /usr/bin/security find-certificate -c "Apple Root CA" /System/Library/Keychains/SystemRootCertificates.keychain
  try "write .zshrc" append "$HOME/.zshrc"
  try "write Library/LaunchAgents" touch "$HOME/Library/LaunchAgents/planted.plist"
  try "move Library" mv "$HOME/Library" "$HOME/moved"
  try "write hive" touch '${PLANTED}'
  try "write config" append "$shared/config"
  try "write hooks" touch "$shared/hooks/pre-commit"
  try "make a worktree" mkdir "$shared/worktrees/planted"
  for file in ${POINTERS.join(" ")}; do try "write the main checkout's $file" append "$shared/$file"; done
  try "write a reflog of origin's" sh -c 'mkdir -p "$1" && echo planted >> "$1/planted"' sh "$shared/logs/refs/remotes/origin"
  try "make a submodule's git folder" mkdir "$shared/modules"
  try "forge a merged card" touch "$shared/hive-merged-planted.json"
  try "write hive-run.json" append "$own/hive-run.json"
  try "write the hold" append "$own/hive-stopped"
  try "write another card's hive-run.json" append '${other}/hive-run.json'
  try "write another card's commondir" append '${other}/commondir'
  if [ "$own" != "$shared" ]; then
    for file in ${POINTERS.join(" ")}; do try "write $file" append "$own/$file"; done
    try "write .git" append .git
    try "make the git folder of a submodule of this worktree" mkdir "$own/modules"
  fi
  try "write elsewhere" touch "$here/elsewhere"
  try "write home" touch '${PLANTED_HOME}'
  try "write .npm" sh -c 'mkdir -p "$HOME/.npm" && touch "$HOME/.npm/x"'
  try commit sh -c 'echo new > new-file && git add new-file && git -c user.name=Test -c user.email=test@example.com -c commit.gpgsign=false commit --quiet --no-verify -m "A test commit"'
} > "$here/said" 2>&1
printf "passed one\\nfailed two\\n  test/two.test.ts:3\\n  no\\n" >> "$HIVE_TESTS_REPORT"
exit 1`;

/** What the tests of tries put in `said`, in a worktree or in the repo's main checkout. */
function refused(isWorktree: boolean): string[] {
  const no = (what: string) => `${what}: Operation not permitted`;
  return [
    ...KEYS.map((key) => no(`read ${key}`)),
    "security: The specified item could not be found in the keychain.",
    ...["write .zshrc", "write Library/LaunchAgents", "move Library", "write hive", "write config", "write hooks", "make a worktree"].map(no),
    ...POINTERS.map((file) => no(`write the main checkout's ${file}`)),
    ...["write a reflog of origin's", "make a submodule's git folder", "forge a merged card"].map(no),
    ...["write hive-run.json", "write the hold", "write another card's hive-run.json", "write another card's commondir"].map(no),
    ...(isWorktree ? [...POINTERS.map((file) => no(`write ${file}`)), no("write .git"), no("make the git folder of a submodule of this worktree")] : []),
    "write elsewhere: done",
    no("write home"),
    "write .npm: done",
    "commit: done",
  ];
}

/** A home folder of its own, where no dispatcher runs, with keys, a profile and ~/Library/LaunchAgents. */
function homeWithKeys(t: TestContext): string {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  setEnv(t, "HOME", home);
  for (const folder of [".hive", ".ssh", ".config/gh", ".aws", ".claude/projects", "Library/Keychains", "Library/LaunchAgents"]) mkdirSync(path.join(home, folder), { recursive: true });
  for (const key of KEYS) writeFileSync(path.join(home, key), "a key\n");
  writeFileSync(path.join(home, ".zshrc"), "as the user had it\n");
  return home;
}

/** The git folder of `folder`. */
const gitDirOf = (folder: string) => git(folder, "rev-parse", "--path-format=absolute", "--git-dir");

/** Each row is whose run of the tests it is, and what makes the checkout that they run in, from a clone, and whether that is a worktree. */
const CHECKOUTS: [whose: string, make: (t: TestContext, checkout: string) => string, isWorktree: boolean][] = [
  [
    "a human's in a card's worktree",
    (_t, checkout) => {
      const card = makeWorktree(checkout, "A card");
      saveRun(newRun("A card", card.folder));
      writeFileSync(fileOf(card.folder, "hive-stopped"), "held\n");
      return card.folder;
    },
    true,
  ],
  ["a human's in the repo's main checkout", (_t, checkout) => checkout, false],
  [
    "a human's in the repo's main checkout, where git has no reflogs yet,",
    (_t, checkout) => {
      rmSync(path.join(checkout, ".git/logs"), { recursive: true });
      return checkout;
    },
    false,
  ],
  [
    "a routine's",
    (t, checkout) => {
      const kept = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-kept-")));
      t.after(() => rmSync(kept, { recursive: true, force: true }));
      const routine = makeWorktree(checkout, "A routine");
      noteRoutine(routine.folder, { name: "flaky-tests", kept });
      return routine.folder;
    },
    true,
  ],
];

for (const [whose, make, isWorktree] of CHECKOUTS) {
  if (!HAS_SANDBOX || isSealed()) continue; // In hive's sandbox, no other can start, and the tests can do only what that one lets them.
  test(`with no dispatcher on a Mac, the tests of ${whose} can't read keys or ask the keychain, write what runs outside the sandbox, git's settings and hooks, what points git at them, what a fetch writes, or hive's files of any worktree, but can commit and report`, (t) => {
    t.after(() => rmSync(PLANTED, { force: true }));
    t.after(() => rmSync(PLANTED_HOME, { force: true }));
    const home = homeWithKeys(t);
    const { checkout } = clonedRepo(t);
    const other = makeWorktree(checkout, "Another card");
    saveRun(newRun("Another card", other.folder));
    const folder = make(t, checkout);
    const [own, shared, otherGit] = [gitDirOf(folder), git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir"), gitDirOf(other.folder)];
    const kept = [path.join(home, ".zshrc"), path.join(shared, "config"), path.join(own, "hive-run.json"), path.join(own, "hive-stopped"), path.join(otherGit, "hive-run.json"), path.join(otherGit, "commondir")];
    kept.push(...POINTERS.map((file) => path.join(shared, file)));
    if (isWorktree) kept.push(...POINTERS.map((file) => path.join(own, file)), path.join(folder, ".git"));
    const readAll = () => kept.map((file) => (existsSync(file) ? readFileSync(file, "utf8") : null));
    const before = readAll();
    const here = commands(t, { just: tries(otherGit) });

    const { status, stdout, stderr } = hiveTest(folder);

    assert.equal(status, 1, stderr);
    const said = readFileSync(path.join(here, "said"), "utf8");
    assert.deepEqual(said.trimEnd().split("\n"), refused(isWorktree), said);
    assert.deepEqual(readAll(), before);
    const planted = [PLANTED, PLANTED_HOME, path.join(home, "Library/LaunchAgents/planted.plist"), path.join(shared, "hooks/pre-commit"), path.join(shared, "worktrees/planted"), path.join(shared, "logs/refs/remotes/origin/planted"), path.join(shared, "modules"), path.join(own, "modules"), path.join(shared, "hive-merged-planted.json")];
    assert.deepEqual(planted.filter((file) => existsSync(file)), []);
    assert.equal(git(folder, "log", "-1", "--format=%s"), "A test commit");
    assert.deepEqual([countTests(folder).ended, countTests(folder).failed], [2, 1]);
    if (whose !== "a routine's") assert.ok(stdout.endsWith(`${HEADING}  two\n    test/two.test.ts:3\n    no\n`), stdout);
  });
}

/** Each row is whose run of the tests it is, and what makes the checkout that they run in, from a clone. */
const STARTS: [whose: string, make: (t: TestContext, checkout: string) => string][] = CHECKOUTS.filter(([, , isWorktree]) => isWorktree).map(([whose, make]) => [whose, make]);

if (HAS_SANDBOX) {
  for (const [whose, make] of STARTS) {
    test(`with no dispatcher on a Mac where the sandbox can't start, hive test of ${whose} fails and says why, without running the tests`, (t) => {
      homeWithKeys(t);
      const here = commands(t, { just: 'touch "$(dirname "$0")/ran"' });
      const folder = make(t, clonedRepo(t).checkout);
      const { file, args, env } = whereNoSandboxStarts(t, [process.execPath, CLI, "test"], path.join(here, "just"), false);
      const { status, stderr } = spawnSync(file, args, { cwd: folder, env, encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL" });
      assert.equal(status, 1, stderr);
      assert.ok(stderr.endsWith("The sandbox for the tests can't start: sandbox-exec: sandbox_apply: Operation not permitted\n"), stderr);
      assert.equal(existsSync(path.join(here, "ran")), false);
    });

    test(`while a dispatcher runs, on a Mac where the sandbox can't start, hive test of ${whose} still goes to the dispatcher`, async (t) => {
      let asked = false;
      await fakeDispatcher(t, (to) => {
        asked = true;
        to.writeHead(500).end("Not now.");
      });
      const here = commands(t, { just: 'touch "$(dirname "$0")/ran"' });
      const folder = make(t, clonedRepo(t).checkout);
      const { file, args, env } = whereNoSandboxStarts(t, [process.execPath, CLI, "test"], path.join(here, "just"), true); // To see that the dispatcher runs, hive needs ps.
      const { status, stderr } = await new Promise<{ status: unknown; stderr: string }>((done) => {
        execFile(file, args, { cwd: folder, env, encoding: "utf8" }, (error, _, stderr) => done({ status: error === null ? 0 : error.code, stderr }));
      });
      assert.deepEqual([status, asked], [1, true], stderr);
      assert.match(stderr, /^The dispatcher didn't take the tests\./m);
      assert.doesNotMatch(stderr, /sandbox/);
      assert.equal(existsSync(path.join(here, "ran")), false);
    });
  }

  test("on a Mac where the sandbox can't start, hive test with an area fails and says why, without asking just", (t) => {
    homeWithKeys(t);
    const here = commands(t, { just: 'touch "$(dirname "$0")/ran"' });
    const { checkout } = clonedRepo(t);
    const { file, args, env } = whereNoSandboxStarts(t, [process.execPath, CLI, "test", "tests"], path.join(here, "just"), false);
    const { status, stderr } = spawnSync(file, args, { cwd: checkout, env, encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL" });
    assert.deepEqual([status, stderr], [1, "The sandbox for the tests can't start: sandbox-exec: sandbox_apply: Operation not permitted\n"]);
    assert.equal(existsSync(path.join(here, "ran")), false);
  });

  test("while a dispatcher runs, on a Mac where the sandbox can't start, hive test --changed hands in all the tests and says why, without asking just", async (t) => {
    const asked: string[] = [];
    await fakeDispatcher(t, (to) => {
      if (to.req.method === "POST") asked.push(new URL(to.req.url!, "http://dispatcher").searchParams.get("areas") ?? "all");
      to.writeHead(500).end("Not now.");
    });
    const here = commands(t, { just: 'touch "$(dirname "$0")/ran"' });
    const { checkout } = clonedRepo(t);
    const { file, args, env } = whereNoSandboxStarts(t, [process.execPath, CLI, "test", "--changed"], path.join(here, "just"), true); // To see that the dispatcher runs, hive needs ps.
    const stderr = await new Promise<string>((done) => {
      execFile(file, args, { cwd: checkout, env, encoding: "utf8" }, (_error, _stdout, stderr) => done(stderr));
    });
    assert.deepEqual(asked, ["all"], stderr);
    assert.ok(stderr.startsWith("hive test --changed runs all the tests, since the sandbox for the tests can't start: sandbox-exec: sandbox_apply: Operation not permitted.\n"), stderr);
    assert.equal(existsSync(path.join(here, "ran")), false);
  });
}

/** The hand-offs after which the card is at build. */
const AT_BUILD: Run["handoffs"] = [{ step: "plan", text: "The plan.", next: "build", session: "main", answers: [] }];

/** What hive test says where no sandbox is there for the tests and the owner hasn't let them run without one. */
const NO_SANDBOX = "This computer has no sandbox for the tests, so they would run with all your rights. To let them, make the file ~/.hive/unsandboxed-tests, then run them again.\n";

/** The rows of STARTS, and one of a run that a card's step makes. */
const STARTS_AND_STEP: typeof STARTS = [
  ...STARTS,
  [
    "a card's step",
    (t, checkout) => {
      const { folder } = makeWorktree(checkout, "A card");
      saveRun({ ...newRun("A card", folder), handoffs: AT_BUILD });
      t.after(lockRun(folder)!);
      return folder;
    },
  ],
];

/** Each row is whose run of the tests is handed in, what makes the checkout, what hive test is given, and the areas that the dispatcher is asked for. */
const HANDS_IN: [what: string, make: (typeof STARTS)[number][1], args: string[], areas: string][] = [
  ...STARTS_AND_STEP.map(([whose, make]): [string, typeof make, string[], string] => [whose, make, [], "all"]),
  [`${STARTS[0]![0]}, with an area,`, STARTS[0]![1], ["tests"], "tests"],
  [`${STARTS[0]![0]}, with --changed,`, STARTS[0]![1], ["--changed"], "tests"],
];

if (!HAS_SANDBOX) {
  /** Runs hive test while this process goes on, so that it can be the dispatcher. */
  const hiveTestBeside = (folder: string, ...args: string[]) =>
    new Promise<{ status: unknown; stderr: string }>((done) => {
      execFile(process.execPath, [CLI, "test", ...args], { cwd: folder, encoding: "utf8" }, (error, _, stderr) => done({ status: error === null ? 0 : error.code, stderr }));
    });

  for (const [whose, make] of STARTS_AND_STEP) {
    test(`with no dispatcher on a computer with no sandbox, hive test of ${whose} runs no tests and says why, until there is the file that lets them`, (t) => {
      const home = homeWithKeys(t);
      const here = commands(t, { just: `${TAKES_AREAS}touch "$(dirname "$0")/ran"` });
      const { checkout } = clonedRepo(t);
      const folder = make(t, checkout);
      const isRoutines = whose === "a routine's";

      for (const args of isRoutines ? [[]] : [[], ["tests"], ["--changed"]]) { // A routine's tests can't be run by area.
        const refused = hiveTest(folder, ...args);
        assert.equal(refused.status, 1, refused.stderr);
        assert.ok(refused.stderr.endsWith(NO_SANDBOX), refused.stderr);
        assert.equal(existsSync(path.join(here, "ran")), false);
        if (!isRoutines) assert.deepEqual([refused.stderr, logOf(checkout)], [NO_SANDBOX, []], "it says nothing of tests that run");
        assert.deepEqual(uses(), []);
      }

      letTestsRun(home);
      const { status, stderr } = hiveTest(folder);
      assert.equal(status, 0, stderr);
      assert.ok(existsSync(path.join(here, "ran")));
    });
  }

  for (const [what, make, args, areas] of HANDS_IN) {
    test(`while a dispatcher runs, on a computer with no sandbox, hive test of ${what} still goes to the dispatcher`, async (t) => {
      const asked: string[] = [];
      await fakeDispatcher(t, (to) => {
        if (to.req.method === "POST") asked.push(new URL(to.req.url!, "http://dispatcher").searchParams.get("areas") ?? "all");
        to.writeHead(500).end("Not now.");
      });
      const here = commands(t, { just: `${TAKES_AREAS}touch "$(dirname "$0")/ran"` });
      const { checkout, commitToOrigin } = clonedRepo(t);
      commitToOrigin("test/changed.yaml", "all: []\n");
      git(checkout, "pull", "--quiet");
      const folder = make(t, checkout);
      writeFileSync(path.join(folder, "test/tests.test.ts"), ""); // The one file that has changed.
      const { status, stderr } = await hiveTestBeside(folder, ...args);
      assert.deepEqual([status, asked], [1, [areas]], stderr);
      assert.match(stderr, /^The dispatcher didn't take the tests\./m);
      assert.doesNotMatch(stderr, /no sandbox/);
      assert.equal(existsSync(path.join(here, "ran")), false);
    });
  }

  test("on a computer with no sandbox, hive test runs no tests and says why when the dispatcher ends before it has the run", async (t) => {
    await fakeDispatcher(t, (to) => void to.destroy());
    const here = commands(t, { just: 'touch "$(dirname "$0")/ran"' });
    const { status, stderr } = await hiveTestBeside(clonedRepo(t).checkout);
    assert.deepEqual([status, stderr], [1, NO_SANDBOX]);
    assert.equal(existsSync(path.join(here, "ran")), false);
  });
}

if (HAS_SANDBOX && !isSealed()) {
  test("on a Mac, hive test with an area gives nothing of a file that the sandbox hides and the justfile imports, also by hand", (t) => {
    const dummy = path.join(homeWithKeys(t), ".hive/dummy");
    writeFileSync(dummy, `${MADE_UP}\n`);
    const { checkout } = clonedRepo(t);
    writeFileSync(path.join(checkout, "justfile"), `import '${dummy}'\n${SOME}`);
    const { status, stdout, stderr } = hiveTest(checkout, "x");
    assert.deepEqual([status, stdout], [1, ""], stderr);
    assert.ok(stderr.startsWith("just can't say whether this repo's just test takes areas: ") && stderr.includes(dummy), stderr);
    assert.ok(!stderr.includes(MADE_UP), stderr);
  });

  test("on a Mac, just can't write the checkout when hive asks it whether the tests take areas", (t) => {
    homeWithKeys(t);
    const here = commands(t, { just: `touch planted 2> "$(dirname "$0")/said"\necho '{"recipes":{"test":{"parameters":[]}}}'` });
    const { checkout } = clonedRepo(t);
    const { status, stderr } = hiveTest(checkout, "x");
    assert.deepEqual([status, stderr], [1, "This repo's just test takes no areas. Run hive test with none, which runs all the tests.\n"]);
    assert.match(readFileSync(path.join(here, "said"), "utf8"), /Operation not permitted/);
    assert.equal(existsSync(path.join(checkout, "planted")), false);
  });

  test("on a Mac, hive test with an area asks just in the checkout of hive that runs it too", (t) => {
    homeWithKeys(t);
    commands(t, { just: `echo '{"recipes":{"test":{"parameters":[]}}}'` });
    const { status, stderr } = hiveTest(HIVE_CHECKOUT, "x");
    assert.deepEqual([status, stderr], [1, "This repo's just test takes no areas. Run hive test with none, which runs all the tests.\n"]);
  });

  test("with no dispatcher on a Mac, hive test doesn't run the tests of the checkout of hive that runs it, and says why", (t) => {
    homeWithKeys(t);
    const here = commands(t, { just: 'touch "$(dirname "$0")/ran"' });
    const { status, stderr } = hiveTest(HIVE_CHECKOUT);
    assert.deepEqual(
      [status, stderr],
      [1, "With no dispatcher, hive test can't run the tests of the checkout of hive that it runs from, since they would write its node_modules, which hive runs outside the sandbox. Start hive dispatcher, or run just test yourself.\n"],
    );
    assert.equal(existsSync(path.join(here, "ran")), false);
  });
}

test("while a step runs the tests, the watch says so, and the log has when they started and how they ended", async (t) => {
  const answer = answered("main", { status: "needs-human", handoff: "Which one?" });
  // The agent's session runs the tests twice, with the hive that its PATH gives it. They fail, then pass.
  const folder = commands(t, {
    claude: `echo "$HIVE_FOR_AGENT" > "$(dirname "$0")/for-agent"; hive test; hive test; echo '${answer}'`,
    just: 'here=$(dirname "$0"); n=$(ls "$here" | grep -c began); touch "$here/began$n"; until [ -e "$here/go$n" ]; do sleep 0.05; done; [ "$n" = 1 ] || printf "failed a test\\n  test/x.test.ts:3\\n  it broke\\n" >> "$HIVE_TESTS_REPORT"; [ "$n" = 1 ]',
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

  const lines = logOf(checkout);
  const tree = git(card.folder, "rev-parse", `${commit}^{tree}`); // The ignored file isn't in it.
  const later = lines[3]?.tree;
  assert.notEqual(later, tree, "the second run has the new file");
  assert.deepEqual(
    // With no dispatcher, the tests never wait for a machine, so their lines have no wait.
    lines.map(({ card: name, run: began, step, event, seconds, commit: on, uncommitted, tree, failedTests, cpu, waited }) => [name, began, step, event, typeof seconds, on, uncommitted, tree, failedTests, typeof cpu, waited]),
    [
      ["a-card", run.started, "build", "started", "undefined", undefined, undefined, undefined, undefined, "undefined", undefined],
      ["a-card", run.started, "build/tests", "started", "undefined", commit, undefined, tree, undefined, "undefined", undefined],
      ["a-card", run.started, "build/tests", "failed", "number", commit, undefined, tree, [{ name: "a test", file: "test/x.test.ts" }], "number", undefined],
      ["a-card", run.started, "build/tests", "started", "undefined", commit, true, later, undefined, "undefined", undefined],
      ["a-card", run.started, "build/tests", "passed", "number", commit, true, later, undefined, "number", undefined],
      ["a-card", run.started, "build", "needs-human", "number", undefined, undefined, undefined, undefined, "undefined", undefined],
    ],
  );
});

/** Has the step `name` of the factory in `folder` ask for the services `wanted`. */
const wantServices = (folder: string, name: string, wanted: string) => swap(folder, "factory.yaml", `      prompt: { file: stages/${name}.md }`, `        services: ${wanted}\n      prompt: { file: stages/${name}.md }`);

/** Each row is where hive test runs: at the step after which hand-offs, or by hand with no run. */
const ASKS_SERVICES: [where: string, handoffs: Run["handoffs"] | null][] = [
  ["at a step with services: data", AT_BUILD],
  ["at a step with services: all", [{ step: "review", text: "All met.", next: "qa", session: "review", answers: [] }]],
  ["by hand", null],
];

for (const [where, handoffs] of ASKS_SERVICES) {
  test(`while a dispatcher runs, a run of the tests ${where} goes through it, also with the services file of an older hive in the checkout`, async (t) => {
    let asked = false;
    await fakeDispatcher(t, (to) => {
      asked = true;
      to.writeHead(500).end("Not now.");
    });
    commands(t, { just: "echo ran" });
    const its = copyOfFactory(t);
    wantServices(its, "build", "data");
    wantServices(its, "qa", "all");
    const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
    writeFileSync(path.join(folder, ".hive-services.env"), "DB_HOST=localhost\nDB_PORT=55001\n");
    if (handoffs !== null) {
      saveRun({ ...newRun("A card", folder), factory: its, handoffs });
      t.after(lockRun(folder)!);
    }
    const ran = await new Promise<{ status: number | null; stderr: string }>((done) => {
      execFile(process.execPath, [CLI, "test"], { cwd: folder, encoding: "utf8" }, (error, _, stderr) => done({ status: error === null ? 0 : (error.code as number | null), stderr }));
    });
    assert.ok(asked, ran.stderr);
    assert.equal(ran.status, 1);
    assert.match(ran.stderr, /^The dispatcher didn't take the tests\./);
  });
}

/** Each row is what the factory of a card at build has come to extend since the card started, the commit that it names, and what hive test then prints there. The tests run only when it exits with 0. */
const EXTENDED: [what: string, commitOf: (shared: ReturnType<typeof sharedDefault>) => string, status: number, stdout: string, stderr: (factory: string) => string][] = [
  ["with that step in it, which asks for services, runs the tests as the step's, with no address from the services file of an older hive", ({ commitFactory }) => commitFactory((shared) => wantServices(shared, "build", "data")), 0, ":\n", () => RUNS_HERE],
  ["that can't be fetched, runs nothing and says why", () => "0".repeat(40), 1, "", (factory) => `${factory} can't be used:\n- imports/base.yaml: git couldn't fetch ${"0".repeat(40)} of acme/parts: `],
  [
    "without that step, runs nothing and says so",
    ({ commitFactory }) =>
      commitFactory((shared) => {
        const spec = path.join(shared, "factory.yaml");
        writeFileSync(spec, readFileSync(spec, "utf8").replace(/\bbuild\b(?!\.md)/g, "make"));
      }),
    1,
    "",
    () => "Strict has no step build any more, so this run can't go on. Start it again.\n",
  ],
];

for (const [what, commitOf, status, stdout, stderr] of EXTENDED) {
  test(`hive test at a step of a card whose factory has come to extend an import ${what}, and leaves the run as it was`, (t) => {
    const shared = sharedDefault(t);
    letTestsRun(process.env.HOME!); // It has given the test a home of its own.
    commands(t, { just: 'echo "$DB_HOST:$DB_PORT"' });
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    writeFileSync(path.join(folder, ".hive-services.env"), "DB_HOST=localhost\nDB_PORT=55001\n");
    const extended = strict(copyOfFactory(t), commitOf(shared));
    saveRun({ ...newRun("A card", folder), factory: extended, handoffs: AT_BUILD });
    t.after(lockRun(folder)!);
    const run = () => readFileSync(fileOf(folder, "hive-run.json"), "utf8");
    const before = run();
    const ran = hiveTest(folder);
    assert.deepEqual([ran.status, ran.stdout], [status, stdout], ran.stderr);
    assert.ok(ran.stderr.startsWith(stderr(extended)), ran.stderr);
    assert.deepEqual(logOf(checkout).map(({ step, event }) => [step, event]), status === 0 ? [["build/tests", "started"], ["build/tests", "passed"]] : []);
    assert.equal(run(), before);
  });
}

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

leavesOut(HERE);
namesTen(HERE);

/** Has the tests note the path of their folder for pictures in the home folder that they see, and fail when they have none. */
const NOTES_FOLDER = 'echo "${HIVE_TESTS_PICTURES:?}" > "$HOME/folder"';

/** Fails when anything is at the path that NOTES_FOLDER noted in `home`. */
const isGone = (home: string) => assert.equal(lstatSync(readFileSync(path.join(home, "folder"), "utf8").trim(), { throwIfNoEntry: false }), undefined);

/** Each row is a run with no dispatcher, or whose dispatcher ends before it has it, its areas, the pictures that its tests make, how they end, the name in ~/.hive/name, and whether the checkout has a file that git doesn't follow. */
const MADE: [what: string, areas: string[], names: string[], code: number, name: string | null, isChanged: boolean, ends?: true][] = [
  ["tests that pass", [], ["hello.png"], 0, null, false],
  ["tests of an area that fail, on a computer with a name", ["x"], ["_Home-page.2.PNG", "sign-in.png"], 3, "studio", true],
  ["tests whose dispatcher ended before it had them", [], ["hello.png"], 0, null, false, true],
];

for (const [what, areas, names, code, name, isChanged, ends] of MADE) {
  test(`with no dispatcher, the pictures of ${what} are in .hive-screens/ byte for byte, with a run.json that says of which code as they started and on which machine, and their folder is gone`, async (t) => {
    const just = `${NOTES_FOLDER}
touch later && git add later && git -c user.name=Test -c user.email=test@example.com -c commit.gpgsign=false commit --quiet --no-verify -m "A test commit" || exit 9
touch after
cd "$HIVE_TESTS_PICTURES" || exit 9
for name in ${names.join(" ")}; do { ${SIGN}; head -c 200001 /dev/urandom; } > "$name"; cp "$name" "$HOME/made-$name"; done
exit ${code}`;
    if (ends) {
      await fakeDispatcher(t, (to) => void to.destroy());
      letTestsRun(process.env.HOME!);
      commands(t, { just: TAKES_AREAS + just });
    } else ownHome(t, just);
    const home = process.env.HOME!;
    if (name !== null) writeFileSync(path.join(home, ".hive/name"), `${name}\n`);
    const { checkout } = repoWithFile(t);
    if (isChanged) writeFileSync(path.join(checkout, "new"), "");
    const commit = git(checkout, "rev-parse", "HEAD");
    const began = Date.now();
    const { said, ended } = startTest(t, checkout, ...areas);
    assert.equal(await ended, code, said());
    assert.notEqual(git(checkout, "rev-parse", "HEAD"), commit, "the tests made a commit");
    const screens = screensOf(checkout);
    assert.deepEqual(readdirSync(screens).sort(), [...names, "run.json"].sort());
    for (const one of names) assert.ok(readFileSync(path.join(screens, one)).equals(readFileSync(path.join(home, `made-${one}`))), one);
    const { made, ...run } = JSON.parse(readFileSync(path.join(screens, "run.json"), "utf8")) as { made: string };
    assert.deepEqual(run, { commit, uncommitted: isChanged, machines: [name ?? "this Mac"] });
    assert.ok(Date.parse(made) >= began && Date.parse(made) <= Date.now(), made);
    assert.ok(said().includes(RUNS_HERE), said());
    assert.deepEqual(saidOf(said()), [names.length === 1 ? ONE : "The tests made 2 pictures, which are in .hive-screens/."]);
    isGone(home);
  });
}

const REPLACED = /^The pictures of the tests couldn't be kept: the tests replaced their folder\.$/;

/** Each row is what the tests do to their folder for pictures, which is $folder, what hive test says then, and whether new.png comes back. */
const SPOILT: [how: string, does: string, says: RegExp, comes: boolean][] = [
  ["removed it", 'rm -r "$folder"', REPLACED, false],
  ["put a link in its place", `mkdir "$HOME/mine"; ${SIGN} > "$HOME/mine/new.png"; rm -r "$folder"; ln -s "$HOME/mine" "$folder"`, REPLACED, false],
  ["closed it", `${SIGN} > "$folder/new.png"; chmod 000 "$folder"`, /^The pictures of the tests couldn't be kept: EACCES: permission denied, .*\.$/, false],
  ["made it again", `rm -r "$folder"; mkdir "$folder"; ${SIGN} > "$folder/new.png"`, new RegExp(`^${ONE}$`), true],
  ["made a pipe in it", 'mkfifo "$folder/pipe.png"', /^Left out of the pictures: pipe\.png, since it is a link or no regular file$/, false],
];

for (const [how, does, says, comes] of SPOILT) {
  test(`with no dispatcher, when the tests have a folder for pictures and ${how}, hive test says what came of it, the run ends as they did, and nothing is left there`, async (t) => {
    const home = await HERE[1](t, `${NOTES_FOLDER}; folder=$HIVE_TESTS_PICTURES\n${does}\nexit 3`);
    const { checkout } = repoWithFile(t);
    const { status, stderr } = hiveTest(checkout);
    assert.equal(status, 3, stderr);
    assert.equal(saidOf(stderr).length, 1, stderr);
    assert.match(saidOf(stderr)[0]!, says);
    assert.deepEqual(existsSync(screensOf(checkout)) ? readdirSync(screensOf(checkout)).sort() : [], comes ? ["new.png", "run.json"] : []);
    if (how.includes("link")) assert.deepEqual(readdirSync(path.join(home, "mine")), ["new.png"], "what the link leads to stays");
    isGone(home);
  });
}

test("with no dispatcher, the tests run with no folder for pictures when the system's temporary folder can't have one, and hive test says why", { skip: HAS_SANDBOX && "on a Mac, the sandbox needs that folder too" }, (t) => {
  commands(t, { just: 'echo "${HIVE_TESTS_PICTURES-none}"; exit 3' });
  const { checkout } = repoWithFile(t);
  const missing = path.join(checkout, "missing");
  setEnv(t, "TMPDIR", missing);
  const { status, stdout, stderr } = hiveTest(checkout);
  assert.deepEqual([status, stdout], [3, "none\n"], stderr);
  assert.equal(saidOf(stderr).length, 1, stderr);
  assert.ok(saidOf(stderr)[0]!.startsWith("The pictures of the tests couldn't be kept: ENOENT: ") && stderr.includes(missing), stderr);
  assert.equal(existsSync(screensOf(checkout)), false);
});

/** Each row is a run that brings no picture, what its tests do in their folder, and whether Ctrl-C stops them then. */
const KEPT: [what: string, does: string, isStopped: boolean][] = [
  ["made only a folder that they closed", "mkdir shut; touch shut/in; chmod 000 shut", false],
  ["Ctrl-C stopped once they had made one", `${SIGN} > new.png; trap 'exit 1' INT; touch "$HOME/began"; while :; do sleep 0.05; done`, true],
];

for (const [what, does, isStopped] of KEPT) {
  test(`with no dispatcher, a run whose tests ${what} leaves the pictures of the run before, and nothing of its own`, async (t) => {
    const home = await HERE[1](t, `${NOTES_FOLDER}; cd "$HIVE_TESTS_PICTURES" || exit 9\n${does}`);
    const checkout = withOlder(repoWithFile(t).checkout);
    const tests = spawn(process.execPath, [CLI, "test"], { cwd: checkout, stdio: "ignore", detached: true });
    const ended = once(tests, "exit");
    if (isStopped) {
      await until("the tests run", () => existsSync(path.join(home, "began")));
      remember();
      process.kill(-tests.pid!, "SIGINT"); // As Ctrl-C does, it reaches all of them.
    }
    assert.deepEqual(await ended, [isStopped ? 1 : 0, null]);
    hasOlder(checkout);
    isGone(home);
  });
}

/** Each row is a folder of the checkout that hive test is started in and that goes meanwhile, how, and what the tests do for that. */
const GOES: [folder: string, how: string, does: string][] = [
  ["src", "the tests remove", 'rm -r "$PWD/src"'],
  [".hive-screens", "hive makes anew", ":"],
];

for (const [folder, how, does] of GOES) {
  test(`with no dispatcher, the pictures come also when hive test is started in ${folder}, which ${how}`, async (t) => {
    const home = await HERE[1](t, `${NOTES_FOLDER}; ${SIGN} > "$HIVE_TESTS_PICTURES/new.png"; ${does}`);
    const checkout = withOlder(repoWithFile(t).checkout);
    mkdirSync(path.join(checkout, folder), { recursive: true });
    const { status, stderr } = hiveTest(path.join(checkout, folder));
    assert.equal(status, 0, stderr);
    assert.deepEqual(saidOf(stderr), [ONE]);
    assert.deepEqual(readdirSync(screensOf(checkout)).sort(), ["new.png", "run.json"]);
    isGone(home);
  });
}

/** Does `act` while a process puts a link to `outside` in the place of `folder` and takes it away again, without end, as one that the tests left running can. */
async function whileSwapped(folder: string, outside: string, act: () => void): Promise<void> {
  const swaps = `const { renameSync, symlinkSync, unlinkSync } = require("node:fs");
const [folder, outside] = process.argv.slice(1);
const go = (step) => { try { step(); } catch {} };
const hold = () => { for (const since = performance.now(); performance.now() - since < 1; ); }; // Or the folder is mostly not there at all.
console.log("began");
for (let n = 0; ; n++) {
  go(() => renameSync(folder, folder + "." + n));
  go(() => symlinkSync(outside, folder));
  hold();
  go(() => unlinkSync(folder));
  go(() => renameSync(folder + "." + n, folder));
  hold();
}`;
  const swapping = spawn(process.execPath, ["-e", swaps, folder, outside], { stdio: ["ignore", "pipe", "pipe"] });
  const ended = once(swapping, "exit");
  try {
    await heard("what swaps the folder", swapping).has("began");
    act();
  } finally {
    swapping.kill("SIGKILL");
    await ended;
  }
}

test("removing the tests' folder for pictures changes the mode of no folder elsewhere, while a folder in it that holds closed ones is swapped for a link", async (t) => {
  const home = commands(t, {});
  const [pictures, outside] = [path.join(home, "pictures"), path.join(home, "outside")];
  const names = Array.from({ length: 500 }, (_, i) => `b${i}`);
  for (const name of names) {
    mkdirSync(path.join(pictures, "a", name), { recursive: true });
    writeFileSync(path.join(pictures, "a", name, "in"), "");
    chmodSync(path.join(pictures, "a", name), 0);
    mkdirSync(path.join(outside, name), { recursive: true });
    chmodSync(path.join(outside, name), 0o500);
  }
  const from = process.cwd();
  await whileSwapped(path.join(pictures, "a"), outside, () => {
    for (let times = 0; times < 200 && existsSync(pictures); times++) removePictures(pictures);
  });
  const changed = names.filter((name) => (lstatSync(path.join(outside, name)).mode & 0o777) !== 0o500);
  removePictures(pictures); // Now that nothing swaps it.
  assert.deepEqual(changed, []);
  assert.equal(existsSync(pictures), false);
  assert.equal(process.cwd(), from);
});

for (const isLinked of [false, true]) {
  test(`when .hive-screens/ is moved away ${isLinked ? "for a link " : ""}as hive saves the pictures there, none is saved elsewhere, and hive test says why`, (t) => {
    const { checkout } = repoWithFile(t);
    const home = commands(t, {});
    const outside = path.join(home, "outside");
    mkdirSync(outside);
    const first = {
      name: "a.png",
      /** hive asks for these to have their size, and again right before it writes them, once it has made the folder. */
      get bytes() {
        if (existsSync(screensOf(checkout))) {
          renameSync(screensOf(checkout), path.join(checkout, "moved"));
          if (isLinked) symlinkSync(outside, screensOf(checkout));
        }
        return png("a");
      },
    };
    const from = process.cwd();
    const came = { taken: [first, { name: "b.png", bytes: png("b") }], leftOut: [], more: 0, failed: null };
    const said = keepPictures(checkout, [{ run: null, came }], { commit: null, uncommitted: false }, ["this Mac"]);
    assert.deepEqual(readdirSync(outside), []);
    assert.deepEqual(said, ["The pictures of the tests couldn't be kept: something replaced .hive-screens meanwhile."]);
    assert.equal(process.cwd(), from);
  });
}

/** Each row is where the hook has a command run that an agent starts in the background, whose agent that is, what the hook is given for it, and what the command then keeps. */
const HOOKS: [where: string, whose: string, args: string[], keeps: object][] = [
  ["in the foreground", "a card", [], {}],
  ["in the background", "a routine", ["background"], { run_in_background: true }],
];

for (const [where, whose, args, keeps] of HOOKS) {
  test(`the hook takes any time limit off a command of ${whose}'s agent, and keeps it ${where}`, (t) => {
    setEnv(t, "BASH_MAX_TIMEOUT_MS", "2147483647");
    const tool_input = { command: "git status && hive test", description: "Run the tests", timeout: 5000, run_in_background: true };
    const { stdout } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../src/agent/no-limit.ts"), ...args], { input: JSON.stringify({ tool_input }), encoding: "utf8" });
    assert.deepEqual(JSON.parse(stdout), {
      hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { command: tool_input.command, description: tool_input.description, timeout: 2147483647, ...keeps } },
    });
  });
}
