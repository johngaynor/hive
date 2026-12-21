// Starts hive: dispatcher, worker, test
// A worker that isn't heard from for longer than its lease. The other tests of
// the workers are in the other worker-*.test.ts files.
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { HERE, NAMED, TAKES, dispatchHere, finish, hasBegun, isGoing, keepBusy, letEnd, logOf, network, otherComputer, ownHome, portOf, runsOn, startNamed, startWorker, startedBy, statuses, test, tokenOf, until, uses } from "../dispatching.ts";
import { remember } from "../leftovers.ts";

/** Each row is how a worker is no longer heard from, and how it is again. */
const SILENT: [how: string, lose: (pid: number, cut: () => void) => void, find: (pid: number, mend: () => void) => void][] = [
  ["its computer is off the network", (_, cut) => cut(), (_, mend) => mend()],
  ["its computer stands still", (pid) => process.kill(pid, "SIGSTOP"), (pid) => process.kill(pid, "SIGCONT")],
];

for (const [how, lose, find] of SILENT) {
  test(`when a worker isn't heard from since ${how}, its run starts again on the next one, its own tests end once it is back, and the run counts once`, async (t) => {
    const home = ownHome(t, NAMED);
    const { said } = await dispatchHere(t, { lease: 6000 });
    const a = await keepBusy(t, home);
    const net = await network(t, portOf(home));
    const mini = otherComputer(t, tokenOf(home));
    const worker = startWorker(mini, net.port, "mini");
    await until("it takes runs", () => said().includes(TAKES));
    const b = startNamed(t, "b");
    await until("b runs there", () => hasBegun(mini.home, "b"));
    await setTimeout(7000);
    assert.ok(!b.said().includes("goes back"), "a run goes on for longer than the lease while its worker is heard");

    remember();
    const lost = Date.now();
    lose(worker.process.pid!, net.cut);
    const why = "The worker on mini hasn't been heard from for 6 seconds";
    await until("hive test says so", () => b.said().endsWith(`${runsOn("mini")}${why}, so the run goes back in the queue.\n`));
    assert.ok(Date.now() - lost > 3000,"not before the lease is over");
    await until("b is next in line", () => b.doing() === "waiting to run the tests, next in line");
    assert.ok(said().includes(`${why}.\n`), said());
    const isCutOff = how.includes("network");
    if (!isCutOff) letEnd(mini.home, "b"); // They pass, and the worker would say so once it goes on.

    await finish(a, home);
    await until("b runs here, from the beginning", () => hasBegun(home, "b"));
    if (isCutOff) assert.ok(isGoing(startedBy(mini.home, "b")), "it can't tell this from a dispatcher that starts again");
    find(worker.process.pid!, net.mend);
    await until("the worker takes runs again", () => said().split(TAKES).length === 3, 30);
    assert.ok(!isGoing(startedBy(mini.home, "b")));
    assert.equal(uses().length, 1, "what it did before doesn't count");
    await finish(b, home);
    assert.ok(b.said().endsWith(`goes back in the queue.\n${HERE}b is done\n`), b.said());
    assert.deepEqual([statuses(home), uses().map(({ on }) => on)], [["passed", "passed"], [undefined, undefined]]);
    assert.deepEqual(logOf(b.repo).map(({ event }) => event), ["started", "passed"]);
  });
}
