// Starts hive: dispatcher, worker, test
// Where a run goes next once it has gone back in its queue, since it failed before
// any test on a machine that hasn't shown yet that it can run tests. What shows
// that, and the runs that don't go back, are in dispatcher-shown.test.ts.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { hiveFolder, save } from "../../src/files.ts";
import { OWN } from "../../src/runner/reach.ts";
import { AGAIN, LIMIT, NAMED, TAKES, didFor, didIn, dispatchHere, dispatcherIn, finish, hasBegun, keepBusy, letEnd, markedIn, otherComputer, ownHome, portOf, repoWithFile, rowsIn, runsOn, startAll, startDispatcher, startNamed, startTest, startWorker, statuses, tokenOf, until } from "../dispatching.ts";
import type { Named } from "../dispatching.ts";
import { setEnv } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { BACK, FAILS, WHY, heldLine, joins, namesOf, ofRoutine, put, ranOn, stop, switchOff, take } from "./dispatcher-shared.ts";

/** A test that fails when it isn't done in time. Each one here starts many processes. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

test("when 13 runs of 11 queues wait and a machine that fails each at once joins beside one that works, 2 go back from it, it gets no more, and none ends as failed", async (t) => {
  const dispatcher = await startDispatcher(t, NAMED);
  const { home } = dispatcher;
  const [a, ...cards] = await startAll(t, home, ["a", ...Array.from({ length: 10 }, (_, i) => `c${i}`)]) as [Named, ...Named[]]; // Each waits before the next one starts, so c0 and c1 go out first.
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), "r");
  ofRoutine(home, checkout);
  const routine = [1, 2, 3].map(() => startTest(t, checkout)); // Only a routine has several runs at once from one checkout.
  await until("all of them wait", () => statuses(home).filter((status) => status === "waiting").length === 13);
  assert.equal(new Set(rowsIn(home).slice(1).map(([queue]) => queue)).size, 11);

  const mini = await joins(t, dispatcher);
  await until("mini is held", () => dispatcher.said().includes(heldLine("mini")));
  await setTimeout(1500); // mini normally asks for another within that, once it has looked at its tools.
  assert.deepEqual(ranOn(mini.home), ["c0", "c1"]);
  for (const { said } of cards.slice(0, 2)) await until("it says so", () => said().endsWith(BACK));
  assert.equal(didIn(home).filter((line) => line.endsWith(`: Back in the queue: ${WHY}`)).length, 2);
  assert.equal(didFor(home, "a-card").filter((line) => line === `a-card: Back in the queue: ${WHY}`).length, 2);
  assert.equal(markedIn(home).filter((line) => line === `a-card: Back in the queue: ${WHY}`).length, 2);
  assert.ok(didFor(home, "mini").some((line) => line.startsWith("mini: Can't run the tests: ")), didIn(home).join("\n"));
  assert.deepEqual(markedIn(home).filter((line) => line.startsWith("mini: ")), [], "a line on a machine isn't one on a run");
  assert.equal(dispatcher.said().split(heldLine("mini")).length, 2, "it says so once");
  assert.deepEqual(namesOf(home, "held"), ["mini"]);

  for (const name of ["a", "r", ...cards.map(({ name }) => name)]) letEnd(home, name);
  for (const { ended, said } of [a, ...cards, ...routine]) assert.equal(await ended, 0, said());
  assert.deepEqual(statuses(home), Array.from({ length: 14 }, () => "passed"));
});

test("a run that went back goes to the same machine again once no other could take it, and then ends as its tests did", async (t) => {
  const dispatcher = await startDispatcher(t, NAMED);
  const { home } = dispatcher;
  await keepBusy(t, home);
  const mini = await joins(t, dispatcher);
  const b = startNamed(t, "b");
  await until("b goes back", () => b.said().endsWith(BACK));
  await setTimeout(1500); // mini normally asks for another within that, once it has looked at its tools.
  assert.deepEqual(ranOn(mini.home), ["b"], "it waits for this Mac, which is busy");
  switchOff(home);
  assert.equal(await b.ended, 7, b.said());
  assert.deepEqual(ranOn(mini.home), ["b", "b"]);
  assert.equal(b.said().split(BACK).length, 2, "it says so once");
  assert.ok(b.said().endsWith(`${runsOn("mini")}this just is too old\n`), b.said());
});

test("a run that went back doesn't go to that machine again after the dispatcher was started again, and ends when it fails before any test on another", async (t) => {
  const first = await startDispatcher(t, `${NAMED}; exit 5`);
  const { home } = first;
  const port = portOf(home);
  save(path.join(home, ".hive/dispatcher/tiers"), `2 ${OWN}\n`); // So that mini goes first wherever it may.
  const a = await keepBusy(t, home);
  const mini = await joins(t, first);
  const b = startNamed(t, "b");
  await until("b goes back", () => b.said().endsWith(BACK));
  await stop(first);
  a.process.kill("SIGTERM"); // So that b is the only run, and this Mac has shown nothing when it gets b.
  await a.ended;
  const again = await dispatcherIn(home, port);
  await until("mini is back", () => again.said().includes(TAKES));
  await until("b runs on this Mac", () => hasBegun(home, "b"));
  letEnd(home, "b");
  assert.equal(await b.ended, 5, b.said());
  assert.deepEqual(ranOn(mini.home), ["b"]);
  assert.equal(b.said().split(BACK).length, 2, b.said());
  assert.ok(b.said().endsWith("b is done\n"), b.said());
  assert.ok(!existsSync(path.join(home, ".hive/dispatcher/shown")), "neither machine has shown anything");
});

/** The worker that the dispatcher in this process has started. */
const ownWorker = () => Number(spawnSync("pgrep", ["-P", String(process.pid), "-f", "own-worker.ts"], { encoding: "utf8" }).stdout.trim());

/** Each row is whether the dispatcher's own worker comes back once it was killed, and the lease. */
const KILLED: [what: string, comesBack: boolean, lease: number][] = [
  ["goes to this Mac, not to that machine again, when this Mac's worker dies and comes back", true, 30_000],
  ["goes to that machine again once this Mac's worker has been gone for as long as the lease", false, 6000],
];

for (const [what, comesBack, lease] of KILLED) {
  test(`a run that went back ${what}`, async (t) => {
    const home = ownHome(t, NAMED);
    const dispatcher = await dispatchHere(t, { lease });
    const a = await keepBusy(t, home);
    const mini = await joins(t, { home, said: dispatcher.said });
    const b = startNamed(t, "b");
    await until("b goes back", () => b.said().endsWith(BACK));
    await finish(a, home);
    await until("b runs on this Mac", () => hasBegun(home, "b"));
    take(home, "b");
    remember();
    if (!comesBack) setEnv(t, "NODE_OPTIONS", `--require ${path.join(home, "nowhere.cjs")}`); // So that each worker that the dispatcher starts from now on dies at once.
    const killed = Date.now();
    process.kill(ownWorker(), "SIGKILL"); // mini is free, and normally waits for a run by now.
    if (comesBack) {
      await until("b runs on this Mac again", () => hasBegun(home, "b"));
      await finish(b, home);
      assert.deepEqual(ranOn(mini.home), ["b"]);
      return;
    }
    await until("b ends", () => b.process.exitCode !== null);
    assert.equal(await b.ended, 7, b.said());
    assert.deepEqual(ranOn(mini.home), ["b", "b"]);
    assert.ok(Date.now() - killed > lease, "not before the lease is over");
  });
}

/** Each row is why this Mac couldn't take b once its worker is back, what is so before b starts, how b has tried this Mac then, and what is done once this Mac's worker is gone. */
const UNFIT: [why: string, before: (home: string) => void, hasTried: (home: string, said: string) => boolean, after: (home: string) => void][] = [
  ["is switched off", () => {}, (home) => hasBegun(home, "b"), switchOff],
  ["couldn't start it", (home) => put(home, "hive-tests"), (_, said) => said.includes("The tests couldn't be run "), () => {}], // A file where its folder goes.
];

for (const [why, before, hasTried, after] of UNFIT) {
  test(`a run that went back goes to that machine again at once when this Mac's worker has gone and this Mac ${why}`, async (t) => {
    const home = ownHome(t, NAMED);
    hiveFolder("dispatcher");
    save(path.join(home, ".hive/dispatcher/tiers"), `2 ${OWN}\n`); // So that b goes to mini first.
    before(home);
    const dispatcher = await dispatchHere(t, { lease: 2 * LIMIT }); // Longer than the test waits for anything.
    const mini = await joins(t, { home, said: dispatcher.said });
    mini.put("just", `while [ "$1" = --version ] && [ -e "$HOME/looks" ]; do sleep 0.05; done\n${FAILS}`);
    put(mini.home, "looks"); // So that mini, which looks at its tools after b, asks for no run while this is there, but for 10 seconds at most, since it gives up looking then.
    const b = startNamed(t, "b");
    await until("b goes back", () => b.said().includes(BACK));
    await until("b has tried this Mac", () => hasTried(home, b.said()));
    remember();
    setEnv(t, "NODE_OPTIONS", `--require ${path.join(home, "nowhere.cjs")}`); // So that each worker that the dispatcher starts from now on dies at once.
    process.kill(ownWorker(), "SIGKILL");
    await until("this Mac's worker has gone", () => dispatcher.said().includes("has died"));
    assert.deepEqual(ranOn(mini.home), ["b"], "mini hasn't got b again while this Mac's worker was there");
    after(home);
    take(mini.home, "looks");
    await until("b ends", () => b.process.exitCode !== null);
    assert.equal(await b.ended, 7, b.said());
    assert.deepEqual(ranOn(mini.home), ["b", "b"]);
  });
}

test("after a restart, a run that went back isn't given to that machine again while another that could take it isn't back yet", async (t) => {
  const home = ownHome(t, NAMED);
  hiveFolder("dispatcher");
  switchOff(home); // So that only the other two get runs.
  save(path.join(home, ".hive/dispatcher/tiers"), "2 studio\n"); // So that b goes to mini first.
  const first = await dispatcherIn(home);
  const port = portOf(home);
  const studio = otherComputer(t, tokenOf(home));
  const { process: worker } = startWorker(studio, port, "studio");
  await until("studio takes runs", () => first.said().includes("studio: takes runs.\n"));
  const a = await keepBusy(t, studio.home);
  const mini = await joins(t, first);
  const b = startNamed(t, "b");
  await until("b goes back", () => b.said().endsWith(BACK));
  worker.kill("SIGSTOP"); // So that it neither asks for b once a is stopped, nor is back before it goes on.
  a.process.kill("SIGTERM");
  await a.ended;
  await until("a is cancelled", () => statuses(home)[0] === "cancelled");
  await stop(first);
  const again = await dispatcherIn(home, port);
  await until("mini is back", () => again.said().includes(TAKES));
  await until("b's hive test is back", () => b.said().includes(AGAIN));
  const c = startNamed(t, "c");
  assert.equal(await c.ended, 7, c.said());
  assert.deepEqual(ranOn(mini.home), ["b", "c"], "mini has asked for a run, and got c, though b came first");
  worker.kill("SIGCONT");
  await until("b runs on studio", () => hasBegun(studio.home, "b"));
  await finish(b, studio.home);
  assert.deepEqual(ranOn(mini.home), ["b", "c"]);
});
