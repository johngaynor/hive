// Starts hive: dispatcher, worker, test
// Runs that go as one, and runs in shards: how each shard waits and runs, and how
// a shard that ends early, or a stop, ends the others.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { NAMED, SAYS_SHARD, SAYS_WITHOUT, WAITS, cardAt, didFor, dispatchHere, firstIn, hasBegun, hiveTest, isGoing, letEnd, logOf, otherComputer, ownHome, portOf, repoWithFile, shardsIn, startDispatcher, startTest, startUnfit, startWorker, startedBy, statuses, tokenOf, uses, withoutIn } from "../dispatching.ts";
import { hiveFolder, save } from "../../src/files.ts";
import { OWN, dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { setEnv, until } from "../fake-claude.ts";
import { NONE_FOR_LONG, clock } from "../fake-machines.ts";
import { remember } from "../leftovers.ts";
import { MINUTE, ofRoutine, startAll, test } from "./dispatcher-shared.ts";

/** Writes hive's history of the runs that it has counted, with one of `areas` that passed as one with that many tests. The repo is named as clonedRepo names its folder. */
function countedBefore(areas: string[], tests: number): void {
  save(path.join(hiveFolder(), "compute.jsonl"), `${JSON.stringify({ time: "2026-12-20T10:00:00.000Z", repo: "repo", seconds: 600, cpu: 900, passed: true, tests, areas })}\n`);
}

/** Each row is a run that goes as one, as it did before shards: whether its repo's hive.yaml on origin splits the tests, the areas that it runs, whether it is a routine's, and whether a dispatcher runs. The last two are in a repo that pins an area too, which does nothing to them. */
const AS_ONE: [what: string, shards: number | undefined, areas: string[], routine: boolean, dispatcher: boolean][] = [
  ["a run of a repo with no test-shards", undefined, [], false, true],
  ["a run of some areas", 3, ["tests"], false, true],
  ["a run of some areas of a repo with no test-shards", undefined, ["tests"], false, true],
  ["a routine's run", 3, [], true, true],
  ["a run with no dispatcher", 3, [], false, false],
];

for (const [what, shards, areas, routine, dispatcher] of AS_ONE) {
  test(`${what} goes as one, and its tests get no TEST_SHARD and no TEST_WITHOUT, also when hive's own environment has them`, async (t) => {
    setEnv(t, "TEST_SHARD", "9/9");
    setEnv(t, "TEST_WITHOUT", "card watch");
    const says = `${SAYS_SHARD}\n${SAYS_WITHOUT}`;
    const home = dispatcher ? (await startDispatcher(t, says)).home : ownHome(t, says);
    const { checkout } = repoWithFile(t, shards, routine || !dispatcher ? "this Mac" : undefined);
    if (routine) ofRoutine(home, checkout);
    const { status, stdout, stderr } = hiveTest(checkout, ...areas);
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual([shardsIn(home), withoutIn(home)], [["none"], [`${areas.join(" ") || "all"}: none`]]);
    if (dispatcher) assert.deepEqual(statuses(home), ["passed"]);
    assert.deepEqual(uses().map((use) => "shard" in use), [false], "it is counted once, and not as a shard");
    if (shards === undefined) assert.doesNotMatch(stderr, /The tests run as/, "nothing is said of shards in a repo that has none");
  });
}

/** Each row is where hive test runs: at a step of a card, by hand, or in a routine's checkout. Then whether its repo's hive.yaml on origin splits the tests, the areas that it runs, the names of the free workers beside the dispatcher's own, which a run goes in shards only with, and whether each run that it hands in is marked first, the oldest first. */
const MARKED: [what: string, at: string, shards: number | undefined, areas: string[], others: string[], marks: boolean[]][] = [
  ["at the test factory's fast step, which says x-tests: first, each shard is", "fast", 2, [], ["mini"], [true, true]],
  ["at the fast step, a run of some areas is", "fast", 2, ["tests"], [], [true]],
  ["at the fast step, a run of all the tests as one is", "fast", undefined, [], [], [true]],
  ["at the plan step, which has no x-tests, no shard is", "plan", 2, [], ["mini"], [false, false]],
  ["by hand, no run is", "by hand", undefined, [], [], [false]],
  ["in a routine's checkout, no run is", "routine", undefined, [], [], [false]],
];

for (const [what, at, shards, areas, others, marks] of MARKED) {
  test(`${what} handed in to the dispatcher as first`, async (t) => {
    const { home, said } = await startDispatcher(t, SAYS_SHARD);
    for (const name of others) {
      startWorker(otherComputer(t, tokenOf(home)), portOf(home), name);
      await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
    }
    const folder = at === "by hand" || at === "routine" ? repoWithFile(t, shards).checkout : cardAt(t, "a", shards, undefined, at).folder;
    if (at === "routine") ofRoutine(home, folder);
    const { status, stdout, stderr } = hiveTest(folder, ...areas);
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual(firstIn(home), marks);
  });
}

/** Each row is a run: how many shards its repo's hive.yaml splits the tests into, the areas that it runs, which had 500 tests before when it goes in shards, the names of the free workers beside the dispatcher's own, and the areas and shard that the dispatcher says of each machine that runs it. */
const SAYS_OF_RUN: [what: string, shards: number | undefined, areas: string[], others: string[], says: [areas: string[], shard: string][]][] = [
  ["a shard", 2, [], ["mini"], [[[], "1/2"], [[], "2/2"]]],
  ["a shard of some areas", 2, ["runner", "card"], ["mini"], [[["runner", "card"], "1/2"], [["runner", "card"], "2/2"]]],
  ["a run of some areas", 2, ["tests"], [], [[["tests"], ""]]],
  ["a run of all the tests as one", undefined, [], [], [[[], ""]]],
];

for (const [what, shards, areas, others, says] of SAYS_OF_RUN) {
  test(`the dispatcher says the areas and the shard of ${what} on the machine that runs it`, async (t) => {
    const { home, said } = await startDispatcher(t, NAMED);
    const homes = [home, ...others.map((name) => {
      const computer = otherComputer(t, tokenOf(home));
      startWorker(computer, portOf(home), name);
      return computer.home;
    })];
    for (const name of others) await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
    const { folder } = cardAt(t, "a", shards);
    if (areas.length > 0 && says.length > 1) countedBefore(areas, 500);
    const run = startTest(t, folder, ...areas);
    await until("a runs on each machine", () => homes.every((one) => hasBegun(one, "a")));
    const busy = (await standsHere())!.machines.filter(({ state }) => state === "busy");
    assert.deepEqual(busy.map(({ areas, shard }) => [areas, shard]).sort((a, b) => String(a[1]).localeCompare(String(b[1]))), says);
    for (const one of homes) letEnd(one, "a");
    assert.equal(await run.ended, 0, run.said());
  });
}

/** Tests that say which shard they are, report one test that passed, and wait for a file "go" in the home folder. */
const SHARD_WAITS = `${SAYS_SHARD}; echo passed >> "$HIVE_TESTS_REPORT"; echo "printed by $TEST_SHARD"; until [ -e "$HOME/go" ]; do sleep 0.05; done`;

/** Tests that are SHARD_WAITS in the checkout whose name is "t", and NAMED in the others, which keep the dispatcher's worker busy or wait. */
const SHARD_WAITS_OR_NAMED = `if [ "$(cat name)" = t ]; then
${SHARD_WAITS}
else
${NAMED}
fi`;

/** Each row is how the machines stand when hive test asks, in a repo with test-shards: 3: the names of the free workers beside the dispatcher's own, how many runs wait, the TEST_SHARD of each run that the run goes as, what hive test says of that, and the areas that it is given, which had 500 tests before, or none for all the tests. */
const SPLITS: [what: string, others: string[], waiting: number, shards: string[], says: string, ...areas: string[]][] = [
  ["3 workers are free, it goes as 3 shards side by side", ["mini", "studio"], 0, ["1/3", "2/3", "3/3"], "The tests run as 3 shards, as the repo's hive.yaml says, and what they print shows once all have ended."],
  ["2 workers are free, it goes as 2 shards side by side", ["mini"], 0, ["1/2", "2/2"], "The tests run as 2 shards, one for each machine that is free, and what they print shows once all have ended."],
  ["only the dispatcher's own worker is free, it goes as one", [], 0, ["none"], "The tests run as one, since fewer than 2 machines are free."],
  ["1 run waits for a machine, it goes as one", [], 1, ["none"], "The tests run as one, since 1 run waits for a machine."],
  ["2 runs wait for a machine, it goes as one", [], 2, ["none"], "The tests run as one, since 2 runs wait for a machine."],
  ["a run is of some areas and only the dispatcher's own worker is free, it goes as one", [], 0, ["none"], "The tests run as one, since fewer than 2 machines are free.", "runner", "card"],
  ["a run is of some areas and 1 run waits for a machine, it goes as one", [], 1, ["none"], "The tests run as one, since 1 run waits for a machine.", "runner", "card"],
];

for (const [what, others, waiting, shards, says, ...areas] of SPLITS) {
  test(`with test-shards: 3, when ${what}, each run of it in the queue has its TEST_SHARD, and hive test says so and gives one result with the sum of their tests`, async (t) => {
    const { home, said } = await startDispatcher(t, SHARD_WAITS_OR_NAMED);
    const computers = others.map((name) => {
      const computer = otherComputer(t, tokenOf(home));
      startWorker(computer, portOf(home), name);
      return computer;
    });
    for (const name of others) await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
    const homes = [home, ...computers.map((computer) => computer.home)];
    const before = waiting === 0 ? [] : await startAll(t, home, ["a", "b", "c"].slice(0, waiting + 1));
    const { repo, folder } = cardAt(t, "t", 3);
    if (areas.length > 0) countedBefore(areas, 500);
    const earlier = uses().length;
    const run = startTest(t, folder, ...areas);
    const kinds = shards.length > 1 ? `${shards.length} shards` : "one";
    await until(`hive test says that the tests run as ${kinds}`, () => run.said().includes("The tests run as "));
    if (shards.length > 1) await until("each worker runs a shard at once", () => homes.every((one) => shardsIn(one).length === 1));
    for (const one of homes) writeFileSync(path.join(one, "go"), "");
    for (const { name } of before) letEnd(home, name);
    for (const { ended, said } of before) assert.equal(await ended, 0, said());
    assert.equal(await run.ended, 0, run.said());

    const printed = run.said();
    assert.deepEqual(printed.match(/^The tests run as .*$/gm), [says]);
    assert.deepEqual(homes.flatMap(shardsIn).sort(), shards);
    assert.deepEqual(statuses(home), [...before, ...shards].map(() => "passed"), "each shard reached the queue as a run of its own");
    assert.deepEqual(logOf(repo).map(({ event, tests }) => [event, tests]), [["started", undefined], ["passed", shards.length]]);
    if (waiting > 0) return; // The runs before it are counted, and named, as its are.
    assert.deepEqual(uses().slice(earlier).map(({ shard = "none", tests, passed }) => [shard, tests, passed]).sort(), shards.map((shard) => [shard, 1, true]), "each shard is counted by itself, and marked as one");
    const started = didFor(home, "a-card").filter((line) => line.includes("Started on"));
    const each = shards.length > 1 ? shards.map((shard) => `a-card: Started on X (shard ${shard.replace("/", " of ")})`) : ["a-card: Started on X"];
    assert.deepEqual(started.map((line) => line.replace(/ on (this Mac|mini|studio)\b/, " on X")).sort(), each);
    if (shards.length === 1) return;
    const at = shards.map((shard) => printed.indexOf(`Shard ${shard.replace("/", " of ")}:\n`));
    assert.ok(at.every((place, i) => place >= 0 && (i === 0 || place > at[i - 1]!)), printed);
    for (const shard of shards) assert.ok(printed.includes(`printed by ${shard}\n`), printed);
  });
}

/** Tests that say which shard they are and of which areas, and report one test that passed. */
const SAYS_BOTH = `${SAYS_SHARD}; echo passed >> "$HIVE_TESTS_REPORT"; ${SAYS_WITHOUT}`;

/** Starts a dispatcher whose tests are `tests`, with mini as a second machine, and gives back the home folder of each. */
async function twoMachines(t: TestContext, tests = SAYS_BOTH): Promise<string[]> {
  const { home, said } = await startDispatcher(t, tests);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  return [home, mini.home];
}

const bothIdle = async () => (await standsHere())!.machines.filter(({ state }) => state === "idle").length === 2;

const IN_2 = "The tests run as 2 shards, as the repo's hive.yaml says, and what they print shows once all have ended.";

/** Each row is the history that hive has before a run of the areas runner and card while 2 machines are idle: how many tests a run of them that passed as one had, or what is at the path of the history in place of that. Then how hive test is given the areas, the TEST_SHARD of each run that it goes as, and what it says of that. */
const PARTIAL: [what: string, before: number | "nothing" | "a folder", areas: string[], shards: string[], says: string[]][] = [
  ["had 499 tests", 499, ["runner", "card"], ["none"], []],
  ["had 500 tests", 500, ["runner", "card"], ["1/2", "2/2"], [IN_2]],
  ["had 500 tests when they were given in another order", 500, ["card/", "runner"], ["1/2", "2/2"], [IN_2]],
  ["have no earlier run", "nothing", ["runner", "card"], ["none"], ["The tests run as one, since hive has counted no run of these areas that passed and reported its tests, so it can't tell how many they have."]],
  ["have a history that can't be read", "a folder", ["runner", "card"], ["none"], ["The tests run as one, since hive can't read how many tests these areas had: EISDIR: illegal operation on a directory, read"]],
];

for (const [what, before, areas, shards, says] of PARTIAL) {
  test(`with test-shards: 2 and 2 idle machines, a run of areas that ${what} goes as ${shards.length === 1 ? "one" : "2 shards, each with the areas and its TEST_SHARD"}, and hive test says ${says.length === 0 ? "nothing of it" : "so"}`, async (t) => {
    const homes = await twoMachines(t);
    if (typeof before === "number") countedBefore(["runner", "card"], before);
    else if (before === "a folder") mkdirSync(path.join(hiveFolder(), "compute.jsonl"));
    const { checkout } = repoWithFile(t, 2);
    const earlier = before === "a folder" ? 0 : uses().length;
    await until("both machines are idle", bothIdle);
    const { status, stdout, stderr } = hiveTest(checkout, ...areas);
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual(stderr.match(/^The tests run as .*$/gm) ?? [], says);
    assert.deepEqual(homes.flatMap(shardsIn).sort(), shards);
    assert.deepEqual(homes.flatMap(withoutIn), shards.map(() => `${areas.join(" ")}: none`));
    if (before === "a folder") return; // No line can be added to it.
    assert.deepEqual(uses().slice(earlier).map(({ areas, shard = "none" }) => [areas, shard]).sort((a, b) => String(a[1]).localeCompare(String(b[1]))), shards.map((shard) => [areas, shard]));
  });
}

/** Each row is how many tests each of the 2 shards of a run of some areas has, how many tests an older run of them that went as one had, or null when none ever did, and the TEST_SHARD of each run that the next run of them goes as. */
const AGAIN: [what: string, tests: [number, number], asOne: number | null, shards: string[]][] = [
  ["500 tests in all goes as shards too, though no run of them ever went as one", [250, 250], null, ["1/2", "2/2"]],
  ["499 tests in all goes as one, though an older run that went as one had 600", [249, 250], 600, ["none"]],
];

for (const [what, [one, two], asOne, shards] of AGAIN) {
  test(`the next run of some areas after one whose shards had ${what}`, async (t) => {
    const homes = await twoMachines(t, `${SAYS_SHARD}; n=${two}; [ "\${TEST_SHARD-}" != 1/2 ] || n=${one}; printf 'passed\\n%.0s' $(seq $n) >> "$HIVE_TESTS_REPORT"`);
    const history = path.join(hiveFolder(), "compute.jsonl");
    const linesOf = (lines: object[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");
    if (asOne !== null) countedBefore(["runner", "card"], asOne);
    else save(history, linesOf(["1/2", "2/2"].map((shard) => ({ time: "2026-12-20T10:00:00.000Z", repo: "repo", seconds: 600, cpu: 900, passed: true, tests: 250, areas: ["runner", "card"], shard, split: "before" }))));
    const { checkout } = repoWithFile(t, 2);
    /** Runs the areas, and gives back the lines that were added to the history, and what hive test said of how they run. */
    const run = async () => {
      await until("both machines are idle", bothIdle);
      const earlier = uses().length;
      const { status, stdout, stderr } = hiveTest(checkout, "runner", "card");
      assert.equal(status, 0, stdout + stderr);
      return { added: uses().slice(earlier), says: stderr.match(/^The tests run as .*$/gm) ?? [] };
    };
    const first = await run();
    assert.deepEqual([first.says, first.added.map(({ shard, tests }) => [shard, tests]).sort()], [[IN_2], [["1/2", one], ["2/2", two]]]);
    if (asOne === null) save(history, linesOf(first.added)); // So that only the lines of that run can say how many tests there are.
    const second = await run();
    assert.deepEqual([second.says, second.added.map(({ shard = "none" }) => shard).sort()], [shards.length > 1 ? [IN_2] : [], shards]);
    assert.deepEqual(homes.flatMap(shardsIn).sort(), ["1/2", "2/2", ...shards].sort());
    const ids = [first, second].map(({ added }) => [...new Set(added.map(({ split }) => split))]);
    assert.deepEqual(ids.map((its) => its.length), [1, 1], "the lines of a run have the same id");
    assert.equal(typeof ids[0]![0], "string");
    assert.equal(typeof ids[1]![0], shards.length > 1 ? "string" : "undefined");
    assert.notEqual(ids[0]![0], ids[1]![0], "two runs never have the same");
  });
}

/** Tests that report one of their two, and then report nothing more, and don't end. */
const STUCK = 'printf "total 2\\nstarted a.test.ts\\npassed one\\n" >> "$HIVE_TESTS_REPORT"; touch "$HOME/waits"; sleep 1000';

/** Each row is what ends a shard: what hive test says of it, how the dispatcher has the shard then, and what starts the dispatcher with STUCK and mini as startUnfit does, and gives back its home and what makes that happen. */
const ENDED_EARLY: [what: string, says: string, status: string, set: (t: TestContext) => Promise<{ home: string; end: () => void }>][] = [
  [
    "the dispatcher's hour",
    "The run went on for 1 hour. So hive ended it as failed, with all that it started.\n",
    "timed out",
    async (t) => {
      const home = ownHome(t, STUCK);
      hiveFolder("dispatcher");
      save(dispatcherFile("tiers"), `2 ${OWN}\n`); // So mini always gets the first shard, and the one that the hour ends is the second to start.
      const began = Date.now();
      t.mock.timers.enable({ apis: ["Date"], now: began }); // The dispatcher is in this process, and all else goes by the real time.
      const { port, said } = await dispatchHere(t, {});
      await startUnfit(t, home, port, said);
      return { home, end: () => t.mock.timers.setTime(began + 60 * MINUTE + 1000) }; // Each start has a time of its own, so the second at the same frozen moment is 1 ms after it.
    },
  ],
  [
    "the silence of its tests",
    NONE_FOR_LONG,
    "failed",
    async (t) => {
      const setAhead = clock(t);
      const { home, said } = await startDispatcher(t, STUCK);
      await startUnfit(t, home, portOf(home), said);
      return { home, end: () => setAhead(301) };
    },
  ],
];

for (const [what, says, status, set] of ENDED_EARLY) {
  test(`a shard that ${what} ends has the run fail, with why, and cancels the other shards, also one whose machine was taken after hive test asked`, async (t) => {
    const { home, end } = await set(t);
    const { repo, folder } = cardAt(t, "a", 2);
    const run = startTest(t, folder);
    await until("a shard runs, and the other waits", () => existsSync(path.join(home, "waits")) && statuses(home).length === 2 && statuses(home).includes("waiting"));
    assert.ok(run.said().includes("The tests run as 2 shards, as the repo's hive.yaml says"), run.said());
    await setTimeout(2500); // What watches over the run has seen its report.
    remember();
    end();
    const code = await Promise.race([run.ended, setTimeout(30_000, "still going after 30 seconds", { ref: false })]);
    assert.equal(code, 1, `hive test: ${code}. The runs: ${statuses(home).join(", ")}. It said:\n${run.said()}`);
    assert.ok(run.said().includes(says), run.said());
    await until("the other shard is cancelled", () => statuses(home).includes("cancelled"));
    assert.deepEqual(statuses(home).sort(), [status, "cancelled"].sort());
    assert.deepEqual(logOf(repo).map(({ event }) => event), ["started", "failed"]);
  });
}

test("stopping a hive test whose run is in shards cancels every shard, and stops the tests of those that run", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  const { repo, folder } = cardAt(t, "a", 2);
  const run = startTest(t, folder);
  await until("both shards run", () => hasBegun(home, "a") && hasBegun(mini.home, "a") && statuses(home).length === 2);
  const started = [startedBy(home, "a"), startedBy(mini.home, "a")];
  remember();
  run.process.kill("SIGTERM");
  assert.equal(await run.ended, 1);
  assert.equal(run.said().replaceAll(WAITS, "").replace(/^The tests run as 2 shards.*\n/, ""), "", "it ends with no error of its own");
  await until("the tests of each shard have stopped", () => !started.some(isGoing));
  await until("each shard is cancelled", () => statuses(home).every((one) => one === "cancelled"));
  assert.equal(statuses(home).length, 2);
  assert.deepEqual(logOf(repo).map(({ event }) => event), ["started"]);
  assert.equal(uses().length, 0, "none is counted");
});
