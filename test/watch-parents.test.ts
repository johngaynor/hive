import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { newWatch, pass } from "../src/watch.ts";
import { didOf } from "./fake-claude.ts";
import { AFTER, CLOSES_PARENT, DONE, ENDS_PARENT, NOTES_PARENT, family } from "./fake-watch.ts";

/** The queries that read the parent. */
const READS_PARENT = /"id":"LAB-10"/;

/** Each row is how a parent stands whose last open sub-issue has merged, and whether the watch waits to start again. */
const LAST_PART: [what: string, differs: Parameters<typeof family>[1], restarting?: boolean][] = [
  ["its other sub-issue is done", {}],
  ["its other sub-issue is canceled", { sister: { state: "canceled" } }],
  ["the merged one was closed by the time the watch looked", { first: { closed: true } }],
  ["the watch waits to start again", {}, true],
];

for (const [what, differs, restarting = false] of LAST_PART) {
  test(`a merge closes the parent that it was the last open part of when ${what}`, async (t) => {
    const { folder, watch, changes, lines, noted } = family(t, differs);
    watch.restarting = restarting;
    assert.deepEqual([await pass(watch), await pass(watch)], [[], []]);
    assert.deepEqual(changes(), [...(differs?.first?.closed ? [] : [DONE(12)]), DONE(10)]);
    assert.deepEqual([lines, noted()], [[CLOSES_PARENT], [NOTES_PARENT]]);
    assert.equal(existsSync(folder), false);
  });
}

/** Each row is a parent that a merge leaves as it is. */
const LEFT_PARENT: [what: string, differs: Parameters<typeof family>[1]][] = [
  ["has another open sub-issue", { sister: {} }],
  ["is closed already", { parent: { closed: true } }],
  ["is closed while another sub-issue is open, and blocks an issue", { parent: { closed: true }, sister: {}, more: [AFTER] }],
];

for (const [what, differs] of LEFT_PARENT) {
  test(`a merge leaves a parent alone that ${what}, and says nothing of it`, async (t) => {
    const { folder, watch, changes, lines, noted } = family(t, differs);
    assert.deepEqual(await pass(watch), []);
    assert.deepEqual([changes(), lines, noted()], [[DONE(12)], [], []]);
    assert.equal(existsSync(folder), false);
  });
}

test("a parent whose last two open sub-issues merge by the same look is closed once, and that is said once", async (t) => {
  const { watch, changes, lines, noted, mergeSister } = family(t, { sister: {} });
  mergeSister();
  assert.deepEqual(await pass(watch), []);
  assert.equal(changes().filter((change) => isDeepStrictEqual(change, DONE(10))).length, 1);
  assert.equal(changes().length, 3);
  assert.deepEqual([lines.length, noted().length], [1, 1], lines.join("\n"));
  assert.match(lines[0]!, /^LAB-10 is closed, since its last open sub-issue, LAB-1[12], has merged: /);
});

/** Each row is why a parent isn't closed: the queries that fail, the reason given, and whether its other sub-issue merges by the same look. */
const PARENT_FAILS: [what: string, fails: RegExp, why: string, both?: boolean][] = [
  ["can't be read", READS_PARENT, "Linear couldn't give LAB-10: It is down."],
  ["can't be closed", ENDS_PARENT, "Linear couldn't close LAB-10: It is down."],
  ["can't be closed after two of its sub-issues merged by the same look", ENDS_PARENT, "Linear couldn't close LAB-10: It is down.", true],
];

for (const [what, fails, why, both = false] of PARENT_FAILS) {
  test(`when a parent ${what}, the watch says so once, and the merged card is cleared away all the same`, async (t) => {
    const { folder, watch, said, lines, noted, mergeSister } = family(t, { fails, sister: { closed: !both }, more: [AFTER] });
    const folders = [folder, ...(both ? [mergeSister()] : [])];
    assert.deepEqual([await pass(watch), await pass(watch)], [[], []], "nothing that it blocks has a card");
    assert.deepEqual(folders.map((gone) => existsSync(gone)), folders.map(() => false));
    assert.deepEqual([lines.length, noted().length, said], [1, 1, []], lines.join("\n"));
    const part = /which (LAB-1[12]) is/.exec(lines[0]!)?.[1];
    assert.ok(lines[0]!.startsWith(`hive couldn't read or close LAB-10, which ${part} is a part of. Close it yourself once all its sub-issues are closed: https://linear.app/acme/issue/LAB-10\n${why}`), lines[0]);
    assert.ok(lines[0]!.endsWith("\nhive started nothing that LAB-10 blocks. Once it is closed, start that with hive run."), lines[0]);
    assert.equal(noted()[0], `LAB-10: Couldn't be read or closed after ${part}, a part of it, merged, so nothing that it blocks was started: ${why}`);
  });
}

test("a parent that can't be closed is said only once while the merged card is kept, as what it blocked can't be saved", async (t) => {
  const { checkout, folder, watch, lines, noted } = family(t, { fails: ENDS_PARENT });
  watch.restarting = true;
  const inTheWay = path.join(checkout, ".git/hive-merged-a-card.json.new");
  mkdirSync(inTheWay);
  for (let look = 0; look < 2; look++) assert.match((await pass(watch))[0]!.text, /can't be saved/);
  rmSync(inTheWay, { recursive: true });
  assert.deepEqual(await pass(watch), []);
  assert.deepEqual([existsSync(folder), lines.length, noted().length], [false, 1, 1]);
});

for (const restarting of [false, true]) {
  test(`a watch that is stopped as it sees to a parent${restarting ? " while it waits to start again" : ""} says nothing of it, and the next one closes it`, async (t) => {
    const { checkout, folder, watch, changes, lines, noted } = family(t);
    watch.restarting = restarting;
    const stop = new AbortController();
    const linear = globalThis.fetch;
    t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
      if (stop.signal.aborted || !READS_PARENT.test(init.body as string)) return linear(url, init);
      stop.abort();
      return Promise.reject(new TypeError("fetch failed"));
    });
    await pass(watch, stop.signal);
    assert.deepEqual([lines, didOf(checkout), existsSync(folder)], [[], [], true]);
    const next = newWatch(checkout, { parent: (text) => lines.push(text) });
    assert.deepEqual(await pass(next), []);
    assert.deepEqual([lines, noted(), existsSync(folder)], [[CLOSES_PARENT], [NOTES_PARENT], false]);
    assert.deepEqual(changes(), [DONE(12), DONE(10)]);
  });
}
