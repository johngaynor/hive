// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { keptDesignFolder } from "../../src/spec/design.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { didOf } from "../fake-claude.ts";
import { AFTER, CLOSES_PARENT, DONE, ENDS_PARENT, NOTES_PARENT, family } from "../fake-watch.ts";

/** The queries that read the parent. */
const READS_PARENT = /"id":"LAB-10"/;

/** Keeps a design for the parent, as its breakdown would have, and gives back whether it is still kept. */
function keepForParent(checkout: string): () => boolean {
  const kept = keptDesignFolder(checkout, "LAB-10");
  mkdirSync(path.join(kept, "files", "project"), { recursive: true });
  writeFileSync(path.join(kept, "files", "project", "A.dc.html"), "<html>A</html>");
  writeFileSync(path.join(kept, "kept.json"), JSON.stringify({ parent: { name: "LAB-10", link: "https://linear.app/acme/issue/LAB-10" }, links: [], at: new Date().toISOString() }));
  return () => existsSync(kept);
}

/** Each row is how a parent stands whose last open sub-issue has merged. */
const LAST_PART: [what: string, differs: Parameters<typeof family>[1]][] = [
  ["its other sub-issue is done", {}],
  ["its other sub-issue is canceled", { sister: { state: "canceled" } }],
  ["the merged one was closed by the time the watch looked", { first: { closed: true } }],
];

for (const [what, differs] of LAST_PART) {
  test(`a merge closes the parent that it was the last open part of when ${what}`, async (t) => {
    const { checkout, folder, watch, changes, lines, noted } = family(t, differs);
    const isKept = keepForParent(checkout);
    assert.deepEqual([await pass(watch), await pass(watch)], [[], []]);
    assert.deepEqual(changes(), [...(differs?.first?.closed ? [] : [DONE(12)]), DONE(10)]);
    assert.deepEqual([lines, noted()], [[CLOSES_PARENT], [NOTES_PARENT]]);
    assert.equal(existsSync(folder), false);
    assert.equal(isKept(), false, "what was kept for the closed parent is gone");
  });
}

/** Each row is a parent that a merge leaves as it is, and whether what was kept for it stays, which it does while the parent is open. */
const LEFT_PARENT: [what: string, differs: Parameters<typeof family>[1], kept: boolean][] = [
  ["has another open sub-issue", { sister: {} }, true],
  ["is closed already", { parent: { closed: true } }, false],
  ["is closed while another sub-issue is open, and blocks an issue", { parent: { closed: true }, sister: {}, more: [AFTER] }, true],
];

for (const [what, differs, kept] of LEFT_PARENT) {
  test(`a merge leaves a parent alone that ${what}, and says nothing of it`, async (t) => {
    const { checkout, folder, watch, changes, lines, noted } = family(t, differs);
    const isKept = keepForParent(checkout);
    assert.deepEqual(await pass(watch), []);
    assert.deepEqual([changes(), lines, noted()], [[DONE(12)], [], []]);
    assert.equal(existsSync(folder), false);
    assert.equal(isKept(), kept);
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
    const { checkout, folder, watch, said, lines, noted, mergeSister } = family(t, { fails, sister: { closed: !both }, more: [AFTER] });
    const isKept = keepForParent(checkout);
    const folders = [folder, ...(both ? [mergeSister()] : [])];
    assert.deepEqual([await pass(watch), await pass(watch)], [[], []], "nothing that it blocks has a card");
    assert.deepEqual(folders.map((gone) => existsSync(gone)), folders.map(() => false));
    assert.equal(isKept(), true, "what was kept stays for the parent that is still open");
    assert.deepEqual([lines.length, noted().length, said], [1, 1, []], lines.join("\n"));
    const part = /which (LAB-1[12]) is/.exec(lines[0]!)?.[1];
    assert.ok(lines[0]!.startsWith(`hive couldn't read or close LAB-10, which ${part} is a part of. Close it yourself once all its sub-issues are closed: https://linear.app/acme/issue/LAB-10\n${why}`), lines[0]);
    assert.ok(lines[0]!.endsWith("\nhive started nothing that LAB-10 blocks. Once it is closed, start that with hive run."), lines[0]);
    assert.equal(noted()[0], `LAB-10: Couldn't be read or closed after ${part}, a part of it, merged, so nothing that it blocks was started: ${why}`);
  });
}

test("a watch that is stopped as it sees to a parent says nothing of it, and the next one closes it", async (t) => {
  const { checkout, folder, watch, changes, lines, noted } = family(t);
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
