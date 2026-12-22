// Starts hive: dispatcher, worker, test
// What the panel and the watch show of the workers' machines and their runs. The
// other tests of the workers are in the other worker-*.test.ts files.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { workerReadings } from "../../herdr/mods/hive/macs.ts";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import { noteRoutine } from "../../src/routine/routine-note.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { LIMIT, NAMED, TAKES, finish, hasBegun, keepBusy, letEnd, names, otherComputer, portOf, repoWithFile, startDispatcher, startNamed, startTest, startWorker, test, tokenOf, until } from "../dispatching.ts";
import type { Named } from "../dispatching.ts";
import { SAYS_VERSION, commands, fakeGh } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";

test("the panel and the watch say whose tests each machine runs, how far they are, and who waits in the order that the runs go out, while workers come and go", async (t) => {
  const { home, said } = await startDispatcher(t, `printf "total 3\\npassed\\n" >> "$HIVE_TESTS_REPORT"; ${NAMED}`);
  fakeGh(t);
  assert.deepEqual(await names(), ["this Mac"]);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  assert.deepEqual(await names(), ["this Mac", "mini"]);
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(mini.home, "b"));

  const place = (nth: string) => `waiting to run the tests, ${nth} in line`;
  const c = startNamed(t, "c");
  await until("c is next", () => c.doing() === place("next"));
  remember();
  b.process.kill("SIGTERM");
  await b.ended;
  await until("c runs there", () => hasBegun(mini.home, "c"));
  const again: Named = { ...b, ...startTest(t, b.checkout) };
  await until("b is next", () => again.doing() === place("next"));
  const d = startNamed(t, "d");
  await until("d goes before b, which had its turn", () => d.doing() === place("next") && again.doing() === place("2nd"));

  const shows = async () => {
    const { waiting, rows, dispatcher } = await lineNow();
    return [dispatcher, waiting, ...rows.map(({ name, state, text, more, tests }) => [name, state, text, more, tests])];
  };
  const its = ({ checkout }: Named) => ["busy", "a-card · plan", `a-card · plan, all the tests, in ${checkout}`, { ended: 1, failed: 0, all: 3 }];
  const busy = [true, 2, ["this Mac", ...its(a)], ["mini", ...its(c)]];
  await until("each has told of its first test", async () => JSON.stringify(await shows()) === JSON.stringify(busy), 5).catch(() => {});
  assert.deepEqual(await shows(), busy);
  for (const { since } of (await lineNow()).rows) assert.ok(since! > Date.now() - LIMIT && since! <= Date.now());
  for (const [run, text] of [[a, "running the tests on this Mac, since T: 1 of 3"], [c, "running the tests on mini, since T: 1 of 3"], [d, `${place("next")}, since T`], [again, `${place("2nd")}, since T`]] as const) {
    assert.deepEqual((await pass(newWatch(run.repo))).map((card) => card.text.replace(/\d\d:\d\d/, "T")), [`plan is ${text}`]);
  }

  remember();
  process.kill(-worker.process.pid!, "SIGINT");
  await until("c is before both again", () => [c, d, again].map((run) => run.doing()).join() === [place("next"), place("2nd"), place("3rd")].join());
  assert.deepEqual(await names(), ["this Mac"]);
  for (const run of [a, c, d, again]) await finish(run, home);
  const { waiting, rows } = await lineNow();
  assert.deepEqual([waiting, rows.map(({ state, text, tests }) => [state, text, tests])], [0, [["idle", "idle", null]]]);
});

test("while a routine's runs go on two machines at once, the row of each counts its own tests, also once one run has ended, and a run that starts again elsewhere counts from zero", async (t) => {
  const tests = (count: string) => `printf "${count}" >> "$HIVE_TESTS_REPORT"; ${NAMED}`;
  const { home, said } = await startDispatcher(t, tests("total 3\\npassed\\n"));
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), "a");
  noteRoutine(checkout, { name: "flaky-tests", kept: home });
  const here = startTest(t, checkout);
  await until("one runs here", () => hasBegun(home, "a"));
  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", SAYS_VERSION + tests("total 5\\npassed\\nfailed\\n"));
  const worker = startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes(TAKES));
  const there = startTest(t, checkout);
  await until("the other runs on mini", () => hasBegun(mini.home, "a"));

  const shows = async () => (await lineNow()).rows.map(({ name, state, tests }) => [name, state, tests]);
  /** Waits until the rows are so, and fails with what they are when they don't get there. */
  const show = async (what: string, rows: unknown[]) => {
    await until(what, async () => JSON.stringify(await shows()) === JSON.stringify(rows), 10).catch(() => {});
    assert.deepEqual(await shows(), rows);
  };
  const [its, minis] = [{ ended: 1, failed: 0, all: 3 }, { ended: 2, failed: 1, all: 5 }];
  await show("each has told of its tests", [["this Mac", "busy", its], ["mini", "busy", minis]]);
  letEnd(home, "a");
  assert.equal(await here.ended, 0, here.said());
  assert.deepEqual(await shows(), [["this Mac", "idle", null], ["mini", "busy", minis]]);

  rmSync(path.join(home, "go-a"), { force: true }); // Or the run that comes here would end at once.
  remember();
  process.kill(-worker.process.pid!, "SIGINT");
  await show("mini's run starts again here", [["this Mac", "busy", its]]);
  letEnd(home, "a");
  assert.equal(await there.ended, 0, there.said());
});

test("the panel reads how busy each worker's machine is over SSH by its name, and one that SSH can't read still shows its run", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  commands(t, { ssh: 'while [ "$1" != -- ]; do shift; done; [ "$2" != deaf ] || { echo "Operation timed out" >&2; exit 255; }; exec sh -c "$3"' });
  const a = await keepBusy(t, home);
  const deaf = otherComputer(t, tokenOf(home));
  startWorker(deaf, portOf(home), "deaf");
  await until("deaf takes runs", () => said().includes("deaf: takes runs.\n"));
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(deaf.home, "b"));
  startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini");
  await until("mini takes runs", () => said().includes(TAKES));

  const [first, second, ...more] = await workerReadings();
  assert.deepEqual([first, second?.name, more], [{ name: "deaf", reading: null }, "mini", []]);
  const { cpu, memory } = second!.reading!;
  assert.ok(cpu >= 0 && cpu <= 100 && memory > 0 && memory <= 100, `${cpu}% and ${memory}% are no shares`);
  assert.deepEqual((await lineNow()).rows.map(({ name, state, more }) => [name, state, more]), [
    ["this Mac", "busy", `a-card · plan, all the tests, in ${a.checkout}`],
    ["deaf", "busy", `a-card · plan, all the tests, in ${b.checkout}`],
    ["mini", "idle", null],
  ]);
  await finish(a, home);
  await finish(b, deaf.home);
});
