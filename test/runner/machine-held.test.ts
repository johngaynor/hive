// Starts hive: dispatcher, worker, test
// A machine gets no more runs once 2 runs of 2 queues have gone back from it
// since they failed there before any test, until hive machine on. Here is which
// machines are held and which aren't. What that means for one, and how it ends,
// is in machine-held-until-on.test.ts.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import { hiveFolder, save } from "../../src/files.ts";
import { keepHeld, namesIn } from "../../src/runner/off.ts";
import { OWN } from "../../src/runner/reach.ts";
import { LIMIT, NAMED, didIn, dispatcherIn, keepBusy, otherComputer, ownHome, portOf, repoWithFile, startDispatcher, startNamed, startTest, startWorker, tokenOf, until } from "../dispatching.ts";
import type { Computer, Dispatching } from "../dispatching.ts";
import { remember } from "../leftovers.ts";
import { BACK, FAILS, UNABLE, WHY, finishAll, goesBack, heldLine, joins, namesOf, ofRoutine, put, ranOn, take, untilAsked } from "./dispatcher-shared.ts";

/** A test that fails when it isn't done in time. Each one here starts many processes. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

/** How a run ends what it says when it goes back, from whichever machine. */
const GOES_BACK = "so the run goes back in the queue.\n";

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
  await untilAsked(); // Or b could go to this Mac.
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

test("of two workers on one computer, each under a user of its own, only the one that runs failed on is held, and the other takes those runs, also when it is the last", async (t) => {
  const home = ownHome(t, NAMED);
  hiveFolder("dispatcher");
  save(path.join(home, ".hive/dispatcher/off"), `${OWN}\n`);
  const { said } = await dispatcherIn(home);
  const [good, bad] = [otherComputer(t, tokenOf(home)), otherComputer(t, tokenOf(home))];
  startWorker(good, portOf(home), "a@mini");
  await until("a@mini takes runs", () => said().includes("a@mini: takes runs.\n"));
  const a = await keepBusy(t, good.home);
  bad.put("just", FAILS);
  startWorker(bad, portOf(home), "b@mini");
  await until("b@mini takes runs", () => said().includes("b@mini: takes runs.\n"));
  const b = startNamed(t, "b");
  await until("b goes back", () => b.said().endsWith(GOES_BACK)); // So that it is queued before c.
  const c = startNamed(t, "c");
  await until("b@mini is held", () => said().includes(heldLine("b@mini")));
  assert.deepEqual(namesOf(home, "held"), ["b@mini"]);
  const states = (await lineNow()).rows.filter(({ name }) => name.endsWith("@mini")).map(({ name, state }) => [name, state]);
  assert.deepEqual(states, [["a@mini", "busy"], ["b@mini", "unreachable"]]);
  await finishAll([a, b, c], good.home);
});

test("a worker that starts again under its name with or without .local, or in other capitals, is the same one for its count, its hold and the runs that went back from it", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", FAILS);
  const startsAs = async (name: string, stands: string) => {
    const worker = startWorker(mini, portOf(home), name);
    await until(`${name} is there`, () => said().includes(`${name}: ${stands}\n`));
    return async () => {
      remember();
      process.kill(-worker.process.pid!, "SIGINT");
      await worker.ended;
    };
  };
  const first = await startsAs("mini.local", "takes runs.");
  const b = startNamed(t, "b");
  await until("b goes back", () => b.said().endsWith(GOES_BACK));
  await first();
  const second = await startsAs("Mini", "takes runs.");
  await untilAsked();
  assert.deepEqual(ranOn(mini.home), ["b"], "b doesn't go there again");
  const c = startNamed(t, "c");
  await until("Mini is held", () => said().includes(heldLine("Mini")));
  assert.deepEqual(namesOf(home, "held"), ["Mini"]);
  await second();
  await startsAs("mini.local", UNABLE);
  await untilAsked();
  assert.deepEqual(ranOn(mini.home), ["b", "c"]);
  await finishAll([a, b, c], home);
});

test("two workers whose names differ only in .local count as one machine, so neither could take the other's run, and none is held", async (t) => {
  const home = ownHome(t, NAMED);
  hiveFolder("dispatcher");
  save(path.join(home, ".hive/dispatcher/off"), `${OWN}\n`);
  const { said } = await dispatcherIn(home);
  for (const name of ["mini", "mini.local"]) {
    const computer = otherComputer(t, tokenOf(home));
    computer.put("just", FAILS);
    startWorker(computer, portOf(home), name);
    await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
  }
  for (const name of ["b", "c"]) {
    const run = startNamed(t, name);
    assert.equal(await run.ended, 7, run.said());
    assert.ok(!run.said().includes(GOES_BACK), run.said());
  }
  assert.deepEqual(namesOf(home, "held"), []);
});

test("keepHeld adds a worker of another user on a computer that is held already, and none that is there under another form of its name", async (t) => {
  const home = ownHome(t, "exit 0");
  hiveFolder("dispatcher");
  save(path.join(home, ".hive/dispatcher/held"), "a@mini.local\n");
  const names = ["#c@mini", "\\d@mini"]; // A line with the first would be a comment, so each has a \ before it.
  for (let i = 0; i < 2; i++) assert.deepEqual(namesIn(keepHeld(["a@Mini", "b@mini", OWN, ...names])), ["a@mini.local", "b@mini", OWN, ...names]);
  assert.deepEqual(namesOf(home, "held"), ["a@mini.local", "b@mini", OWN, "\\#c@mini", "\\\\d@mini"]);
});
