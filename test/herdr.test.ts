import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, lstatSync, lutimesSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { cardsOf } from "../herdr/mods/hive/cards.ts";
import { END } from "../src/factory.ts";
import { logStep } from "../src/log.ts";
import { MOST_TIMES } from "../src/run.ts";
import type { Handoff } from "../src/step.ts";
import { lockRun, lockTests, lockWatch, noteTests, reportTests, saveRun } from "../src/store.ts";
import { makeWorktree } from "../src/worktree.ts";
import { clonedRepo, fakeGh, newRun } from "./fake-claude.ts";

const handoff = (step: string, next: string | null, more: Partial<Handoff> = {}): Handoff => ({ step, text: `What ${step} said.\nMore.`, next, session: "main", answers: [], ...more });

/** A card in a worktree of its own that has got as far as `handoffs`. */
function cardAt(checkout: string, name: string, handoffs: Handoff[]) {
  const { folder } = makeWorktree(checkout, name);
  const run = { ...newRun(name, folder), handoffs };
  saveRun(run);
  return { folder, run };
}

const only = (folder: string) => cardsOf([folder]).cards.map(({ status, text }) => [status, text]);

const SLICE = { title: "First part", text: "Do it.", needs: [] };

const STANDS: [handoffs: Handoff[], status: string, text: string][] = [
  [[], "Stuck", "stopped before plan was done"],
  [[handoff("plan", null, { needsHuman: true })], "Asking", "plan asks: What plan said."],
  [[handoff("plan", null, { needsHuman: true, answers: ["yes"] })], "Stuck", "stopped before plan was done"],
  [[handoff("build", "review")], "Stuck", "stopped before review was done"],
  [[handoff("build", null)], "Stuck", "build failed: What build said."],
  [Array.from({ length: MOST_TIMES }, () => handoff("build", "build")), "Stuck", `stopped, since build has run ${MOST_TIMES} times with no word from you in between`],
  [[handoff("gone", "plan")], "Stuck", "Default has no step gone any more, so this run can't go on. Start it again."],
  [[handoff("plan", END, { slices: [SLICE] })], "Stuck", "its breakdown into sub-issues isn't finished"],
  [[handoff("plan", END, { slices: [{ ...SLICE, linked: true }] })], "Stuck", "broken down, but its worktree is still there"],
  [[handoff("pr", END)], "Finished", "ended after pr"],
];
for (const [handoffs, status, text] of STANDS) {
  test(`the panel says of a card that ${text}`, (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, "A card", handoffs);
    assert.deepEqual(only(checkout), [[status, text]]);
    const { asks } = cardsOf([checkout]).cards[0]!;
    assert.deepEqual(asks && [asks.text, asks.quick], status === "Asking" ? ["What plan said.\nMore.", "yes"] : null);
  });
}

test("the panel tells what a card asks from what it asked before", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", [handoff("plan", null, { needsHuman: true })]);
  const key = () => cardsOf([folder]).cards[0]!.asks!.key;
  const first = key();
  assert.equal(key(), first);
  saveRun({ ...run, handoffs: [handoff("plan", null, { needsHuman: true, answers: ["yes"] }), handoff("plan", null, { needsHuman: true })] });
  assert.notEqual(key(), first, "the step asks again in the same words");
});

test("the panel has the command that answers a card, and none while the card runs", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", [handoff("plan", null, { needsHuman: true })]);
  const [file, ...args] = cardsOf([folder]).cards[0]!.asks!.command;
  t.after(lockRun(folder)!);
  assert.equal(cardsOf([folder]).cards[0]!.asks, null);

  // It is the one for an answer, since this one is turned away and not told how hive is used.
  const { status, stderr } = spawnSync(file!, [...args, "yes"], { cwd: folder, encoding: "utf8" });
  assert.equal(status, 1);
  assert.match(stderr, /^This card is running already/);
});

test("the panel says which step of a card is running, since when, and whether it is at the tests", async (t: TestContext) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", [handoff("plan", "build")]);
  const free = lockRun(folder)!;
  const before = Date.now();
  await logStep(run, "build", async () => {
    const [card] = cardsOf([folder]).cards;
    assert.deepEqual([card!.name, card!.status, card!.text], ["a-card", "Working", "build"]);
    assert.ok(card!.since >= before && card!.since <= Date.now());
    const done = lockTests(folder)!;
    noteTests(folder, "running the tests on mini");
    assert.deepEqual(only(folder), [["Working", "build, running the tests on mini"]]);
    reportTests(folder, { passed: 142, failed: 1 });
    assert.deepEqual(only(folder), [["Working", "build, running the tests on mini: 143 so far, 1 failed"]]);
    done();
    return handoff("build", "review");
  });
  free();
});

const HEADS: [card: string, id: string | null, title: string][] = [
  ["LAB-123 Export orders as CSV\n\nLink: https://linear.app/a/issue/LAB-123", "LAB-123", "Export orders as CSV"],
  ["#12 Fix the login link\n\nLink: https://github.com/a/b/issues/12", "#12", "Fix the login link"],
  ["# Add a --json flag\n\nTo every list command.", null, "Add a --json flag"],
  ["\nUTF-8 is read wrong\nMore.", null, "UTF-8 is read wrong"],
];
for (const [card, id, title] of HEADS) {
  test(`the panel gives the name and the title of the card "${title}"`, (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, card, []);
    const [read] = cardsOf([checkout]).cards;
    assert.deepEqual([read!.id, read!.title], [id, title]);
  });
}

const PLACES: [what: string, handoffs: Handoff[], at: number][] = [
  ["that hasn't begun", [], 0],
  ["whose plan is done", [handoff("plan", "build")], 1],
  ["that went back from its review", [handoff("build", "review"), handoff("review", "build")], 1],
  ["whose build asks something", [handoff("build", null, { needsHuman: true })], 1],
  ["that was broken down", [handoff("plan", END, { slices: [SLICE] })], 0],
  ["that has ended", [handoff("pr", END)], 4],
];
for (const [what, handoffs, at] of PLACES) {
  test(`the panel has a card ${what} past ${at} of its steps`, (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, "A card", handoffs);
    const [card] = cardsOf([checkout]).cards;
    assert.deepEqual([card!.steps, card!.at], [["plan", "build", "review", "pr"], at]);
  });
}

test("the panel has a card that waits for your approval on the step you are to approve", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", [handoff("plan", "build")]);
  const factory = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(factory, { recursive: true }));
  cpSync(run.factory, factory, { recursive: true });
  const spec = path.join(factory, "factory.yaml");
  const text = readFileSync(spec, "utf8");
  writeFileSync(spec, text.replace("      to: build\n", "      to: build\n      gates:\n        approval: { prompt: Approve the plan., outputs: Approved. }\n"));
  saveRun({ ...run, factory });
  const [card] = cardsOf([folder]).cards;
  assert.deepEqual([card!.status, card!.text, card!.at], ["Approve?", "after plan: Approve the plan.", 0]);
  assert.deepEqual([card!.asks!.text, card!.asks!.quick], ["What plan said.\nMore.\n\nApprove the plan.", "approve"]);
});

test("the panel adds up what a card's steps have cost, and says which hive runs it", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", []);
  const look = () => {
    const [card] = cardsOf([folder]).cards;
    return [card!.cost, card!.pid];
  };
  assert.deepEqual(look(), [null, null]);
  const free = lockRun(folder)!;
  await logStep({ ...run, started: "2025-01-01T00:00:00.000Z" }, "plan", async () => handoff("plan", "build", { session: "earlier", sessionCost: 8 }));
  assert.deepEqual(look(), [null, process.pid], "an earlier run of a card of that name doesn't count");
  await logStep(run, "plan", async () => handoff("plan", "build", { sessionCost: 0.5 }));
  await logStep(run, "build", async () => handoff("build", "review", { sessionCost: 1.75 }));
  assert.deepEqual(look(), [1.75, process.pid]);
  free();
  assert.deepEqual(look(), [1.75, null]);
});

test("the panel says when a card's sub-issues are being made", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", [handoff("plan", END, { slices: [SLICE] })]);
  t.after(lockRun(folder)!);
  assert.deepEqual(only(folder), [["Working", "its sub-issues are being made"]]);
});

test("the panel says why a step's session gave no answer, until the step has run again", async (t) => {
  const { checkout } = clonedRepo(t);
  const { run } = cardAt(checkout, "A card", []);
  await assert.rejects(logStep(run, "plan", () => Promise.reject(new Error("Out of usage.\nMore."))));
  assert.deepEqual(only(checkout), [["Stuck", "plan stopped: Out of usage."]]);
  await logStep(run, "plan", async () => handoff("plan", "build"));
  saveRun({ ...run, handoffs: [handoff("plan", "build")] });
  assert.deepEqual(only(checkout), [["Stuck", "stopped before build was done"]]);
});

test("the panel lists the cards that need you first, and leaves out worktrees that hold none", (t) => {
  const { checkout } = clonedRepo(t);
  cardAt(checkout, "Ended", [handoff("pr", END)]);
  cardAt(checkout, "Asks", [handoff("plan", null, { needsHuman: true })]);
  cardAt(checkout, "Is stuck", [handoff("plan", null)]);
  const { folder } = cardAt(checkout, "Runs", []);
  t.after(lockRun(folder)!);
  makeWorktree(checkout, "No run");
  assert.deepEqual(cardsOf([checkout]).cards.map(({ name }) => name), ["is-stuck", "asks", "runs", "ended"]);
});

test("the panel reads the same each time of a card whose run can't be read, since it redraws when something has changed", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  writeFileSync(path.join(checkout, ".git/worktrees/a-card/hive-run.json"), "{");
  const [card] = cardsOf([folder]).cards;
  assert.deepEqual([card!.title, card!.status], ["a-card", "Stuck"]);
  await setTimeout(5);
  assert.deepEqual(cardsOf([folder]).cards, [card]);
});

test("the panel leaves out a card whose worktree is being removed", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  rmSync(path.join(folder, ".git")); // Git may remove this before the rest of the folder.
  assert.deepEqual(only(checkout), []);
});

test("the panel takes the first folder that is in a repo, and prints what it finds as JSON", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  const nowhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(nowhere, { recursive: true }));
  const read = (...folders: string[]) => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/cards.ts"), ...folders], { encoding: "utf8" })) as ReturnType<typeof cardsOf>;
  const { repo, cards, watch } = read(path.join(nowhere, "gone"), nowhere, folder);
  assert.equal(repo, checkout);
  assert.deepEqual(cards.map((card) => card.folder), [folder]);
  assert.equal(watch!.running, null);
  assert.deepEqual(read(nowhere), { repo: null, cards: [], watch: null });
});

test("the panel says whether the repo has a watch, and how to start one", (t) => {
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  const { running, start } = cardsOf([folder]).watch!;
  assert.equal(running, null);
  const free = lockWatch(checkout)!;
  const now = cardsOf([folder]).watch!.running!;
  assert.equal(now.pid, process.pid);
  assert.ok(Math.abs(Date.now() - now.since) < 10_000);

  // The command is the one for a watch, since this one is turned away.
  const { status, stderr } = spawnSync(start[0]!, start.slice(1), { cwd: checkout, encoding: "utf8" });
  assert.equal(status, 1);
  assert.match(stderr, /^A hive watch is running already for /);
  free();
});

for (const [what, line] of [["is still being written", '{"time":"2026-'], ["was cut off, with the next one after it", '{"time":"2026-{"step":"plan"}\n']] as const) {
  test(`a line of the log that ${what} does not get in the panel's way`, async (t) => {
    const { checkout } = clonedRepo(t);
    const { run } = cardAt(checkout, "A card", []);
    const log = path.join(checkout, ".git/hive-log.jsonl");
    writeFileSync(log, line.endsWith("\n") ? line : "");
    await assert.rejects(logStep(run, "plan", () => Promise.reject(new Error("Out of usage."))));
    if (!line.endsWith("\n")) appendFileSync(log, line);
    assert.deepEqual(only(checkout), [["Stuck", "plan stopped: Out of usage."]], "the other lines still count");
  });
}

test("a panel that is newer than its link has Herdr load it again, once", (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "hive-herdr-"));
  t.after(() => rmSync(home, { recursive: true }));
  const panel = path.join(import.meta.dirname, "../herdr/mods/hive");
  const link = path.join(home, "hive");
  symlinkSync(panel, link);
  const look = () => {
    execFileSync("node", [path.join(link, "cards.ts"), home]);
    return lstatSync(link).mtimeMs;
  };

  const linked = lstatSync(link).mtimeMs;
  assert.equal(look(), linked);

  lutimesSync(link, 1, 1);
  const loaded = look();
  assert.ok(loaded >= statSync(path.join(panel, "main.js")).mtimeMs);
  assert.equal(look(), loaded);
});
