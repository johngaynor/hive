// Starts hive: none
// What rented-totals.ts prints for the head row of hive-v3: how many machines are
// rented and what they cost, from the dispatcher and hive's file with the prices,
// with no question to AWS. v3-counts.test.ts has how the row draws it.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { OWN, dispatcherFile } from "../../src/runner/reach.ts";
import type { WorkerState } from "../../src/runner/reach.ts";
import { fakeAws } from "../fake-aws.ts";
import { setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

const SCRIPT = path.join(import.meta.dirname, "../..", "herdr/mods/hive/rented-totals.ts");

const worker = (name: string, price?: number): WorkerState => ({ name, state: "idle", why: null, since: 5, checkout: null, isConnected: true, ...(price === undefined ? {} : { rented: { price, since: 3, cost: 0.77 } }) });
const lost = (name: string): WorkerState => ({ ...worker(name), state: "unreachable", why: "it has gone", isConnected: false });
/** What a dispatcher answers that has a machine of its own, one more of the user's, and `others`. */
const having = (today: number, ...others: WorkerState[]) => ({ workers: [worker(OWN), worker("mini-1"), ...others], waiting: [], rentedCost: { today, week: 11.05 } });
const { rentedCost: _, ...OLDER } = having(0, worker("rent-1", 0.5));

/** Each row is what the dispatcher answers, or 500 for an error, or null when none runs, the prices in hive's file, and what the script prints. */
const PRINTS: [what: string, dispatcher: object | 500 | null, prices: string, prints: object | null][] = [
  ["how many machines are rented, the sum of their prices and what all cost today", having(4.2, worker("rent-1", 0.5), worker("rent-2", 0.25)), "", { count: 2, hour: 0.75, today: 4.2 }],
  ["a lost machine with a price in hive's file among them, and one with none not", having(4.2, worker("rent-1", 0.5), lost("rent-2"), lost("mini-2")), "0.25 rent-2\n", { count: 2, hour: 0.75, today: 4.2 }],
  ["0 when none is rented", having(0), "", { count: 0, hour: 0, today: 0 }],
  ["today's cost to the cent", having(4.2049), "", { count: 0, hour: 0, today: 4.2 }],
  ["no cost of today from a dispatcher of an older hive, which doesn't say it", OLDER, "", { count: 1, hour: 0.5, today: null }],
  ["null when the dispatcher can't say", 500, "", null],
  ["null when no dispatcher runs", null, "", null],
];
for (const [what, dispatcher, prices, prints] of PRINTS) {
  test(`rented-totals.ts prints ${what}, and doesn't call aws`, async (t) => {
    if (dispatcher !== null) {
      await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify(dispatcher === 500 ? {} : dispatcher)));
      writeFileSync(dispatcherFile("prices"), prices);
    } else {
      const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
      t.after(() => rmSync(home, { recursive: true }));
      setEnv(t, "HOME", home);
    }
    const called = fakeAws(t, "never");
    // Not execFileSync, since the dispatcher answers from this process.
    const { stdout } = await promisify(execFile)(process.execPath, [SCRIPT], { timeout: 60_000, killSignal: "SIGKILL" });
    assert.deepEqual(JSON.parse(stdout), prints);
    assert.equal(called().length, 0);
  });
}
