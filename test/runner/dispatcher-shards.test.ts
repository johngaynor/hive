// Starts hive: dispatcher, worker, test
// Runs that go as one, and runs in shards: how each shard waits and runs, and how
// a shard that ends early, or a stop, ends the others.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { NAMED, PINNED_AREA, SAYS_SHARD, SAYS_WITHOUT, WAITS, bothIdle, cardAt, countedBefore, didFor, dispatchHere, finish, firstIn, hasBegun, hiveTest, isGoing, letEnd, logOf, otherComputer, ownHome, pinnedRepo, portOf, repoWithFile, shardsIn, startDispatcher, startNamed, startTest, startUnfit, startWorker, startedBy, statuses, tableIn, tokenOf, uses, withoutIn } from "../dispatching.ts";
import { hiveFolder, save } from "../../src/files.ts";
import { OWN, dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { setEnv, until } from "../fake-claude.ts";
import { NONE_FOR_LONG, clock } from "../fake-machines.ts";
import { remember } from "../leftovers.ts";
import { SIGN, SIGNATURE, saidOf, screensOf } from "../pictures-made.ts";
import { MINUTE, ofRoutine, startAll, test } from "./dispatcher-shared.ts";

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
    countedBefore(600);
    const { status, stdout, stderr } = hiveTest(folder, ...areas);
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual(firstIn(home), marks);
  });
}

/** The number of the run that each machine has, by the machine's name, as the dispatcher's table has them. */
function numbersIn(home: string): Record<string, number> {
  const table = tableIn(home, true);
  try {
    return Object.fromEntries(table.prepare("SELECT id, worker_id FROM runs WHERE status = 'running'").all().map(({ id, worker_id: worker }) => [String(worker), Number(id)]));
  } finally {
    table.close();
  }
}

/** Each row is a run: how many shards its repo's hive.yaml splits the tests into, the areas that it runs, which took 600 seconds before when it goes in shards, the names of the free workers beside the dispatcher's own, and the areas and shard that the dispatcher says of each machine that runs it. */
const SAYS_OF_RUN: [what: string, shards: number | undefined, areas: string[], others: string[], says: [areas: string[], shard: string][]][] = [
  ["a shard", 2, [], ["mini"], [[[], "1/2"], [[], "2/2"]]],
  ["a shard of some areas", 2, ["runner", "card"], ["mini"], [[["runner", "card"], "1/2"], [["runner", "card"], "2/2"]]],
  ["a run of some areas", 2, ["tests"], [], [[["tests"], ""]]],
  ["a run of all the tests as one", undefined, [], [], [[[], ""]]],
];

for (const [what, shards, areas, others, says] of SAYS_OF_RUN) {
  test(`the dispatcher says the areas, the shard and the number of ${what} on the machine that runs it`, async (t) => {
    const { home, said } = await startDispatcher(t, NAMED);
    const homes = [home, ...others.map((name) => {
      const computer = otherComputer(t, tokenOf(home));
      startWorker(computer, portOf(home), name);
      return computer.home;
    })];
    for (const name of others) await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
    const { folder } = cardAt(t, "a", shards);
    if (says.length > 1) countedBefore(600, areas);
    const run = startTest(t, folder, ...areas);
    await until("a runs on each machine", () => homes.every((one) => hasBegun(one, "a")));
    const busy = (await standsHere())!.machines.filter(({ state }) => state === "busy");
    assert.deepEqual(busy.map(({ areas, shard }) => [areas, shard]).sort((a, b) => String(a[1]).localeCompare(String(b[1]))), says);
    const numbers = numbersIn(home);
    assert.equal(Object.keys(numbers).length, says.length, "each machine has a run in the table");
    assert.deepEqual(Object.fromEntries(busy.map(({ name, run }) => [name, run])), numbers);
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

/** Each row is how the machines stand when hive test asks, in a repo with test-shards: 3: the names of the free workers beside the dispatcher's own, how many runs wait, the TEST_SHARD of each run that the run goes as, what hive test says of that, and the areas that it is given, or none for all the tests. They took 600 seconds before. */
const SPLITS: [what: string, others: string[], waiting: number, shards: string[], says: string, ...areas: string[]][] = [
  ["3 workers are free, it goes as 3 shards side by side", ["mini", "studio"], 0, ["1/3", "2/3", "3/3"], "The tests run as 3 shards, as the repo's hive.yaml says, and what they print shows once all have ended."],
  ["2 workers are free, it goes as 2 shards side by side", ["mini"], 0, ["1/2", "2/2"], "The tests run as 2 shards, one for each machine that could take them, and what they print shows once all have ended."],
  ["only the dispatcher's own worker is there, and free, it goes as one", [], 0, ["none"], "The tests run as one, since only 1 machine could take them."],
  ["only the dispatcher's own worker is there, and busy while 1 run waits, it goes as one", [], 1, ["none"], "The tests run as one, since only 1 machine could take them."],
  ["a run is of some areas and only the dispatcher's own worker is there, and free, it goes as one", [], 0, ["none"], "The tests run as one, since only 1 machine could take them.", "runner", "card"],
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
    countedBefore(600, areas);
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

const AS_FILE_SAYS = "The tests run as 3 shards, as the repo's hive.yaml says, and what they print shows once all have ended.";
const EACH_FREE = "The tests run as 2 shards, one for each machine that could take them, and what they print shows once all have ended.";

/** Each row is how the machines stand when hive test asks, in a repo with test-shards: 3 and with tests that took 600 seconds before: those that are kept for pinned runs, which are free, and how each other one stands. Then the TEST_SHARD of each shard that the run goes as, the machines that each run one of them at once, and what hive test says of that. */
const WITH_KEPT: [what: string, kept: string[], others: Record<string, "idle" | "busy" | "off">, shards: string[], on: string[], says: string][] = [
  ["1 kept machine and 2 others are free, it goes as 3 shards, one on each", [OWN], { mini: "idle", studio: "idle" }, ["1/3", "2/3", "3/3"], [OWN, "mini", "studio"], AS_FILE_SAYS],
  ["1 kept machine and 1 other are free, it goes as 2 shards, one on each", [OWN], { mini: "idle" }, ["1/2", "2/2"], [OWN, "mini"], EACH_FREE],
  ["2 kept machines are free and another is busy, it goes as 3 shards, of which 2 start on the kept ones at once", [OWN, "mini"], { studio: "busy" }, ["1/3", "2/3", "3/3"], [OWN, "mini"], AS_FILE_SAYS],
  ["2 kept machines are free and another is switched off, it goes as 2 shards on the kept ones", [OWN, "mini"], { studio: "off" }, ["1/2", "2/2"], [OWN, "mini"], EACH_FREE],
];

for (const [what, kept, others, shards, on, says] of WITH_KEPT) {
  test(`with test-shards: 3, when ${what}, and hive test says so`, async (t) => {
    const { home, said } = await startDispatcher(t, SHARD_WAITS_OR_NAMED);
    await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
    const homes: Record<string, string> = { [OWN]: home };
    for (const name of [...kept.filter((one) => one !== OWN), ...Object.keys(others)]) {
      const computer = otherComputer(t, tokenOf(home));
      homes[name] = computer.home;
      startWorker(computer, portOf(home), name);
      await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
    }
    for (const [i, machine] of kept.entries()) {
      const pinned = startTest(t, pinnedRepo(t, machine, `p${i}`).checkout, PINNED_AREA);
      letEnd(homes[machine]!, `p${i}`);
      assert.equal(await pinned.ended, 0, pinned.said());
    }
    const busy = Object.values(others).includes("busy") ? startNamed(t, "b") : null;
    const off = Object.keys(others).filter((name) => others[name] === "off");
    if (off.length > 0) save(dispatcherFile("off"), `${off.join("\n")}\n`);
    const stands = { ...Object.fromEntries(kept.map((name) => [name, "idle"])), ...others };
    await until("each machine stands as it is to", async () => {
      const { machines } = (await standsHere())!;
      return Object.entries(stands).every(([name, state]) => machines.find((one) => one.name === name)?.state === state);
    });

    const { folder } = cardAt(t, "t", 3);
    countedBefore(600);
    const run = startTest(t, folder);
    await until("hive test says how the tests run", () => run.said().includes("The tests run as "));
    assert.deepEqual(run.said().match(/^The tests run as .*$/gm), [says]);
    await until("each of those machines runs a shard", () => on.every((name) => shardsIn(homes[name]!).length === 1));
    if (busy !== null) {
      await until("the other shard waits, while the busy machine still has its run", () => {
        const [ofBusy, ...ofShards] = statuses(home).slice(kept.length);
        return ofBusy === "running" && ofShards.sort().join() === "running,running,waiting";
      });
      await finish(busy, homes.studio!);
    }
    for (const one of Object.values(homes)) writeFileSync(path.join(one, "go"), "");
    assert.equal(await run.ended, 0, run.said());
    assert.deepEqual(Object.values(homes).flatMap(shardsIn).sort(), shards);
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

const IN_2 = "The tests run as 2 shards, by how long they took before, and what they print shows once all have ended.";

const NONE_COUNTED = "The tests run as one, since hive has counted no run of these tests that passed, so it can't tell how long they take.";

const CANT_READ = "The tests run as one, since hive can't read how long these tests took: EISDIR: illegal operation on a directory, read";

/** A test/times.txt that gives card and runner a quarter of all the seconds. */
const LIST = "5.0 test/card/b.test.ts\n20.0 test/runner/a.test.ts\n75.0 test/watch/c.test.ts\n";

/** Each row is the history that hive has before a run of the areas runner and card, or of all the tests, while 2 machines are idle: how many seconds a run of those areas that passed as one took, or what is there in place of that: 150 in a run that left an area out, no history, or a folder at its path. Then how hive test is given the areas, with none for all the tests, the TEST_SHARD of each run that it goes as, and what it says of that. Then how many seconds a run of all the tests took that is in the history too, and the text of test/times.txt in the checkout, or a folder there, when there is either. */
const PARTIAL: [what: string, before: number | "150 with an area left out" | "nothing" | "a folder", areas: string[], shards: string[], says: string[], given?: { all?: number; times?: string | { folder: true } }][] = [
  ["areas that took 149 seconds", 149, ["runner", "card"], ["none"], []],
  ["areas that took 150 seconds", 150, ["runner", "card"], ["1/2", "2/2"], [IN_2]],
  ["areas that took 150 seconds when they were given in another order", 150, ["card/", "runner"], ["1/2", "2/2"], [IN_2]],
  ["areas that have no earlier run", "nothing", ["runner", "card"], ["none"], [NONE_COUNTED]],
  ["areas that took 150 seconds in a run that left an area out, and in no other,", "150 with an area left out", ["runner", "card"], ["none"], [NONE_COUNTED]],
  ["areas that have a history that can't be read", "a folder", ["runner", "card"], ["none"], [CANT_READ]],
  ["all the tests, which have no earlier run,", "nothing", [], ["none"], [NONE_COUNTED]],
  ["all the tests, which have a history that can't be read,", "a folder", [], ["none"], [CANT_READ]],
  ["new areas that are estimated at 150 seconds", "nothing", ["runner", "card"], ["1/2", "2/2"], ["hive has counted no run of these tests that passed, so it estimates 150 seconds, by test/times.txt.", IN_2], { all: 600, times: LIST }],
  ["new areas that are estimated at 149 seconds", "nothing", ["runner", "card"], ["none"], [], { all: 596, times: LIST }],
  ["a new area with one listed file that is estimated at 300 seconds", "nothing", ["runner"], ["none"], [], { all: 1500, times: LIST }],
  ["areas that took 150 seconds and would be estimated at 149", 150, ["runner", "card"], ["1/2", "2/2"], [IN_2], { all: 596, times: LIST }],
  ["new areas with no list", "nothing", ["runner", "card"], ["none"], [NONE_COUNTED], { all: 600 }],
  ["new areas with a folder in place of the list", "nothing", ["runner", "card"], ["none"], [NONE_COUNTED], { all: 600, times: { folder: true } }],
  ["new areas with a list that has a bad line", "nothing", ["runner", "card"], ["none"], [NONE_COUNTED], { all: 600, times: `${LIST}165,4 test/a.test.ts\n` }],
  ["new areas with a list that has no file of one of them", "nothing", ["runner", "card"], ["none"], [NONE_COUNTED], { all: 1200, times: LIST.replace(/^.* test\/card\/.*\n/, "") }],
  ["new areas with a list that gives every file 0 seconds", "nothing", ["runner", "card"], ["none"], [NONE_COUNTED], { all: 600, times: LIST.replace(/^\S+/gm, "0.0") }],
  ["new areas with a list and no earlier run of all the tests", "nothing", ["runner", "card"], ["none"], [NONE_COUNTED], { times: LIST }],
];

for (const [what, before, areas, shards, says, { all, times } = {}] of PARTIAL) {
  test(`with test-shards: 2 and 2 idle machines, a run of ${what} goes as ${shards.length === 1 ? "one" : "2 shards, each with the areas and its TEST_SHARD"}, and hive test says ${says.length === 0 ? "nothing of it" : "so"}`, async (t) => {
    const homes = await twoMachines(t);
    if (typeof before === "number") countedBefore(before, ["runner", "card"]);
    else if (before === "150 with an area left out") countedBefore(150, ["runner", "card"], ["herdr/mod-check"]);
    else if (before === "a folder") mkdirSync(path.join(hiveFolder(), "compute.jsonl"));
    if (all !== undefined) countedBefore(all, [], [], undefined, { adds: true });
    const { checkout } = repoWithFile(t, 2);
    if (times !== undefined) {
      const list = path.join(checkout, "test/times.txt");
      mkdirSync(path.dirname(list));
      if (typeof times === "string") writeFileSync(list, times);
      else mkdirSync(list);
    }
    const earlier = before === "a folder" ? 0 : uses().length;
    await until("both machines are idle", bothIdle);
    const { status, stdout, stderr } = hiveTest(checkout, ...areas);
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual(stderr.match(/^(The tests run as|hive has counted) .*$/gm) ?? [], says);
    assert.deepEqual(homes.flatMap(shardsIn).sort(), shards);
    assert.deepEqual(homes.flatMap(withoutIn), shards.map(() => `${areas.join(" ") || "all"}: none`));
    if (before === "a folder") return; // No line can be added to it.
    const ofRun = areas.length > 0 ? areas : undefined;
    assert.deepEqual(uses().slice(earlier).map(({ areas, shard = "none" }) => [areas, shard]).sort((a, b) => String(a[1]).localeCompare(String(b[1]))), shards.map((shard) => [ofRun, shard]));
  });
}

/** Each row is how many seconds each of the 2 shards of a run of some areas took, and the TEST_SHARD of each run that the next run of them goes as, when no other run of them counts. */
const AGAIN: [what: string, seconds: [number, number], shards: string[]][] = [
  ["150 seconds in all goes as shards too", [75, 75], ["1/2", "2/2"]],
  ["149 seconds in all goes as one", [74, 75], ["none"]],
];

for (const [what, seconds, shards] of AGAIN) {
  test(`the next run of some areas after one whose shards took ${what}`, async (t) => {
    const homes = await twoMachines(t);
    countedBefore(600, ["runner", "card"]);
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
    assert.deepEqual([first.says, first.added.map(({ shard }) => shard).sort()], [["The tests run as 2 shards, as the repo's hive.yaml says, and what they print shows once all have ended."], ["1/2", "2/2"]]);
    // So that only the lines of that run can say how long the tests take. Its shards took no time to speak of.
    save(path.join(hiveFolder(), "compute.jsonl"), first.added.map((line, i) => `${JSON.stringify({ ...line, seconds: seconds[i] })}\n`).join(""));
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

test("the pictures of 2 shards come to 50 and 20 MB at most together, and hive test names 10 of the files left out, each with its shard, and an agent still gets the test that failed last, and all of it within 8,000 characters", async (t) => {
  const MB = 1024 * 1024;
  const { home, said } = await startDispatcher(
    t,
    `cd "\${HIVE_TESTS_PICTURES:?}" || exit 9
sized() { { ${SIGN}; head -c $(($2 - ${SIGNATURE.length})) /dev/zero; } > $1; }
small() { n=$2; while [ $n -lt $3 ]; do ${SIGN} > $1$n.png; n=$((n + 1)); done; }
if [ "$TEST_SHARD" = 1/2 ]; then
  for n in 1 2 3; do sized a$n.png ${5 * MB}; echo no > n$n.txt; done
  small s 10 35
else
  sized b1.png ${5 * MB}
  sized b2.png ${5 * MB - 100_000}
  small t 10 49
  printf 'failed one\\n  a.test.ts:1\\n  no\\n' >> "$HIVE_TESTS_REPORT"
  n=0; while [ $n -lt 400 ]; do echo "line $n -----------------------------------------"; n=$((n + 1)); done
  exit 1
fi`,
  );
  startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  await until("both machines are idle", bothIdle);
  countedBefore(600);
  setEnv(t, "HIVE_FOR_AGENT", "yes");
  const { checkout } = repoWithFile(t, 2);
  const { status, stdout, stderr } = hiveTest(checkout);
  assert.equal(status, 1, stdout + stderr);
  const names = (letter: string, from: number, count: number) => Array.from({ length: count }, (_, i) => `${letter}${from + i}.png`);
  assert.deepEqual(readdirSync(screensOf(checkout)).sort(), [...names("a", 1, 3), "b2.png", "run.json", ...names("s", 10, 25), ...names("t", 10, 21)]);
  const leftOut = (shard: number, name: string, why: string) => `Left out of the pictures of Shard ${shard} of 2: ${name}, since ${why}`;
  const lines = [
    "The tests made 50 pictures, which are in .hive-screens/.",
    ...[1, 2, 3].map((n) => leftOut(1, `n${n}.txt`, "its name can't be one of a picture")),
    leftOut(2, "b1.png", "all pictures together would be over 20 MB"),
    ...names("t", 31, 6).map((name) => leftOut(2, name, "there are 50 pictures already")),
    "And 12 more files.",
  ];
  assert.deepEqual(saidOf(stderr), lines);
  assert.ok(stdout.endsWith("\nThe tests that failed:\n  one\n    a.test.ts:1\n    no\n"), stdout);
  assert.match(stdout, /hive left out \d+ characters here/);
  // As for a run that goes as one, in dispatcher-pictures.test.ts.
  assert.ok(stdout.length + lines.join("\n").length + 1 <= 8000, `${stdout.length} and ${lines.join("\n").length}`);
});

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
    countedBefore(600);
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
  countedBefore(600);
  const earlier = uses().length;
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
  assert.equal(uses().length, earlier, "none is counted");
});
