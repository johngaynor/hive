// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, readFileSync, renameSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { lockRun, readRun, saveRun, savedAt } from "../../src/card/run-file.ts";
import type { Handoff, Run } from "../../src/card/run-types.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { pass } from "../../src/watch/watch.ts";
import { readImports } from "../../src/factory/imports.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import { nested } from "../factory/nested-shared.ts";
import { unfetchShipped } from "../factory/shipped-shared.ts";
import { DEFAULT, commands, copyOfFactory, newRun } from "../fake-claude.ts";
import { asks } from "../fake-cli.ts";
import { handoff, idle, runFile, watched } from "../fake-watch.ts";

const PLANNED = [handoff("plan", "build")];

/** A card that a watch started and that stands at build, through a factory that was plain then, and has come to extend an import since. */
function extendedSince(t: TestContext) {
  const card = watched(t, PLANNED, [asks]);
  const { repo, sha, commitFactory } = sharedDefault(t, (shared) => writeFileSync(path.join(shared, "made-for"), t.name), { ownHome: false }); // So that no two tests, which share a home, have the same commit.
  const factory = copyOfFactory(t);
  saveRun({ ...readRun(card.folder)!, factory, byWatch: true });
  strict(factory, sha);
  return { ...card, repo, sha, commitFactory, factory };
}

/** Checks that the run has gone through build, in what `factory` expanded to, with its hand-offs from before. */
function wentOn(run: Run, factory: string): void {
  assert.match(run.factory, /\/\.hive\/expanded\/[0-9a-f]{64}$/);
  assert.equal(run.from, factory);
  assert.deepEqual(run.handoffs.slice(0, -1), PLANNED);
  assert.equal(run.handoffs.at(-1)!.step, "build");
}

test("a pass saves a card that waits for you with what its factory has come to expand to, with no step run, and as saved when it was before", async (t) => {
  const { folder, calls, watch, factory } = extendedSince(t);
  const before = { ...readRun(folder)!, handoffs: [handoff("plan", null, { needsHuman: true, text: "Which one?" })] };
  saveRun(before);
  const at = new Date(Date.now() - 60 * 60_000);
  utimesSync(runFile(folder), at, at);
  const [status] = await pass(watch);
  assert.equal(status!.text, "plan asks you: Which one?");
  const run = readRun(folder)!;
  assert.match(run.factory, /\/\.hive\/expanded\/[0-9a-f]{64}$/);
  assert.deepEqual(run, { ...before, factory: run.factory, from: factory });
  assert.ok(Math.abs(savedAt(folder).getTime() - at.getTime()) < 1000, "its time still says since when it waits");
  assert.equal(calls().length, 0, "no session starts");
});

test("a card whose factory has come to expand to one without its step stays as it was, with that in the list, and goes on once that has the step", async (t) => {
  const { folder, calls, watch, factory, sha, commitFactory } = extendedSince(t);
  const without = commitFactory((shared) => {
    const spec = path.join(shared, "factory.yaml");
    writeFileSync(spec, readFileSync(spec, "utf8").replace(/\bbuild\b(?!\.md)/g, "make"));
  });
  strict(factory, without);
  const before = readFileSync(runFile(folder), "utf8");
  const [status] = await pass(watch);
  await idle(watch);
  assert.deepEqual([status!.text, status!.needsYou], ["Strict has no step build any more, so this run can't go on. Start it again.", true]);
  assert.equal(readFileSync(runFile(folder), "utf8"), before);
  assert.equal(calls().length, 0, "no session starts");

  strict(factory, sha);
  assert.match((await pass(watch))[0]!.text, /^build is running, since /);
  await idle(watch);
  wentOn(readRun(folder)!, factory);
});

/** Each row is where a card stands as its factory, whose steps were all beside each other, comes to have some inside its step ship, and whether the card goes on. */
const MOVED: [what: string, handoffs: Handoff[], goesOn: boolean][] = [
  ["at a step that is inside another now goes on there", [handoff("triage", "build")], true],
  ["at a step that has steps inside it now stays as it was", [handoff("triage", "ship")], false],
];
for (const [what, handoffs, goesOn] of MOVED) {
  test(`a card ${what}`, async (t) => {
    const { folder, calls, watch } = watched(t, handoffs, [asks]);
    const factory = nested(copyOfFactory(t), "blueprint: { worker: lead, start: { to: triage }, stages: { triage: { worker: lead, prompt: Triage it., to: build }, build: { worker: lead, prompt: Build it., to: ship }, ship: { worker: lead, prompt: Ship it., to: end } } }\n");
    saveRun({ ...readRun(folder)!, factory, byWatch: true });
    nested(factory);
    const before = readFileSync(runFile(folder), "utf8");
    const [status] = await pass(watch);
    await idle(watch);
    if (goesOn) {
      assert.match(status!.text, /^build is running, since /);
      assert.deepEqual(readRun(folder)!.handoffs.map(({ step }) => step), ["triage", "build"]);
    } else {
      assert.deepEqual([status!.text, status!.needsYou], ["Nested has no step ship any more, so this run can't go on. Start it again.", true]);
      assert.equal(readFileSync(runFile(folder), "utf8"), before);
    }
    assert.equal(calls().length, goesOn ? 1 : 0);
  });
}

test("the list says what a card that a hive runs does by what its factory has come to expand to, or why that can't be expanded, and leaves its run as it was", async (t) => {
  const { folder, watch, factory } = extendedSince(t);
  t.after(lockRun(folder)!);
  const before = readFileSync(runFile(folder), "utf8");
  assert.match((await pass(watch))[0]!.text, /^build is running, since \d\d:\d\d$/);

  const gone = "0".repeat(40);
  strict(factory, gone);
  const { text } = (await pass(watch))[0]!;
  assert.ok(text.startsWith(`${factory} can't be used:\n- imports/base.yaml: git couldn't fetch ${gone} of acme/parts: `), text);
  assert.equal(readFileSync(runFile(folder), "utf8"), before);
});

test("cards whose factory can't be expanded take no step and stay as they were, with its problems in the list and one fetch a pass, and go on once it can be", async (t) => {
  const { checkout, folder, calls, watch, repo, sha, factory } = extendedSince(t);
  const other = makeWorktree(checkout, "Other").folder;
  saveRun({ ...newRun("Other", other), factory, byWatch: true, handoffs: PLANNED });
  const folders = [folder, other];
  const runs = () => folders.map((each) => readFileSync(runFile(each), "utf8"));
  const before = runs();
  const bin = commands(t, { git: `case "$*" in *" fetch "*acme/parts*) echo fetched >> "$(dirname "$0")/fetches" ;; esac\nPATH="${process.env.PATH}" exec git "$@"` });
  const fetches = () => (existsSync(path.join(bin, "fetches")) ? readFileSync(path.join(bin, "fetches"), "utf8").trim().split("\n").length : 0);

  renameSync(repo, `${repo}.away`);
  for (const round of [1, 2]) {
    const stands = await pass(watch);
    await idle(watch);
    assert.deepEqual(stands.map(({ card }) => card).sort(), ["a-card", "other"]);
    for (const { text, needsYou } of stands) {
      assert.ok(text.startsWith(`${factory} can't be used:\n- imports/base.yaml: git couldn't fetch ${sha} of acme/parts: `), text);
      assert.ok(needsYou);
    }
    assert.deepEqual(runs(), before);
    assert.equal(calls().length, 0, "no session starts");
    assert.equal(fetches(), round, "a pass tries it once for both cards");
  }

  renameSync(`${repo}.away`, repo);
  for (const { text } of await pass(watch)) assert.match(text, /^build is running, since /);
  await idle(watch);
  assert.deepEqual(calls().map(({ cwd }) => cwd).sort(), [...folders].sort());
  for (const each of folders) wentOn(readRun(each)!, factory);
});

test("a card that was saved with hive's factory default before that extended an import takes no step and stays as it was while the import can't be fetched, with that in the list, and goes on once it can be", async (t) => {
  const { folder, calls, watch } = watched(t, PLANNED, [asks]);
  saveRun({ ...readRun(folder)!, factory: DEFAULT, byWatch: true });
  const before = readFileSync(runFile(folder), "utf8");
  const { commit } = readImports(DEFAULT).imports[0]!;
  const fetchAgain = unfetchShipped(t);
  const [status, ...others] = await pass(watch);
  await idle(watch);
  assert.deepEqual([status!.card, status!.needsYou, others], ["a-card", true, []]);
  assert.ok(status!.text.startsWith(`${DEFAULT} can't be used:\n- imports/base.yaml: git couldn't fetch ${commit} of johngaynor/hive-factories: `), status!.text);
  assert.equal(readFileSync(runFile(folder), "utf8"), before);
  assert.equal(calls().length, 0, "no session starts");

  fetchAgain();
  assert.match((await pass(watch))[0]!.text, /^build is running, since /);
  await idle(watch);
  assert.equal(calls().length, 1);
  wentOn(readRun(folder)!, DEFAULT);
});
