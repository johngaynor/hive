import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { newWatch, pass } from "../src/watch.ts";
import { didOf } from "./fake-claude.ts";
import type { Told } from "./fake-claude.ts";
import { CLOSES_PARENT, DONE, LOGIN, NEXT, NOTES_PARENT, ORDERS, family, idle, startsIn } from "./fake-watch.ts";

/** What LAB-10 is a part of, and what that is a part of. */
const ROOT: Told = { number: 7, title: "Run the shop" };
const TOP: Told = { number: 8, title: "Sell online", parent: ROOT };
const READS_TOP = /"id":"LAB-8"/;
const CLOSES_TOP = "LAB-8 is closed, since its last open sub-issue, LAB-10, is closed: https://linear.app/acme/issue/LAB-8";
const NOTES_TOP = "LAB-8: Closed, since its last open sub-issue, LAB-10, is closed";
/** An issue that the top one blocks, and one that LAB-10 blocks too. */
const AFTER_TOP: Told[] = [{ ...NEXT, blockers: [TOP] }, { ...NEXT, number: 14, blockers: [ORDERS, TOP] }];
const STARTED_AFTER_TOP = ["LAB-13 has started, since LAB-8 is closed", "LAB-14 has started, since LAB-10 is closed"];

for (const restarting of [false, true]) {
  test(`a merge closes each issue above it that has no other open part, and what those blocked is started once${restarting ? " by the next watch, when this one waits to start again" : ""}`, async (t) => {
    const top = { ...TOP, parent: undefined };
    const { checkout, folder, watch, changes, said, lines, calls, go } = family(t, { parent: { parent: top }, more: [{ ...top, subIssues: [ORDERS] }, ...AFTER_TOP] });
    await go();
    watch.restarting = restarting;
    let stands = await pass(watch);
    assert.deepEqual([lines, existsSync(folder)], [[CLOSES_PARENT, CLOSES_TOP], false]);
    assert.deepEqual(changes().slice(0, 3), [DONE(12), DONE(10), DONE(8)], "all are closed before anything is started");
    assert.deepEqual(didOf(checkout).filter((line) => /^LAB-(10|8): /.test(line)).sort(), [NOTES_PARENT, NOTES_TOP].sort());
    let last = watch;
    if (restarting) {
      assert.deepEqual([stands, said], [[], []]);
      last = newWatch(checkout, { ...watch.on });
      stands = await pass(last);
    }
    await idle(last);
    assert.deepEqual(stands.map(({ card }) => card).sort(), ["lab-13-next-card", "lab-14-next-card"]);
    await pass(last);
    assert.deepEqual([startsIn(said), said.length, calls().length, lines.length], [STARTED_AFTER_TOP, 4, 2, 2], said.join("\n"));
  });
}

/** Each row is where the watch stops closing upwards from LAB-12: what differs, which issues it closes, and why LAB-8 couldn't be, if that is what stopped it. */
const CLIMB_STOPS: [what: string, differs: { sister?: Partial<Told>; aunt?: Told[]; fails?: RegExp }, closes: number[], why?: string][] = [
  ["the parent, when that has another open sub-issue", { sister: {} }, [12]],
  ["the one above the parent, when that has another open sub-issue", { aunt: [{ number: 9, title: "Ship the orders" }] }, [12, 10]],
  ["the one above the parent, when that can't be read", { fails: READS_TOP }, [12, 10], "Linear couldn't give LAB-8: It is down.\nCheck the link or the name, and that the account the key in LINEAR_API_KEY belongs to can see the issue."],
  ["the one above the parent, when that can't be closed", { fails: /"issue":"id-8"/ }, [12, 10], "Linear couldn't close LAB-8: It is down.\nCheck that the key in LINEAR_API_KEY may write, and that the account it belongs to can change the team's issues."],
];

for (const [what, { sister = { closed: true }, aunt = [], fails }, closes, why] of CLIMB_STOPS) {
  test(`closing upwards stops at ${what}, and nothing above is touched`, async (t) => {
    const more = [{ ...TOP, subIssues: [ORDERS, ...aunt] }, { ...ROOT, subIssues: [TOP] }];
    const { checkout, folder, watch, changes, requests, lines } = family(t, { parent: { parent: TOP }, sister, more, ...(fails && { fails }) });
    assert.deepEqual([await pass(watch), await pass(watch)], [[], []]);
    assert.equal(existsSync(folder), false);
    assert.deepEqual(changes().filter((change) => why === undefined || !isDeepStrictEqual(change, DONE(8))), closes.map(DONE));
    const closed = closes.includes(10);
    const failed = `hive couldn't read or close LAB-8, which LAB-10 is a part of. Close it yourself once all its sub-issues are closed: https://linear.app/acme/issue/LAB-8\n${why}\nhive started nothing that LAB-8 blocks. Once it is closed, start that with hive run.`;
    assert.deepEqual(lines, [...(closed ? [CLOSES_PARENT] : []), ...(why === undefined ? [] : [failed])]);
    const noted = `LAB-8: Couldn't be read or closed after LAB-10, a part of it, was closed, so nothing that it blocks was started: ${why?.split("\n")[0]}`;
    assert.deepEqual(didOf(checkout).filter((line) => /^LAB-(10|8|7): /.test(line)).sort(), [...(closed ? [NOTES_PARENT] : []), ...(why === undefined ? [] : [noted])].sort());
    assert.doesNotMatch(JSON.stringify(requests), /LAB-7|id-7/);
  });
}

test("a watch that is stopped partway up leaves the rest to the next one, which goes on past the parent that is closed already", async (t) => {
  const { checkout, folder, watch, said, lines, go } = family(t, { parent: { parent: TOP }, more: [{ ...TOP, subIssues: [ORDERS] }, { ...ROOT, subIssues: [TOP, LOGIN] }, ...AFTER_TOP] });
  await go();
  const stop = new AbortController();
  const linear = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (stop.signal.aborted || !READS_TOP.test(init.body as string)) return linear(url, init);
    stop.abort();
    return Promise.reject(new TypeError("fetch failed"));
  });
  await pass(watch, stop.signal);
  assert.deepEqual([said, lines, existsSync(folder)], [[], [CLOSES_PARENT], true]);
  const next = newWatch(checkout, { ...watch.on });
  await pass(next);
  await idle(next);
  assert.deepEqual([lines, startsIn(said), existsSync(folder)], [[CLOSES_PARENT, CLOSES_TOP], STARTED_AFTER_TOP, false]);
});
