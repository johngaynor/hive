import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { lineOf } from "../herdr/mods/hive/tests.ts";
import type { Row, SeenMac } from "../herdr/mods/hive/tests.ts";
import { isTaken, joinLine, takeMachine, waiting } from "../src/line.ts";
import { logTests } from "../src/log.ts";
import { lock, lockRun, noteTests, reportTests, saveRun } from "../src/store.ts";
import { makeWorktree } from "../src/worktree.ts";
import { breakPs, clonedRepo, newRun, setEnv } from "./fake-claude.ts";

/** Gives the line a home folder of its own, and gives back the folder it is kept in. */
function ownLine(t: TestContext): string {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  return path.join(home, ".hive/tests");
}

const mini = (state: SeenMac["state"], since = 0): SeenMac => ({ name: "mini", state, text: "what it said", since });

/** The row of mini, which said that it is `state`, as it stands `later` from now. */
const miniRow = (state: SeenMac["state"], later = 0, since = 0): Row => lineOf([mini(state, since)], Date.now() + later).rows[1]!;

const HOUR = 3_600_000;

test("the panel says whose tests each machine runs, and how far they are", async (t) => {
  ownLine(t);
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const run = newRun("A card", folder);
  saveRun(run);
  t.after(lockRun(folder)!);
  const look = () => lineOf([mini("idle")]).rows.map(({ name, state, text, more, tests }) => [name, state, text, more, tests]);
  const before = Date.now() - 1000;
  const free = takeMachine(null, folder)!;
  t.after(takeMachine("mini", checkout)!);
  noteTests(folder, "running the tests");
  noteTests(checkout, "running the tests on mini");
  reportTests(folder, { passed: 2, failed: 1 });

  const byHand = ["mini", "busy", path.basename(checkout), `${path.basename(checkout)}, in ${checkout}`, { ended: 0, failed: 0, all: null }];
  assert.deepEqual(look(), [["this Mac", "busy", "a-card · plan", `a-card · plan, in ${folder}`, { ended: 3, failed: 1, all: null }], byHand]);
  for (const { since } of lineOf([mini("idle")]).rows) assert.ok(since! >= before && since! <= Date.now());

  await logTests(folder, run, "plan", async () => {
    reportTests(folder, { passed: 5, failed: 0 });
    return { code: 0, stopped: false, seconds: 1 };
  });
  reportTests(folder, { passed: 2, failed: 1 });
  assert.deepEqual(look()[0]!.at(-1), { ended: 3, failed: 1, all: 5 });
  reportTests(folder, { passed: 6, failed: 0 });
  assert.deepEqual(look()[0]!.at(-1), { ended: 6, failed: 0, all: null }, "there are more than the last run had");
  reportTests(folder, { passed: 6, failed: 0, total: 9 });
  assert.deepEqual(look()[0]!.at(-1), { ended: 6, failed: 0, all: 9 }, "they said how many there are");

  free();
  assert.deepEqual(look()[0], ["this Mac", "idle", "idle", null, null]);
});

const ISSUE = "LAB-718 One chat per space\n\nLink: https://linear.app/physiq-app/issue/LAB-718/one-chat-per-space";

/** Each row is the card in the worktree whose tests this computer runs, whether a step of it does, and the ID that the row has, or none. */
const IDS: [what: string, card: string, inStep: boolean, id: string | undefined][] = [
  ["a step of a card from an issue", ISSUE, true, "LAB-718"],
  ["a step of a card that didn't come from an issue", "A card", true, undefined],
  ["hive test, by hand in the worktree of a card from an issue", ISSUE, false, undefined],
];

for (const [what, card, inStep, id] of IDS) {
  test(`the row of this computer has ${id === undefined ? "no ID" : `the ID ${id}`} while ${what} runs the tests`, (t) => {
    ownLine(t);
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    saveRun(newRun(card, folder));
    if (inStep) t.after(lockRun(folder)!);
    t.after(takeMachine(null, folder)!);
    noteTests(folder, "running the tests");
    const row = lineOf([]).rows[0]!;
    assert.equal(row.state, "busy");
    assert.deepEqual("id" in row ? row.id : undefined, id);
    assert.equal("id" in row, id !== undefined, "a row that has none leaves it out");
  });
}

/** Each row is what the machine said, and how it shows when no run of this computer has been there. */
const SAID: [state: SeenMac["state"], shows: Row["state"], text: string, more: string | null][] = [
  ["idle", "idle", "idle", null],
  ["unreachable", "unreachable", "unreachable", "what it said"],
  ["running", "busy", "running tests", "a run that hive didn't start on this computer"],
];

for (const [said, state, text, more] of SAID) {
  test(`the panel shows a machine that said it is ${said} as ${state}, since it first said so`, (t) => {
    ownLine(t);
    assert.deepEqual(miniRow(said, 0, 5), { name: "mini", state, text, more, since: 5, tests: null });
  });
}

test("a machine whose run has just ended is idle, though it said that it was running one", (t) => {
  ownLine(t);
  takeMachine("mini", "/code/api")!();
  const ended = miniRow("idle").since!;
  assert.ok(Math.abs(Date.now() - ended) < 10_000);
  assert.deepEqual([miniRow("running").state, miniRow("running").since], ["idle", ended]);
  assert.equal(miniRow("running", HOUR).state, "busy", "by then it is another computer's");
  assert.equal(miniRow("idle", 0, ended + 5000).since, ended, "it said so only later");
  assert.equal(miniRow("idle", 0, ended + HOUR).since, ended + HOUR, "another computer's run has ended since");
});

test("a machine that an older hive took is busy, though not with the run that had it before", (t) => {
  const folder = ownLine(t);
  takeMachine("mini", "/code/api")!();
  t.after(lock(path.join(folder, "machines/mini"), "a run has it")!);
  const { state, text, more, tests } = miniRow("idle");
  assert.deepEqual([state, text, more, tests], ["busy", "running tests", null, null]);
});

test("a machine whose hive was killed is idle, since no one knows when", (t) => {
  const folder = ownLine(t);
  mkdirSync(path.join(folder, "machines"), { recursive: true });
  writeFileSync(path.join(folder, "machines/this one"), "999999 Sun Dec 13 10:00:00 2026");
  const [here] = lineOf([]).rows;
  assert.deepEqual([here!.state, here!.since], ["idle", null]);
});

test("a run whose note can't be saved still gets its machine, and gives it back", (t) => {
  const folder = ownLine(t);
  mkdirSync(path.join(folder, "checkouts/mini.new"), { recursive: true });
  const free = takeMachine("mini", "/code/api")!;
  assert.equal(miniRow("idle").state, "busy");
  free();
  assert.equal(miniRow("idle").state, "idle");
});

test("a run stays in the line, and keeps its machine, when ps fails", (t) => {
  const folder = ownLine(t);
  joinLine(1000);
  const { ahead } = joinLine(2000);
  takeMachine("mini", "/code/api");
  breakPs(t);
  assert.equal(waiting(), 2);
  assert.equal(ahead(), 1);
  assert.equal(takeMachine("mini", "/code/web"), null);
  assert.ok(isTaken("mini"));
  assert.equal(miniRow("idle").state, "busy");
  for (const file of [`line/1000-${process.pid}`, `line/2000-${process.pid}`, "machines/mini"]) assert.ok(existsSync(path.join(folder, file)), file);
});

test("the panel says how many runs are in the line, without one whose hive was killed", (t) => {
  const folder = ownLine(t);
  assert.equal(lineOf([]).waiting, 0);
  const { ahead, leave } = joinLine(2000);
  const left = path.join(folder, "line/1000-999999");
  writeFileSync(left, "999999 Sun Dec 13 10:00:00 2026");
  assert.equal(waiting(), 1);
  assert.equal(ahead(), 0);
  assert.ok(!existsSync(left));
  leave();
  assert.equal(waiting(), 0);
});
