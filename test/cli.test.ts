import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { git, readRun } from "../src/store.ts";
import { answered, clonedRepo, fakeClaude } from "./fake-claude.ts";

const CLI = path.join(import.meta.dirname, "../src/cli.ts");
const FACTORY = path.join(import.meta.dirname, "../factories/default");

const asks = answered("main", { status: "needs-human", handoff: "Text or a number?" });

/** Runs hive in `cwd`, as a person would. */
function hive(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
}

test("a card runs in a worktree of its own, and starting it twice is refused", (t) => {
  const claude = fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "add-a-json-flag");

  const { status, stdout, stderr } = hive(checkout, "run", FACTORY, "Add a --json flag");
  assert.equal(status, 0, stderr);
  assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder]);
  assert.equal(git(folder, "branch", "--show-current"), "card/add-a-json-flag");
  assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/add-a-json-flag.\nRunning plan`), stdout);
  assert.ok(stdout.includes(`\n  cd "${folder}"\n  node ${CLI} answer yes\n`), stdout);

  const again = hive(checkout, "run", FACTORY, "Add a --json flag");
  assert.equal(again.status, 1);
  assert.match(again.stderr, /a branch card\/add-a-json-flag already/);
  assert.equal(claude.calls().length, 1, "no session starts");
});

/** Each row is a first step that doesn't get done: what happens, what claude prints, and how it exits. */
const STOPPED: [what: string, output: string, code: number][] = [
  ["its session gives no answer", "", 1],
  ["its step fails", answered("main", { status: "failed", handoff: "It can't be planned." }), 0],
];

for (const [what, output, code] of STOPPED) {
  test(`when ${what}, a card says where to go to pick it up`, (t) => {
    fakeClaude(t, [output], code);
    const { checkout } = clonedRepo(t);
    const { status, stderr } = hive(checkout, "run", FACTORY, "A card");
    assert.equal(status, 1);
    assert.ok(stderr.endsWith(`:\n  cd "${checkout}-worktrees/a-card"\n  node ${CLI} resume\n`), stderr);
  });
}

test("two cards started from one checkout are carried on apart", (t) => {
  const claude = fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t);
  const one = path.join(`${checkout}-worktrees`, "one");
  const two = path.join(`${checkout}-worktrees`, "two");
  for (const card of ["One", "Two"]) hive(checkout, "run", FACTORY, card);

  const { status, stdout, stderr } = hive(one, "answer", "Print a bare number.");
  assert.equal(status, 0, stderr);
  assert.ok(!stdout.includes("cd "), "it is in the card's worktree already");
  assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [one, two, one]);
  assert.deepEqual(readRun(one)!.handoffs.map(({ answers }) => answers), [["Print a bare number."], []]);

  assert.match(hive(two, "resume").stdout, /^Text or a number\?\n/);
  assert.deepEqual(readRun(two)!.handoffs.map(({ answers }) => answers), [[]], "the other card still waits");
  assert.match(hive(checkout, "answer", "approve").stderr, /This checkout has no run/);
});
