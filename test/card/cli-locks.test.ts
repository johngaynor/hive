// Starts hive: run, answer, resume
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { cardsOf } from "../../herdr/mods/hive/cards.ts";
import { git } from "../../src/git/git.ts";
import { lockRun, readRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { breakPs, clonedRepo, commands, fakeClaude, setEnv, until } from "../fake-claude.ts";
import { CLI, FACTORY, asks, hive } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";

/** A PATH that has claude and git, and no ps. */
function withoutPs(t: TestContext, claude: string): void {
  const git = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim();
  setEnv(t, "PATH", `${claude}${path.delimiter}${commands(t, { git: `exec "${git}" "$@"` })}`);
}

/** Each row is how ps does while a card is running, and what a second hive says then. */
const RUNNING: [what: string, spoil: (t: TestContext, claude: string) => void, says: RegExp][] = [
  ["works", () => {}, /is running already/],
  ["fails", breakPs, /^Couldn't tell whether this card is running, since ps failed: ps: no more processes\n$/],
  ["isn't found", withoutPs, /^Couldn't tell whether this card is running, since ps failed: .*ENOENT\n$/],
];

for (const [what, spoil, says] of RUNNING) {
  test(`a card that is running already can't be carried on by a second hive when ps ${what}`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");
    hive(checkout, "run", FACTORY, "A card");
    const free = lockRun(folder)!;
    const { PATH } = process.env;
    spoil(t, claude.folder);
    for (const args of [["answer", "yes"], ["resume"]]) {
      const { status, stderr } = hive(folder, ...args);
      assert.equal(status, 1);
      assert.match(stderr, says);
    }
    setEnv(t, "PATH", PATH);
    assert.deepEqual(readRun(folder)!.handoffs.map(({ answers }) => answers), [[]], "the answer isn't taken");
    free();
    assert.equal(hive(folder, "resume").status, 0);
    assert.equal(claude.calls().length, 1);
  });
}

/** Each row is when ps fails as a card starts, and what hive then can't note. */
const NOT_LOCKED: [when: string, spoil: (t: TestContext) => void, what: string][] = [
  ["before its worktree is made", breakPs, "is being started"],
  [
    "once its worktree is made",
    (t) => void commands(t, { ps: `if [ -e "$0.ran" ]; then echo "ps: no more processes" >&2; exit 1; fi\ntouch "$0.ran"\nPATH="${process.env.PATH}" exec ps "$@"` }),
    "is running",
  ],
];

for (const [when, spoil, what] of NOT_LOCKED) {
  test(`a card that can't be locked ${when} leaves nothing behind, so that it can be started again`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const { PATH } = process.env;
    spoil(t);
    const { status, stderr } = hive(checkout, "run", FACTORY, "A card");
    assert.deepEqual([status, stderr], [1, `Couldn't note that this card ${what}, since ps failed: ps: no more processes\n`]);
    assert.equal(existsSync(path.join(`${checkout}-worktrees`, "a-card")), false);
    assert.equal(git(checkout, "branch", "--list", "card/*"), "");
    assert.equal(claude.calls().length, 0);

    setEnv(t, "PATH", PATH);
    assert.equal(hive(checkout, "run", FACTORY, "A card").status, 0);
  });
}

test("a card whose start is cut off is listed with what clears it away, as starting it again says, and not while it is still being started", async (t) => {
  fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t);
  const [hook, began] = [path.join(checkout, ".git/hooks/post-checkout"), path.join(checkout, ".git/began")];
  mkdirSync(path.dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\ntouch "${began}"\nexec sleep 1000\n`, { mode: 0o755 });
  const lists = async () => [await pass(newWatch(checkout)), cardsOf([checkout]).cards] as const;

  const starting = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("git runs the hook", () => existsSync(began));
  assert.deepEqual(await lists(), [[], []], "it is being started");
  const beside = hive(checkout, "run", FACTORY, "A card");
  assert.deepEqual([beside.status, beside.stderr], [1, "This card is being started already, in another terminal.\n"]);

  remember();
  process.kill(-starting.pid!, "SIGINT"); // As Ctrl-C in its terminal, which reaches git and the hook too.
  await once(starting, "exit");
  rmSync(hook);
  const [[status, ...others], [card, ...more]] = await lists();
  assert.deepEqual([others, more], [[], []]);
  assert.match(status!.text, /^its start was cut off, and it has no run\./);
  assert.deepEqual([card!.name, card!.status, card!.text, card!.clear], ["a-card", "Stuck", status!.text, status!.clear]);

  const again = hive(checkout, "run", FACTORY, "A card");
  const ways = status!.clear!.map((line) => `  ${line}\n`).join("");
  assert.deepEqual([again.status, again.stderr], [1, `This card has a worktree already, ${checkout}-worktrees/a-card, but ${status!.text}:\n${ways}`]);

  const cleared = spawnSync("sh", ["-ec", status!.clear!.join("\n")], { cwd: path.dirname(checkout), encoding: "utf8" });
  assert.equal(cleared.status, 0, cleared.stderr);
  assert.deepEqual(await lists(), [[], []]);
  const { status: code, stderr } = hive(checkout, "run", FACTORY, "A card");
  assert.equal(code, 0, stderr);
});
