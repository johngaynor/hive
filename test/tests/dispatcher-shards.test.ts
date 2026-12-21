// Starts hive: dispatcher, worker, test
// Runs that go as one, and runs in shards: how each shard waits and runs, and how
// a shard that ends early, or a stop, ends the others.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { NAMED, SAYS_SHARD, WAITS, cardAt, didFor, dispatchHere, firstIn, hasBegun, hiveTest, isGoing, letEnd, logOf, otherComputer, ownHome, portOf, repoWithFile, shardsIn, startDispatcher, startTest, startWorker, startedBy, statuses, tokenOf, uses } from "../dispatching.ts";
import { standsHere } from "../../src/tests/stands.ts";
import { setEnv, until } from "../fake-claude.ts";
import { NONE_FOR_LONG, clock } from "../fake-machines.ts";
import { remember } from "../leftovers.ts";
import { MINUTE, ofRoutine, test } from "./dispatcher-shared.ts";

/** Each row is a run that goes as one, as it did before shards: whether its repo's hive.yaml on origin splits the tests, the areas that it runs, whether it is a routine's, and whether a dispatcher runs. */
const AS_ONE: [what: string, shards: number | undefined, areas: string[], routine: boolean, dispatcher: boolean][] = [
  ["a run of a repo with no test-shards", undefined, [], false, true],
  ["a run of some areas", 3, ["tests"], false, true],
  ["a routine's run", 3, [], true, true],
  ["a run with no dispatcher", 3, [], false, false],
];

for (const [what, shards, areas, routine, dispatcher] of AS_ONE) {
  test(`${what} goes as one, and its tests get no TEST_SHARD, also when hive's own environment has one`, async (t) => {
    setEnv(t, "TEST_SHARD", "9/9");
    const home = dispatcher ? (await startDispatcher(t, SAYS_SHARD)).home : ownHome(t, SAYS_SHARD);
    const { checkout } = repoWithFile(t, shards);
    if (routine) ofRoutine(home, checkout);
    const { status, stdout, stderr } = hiveTest(checkout, ...areas);
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual(shardsIn(home), ["none"]);
    if (dispatcher) assert.deepEqual(statuses(home), ["passed"]);
  });
}

/** Each row is where hive test runs: at a step of a card, by hand, or in a routine's checkout. Then whether its repo's hive.yaml on origin splits the tests, the areas that it runs, and whether each run that it hands in is marked first, the oldest first. */
const MARKED: [what: string, at: string, shards: number | undefined, areas: string[], marks: boolean[]][] = [
  ["at the default factory's fast step, which says x-tests: first, each shard is", "fast", 2, [], [true, true]],
  ["at the fast step, a run of some areas is", "fast", 2, ["tests"], [true]],
  ["at the fast step, a run of all the tests as one is", "fast", undefined, [], [true]],
  ["at the plan step, which has no x-tests, no shard is", "plan", 2, [], [false, false]],
  ["by hand, no run is", "by hand", undefined, [], [false]],
  ["in a routine's checkout, no run is", "routine", undefined, [], [false]],
];

for (const [what, at, shards, areas, marks] of MARKED) {
  test(`${what} handed in to the dispatcher as first`, async (t) => {
    const { home } = await startDispatcher(t, SAYS_SHARD);
    const folder = at === "by hand" || at === "routine" ? repoWithFile(t, shards).checkout : cardAt(t, "a", shards, at).folder;
    if (at === "routine") ofRoutine(home, folder);
    const { status, stdout, stderr } = hiveTest(folder, ...areas);
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual(firstIn(home), marks);
  });
}

/** Each row is a run: how many shards its repo's hive.yaml splits the tests into, the areas that it runs, and the areas and shard that the dispatcher says of the machine that runs it. */
const SAYS_OF_RUN: [what: string, shards: number | undefined, areas: string[], says: [areas: string[], shard: string]][] = [
  ["a shard", 2, [], [[], "1/2"]],
  ["a run of some areas", 2, ["tests"], [["tests"], ""]],
  ["a run of all the tests as one", undefined, [], [[], ""]],
];

for (const [what, shards, areas, says] of SAYS_OF_RUN) {
  test(`the dispatcher says the areas and the shard of ${what} on the machine that runs it`, async (t) => {
    const { home } = await startDispatcher(t, NAMED);
    const { folder } = cardAt(t, "a", shards);
    const run = startTest(t, folder, ...areas);
    await until("a runs", () => hasBegun(home, "a"));
    const busy = (await standsHere())!.machines.find(({ state }) => state === "busy")!;
    assert.deepEqual([busy.areas, busy.shard], says);
    letEnd(home, "a");
    assert.equal(await run.ended, 0, run.said());
  });
}

/** Tests that say which shard they are, report one test that passed, and wait for a file "go" in the home folder. */
const SHARD_WAITS = `${SAYS_SHARD}; echo passed >> "$HIVE_TESTS_REPORT"; echo "printed by $TEST_SHARD"; until [ -e "$HOME/go" ]; do sleep 0.05; done`;

/** Each row is how many workers are free, by the names of those beside the dispatcher's own. */
const SIDE_BY_SIDE: [what: string, others: string[]][] = [
  ["3 workers are free, they run side by side", ["mini", "studio"]],
  ["1 worker is free, they run one after another", []],
];

for (const [what, others] of SIDE_BY_SIDE) {
  test(`with test-shards: 3, each shard waits in the queue as a run of its own with its TEST_SHARD, and when ${what}, and hive test gives one result with the sum of their tests`, async (t) => {
    const { home, said } = await startDispatcher(t, SHARD_WAITS);
    const computers = others.map((name) => {
      const computer = otherComputer(t, tokenOf(home));
      startWorker(computer, portOf(home), name);
      return computer;
    });
    for (const name of others) await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
    const homes = [home, ...computers.map((computer) => computer.home)];
    const { repo, folder } = cardAt(t, "a", 3);
    const run = startTest(t, folder);
    if (others.length > 0) await until("each worker runs a shard at once", () => homes.every((one) => shardsIn(one).length === 1));
    else {
      await until("a shard runs, and the others wait", () => shardsIn(home).length === 1 && statuses(home).length === 3);
      await setTimeout(1000);
      assert.deepEqual([shardsIn(home), statuses(home)], [["1/3"], ["running", "waiting", "waiting"]]);
    }
    for (const one of homes) writeFileSync(path.join(one, "go"), "");
    assert.equal(await run.ended, 0, run.said());

    assert.deepEqual(homes.flatMap(shardsIn).sort(), ["1/3", "2/3", "3/3"]);
    if (others.length === 0) assert.deepEqual(shardsIn(home), ["1/3", "2/3", "3/3"]);
    assert.deepEqual(statuses(home), ["passed", "passed", "passed"]);
    assert.deepEqual(logOf(repo).map(({ event, tests }) => [event, tests]), [["started", undefined], ["passed", 3]]);
    assert.deepEqual(uses().map(({ tests, passed }) => [tests, passed]), [[1, true], [1, true], [1, true]], "each shard is counted by itself");
    const started = didFor(home, "a-card").filter((line) => line.includes("Started on"));
    assert.deepEqual(started.map((line) => line.replace(/ on (this Mac|mini|studio) /, " on X ")).sort(), [1, 2, 3].map((n) => `a-card: Started on X (shard ${n} of 3)`));
    const printed = run.said();
    const at = [1, 2, 3].map((n) => printed.indexOf(`Shard ${n} of 3:\n`));
    assert.ok(at.every((place, i) => place >= 0 && (i === 0 || place > at[i - 1]!)), printed);
    for (const n of [1, 2, 3]) assert.ok(printed.includes(`printed by ${n}/3\n`), printed);
  });
}

/** Tests that report one of their two, and then report nothing more, and don't end. */
const STUCK = 'printf "total 2\\nstarted a.test.ts\\npassed one\\n" >> "$HIVE_TESTS_REPORT"; touch "$HOME/waits"; sleep 1000';

/** Each row is what ends a shard: what hive test says of it, how the dispatcher has the shard then, and what starts the dispatcher with STUCK and gives back its home and what makes that happen. */
const ENDED_EARLY: [what: string, says: string, status: string, set: (t: TestContext) => Promise<{ home: string; end: () => void }>][] = [
  [
    "the dispatcher's hour",
    "The run went on for 1 hour. So hive ended it as failed, with all that it started.\n",
    "timed out",
    async (t) => {
      const home = ownHome(t, STUCK);
      const began = Date.now();
      t.mock.timers.enable({ apis: ["Date"], now: began }); // The dispatcher is in this process, and all else goes by the real time.
      await dispatchHere(t, {});
      return { home, end: () => t.mock.timers.setTime(began + 60 * MINUTE) };
    },
  ],
  [
    "the silence of its tests",
    NONE_FOR_LONG,
    "failed",
    async (t) => {
      const setAhead = clock(t);
      const { home } = await startDispatcher(t, STUCK);
      return { home, end: () => setAhead(301) };
    },
  ],
];

for (const [what, says, status, set] of ENDED_EARLY) {
  test(`a shard that ${what} ends has the run fail, with why, and cancels the other shards`, async (t) => {
    const { home, end } = await set(t);
    const { repo, folder } = cardAt(t, "a", 2);
    const run = startTest(t, folder);
    await until("a shard runs, and the other waits", () => existsSync(path.join(home, "waits")) && statuses(home).length === 2);
    await setTimeout(2500); // What watches over the run has seen its report.
    remember();
    end();
    assert.equal(await run.ended, 1);
    assert.ok(run.said().includes(says), run.said());
    await until("the other shard is cancelled", () => statuses(home)[1] === "cancelled");
    assert.deepEqual(statuses(home), [status, "cancelled"]);
    assert.deepEqual(logOf(repo).map(({ event }) => event), ["started", "failed"]);
  });
}

test("stopping a hive test whose run is in shards cancels every shard, and stops the tests of those that run", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  const { repo, folder } = cardAt(t, "a", 3);
  const run = startTest(t, folder);
  await until("two shards run, and the third waits", () => hasBegun(home, "a") && hasBegun(mini.home, "a") && statuses(home).length === 3);
  const started = [startedBy(home, "a"), startedBy(mini.home, "a")];
  remember();
  run.process.kill("SIGTERM");
  assert.equal(await run.ended, 1);
  assert.equal(run.said().replaceAll(WAITS, "").replace(/^The tests run as 3 shards.*\n/, ""), "", "it ends with no error of its own");
  await until("the tests of each shard have stopped", () => !started.some(isGoing));
  await until("each shard is cancelled", () => statuses(home).every((one) => one === "cancelled"));
  assert.equal(statuses(home).length, 3);
  assert.deepEqual(logOf(repo).map(({ event }) => event), ["started"]);
  assert.equal(uses().length, 0, "none is counted");
});
