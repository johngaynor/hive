// Starts hive: worker, test
// The dispatcher is off for a while, with runs in its queues and on the workers,
// whose tests end or whose hive test is killed meanwhile, and then starts again.

import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { NAMED, dispatchHere, hasBegun, isGoing, letEnd, ownHome, startedBy, statuses } from "../dispatching.ts";
import { remember } from "../leftovers.ts";
import { finish, keepAllBusy, test, until } from "./dispatcher-restart-shared.ts";

const HOUR = 60 * 60_000;

/** Each row is what the tests of another computer do while the dispatcher is off for 2 hours, and how their run ends. */
const LONG_OFF: [what: string, ends: boolean, code: number, status: string][] = [
  ["passes when its tests did meanwhile", true, 0, "passed"],
  ["is timed out when its tests still go on", false, 1, "timed out"],
];

for (const [what, ends, code, status] of LONG_OFF) {
  test(`a run of another computer ${what}, though the dispatcher was off for longer than a run can take`, async (t) => {
    const home = ownHome(t, NAMED);
    const began = Date.now();
    t.mock.timers.enable({ apis: ["Date"], now: began }); // The dispatcher is in this process, and all else goes by the real time.
    const first = await dispatchHere(t, {});
    const { b, mini } = await keepAllBusy(t, home, first.port);
    const started = startedBy(mini.home, "b");
    remember();
    await first.stop();
    if (ends) letEnd(mini.home, "b");
    if (ends) await until("its tests have ended", () => readdirSync(path.join(mini.home, "hive-tests")).length === 0);
    await setTimeout(2000); // The worker knows.
    assert.equal(isGoing(started), !ends);
    t.mock.timers.setTime(began + 2 * HOUR);
    await dispatchHere(t, {}, first.port);
    assert.equal(await b.ended, code, b.said());
    assert.equal(b.said().endsWith("b is done\n"), ends, b.said());
    assert.equal(statuses(home)[1], status);
    await until("its tests have ended", () => !isGoing(started));
  });
}

/** Each row is where a run is whose hive test is killed while the dispatcher is off. */
for (const where of ["in its queue", "on another computer"]) {
  test(`a run ${where} whose hive test was killed while the dispatcher was off is cancelled soon after the start, and the others go on`, async (t) => {
    const home = ownHome(t, NAMED);
    const first = await dispatchHere(t, {});
    const { a, b, c, mini } = await keepAllBusy(t, home, first.port);
    remember();
    await first.stop();
    const own = where === "in its queue" ? c : b;
    own.process.kill("SIGKILL");
    await own.ended;
    if (own === c) { // So that the worker there is free.
      letEnd(mini.home, "b");
      await until("b's tests have ended", () => !isGoing(startedBy(mini.home, "b")));
    }
    await dispatchHere(t, { alone: 8000 }, first.port); // Longer than nothing is given out.
    const row = own === c ? 2 : 1;
    await until("it is cancelled", () => statuses(home)[row] === "cancelled");
    if (own === c) assert.ok(![home, mini.home].some((one) => hasBegun(one, "c")), "it never starts, though a worker is free");
    else await until("its tests have ended", () => !isGoing(startedBy(mini.home, "b")));
    for (const run of [a, b, c]) if (run !== own) await finish(run, 0, home, mini.home);
    assert.deepEqual(statuses(home), [a, b, c].map((run) => (run === own ? "cancelled" : "passed")));
    await until("nothing of it is kept", () => readdirSync(path.join(home, ".hive/dispatcher/runs")).length === 0);
  });
}
