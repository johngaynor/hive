// Starts hive: none
import assert from "node:assert/strict";
import fs, { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { cardsOf } from "../../src/card/overview.ts";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import { noteInUse, useNow } from "../../src/runner/in-use.ts";
import { logTests } from "../../src/card/log.ts";
import { lock } from "../../src/lock.ts";
import { lockRun, saveRun } from "../../src/card/run-file.ts";
import { noteTests, reportTests } from "../../src/runner/tests-report.ts";
import { expanded } from "../../src/factory/expand.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import { breakPs, clonedRepo, copyOfFactory, newRun, setEnv } from "../fake-claude.ts";

/** Gives the note a home folder of its own, and gives back the folder it is kept in. */
function ownNote(t: TestContext): string {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  return path.join(home, ".hive/tests");
}

/** The one row that the panel has with no dispatcher, which is this computer's. */
async function rowHere() {
  const { dispatcher, waiting, rows } = await lineNow();
  assert.deepEqual([dispatcher, waiting, rows.length], [false, 0, 1]);
  return rows[0]!;
}

test("the panel says whose tests this computer runs, and how far they are", async (t) => {
  ownNote(t);
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const run = newRun("A card", folder);
  saveRun(run);
  t.after(lockRun(folder)!);
  const look = async () => {
    const { name, state, text, more, tests } = await rowHere();
    return [name, state, text, more, tests];
  };
  const count = async () => (await rowHere()).tests;
  const before = Date.now() - 1000;
  const free = noteInUse(folder)!;
  noteTests(folder, "running the tests");
  reportTests(folder, { passed: 2, failed: 1 });

  assert.deepEqual(await look(), ["this Mac", "busy", "a-card · plan", `a-card · plan, in ${folder}`, { ended: 3, failed: 1, all: null }]);
  const { since, checkout: its } = await rowHere();
  assert.ok(since! >= before && since! <= Date.now());
  assert.deepEqual(cardsOf([checkout]).cards.map((card) => card.folder), [its], "the list Agents finds the card's row by it");
  assert.deepEqual((await lineNow()).testing, [folder], "and the comb the card's cell");

  await logTests(folder, run, "plan", async () => {
    reportTests(folder, { passed: 5, failed: 0 });
    return { code: 0, stopped: false, seconds: 1 };
  });
  reportTests(folder, { passed: 2, failed: 1 });
  assert.deepEqual(await count(), { ended: 3, failed: 1, all: 5 });
  reportTests(folder, { passed: 6, failed: 0 });
  assert.deepEqual(await count(), { ended: 6, failed: 0, all: null }, "there are more than the last run had");
  reportTests(folder, { passed: 6, failed: 0, total: 9 });
  assert.deepEqual(await count(), { ended: 6, failed: 0, all: 9 }, "they said how many there are");

  free();
  assert.deepEqual(await look(), ["this Mac", "idle", "idle", null, null]);
  assert.deepEqual((await lineNow()).testing, []);
  t.after(noteInUse(checkout)!);
  noteTests(checkout, "running the tests");
  assert.deepEqual(await look(), ["this Mac", "busy", path.basename(checkout), `${path.basename(checkout)}, in ${checkout}`, { ended: 0, failed: 0, all: 5 }], "a run by hand");
});

test("the row of this computer has no step while what the card's factory has come to import isn't fetched, which the panel leaves to the watch, and has it once it is", async (t) => {
  ownNote(t);
  const { sha, kept } = sharedDefault(t, () => {}, { ownHome: false });
  const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
  const factory = strict(copyOfFactory(t), sha);
  saveRun({ ...newRun("A card", folder), factory });
  t.after(lockRun(folder)!);
  t.after(noteInUse(folder)!);
  noteTests(folder, "running the tests");
  assert.equal((await rowHere()).text, "a-card");
  assert.deepEqual(kept(), [], "git fetched nothing");
  expanded(factory);
  assert.equal((await rowHere()).text, "a-card · plan");
});

const ISSUE = "LAB-718 One chat per space\n\nLink: https://linear.app/physiq-app/issue/LAB-718/one-chat-per-space";

/** Each row is the card in the worktree whose tests this computer runs, whether a step of it does, and the ID that the row has, or none. */
const IDS: [what: string, card: string, inStep: boolean, id: string | undefined][] = [
  ["a step of a card from an issue", ISSUE, true, "LAB-718"],
  ["a step of a card that didn't come from an issue", "A card", true, undefined],
  ["hive test, by hand in the worktree of a card from an issue", ISSUE, false, undefined],
];

for (const [what, card, inStep, id] of IDS) {
  test(`the row of this computer has ${id === undefined ? "no ID" : `the ID ${id}`} while ${what} runs the tests`, async (t) => {
    ownNote(t);
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    saveRun(newRun(card, folder));
    if (inStep) t.after(lockRun(folder)!);
    t.after(noteInUse(folder)!);
    noteTests(folder, "running the tests");
    const row = await rowHere();
    assert.equal(row.state, "busy");
    assert.deepEqual("id" in row ? row.id : undefined, id);
    assert.equal("id" in row, id !== undefined, "a row that has none leaves it out");
  });
}

test("this computer is idle since its last run ended, and busy with one that left no checkout, though not with the run before", async (t) => {
  const folder = ownNote(t);
  assert.equal((await rowHere()).since, null, "it has run none");
  noteInUse("/code/api", new Date(Date.now() - 60_000))!();
  const { state, since } = await rowHere();
  assert.equal(state, "idle");
  assert.ok(Math.abs(Date.now() - since!) < 10_000);
  t.after(lock(path.join(folder, "machines/this one"), "a run has it")!);
  const { state: now, text, more, tests } = await rowHere();
  assert.deepEqual([now, text, more, tests], ["busy", "running tests", null, null]);
});

test("a look at any moment while a run takes the note has its checkout only with since when it runs, and never the checkout of the run before", (t) => {
  ownNote(t);
  noteInUse("/code/api")!();
  const began = new Date(Date.now() - 60_000); // It ran beside the other one, which had the note until now.
  const looks: ReturnType<typeof useNow>[] = [];
  for (const name of ["utimesSync", "renameSync"] as const) {
    const real = fs[name] as (...args: unknown[]) => void;
    t.mock.method(fs, name, (...args: unknown[]) => {
      looks.push(useNow());
      real(...args);
      looks.push(useNow());
    });
  }
  syncBuiltinESMExports(); // So that in-use.ts, which imports them by name, has these too.
  try {
    t.after(noteInUse("/code/web", began)!);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.ok(looks.length > 0 && looks.every(({ taken }) => taken), "it has the note at each look");
  for (const { checkout, since } of looks) if (checkout !== null) assert.deepEqual([checkout, since], ["/code/web", began]);
  assert.deepEqual(useNow(), { taken: true, since: began, checkout: "/code/web" });
});

test("a computer whose hive was killed is idle, since no one knows when", async (t) => {
  const folder = ownNote(t);
  mkdirSync(path.join(folder, "machines"), { recursive: true });
  writeFileSync(path.join(folder, "machines/this one"), "999999 Sun Dec 13 10:00:00 2026");
  const { state, since } = await rowHere();
  assert.deepEqual([state, since], ["idle", null]);
});

test("a run whose checkout can't be saved still has this computer, and gives it back", async (t) => {
  const folder = ownNote(t);
  mkdirSync(path.join(folder, "checkouts/this one.new"), { recursive: true });
  const free = noteInUse("/code/api")!;
  assert.equal((await rowHere()).state, "busy");
  free();
  assert.equal((await rowHere()).state, "idle");
});

test("a run keeps this computer when ps fails", async (t) => {
  const folder = ownNote(t);
  t.after(noteInUse("/code/api")!);
  breakPs(t);
  assert.equal(noteInUse("/code/web"), null);
  assert.equal((await rowHere()).state, "busy");
  assert.ok(existsSync(path.join(folder, "machines/this one")));
});
