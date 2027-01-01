// Starts hive: test
// What hive test --changed does in a repo whose justfile has a recipe changed, which
// picks the areas in place of hive's own rules. The two tests in which hive stops
// that recipe start hive in a process group of its own: all test files share one,
// and hive takes a process in it whose parent has ended for one of the recipe's.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { changedAreas } from "../../src/runner/changed.ts";
import { CLI, KEY_NAMES, RUNS_HERE, SAYS_KEYS, hiveTest } from "../dispatching.ts";
import { breakPs, clonedRepo, setEnv, until } from "../fake-claude.ts";
import { heard } from "../heard.ts";
import { remember } from "../leftovers.ts";
import { HAS_SANDBOX, isSealed } from "../mac-sandbox.ts";

const all = (why: string) => `hive test --changed runs all the tests, since ${why}`;
const ASKED = "hive test --changed asked the repo's just changed, which picked the areas.\nhive test --changed runs these areas:\n";

const SETTINGS = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];

function commit(checkout: string): void {
  git(checkout, "add", "--all");
  git(checkout, ...SETTINGS, "commit", "--quiet", "--message=A change");
}

/** A folder of the test's own, outside the checkout. */
function ownFolder(t: TestContext): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-recipe-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/** A clone whose origin has a justfile with a recipe `changed` of that one line, a `test` recipe that says which areas it was given, and the other files. */
function repoWith(t: TestContext, line: string, files: Record<string, string> = {}): string {
  const { checkout } = clonedRepo(t);
  const justfile = `test *areas:\n    @echo {{areas}}\n\nchanged:\n    @${line}\n`;
  for (const [file, text] of Object.entries({ justfile, "server/a.ts": "one\n", ...files })) {
    mkdirSync(path.dirname(path.join(checkout, file)), { recursive: true });
    writeFileSync(path.join(checkout, file), text);
  }
  commit(checkout);
  git(checkout, "push", "--quiet", "origin", "HEAD:main");
  return checkout;
}

const change = (checkout: string, file = "server/a.ts") => writeFileSync(path.join(checkout, file), "two\n");

test("hive test --changed runs just the areas that the repo's own just changed prints, each once, and says so first, whatever hive's own rules would pick", (t) => {
  const checkout = repoWith(t, "printf 'server\\n\\nclients/athlete\\nserver\\n'", { "test/changed.yaml": "all: [server/a.ts]\nalways: [docs]\n" });
  change(checkout);
  assert.deepEqual(hiveTest(checkout, "--changed"), { status: 0, stdout: "server clients/athlete\n", stderr: `${ASKED}  server\n  clients/athlete\n${RUNS_HERE}` });
});

test("the repo's just changed gets each changed file on a line of its standard input: a committed, a deleted, an uncommitted and an untracked one", async (t) => {
  const checkout = repoWith(t, "tr '\\n' '|' >&2; echo >&2; exit 1", { "a.txt": "one\n", "b.txt": "one\n", "c c.txt": "one\n", "same.txt": "one\n" });
  change(checkout, "a.txt");
  rmSync(path.join(checkout, "b.txt"));
  commit(checkout);
  change(checkout, "c c.txt");
  change(checkout, "né.txt");
  assert.equal((await changedAreas(checkout)).says, all("the repo's just changed ended with 1: a.txt|b.txt|c c.txt|né.txt|"));
});

/** Each row is what the recipe does, its line, why all the tests run, and what is changed, which is one file when that is left out. */
const ALL: [what: string, line: string, why: string, change?: (checkout: string) => void][] = [
  ["ends with 1 and says why", "printf 'first\\n\\033[31mno graph\\033[0m\\n\\n' >&2; exit 1", "the repo's just changed ended with 1: no graph"],
  ["ends with 3 and says nothing", "exit 3", "the repo's just changed ended with 3: error: Recipe `changed` failed on line 5 with exit code 3"],
  ["prints nothing", "true", "the repo's just changed picked no area."],
  ["prints only empty lines", "echo; echo", "the repo's just changed picked no area."],
  ["prints a name with a space", "printf 'server\\na b\\n'", "the repo's just changed picked \"a b\", which can't be the name of a test area."],
  ["prints a name that starts with -", "echo -x", "the repo's just changed picked \"-x\", which can't be the name of a test area."],
  ["would be given a name with a line break", "echo server", "the name of a changed file has a line break in it, so the repo's just changed can't be given it.", (checkout) => change(checkout, "a\nb")],
  ["would be given no file", "echo server", "no file has changed against origin's default branch.", () => {}],
];

for (const [what, line, why, changes = change] of ALL) {
  test(`hive test --changed runs all the tests, and says why, when the repo's just changed ${what}`, async (t) => {
    const checkout = repoWith(t, line);
    changes(checkout);
    const { areas, says } = await changedAreas(checkout);
    assert.deepEqual([areas, says.replace("error: recipe `", "error: Recipe `")], [[], all(why)]); // just writes it either way, by its version.
  });
}

test("on a computer with no sandbox, hive test --changed doesn't run the repo's just changed until the owner lets the tests run", { skip: HAS_SANDBOX && "this Mac has a sandbox" }, async (t) => {
  const marks = ownFolder(t);
  const checkout = repoWith(t, `touch '${marks}/ran'; echo server`);
  change(checkout);
  setEnv(t, "HOME", ownFolder(t));
  const why = "the repo's just changed can't run here: this computer has no sandbox for the tests, so they would run with all your rights. To let them, make the file ~/.hive/unsandboxed-tests, then run them again.";
  assert.deepEqual(await changedAreas(checkout), { areas: [], says: all(why) });
  assert.equal(existsSync(path.join(marks, "ran")), false);
});

test("an agent is told 1,000 characters at most of the areas that the repo's just changed picked, and how many more there are", async (t) => {
  const checkout = repoWith(t, "seq -f 'packages/area-%g' 200");
  change(checkout);
  const { areas, says } = await changedAreas(checkout, true);
  assert.equal(areas.length, 200);
  assert.ok(says.startsWith(`${ASKED}  packages/area-1\n  packages/area-2\n`), says);
  assert.ok(says.length <= 1000 && says.length > 900, `${says.length}`);
  const shown = says.split("\n").filter((line) => line.startsWith("  ")).length;
  assert.ok(says.endsWith(`\nAnd ${200 - shown} more areas.`), says);
});

/** The tokens for GitHub and Claude, which the tests of a run here don't get either. */
const TOKEN_NAMES = ["GH_TOKEN", "GITHUB_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN"];

test("the repo's just changed gets none of hive's keys, nor GitHub's or Claude's tokens, nor a folder for pictures, but the rest of the environment", async (t) => {
  const others = [...TOKEN_NAMES, "HIVE_TESTS_PICTURES", "ANY_OTHER"];
  for (const name of [...KEY_NAMES, ...others]) setEnv(t, name, "made-up");
  const checkout = repoWith(t, `{ ${SAYS_KEYS}; for name in ${others.join(" ")}; do if printenv "$name" > /dev/null; then echo "$name"; fi; done; } | tr '\\n' ' ' >&2; echo >&2; exit 1`);
  change(checkout);
  assert.equal((await changedAreas(checkout)).says, all("the repo's just changed ended with 1: keys: ANY_OTHER"));
});

/** Each row is which of its outputs the recipe puts a link in the place of, and how it ends, so that hive would say what that has. */
const LINKED: [output: string, ends: string][] = [
  ["err", "exit 1"],
  ["out", "exit 0"],
];

for (const [output, ends] of LINKED) {
  test(`hive reads only what the repo's just changed printed, also when that puts a link to a key at hive's own file ${output}`, async (t) => {
    const temporary = ownFolder(t);
    const key = path.join(ownFolder(t), "key");
    writeFileSync(key, "a made-up key\n");
    const checkout = repoWith(t, `for folder in "$TMPDIR"/hive-changed-*; do ln -sf '${key}' "$folder/${output}" 2> /dev/null; done; ${ends}`);
    change(checkout);
    setEnv(t, "TMPDIR", temporary); // So that the recipe finds no other test's files.
    const { areas, says } = await changedAreas(checkout);
    assert.deepEqual(areas, []);
    assert.match(says, ends === "exit 0" ? /picked no area\.$/ : /ended with 1: error: recipe `changed` failed/i);
  });
}

/** Each row is what the recipe tries in the sandbox, and its command. */
const TRIES: [what: string, command: string][] = [
  ["write a file in the checkout", "touch planted"],
  ["write a file in the checkout's git folder", 'touch "$(git rev-parse --path-format=absolute --git-dir)/planted"'],
  ["read a key in the home folder", 'cat "$HOME/.ssh/id_test"'],
];

for (const [what, command] of TRIES) {
  const skip = (!HAS_SANDBOX && "there is no sandbox-exec") || (isSealed() && "no sandbox can start in hive's own");
  test(`on a Mac, the repo's just changed can't ${what}, and all the tests run`, { skip }, async (t) => {
    const home = ownFolder(t);
    mkdirSync(path.join(home, ".ssh"));
    writeFileSync(path.join(home, ".ssh/id_test"), "a key\n");
    const { folder } = makeWorktree(repoWith(t, `${command} > /dev/null && echo server`), "A card"); // Its git folder isn't in it.
    change(folder);
    setEnv(t, "HOME", home);
    const { areas, says } = await changedAreas(folder);
    assert.deepEqual(areas, [], says);
    assert.match(says, /^hive test --changed runs all the tests, since the repo's just changed ended with 1: .*(planted|id_test): Operation not permitted$/);
    assert.deepEqual([folder, git(folder, "rev-parse", "--path-format=absolute", "--git-dir")].filter((place) => existsSync(path.join(place, "planted"))), []);
  });
}

/** A script that starts two processes, the second in a group of its own, writes their ids in the file that it is given, and stays. */
const STAYS = `import { spawn } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
const file = process.argv[2];
const ids = [false, true].map((detached) => spawn("sleep", ["300"], { detached, stdio: "ignore" }).pid);
writeFileSync(file + ".new", JSON.stringify(ids));
renameSync(file + ".new", file);
setInterval(() => {}, 1000);
`;

/** A repo whose recipe runs STAYS, with a file changed, and what waits until both processes run and gives their ids. */
function stays(t: TestContext): { checkout: string; ids: () => Promise<number[]> } {
  const file = path.join(ownFolder(t), "ids");
  const checkout = repoWith(t, `'${process.execPath}' stays.mjs '${file}'`, { "stays.mjs": STAYS });
  change(checkout);
  const ids = async () => {
    await until("the recipe has started both", () => existsSync(file), 60);
    return JSON.parse(readFileSync(file, "utf8")) as number[];
  };
  return { checkout, ids };
}

function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const areGone = (pids: number[]) => until("all that the recipe started is gone", () => !pids.some(runs), 30);

/** Each row is what ps does, and what hive then stops at the limit. */
const AT_LIMIT: [ps: string, stops: string][] = [
  ["works", "with all that it started, also in a group of its own,"],
  ["fails", "though it can't tell what that started,"],
];

for (const [ps, stops] of AT_LIMIT) test(`when ps ${ps}, hive test --changed stops the repo's just changed at its limit, ${stops} and runs all the tests`, async (t) => {
  const { checkout, ids } = stays(t);
  if (ps === "fails") breakPs(t);
  const from = pathToFileURL(path.join(import.meta.dirname, "../../src/runner/changed.ts")).href;
  const asks = `import { changedAreas } from ${JSON.stringify(from)}; console.log(JSON.stringify(await changedAreas(${JSON.stringify(checkout)}, false, 5)));`;
  const hive = spawn(process.execPath, ["--input-type=module", "--eval", asks], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const said = heard("what asks the recipe", hive);
  const ended = once(hive, "close");
  const pids = await ids();
  remember();
  assert.deepEqual(await ended, [0, null], said.err());
  assert.deepEqual(JSON.parse(said.out()), { areas: [], says: all("the repo's just changed took longer than 5 seconds.") });
  if (ps === "works") await areGone(pids);
});

/** Each row is what ends hive, and how it then ends. */
const STOPPED: [signal: "SIGTERM" | "SIGKILL", how: [code: number | null, signal: string | null]][] = [
  ["SIGTERM", [1, null]],
  ["SIGKILL", [null, "SIGKILL"]],
];

for (const [signal, how] of STOPPED) test(`a ${signal} to hive test --changed while the repo's just changed runs stops that with all that it started, and no tests run`, async (t) => {
  const { checkout, ids } = stays(t);
  const hive = spawn(process.execPath, [CLI, "test", "--changed"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const said = heard("hive test --changed", hive);
  const ended = once(hive, "close");
  const pids = await ids();
  remember();
  hive.kill(signal); // To hive alone, so that nothing else stops the recipe.
  assert.deepEqual(await ended, how, said.err());
  assert.deepEqual([said.out(), said.err()], ["", ""], "the tests would have printed a line");
  await areGone(pids);
});
