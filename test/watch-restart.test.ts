import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Handoff } from "../src/step.ts";
import { git, readRun, saveRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { copyOfDefault, didOf, ghPull, linearWith } from "./fake-claude.ts";
import { AFTER, BRANCH, CLOSES_PARENT, CONFLICT, FAILED, FIRST, LAB, LOGIN, MERGED, NEXT, ON, TURN_OFF, URL, asks, chain, family, folderOf, handoff, idle, opened, readsBlocked, sentBack, startsIn, watched } from "./fake-watch.ts";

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

test("what a parent blocked is started by the next watch, also when the merge could be saved for that only after the parent was closed", async (t) => {
  const { checkout, folder, watch, lines, calls, go } = family(t, { more: [AFTER] });
  await go();
  watch.restarting = true;
  const inTheWay = path.join(checkout, ".git/hive-merged-a-card.json.new");
  mkdirSync(inTheWay);
  assert.match((await pass(watch))[0]!.text, /can't be saved/);
  assert.deepEqual([lines, existsSync(folder)], [[CLOSES_PARENT], true]);
  rmSync(inTheWay, { recursive: true });
  assert.deepEqual([await pass(watch), existsSync(folder)], [[], false]);
  const next = newWatch(checkout, { ...watch.on });
  assert.deepEqual((await pass(next)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(next);
  assert.deepEqual([calls().length, lines], [1, [CLOSES_PARENT]]);
});

test("what a parent blocked is started also when the watch that closed it saved only that one, as hive did before it closed any above it", async (t) => {
  const { checkout, watch, said, go } = family(t, { more: [AFTER] });
  await go();
  watch.restarting = true;
  await pass(watch);
  const file = path.join(checkout, ".git/hive-merged-a-card.json");
  const { factory, card } = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ factory, card, parent: { name: "LAB-10", link: "https://linear.app/acme/issue/LAB-10" } }));
  const next = newWatch(checkout, { ...watch.on });
  await pass(next);
  await idle(next);
  assert.deepEqual(startsIn(said), ["LAB-13 has started, since LAB-10 is closed"]);
});

test("a merge whose worktree is kept starts what it blocked only once", async (t) => {
  const { checkout, folder, watch, said, calls, requests, go } = chain(t, [NEXT, { ...NEXT, number: 14, closed: true, state: "completed" }]);
  writeFileSync(path.join(folder, "notes.txt"), "Mine");
  await pass(watch);
  await go();
  const before = [said.length, calls().length, requests.length];
  assert.deepEqual(before.slice(0, 2), [3, 1]);
  await pass(watch);
  const next = newWatch(checkout);
  next.on.chained = (text) => said.push(text);
  await pass(next);
  await idle(next);
  assert.deepEqual([said.length, calls().length, requests.length], before);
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

test("a card that merges while the watch waits to start again is cleared away, and the next watch starts what it blocked", async (t) => {
  const { checkout, folder, factory, watch, told, said, calls, changes, go } = chain(t, [NEXT, { ...NEXT, number: 14, blockers: [FIRST, LOGIN] }]);
  await go();
  watch.restarting = true;
  assert.deepEqual([await pass(watch), await pass(watch)], [[], []]);
  await idle(watch);
  assert.deepEqual([existsSync(folder), git(checkout, "branch", "--list", BRANCH)], [false, ""]);
  assert.deepEqual([told, changes(), didOf(checkout)], [[{ ...LAB, closed: "now" }], [{ issue: "id-12", state: "done" }], [MERGED]]);
  assert.deepEqual([said, calls()], [[], []]);

  const next = newWatch(checkout, { chained: (text) => said.push(text) });
  await pass(next, AbortSignal.abort());
  await idle(next);
  assert.deepEqual([said, calls(), didOf(checkout)], [[], [], [MERGED]], "one that is stopped as it looks leaves them to the one after it");

  assert.deepEqual((await pass(next)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(next);
  const own = folderOf(checkout, "lab-13-next-card");
  assert.deepEqual([calls().map(({ cwd }) => cwd), readRun(own)!.factory], [[own], factory]);
  const lines = [
    "LAB-13 is now In Progress.",
    `LAB-13 has started, since LAB-12 has merged and nothing blocks it any more. It runs in ${own}, on the branch card/lab-13-next-card.`,
    "hive didn't start LAB-14 after LAB-12 merged, since it waits for LAB-9: https://linear.app/acme/issue/LAB-14",
  ];
  assert.deepEqual([...said].sort(), lines.sort());
  await pass(next);
  await idle(next);
  assert.deepEqual([said.length, calls().length], [lines.length, 1], "only once");
});

/** Each row is how Linear is once the new watch runs, after a card merged while the one before waited to start again, and what is said of what the card blocked. */
const SINCE: [what: string, fails: RegExp | undefined, said: RegExp][] = [
  ["the merged card's issue was reopened", undefined, /^hive didn't start LAB-13 after LAB-12 merged, since it waits for LAB-12: \S+LAB-13$/],
  ["Linear is down", /./, /^hive couldn't read what LAB-12 blocks, so it started none of that\. [^\n]*LAB-12\nLinear couldn't give LAB-12: It is down\./],
];

for (const [what, fails, line] of SINCE) {
  test(`when ${what} since, the new watch says once why it starts nothing, and changes nothing`, async (t) => {
    const { checkout, watch, said, calls, go } = chain(t, [NEXT]);
    await go();
    watch.restarting = true;
    await pass(watch);
    const { changes } = linearWith(t, [FIRST, NEXT], fails);
    const next = newWatch(checkout, { chained: (text) => said.push(text) });
    assert.deepEqual([await pass(next), await pass(next)], [[], []]);
    assert.equal(said.length, 1, said.join("\n"));
    assert.match(said[0]!, line);
    assert.deepEqual([calls(), changes()], [[], []]);
  });
}

test("a merged card is kept while what it blocked can't be saved for the new watch", async (t) => {
  const { checkout, folder, watch, calls, go } = chain(t, [NEXT]);
  await go();
  watch.restarting = true;
  const inTheWay = path.join(checkout, ".git/hive-merged-a-card.json.new");
  mkdirSync(inTheWay);
  const [status] = await pass(watch);
  assert.match(status!.text, /^merged, but its worktree is still there, since what LAB-12 blocks can't be saved for the watch to start once it has started again: .*EISDIR/);
  assert.equal(status!.needsYou, true);
  assert.ok(existsSync(folder) && git(checkout, "branch", "--list", BRANCH) !== "");

  rmSync(inTheWay, { recursive: true });
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual([existsSync(folder), calls()], [false, []]);
  const next = newWatch(checkout);
  assert.deepEqual((await pass(next)).map(({ card }) => card), ["lab-13-next-card"]);
  await idle(next);
  assert.equal(calls().length, 1);
});

test("a saved merge that can't be read needs you, and doesn't keep the watch from the others", async (t) => {
  const { checkout, watch } = watched(t, [handoff("plan", null, { needsHuman: true })]);
  const file = path.join(checkout, ".git/hive-merged-other.json");
  writeFileSync(file, "{");
  const [saved, card] = await pass(watch);
  assert.deepEqual([saved!.card, saved!.needsYou, card!.card], ["other", true, "a-card"]);
  assert.ok(saved!.text.includes(file), saved!.text);
});

/** Each row is a card that needs a session while the watch waits to start again: where it has got to, what GitHub says of its pull request, whether a watch started it, how it stands, and whether auto-merge is turned off. */
const NEEDS_SESSION: [what: string, handoffs: Handoff[], pull: object, byWatch: boolean, text: string, turnsOff: boolean][] = [
  ["whose pull request conflicts", [opened], { ...CONFLICT, ...ON }, false, `its pull request conflicts with main, ${URL}, and the card waits for the watch to start again, which sends it back`, true],
  ["whose pull request has a failed check", [opened], { ...FAILED, ...ON }, false, `its pull request has a failed check, ${URL}, and the card waits for the watch to start again, which sends it back`, true],
  ["partway through a fix", [...sentBack(1), handoff("pr", "review")], CONFLICT, false, "waits for the watch to start again, which goes on with review", false],
  ["that a watch started and left partway", [handoff("plan", "build")], {}, true, "waits for the watch to start again, which goes on with build", false],
];

for (const [what, handoffs, pull, byWatch, text, turnsOff] of NEEDS_SESSION) {
  test(`a card ${what} is left to the new watch while the watch waits to start again`, async (t) => {
    const { checkout, folder, gh, calls, watch } = watched(t, handoffs, [asks]);
    if (byWatch) saveRun({ ...readRun(folder)!, byWatch });
    gh.set({ [BRANCH]: ghPull(pull) });
    const before = readRun(folder);
    watch.restarting = true;
    const [status] = await pass(watch);
    await idle(watch);
    assert.deepEqual([status!.text, status!.needsYou], [text, false]);
    assert.equal(calls().length, 0);
    assert.deepEqual(readRun(folder), before, "the new watch finds it as it was");
    assert.deepEqual(gh.merges().map(({ asked }) => asked), turnsOff ? [TURN_OFF] : []);

    const next = newWatch(checkout);
    await pass(next);
    await idle(next);
    assert.deepEqual(calls().map(({ cwd }) => cwd), [folder]);
  });
}

test("a card whose factory can't be read needs you, but not while the watch waits to start again with code that may read it", async (t) => {
  const { folder, gh, watch } = watched(t, [opened]);
  const factory = copyOfDefault(t);
  const spec = path.join(factory, "factory.yaml");
  writeFileSync(spec, `color: blue\n${readFileSync(spec, "utf8")}`);
  saveRun({ ...readRun(folder)!, factory });
  gh.set({ [BRANCH]: ghPull() });
  const [before] = await pass(watch);
  assert.match(before!.text, /can't be used:\n.*color/);
  assert.equal(before!.needsYou, true);
  watch.restarting = true;
  const [status] = await pass(watch);
  assert.deepEqual([status!.text, status!.needsYou], ["waits for the watch to start again, since only the new code may be able to read its factory", false]);
});
