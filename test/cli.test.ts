import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git, readRun } from "../src/store.ts";
import { answered, clonedRepo, fakeClaude, fakeGh, setEnv } from "./fake-claude.ts";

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

test("a link to an issue starts its card, and the issue is read only once", (t) => {
  const link = "https://github.com/acme/api/issues/12";
  const gh = fakeGh(t, JSON.stringify({ number: 12, title: "Export orders", body: "As a CSV.\n", url: link }));
  const claude = fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "12-export-orders");

  const { status, stderr } = hive(checkout, "run", FACTORY, link);
  assert.equal(status, 0, stderr);
  assert.equal(git(folder, "branch", "--show-current"), "card/12-export-orders");
  assert.equal(hive(folder, "answer", "A number.").status, 0);

  const messages = claude.calls().map(({ message }) => message);
  assert.equal(messages.length, 2);
  for (const message of messages) assert.ok(message.includes(`\n\n#12 Export orders\n\nLink: ${link}\n\nAs a CSV.\n\n# `), message);
  const asked = ["issue", "view", "12", "--repo=github.com/acme/api", "--json=number,title,body,url"];
  assert.deepEqual(gh.calls().map(({ args }) => args), [asked], "it is read once, with no comments");
});

/** Each row is a link that no card can be read from, and the reason given. */
const UNREADABLE: [what: string, link: string, reason: RegExp][] = [
  ["a web page", "https://example.com/orders", /can't read a card from https:\/\/example\.com\/orders/],
  ["an issue whose tracker needs a key", "https://linear.app/acme/issue/LAB-123", /LINEAR_API_KEY isn't set/],
];

for (const [what, link, reason] of UNREADABLE) {
  test(`a link to ${what} is refused, and nothing is made`, (t) => {
    setEnv(t, "LINEAR_API_KEY", undefined);
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const { status, stdout, stderr } = hive(checkout, "run", FACTORY, link);
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.match(stderr, reason);
    assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
    assert.ok(!existsSync(`${checkout}-worktrees`));
    assert.deepEqual(claude.calls(), []);
  });
}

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
