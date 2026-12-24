// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { appendLine, readLog } from "../../src/card/log.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { git } from "../../src/git/git.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { besidesStatuses, copyOfFactory, didOf, ghPull, linearWith } from "../fake-claude.ts";
import { TASK, judged, withTarget } from "../fake-scorer.ts";
import { AFTER, BRANCH, CLOSES_PARENT, CONFLICT, FIRST, LOGIN, NEXT, URL, asks, chain, family, folderOf, handoff, idle, opened, readsBlocked, sentBack, startsIn, watched } from "../fake-watch.ts";

test("a watch that is stopped between closing a parent and starting what that blocked leaves it to the next one", async (t) => {
  const { checkout, folder, watch, said, lines, calls, go } = family(t, { more: [AFTER] });
  await go();
  const stop = new AbortController();
  const linear = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (stop.signal.aborted || !readsBlocked(10).test(init.body as string)) return linear(url, init);
    stop.abort();
    return Promise.reject(new TypeError("fetch failed"));
  });
  await pass(watch, stop.signal);
  assert.deepEqual([said, calls(), lines, existsSync(folder)], [[], [], [CLOSES_PARENT], true]);
  const next = newWatch(checkout, { ...watch.on });
  assert.deepEqual((await pass(next)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(next);
  await pass(next);
  assert.deepEqual([said.length, calls().length, lines, existsSync(folder)], [2, 1, [CLOSES_PARENT], false], said.join("\n"));
});

test("a merge whose worktree is kept starts what it blocked only once", async (t) => {
  const { checkout, folder, watch, said, calls, requests, go } = chain(t, [NEXT, { ...NEXT, number: 14, closed: true, state: "completed" }]);
  writeFileSync(path.join(folder, "notes.txt"), "Mine");
  await pass(watch);
  await go();
  const before = [said.length, calls().length, besidesStatuses(requests).length];
  assert.deepEqual(before.slice(0, 2), [3, 1]);
  await pass(watch);
  const next = newWatch(checkout);
  next.on.chained = (text) => said.push(text);
  await pass(next);
  await idle(next);
  assert.deepEqual([said.length, calls().length, besidesStatuses(requests).length], before);
});

test("a watch that is stopped as it looks starts nothing, and the next one does", async (t) => {
  const { checkout, folder, watch, said, calls, go } = chain(t, [NEXT]);
  await go();
  await pass(watch, AbortSignal.abort());
  await idle(watch);
  assert.deepEqual([said, calls(), didOf(checkout)], [[], [], []]);
  assert.ok(existsSync(folder), "the merged card is kept for the next one");
  const next = newWatch(checkout);
  await pass(next);
  await idle(next);
  assert.equal(calls().length, 1);
  assert.equal(existsSync(folder), false);
});

/** How the merged card is left by a watch of an older hive, which cleared it away while it waited to start again. `above` is what that saved of the issues above its own, and LAB-12 is closed by then. */
function clearedByOlder({ checkout, folder, factory }: { checkout: string; folder: string; factory: string }, above: object = { parents: [] }): string {
  const { card } = readRun(folder)!;
  git(checkout, "worktree", "remove", "--force", folder);
  git(checkout, "branch", "-D", BRANCH);
  const file = path.join(checkout, ".git/hive-merged-a-card.json");
  writeFileSync(file, JSON.stringify({ factory, card, ...above }));
  return file;
}
const CLOSED = { first: { ...FIRST, closed: true } };

const PARENT = { name: "LAB-10", link: "https://linear.app/acme/issue/LAB-10" };
/** Each row is how a watch of an older hive saved the parent that it closed. */
const SAVED_PARENT: [how: string, above: object][] = [
  ["with each one above it", { parents: [PARENT] }],
  ["as the only one above, as hive did before it closed any above that", { parent: PARENT }],
];

for (const [how, above] of SAVED_PARENT) {
  test(`what a parent blocked is started when the watch of an older hive that closed it saved it ${how}`, async (t) => {
    const card = family(t, { first: { closed: true }, parent: { closed: true }, more: [AFTER] });
    const { watch, said, lines, calls, go } = card;
    await go();
    const file = clearedByOlder(card, above);
    assert.deepEqual((await pass(watch)).map(({ card }) => card), ["lab-13-next-card"]);
    await idle(watch);
    await pass(watch);
    assert.deepEqual([startsIn(said), calls().length, lines, existsSync(file)], [["LAB-13 has started, since LAB-10 is closed"], 1, [], false]);
  });
}

test("what a card blocked that the watch of an older hive cleared away is started once", async (t) => {
  const card = chain(t, [NEXT, { ...NEXT, number: 14, blockers: [FIRST, LOGIN] }], CLOSED);
  const { checkout, factory, watch, said, calls, go } = card;
  await go();
  clearedByOlder(card);
  await pass(watch, AbortSignal.abort());
  await idle(watch);
  assert.deepEqual([said, calls(), didOf(checkout)], [[], [], []], "one that is stopped as it looks leaves them to the one after it");

  const next = newWatch(checkout, { ...watch.on });
  assert.deepEqual((await pass(next)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(next);
  const own = folderOf(checkout, "lab-13-next-card");
  assert.deepEqual([calls().map(({ cwd }) => cwd), readRun(own)!.factory], [[own], factory]);
  const lines = [
    "LAB-13 is now In Progress.",
    `LAB-13 has started, since LAB-12 has merged and nothing blocks it any more. It runs in ${own}, on the branch card/lab-13-next-card, through the factory in ${factory}.`,
    "hive didn't start LAB-14 after LAB-12 merged, since it waits for LAB-9: https://linear.app/acme/issue/LAB-14",
  ];
  assert.deepEqual([...said].sort(), lines.sort());
  await pass(next);
  await idle(next);
  assert.deepEqual([said.length, calls().length], [lines.length, 1], "only once");
});

/** Each row is how Linear is by the time that a watch looks, after that of an older hive cleared a merged card away, and what is said of what the card blocked. */
const SINCE: [what: string, fails: RegExp | undefined, said: RegExp][] = [
  ["the merged card's issue was reopened", undefined, /^hive didn't start LAB-13 after LAB-12 merged, since it waits for LAB-12: \S+LAB-13$/],
  ["Linear is down", /./, /^hive couldn't read what LAB-12 blocks, so it started none of that\. [^\n]*LAB-12\nLinear couldn't give LAB-12: It is down\./],
];

for (const [what, fails, line] of SINCE) {
  test(`when ${what} since the watch of an older hive cleared its card away, the new watch says once why it starts nothing, and changes nothing`, async (t) => {
    const card = chain(t, [NEXT], CLOSED);
    const { watch, said, calls, go } = card;
    await go();
    clearedByOlder(card);
    const { changes } = linearWith(t, [FIRST, NEXT], fails);
    assert.deepEqual([await pass(watch), await pass(watch)], [[], []]);
    assert.equal(said.length, 1, said.join("\n"));
    assert.match(said[0]!, line);
    assert.deepEqual([calls(), changes()], [[], []]);
  });
}

test("a saved merge that can't be read needs you, and doesn't keep the watch from the others", async (t) => {
  const { checkout, watch } = watched(t, [handoff("plan", null, { needsHuman: true })]);
  const file = path.join(checkout, ".git/hive-merged-other.json");
  writeFileSync(file, "{");
  const [saved, card] = await pass(watch);
  assert.deepEqual([saved!.card, saved!.needsYou, card!.card], ["other", true, "a-card"]);
  assert.ok(saved!.text.includes(file), saved!.text);
});

/** Each row is a card that an earlier watch left partway: where it has got to, the step that it is at, whether a watch started it, and whether the log says that its hive was killed during that step. */
const LEFT_PARTWAY: [what: string, handoffs: Handoff[], step: string, byWatch: boolean, killed: boolean][] = [
  ["partway through a fix", [...sentBack(1), handoff("pr", "review")], "review", false, false],
  ["that a watch started and left partway", [handoff("plan", "build")], "build", true, false],
  ["that a watch sent back and whose hive was killed", [...sentBack(1), handoff("pr", "review")], "review", false, true],
  ["that a watch started and whose hive was killed", [handoff("plan", "build")], "build", true, true],
];

for (const [what, handoffs, step, byWatch, killed] of LEFT_PARTWAY) {
  test(`a card ${what} is carried on by the next watch`, async (t) => {
    const { checkout, folder, gh, calls, watch } = watched(t, handoffs, [asks]);
    if (byWatch) saveRun({ ...readRun(folder)!, byWatch });
    if (killed) appendLine(path.join(checkout, ".git/hive-log.jsonl"), { time: new Date().toISOString(), card: "a-card", run: readRun(folder)!.started, step, event: "killed" });
    gh.set({ [BRANCH]: ghPull(CONFLICT) });
    const [status] = await pass(watch);
    await idle(watch);
    assert.ok(status!.text.startsWith(`${step} is running`), status!.text);
    assert.deepEqual(calls().map(({ cwd }) => cwd), [folder]);
  });
}

/** A card at its end whose hive ended before the judge of the whole card started. The human started it. */
function unscored(t: TestContext) {
  const card = watched(t, [{ ...opened, unscored: true }], [judged("good")]);
  saveRun({ ...readRun(card.folder)!, factory: withTarget(copyOfFactory(t), "whole", TASK) });
  card.gh.set({ [BRANCH]: ghPull() });
  const scores = () => readLog(path.join(card.checkout, ".git/hive-log.jsonl")).map(({ step, event, scope, round }) => [step, event, scope, round]);
  return { ...card, scores };
}

test("a card at its end whose hive ended before its judge started is scored by the next watch that isn't stopped, once, before its pull request is seen to", async (t) => {
  const { checkout, calls, scores } = unscored(t);
  const stop = new AbortController();
  stop.abort();
  const [stopped] = await pass(newWatch(checkout), stop.signal);
  assert.deepEqual([stopped!.text, stopped!.needsYou, calls().length], ["ended after pr, and the next watch has it scored", false, 0]);
  const watch = newWatch(checkout);
  const [first] = await pass(watch);
  assert.deepEqual([first!.text, first!.needsYou], ["pr has ended, and no step is at work", false]);
  await idle(watch);
  for (let passes = 0; passes < 2; passes++) {
    assert.deepEqual((await pass(watch)).map(({ text }) => text), [`ready to merge, ${URL}`]);
    await idle(watch);
    assert.deepEqual(scores(), [["pr/score", "started", "task", 1], ["pr/score", "scored", "task", 1]]);
  }
  assert.equal(calls().length, 1);
});

test("a card whose judge the watch couldn't have started has its pull request seen to with no score", async (t) => {
  const { folder, watch, calls } = unscored(t);
  watch.stuck.set(folder, "its hive ended");
  assert.deepEqual((await pass(watch)).map(({ text }) => text), [`ready to merge, ${URL}`]);
  await idle(watch);
  assert.equal(calls().length, 0);
});

test("a card whose factory can't be read needs you",async (t) => {
  const { folder, gh, watch } = watched(t, [opened]);
  const factory = copyOfFactory(t);
  const spec = path.join(factory, "factory.yaml");
  writeFileSync(spec, `color: blue\n${readFileSync(spec, "utf8")}`);
  saveRun({ ...readRun(folder)!, factory });
  gh.set({ [BRANCH]: ghPull() });
  const [status] = await pass(watch);
  assert.match(status!.text, /can't be used:\n.*color/);
  assert.equal(status!.needsYou, true);
});
