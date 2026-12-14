import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import type { Entry } from "../src/log.ts";
import { readFactory } from "../src/factory.ts";
import { runCard } from "../src/run.ts";
import { saveRun, lockRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { answered, clonedRepo, fakeGh, newRun, setEnv } from "./fake-claude.ts";

const CLI = path.join(import.meta.dirname, "../src/cli.ts");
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

test("the hook takes any time limit off a command, and keeps it in the foreground", (t) => {
  setEnv(t, "BASH_MAX_TIMEOUT_MS", "2147483647");
  const tool_input = { command: "git status && hive test", description: "Run the tests", timeout: 5000, run_in_background: true };
  const { stdout } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../src/no-limit.ts")], { input: JSON.stringify({ tool_input }), encoding: "utf8" });
  assert.deepEqual(JSON.parse(stdout), {
    hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { command: tool_input.command, description: tool_input.description, timeout: 2147483647 } },
  });
});
