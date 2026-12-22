// Starts hive: machine, dispatcher, worker, test
// A machine gets no more runs once 2 runs of 2 queues have gone back from it
// since they failed there before any test, until hive machine on.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import { hiveFolder, save } from "../../src/files.ts";
import { OWN } from "../../src/runner/reach.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { CLI, LIMIT, NAMED, TAKES, didFor, didIn, dispatcherIn, finish, keepBusy, otherComputer, ownHome, portOf, repoWithFile, startDispatcher, startNamed, startTest, startWorker, tokenOf, until } from "../dispatching.ts";
import type { Computer, Dispatching } from "../dispatching.ts";
import { fakeGh } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { BACK, FAILS, WHY, heldLine, joins, namesOf, ofRoutine, put, ranOn, stop, take } from "./dispatcher-shared.ts";

/** A test that fails when it isn't done in time. Each one here starts many processes. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

const REASON = "2 runs failed on it before any test started";
const UNABLE = `can't run the tests: ${REASON}`;

/** Runs hive machine on this computer, and gives what it says. */
function machine(how: "off" | "on", name: string): string {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "machine", how, name], { encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  assert.deepEqual([status, stderr], [0, ""]);
  return stdout;
}

/** Starts a run called `name`, and waits until it has gone back from mini. */
async function goesBack(t: TestContext, name: string) {
  const run = startNamed(t, name);
  await until(`${name} goes back`, () => run.said().endsWith(BACK));
  return run;
}

/** Waits for as long as mini normally takes to ask for another run, once it has looked at its tools. */
const untilAsked = () => setTimeout(1500);

/** Each row is what has happened on mini that doesn't hold it, how mini differs, and what makes it happen, up to where one more run that goes back holds it. */
const NOT_HELD: [what: string, set: (mini: Computer) => void, happens: (t: TestContext, dispatcher: Dispatching, mini: Computer) => Promise<string[]>][] = [
  [
    "2 runs of one queue went back",
    () => {},
    async (t, { home }) => {
      const { checkout } = repoWithFile(t);
      writeFileSync(path.join(checkout, "name"), "r");
      ofRoutine(home, checkout);
      for (const _ of [1, 2]) startTest(t, checkout); // Only a routine has several runs at once from one checkout.
      await until("both have gone back", () => didIn(home).filter((line) => line.endsWith(`: Back in the queue: ${WHY}`)).length === 2);
      return ["r", "r"];
    },
  ],
  [
    "one run went back before one that reported a test, whose tools can't be looked at, and so has still shown nothing,",
    (mini) => {
      mini.put("login", 'case $2 in *uname*) exit 1 ;; esac\nexec sh -c "$2"');
      mini.env.SHELL = path.join(mini.home, "bin/login");
    },
    async (t, _, mini) => {
      await goesBack(t, "b");
      put(mini.home, "reports");
      const c = startNamed(t, "c");
      assert.equal(await c.ended, 7, c.said());
      take(mini.home, "reports");
      return ["b", "c"].concat((await goesBack(t, "d")).name);
    },
  ],
];

for (const [what, set, happens] of NOT_HELD) {
  test(`a machine where ${what} still gets runs, and is held after one more of another queue`, async (t) => {
    const dispatcher = await startDispatcher(t, NAMED);
    const { home, said } = dispatcher;
    await keepBusy(t, home);
    const mini = await joins(t, dispatcher, set);
    const before = await happens(t, dispatcher, mini);
    await untilAsked();
    assert.ok(!said().includes("gets no more runs"), said());
    assert.deepEqual(namesOf(home, "held"), []);
    await goesBack(t, "e");
    await until("mini is held", () => said().includes(heldLine("mini")));
    assert.deepEqual(ranOn(mini.home), [...before, "e"]);
    assert.deepEqual(namesOf(home, "held"), ["mini"]);
  });
}

test("the last machine that can take runs is never held, and the runs that fail there before any test end as failed", async (t) => {
  const home = ownHome(t, FAILS);
  hiveFolder("dispatcher");
  save(path.join(home, ".hive/dispatcher/tiers"), `2 ${OWN}\n`); // So that mini goes first.
  const dispatcher = await dispatcherIn(home);
  const mini = await joins(t, dispatcher);
  for (const name of ["b", "c", "d", "e", "f"]) {
    const run = startNamed(t, name);
    assert.equal(await run.ended, 7, run.said());
    assert.equal(run.said().includes(BACK), name === "b" || name === "c", run.said());
    await untilAsked();
  }
  assert.deepEqual([ranOn(mini.home), ranOn(home)], [["b", "c"], ["b", "c", "d", "e", "f"]]);
  assert.equal(dispatcher.said().split("gets no more runs").length, 2, dispatcher.said());
  assert.deepEqual(namesOf(home, "held"), ["mini"]);
});

test("a held machine can't take runs, as the panel and the watch say, also when it has gone and after a restart, until hive machine on, after which the count begins anew", async (t) => {
  const first = await startDispatcher(t, NAMED);
  const { home } = first;
  const port = portOf(home);
  fakeGh(t);
  const { checkout } = repoWithFile(t);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", FAILS);
  const worker = startWorker(mini, port, "mini");
  await until("mini takes runs", () => first.said().includes(TAKES));
  const [b, c] = [await goesBack(t, "b"), await goesBack(t, "c")];
  await until("mini is held", () => first.said().includes(heldLine("mini")));

  const row = async () => (await lineNow()).rows.filter(({ name }) => name === "mini").map(({ state, more, isOff }) => [state, more, isOff]);
  assert.deepEqual(await row(), [["unreachable", UNABLE, false]]);
  assert.deepEqual((await pass(newWatch(checkout))).map(({ card, text, needsYou }) => [card, text, needsYou]), [["mini", UNABLE, true]]);
  assert.equal(didFor(home, "mini").at(-1), `mini: Can't run the tests: ${REASON}`);

  remember();
  process.kill(-worker.process.pid!, "SIGKILL");
  await worker.ended;
  await until("mini has gone", () => first.said().includes("The connection to the worker on mini broke.\n"));
  assert.deepEqual(await row(), [["unreachable", UNABLE, false]]);

  await stop(first);
  const again = await dispatcherIn(home, port);
  startWorker(mini, port, "mini");
  await until("both are back", () => [`mini: ${UNABLE}\n`, "this Mac: takes runs.\n"].every((line) => again.said().includes(line)));
  const d = startNamed(t, "d");
  await until("the others are back", () => [a, b, c].every(({ said }) => said().includes("The dispatcher runs again.")));
  await setTimeout(2500);
  assert.deepEqual(ranOn(mini.home), ["b", "c"], "mini gets no run while it is held");

  assert.equal(machine("on", "mini"), "mini gets test runs again. It was held, since 2 runs had failed on it before any test started.\n");
  await until("d goes back from mini", () => d.said().endsWith(BACK));
  assert.ok(again.said().includes(TAKES), again.said());
  await untilAsked();
  assert.deepEqual(ranOn(mini.home), ["b", "c", "d"]);
  assert.ok(!again.said().includes("gets no more runs"), "one run isn't enough again");
  assert.deepEqual([namesOf(home, "held"), await row()], [[], [["idle", null, false]]]);
  for (const run of [a, b, c, d]) await finish(run, home);
});

test("a machine is held also when that can't be kept, and the dispatcher says so in its terminal", async (t) => {
  const home = ownHome(t, NAMED);
  hiveFolder("dispatcher");
  const file = path.join(home, ".hive/dispatcher/held");
  mkdirSync(file);
  put(file, "a file"); // So that it can be neither read nor written, also by root.
  const dispatcher = await dispatcherIn(home);
  await keepBusy(t, home);
  const mini = await joins(t, dispatcher);
  await goesBack(t, "b");
  await goesBack(t, "c");
  await until("it says so", () => dispatcher.said().includes(`${heldLine("mini")}That mini gets no more runs can't be kept in ${file}: EISDIR`));
  startNamed(t, "d");
  await setTimeout(2500);
  assert.deepEqual(ranOn(mini.home), ["b", "c"]);
});

test("while the machines that are there are held or switched off, hive test fails at once with why for each", async (t) => {
  const home = ownHome(t, NAMED);
  hiveFolder("dispatcher");
  save(path.join(home, ".hive/dispatcher/off"), "mini\n");
  save(path.join(home, ".hive/dispatcher/held"), `${OWN}\n`);
  const dispatcher = await dispatcherIn(home);
  await joins(t, dispatcher);
  const a = startNamed(t, "a");
  assert.equal(await a.ended, 1, a.said());
  for (const line of ["The tests couldn't be run.", `this Mac: ${REASON}. Once it is put right, run hive machine on "this Mac".`, "mini: it is switched off. hive machine on mini switches it on."]) assert.ok(a.said().includes(`${line}\n`), a.said());
});

test("hive machine on ends a hold by the name of the machine, also of one that isn't connected or with no dispatcher, and hive machine off leaves it", async (t) => {
  const home = ownHome(t, "exit 0");
  hiveFolder("dispatcher");
  save(path.join(home, ".hive/name"), "john\n");
  const dispatcher = await dispatcherIn(home);
  startWorker(otherComputer(t, tokenOf(home)), portOf(home), "you@mini");
  await until("you@mini takes runs", () => dispatcher.said().includes("you@mini: takes runs.\n"));
  const again = (name: string) => `${name} gets test runs again. It was held, since 2 runs had failed on it before any test started.\n`;
  /** Each row is whether the dispatcher runs, the names in held and in off before, the command, what it says, and the names in both files after it. */
  const ROWS: [runs: boolean, held: string[], off: string[], how: "off" | "on", name: string, says: string, heldAfter: string[], offAfter: string[]][] = [
    [true, ["you@mini", OWN], [], "on", "mini", again("you@mini"), [OWN], []],
    [true, ["you@mini", OWN], [], "on", "john", again("john"), ["you@mini"], []],
    [true, ["you@mini"], [OWN, "you@mini"], "on", "you@mini", again("you@mini"), [], [OWN]],
    [true, ["you@gone"], [], "on", "gone", again("you@gone"), [], []],
    [true, ["you@mini"], [], "off", "mini", "you@mini is switched off for test runs. The dispatcher gives it no new runs, and a run that it has goes on to its end.\n", ["you@mini"], ["you@mini"]],
    [false, ["you@mini"], [], "on", "mini", `${again("you@mini")}No dispatcher is running, so this counts once one runs.\n`, [], []],
  ];
  for (const [runs, held, off, how, name, says, heldAfter, offAfter] of ROWS) {
    if (!runs) await stop(dispatcher);
    for (const [file, names] of [["held", held], ["off", off]] as const) save(path.join(home, ".hive/dispatcher", file), names.map((one) => `${one}\n`).join(""));
    assert.deepEqual([machine(how, name), namesOf(home, "held"), namesOf(home, "off")], [says, heldAfter, offAfter], `${how} ${name}, with ${held.join()} held`);
  }
});
