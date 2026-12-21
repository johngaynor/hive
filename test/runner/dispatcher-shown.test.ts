// Starts hive: dispatcher, worker, test
// A run that fails before any test on a machine that hasn't shown yet that it can
// run tests goes back in its queue once, while another machine could take it.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { save } from "../../src/files.ts";
import { OWN } from "../../src/runner/reach.ts";
import { LIMIT, NAMED, TAKES, didFor, didIn, dispatcherIn, finish, hasBegun, keepBusy, letEnd, otherComputer, portOf, repoWithFile, rowsIn, runsOn, startDispatcher, startNamed, startTest, startWorker, statuses, tokenOf, until } from "../dispatching.ts";
import type { Computer, Dispatching } from "../dispatching.ts";
import { SAYS_VERSION } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { ofRoutine } from "./dispatcher-shared.ts";

/** A test that fails when it isn't done in time. Each one here starts many processes. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

/**
 * A just whose tests end with 7 before any has started, and note the name of
 * their checkout in the file "runs" of the home folder. Files there change that:
 * with "holds" they first wait for "go", with "passes" they pass, and with
 * "reports" they report a test that failed.
 */
const FAILS = `${SAYS_VERSION}cat name >> "$HOME/runs"; echo >> "$HOME/runs"
[ ! -e "$HOME/holds" ] || until [ -e "$HOME/go" ]; do sleep 0.05; done
[ ! -e "$HOME/passes" ] || exit 0
[ ! -e "$HOME/reports" ] || echo "failed one" >> "$HIVE_TESTS_REPORT"
echo "this just is too old"
exit 7`;

const put = (home: string, name: string) => writeFileSync(path.join(home, name), "");
const take = (home: string, name: string) => rmSync(path.join(home, name));

/** The names of the checkouts whose tests began there with FAILS, in order. */
const ranOn = (home: string) => (existsSync(path.join(home, "runs")) ? readFileSync(path.join(home, "runs"), "utf8").split("\n").filter(Boolean) : []);

const WHY = "The tests failed on mini before any test started, and mini hasn't shown yet that it can run tests";
const BACK = `${WHY}, so the run goes back in the queue.\n`;

/** Has a worker called mini, on another computer whose just is FAILS, join the dispatcher. */
async function joins(t: TestContext, { home, said }: Pick<Dispatching, "home" | "said">): Promise<Computer> {
  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", FAILS);
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes(TAKES));
  return mini;
}

/** Stops the dispatcher as Ctrl-C does, and waits until it has ended. */
async function stop({ process: dispatcher }: Dispatching): Promise<void> {
  remember();
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  await ended;
}

/** Switches the dispatcher's own computer off, which the dispatcher reads within a second. */
const switchOff = (home: string) => save(path.join(home, ".hive/dispatcher/off"), `${OWN}\n`);

/** What this computer runs the tests with, where just is a stand-in of that version. */
const toolsWith = (just: string) => [["uname", "-sr"], ["node", "--version"], ["git", "--version"]].map(([command, arg]) => execFileSync(command!, [arg!], { encoding: "utf8" }).trim()).toSpliced(2, 0, just).join(", ");

test("a machine has shown that it can run tests once a run there passed or reported a test, with what it runs them with, which holds after a restart and until that changes", async (t) => {
  const first = await startDispatcher(t, NAMED);
  const { home } = first;
  const shown = () => {
    const file = path.join(home, ".hive/dispatcher/shown");
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  };
  const port = portOf(home);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", FAILS);
  put(mini.home, "reports");
  const worker = startWorker(mini, port, "mini");
  await until("mini takes runs", () => first.said().includes(TAKES));
  assert.equal(shown(), "");
  const b = startNamed(t, "b");
  assert.equal(await b.ended, 7, b.said());
  assert.equal(shown(), `mini\t${toolsWith("just 1.0")}\n`);
  await finish(a, home);
  assert.equal(shown(), `mini\t${toolsWith("just 1.0")}\n${OWN}\t${toolsWith("just 1.0")}\n`);

  take(mini.home, "reports");
  remember();
  process.kill(-worker.process.pid!, "SIGINT");
  await worker.ended;
  await stop(first);
  const again = await dispatcherIn(home, port);
  const c = startNamed(t, "c");
  await until("c keeps this Mac busy", () => hasBegun(home, "c"));
  startWorker(mini, port, "mini");
  await until("mini takes runs again", () => again.said().includes(TAKES));
  mini.put("just", FAILS.replace("just 1.0", "just 0.1")); // The worker sees that after its next run.
  const d = startNamed(t, "d");
  assert.equal(await d.ended, 7, d.said());
  assert.ok(!d.said().includes(WHY), d.said());

  const e = startNamed(t, "e");
  await until("e goes back", () => e.said().endsWith(`${runsOn("mini")}this just is too old\n${BACK}`));
  await finish(c, home);
  await finish(e, home);
  assert.deepEqual(ranOn(mini.home), ["b", "d", "e"]);
});

test("when 13 runs of 11 queues wait and a machine that fails each at once joins beside one that works, each goes back from it once, and none ends as failed", async (t) => {
  const dispatcher = await startDispatcher(t, NAMED);
  const { home } = dispatcher;
  const a = await keepBusy(t, home);
  const cards = Array.from({ length: 10 }, (_, i) => startNamed(t, `c${i}`));
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), "r");
  ofRoutine(home, checkout);
  const routine = [1, 2, 3].map(() => startTest(t, checkout)); // Only a routine has several runs at once from one checkout.
  await until("all of them wait", () => statuses(home).filter((status) => status === "waiting").length === 13);
  assert.equal(new Set(rowsIn(home).slice(1).map(([queue]) => queue)).size, 11);

  const mini = await joins(t, dispatcher);
  await until("each has gone back", () => didIn(home).filter((line) => line.endsWith(`: Back in the queue: ${WHY}`)).length === 13, 60);
  await setTimeout(1500); // mini has asked for another.
  assert.deepEqual(ranOn(mini.home).sort(), [...cards.map(({ name }) => name), "r", "r", "r"].sort(), "none goes there twice");
  for (const { said } of cards) await until("it says so", () => said().endsWith(BACK));
  assert.equal(didFor(home, "a-card").filter((line) => line === `a-card: Back in the queue: ${WHY}`).length, 10);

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
  await setTimeout(1500); // mini has asked for another.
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

/** Each row is how the machines stand when a run fails before any test, and what makes it so, with what is to happen while the run is there. */
const ENDS: [what: string, set: (t: TestContext) => Promise<{ home: string; meanwhile?: () => Promise<void> }>][] = [
  ...(["passes", "reports"] as const).map((before): (typeof ENDS)[number] => [
    `the machine has shown that it can run tests, since a run there ${before === "passes" ? "passed" : "reported a test"}`,
    async (t) => {
      const dispatcher = await startDispatcher(t, NAMED);
      await keepBusy(t, dispatcher.home);
      const mini = await joins(t, dispatcher);
      put(mini.home, before);
      assert.equal(await startNamed(t, "before").ended, before === "passes" ? 0 : 7);
      take(mini.home, before);
      return dispatcher;
    },
  ]),
  [
    "the machine has shown that it can run tests, and the dispatcher was started again while the run was there",
    async (t) => {
      const first = await startDispatcher(t, NAMED);
      const { home } = first;
      await keepBusy(t, home);
      const mini = await joins(t, first);
      put(mini.home, "passes");
      assert.equal(await startNamed(t, "before").ended, 0);
      take(mini.home, "passes");
      put(mini.home, "holds");
      const meanwhile = async () => {
        await until("b runs on mini", () => ranOn(mini.home).includes("b"));
        const port = portOf(home);
        await stop(first);
        rmSync(path.join(home, "a"));
        await dispatcherIn(home, port);
        await until("this Mac is there, and could take b", () => hasBegun(home, "a"));
        put(mini.home, "go");
      };
      return { home, meanwhile };
    },
  ],
  ["no other machine is there", (t) => startDispatcher(t, FAILS)],
  [
    "the other machine is switched off",
    async (t) => {
      const dispatcher = await startDispatcher(t, NAMED);
      await keepBusy(t, dispatcher.home);
      await joins(t, dispatcher);
      switchOff(dispatcher.home);
      await setTimeout(2500); // The dispatcher reads it every second.
      return dispatcher;
    },
  ],
  [
    "the other machine can't take runs",
    async (t) => {
      const dispatcher = await startDispatcher(t, FAILS);
      const { home, said } = dispatcher;
      const mini = otherComputer(t, tokenOf(home));
      mini.put("no-just", "exit 1");
      mini.env.SHELL = path.join(mini.home, "bin/no-just");
      startWorker(mini, portOf(home), "mini");
      await until("the dispatcher knows it", () => said().includes("mini: can't run the tests: "));
      return dispatcher;
    },
  ],
];

for (const [what, set] of ENDS) {
  test(`a run that fails before any test ends as its tests did when ${what}`, async (t) => {
    const { home, meanwhile } = await set(t);
    const b = startNamed(t, "b");
    await meanwhile?.();
    assert.equal(await b.ended, 7, b.said());
    assert.ok(b.said().endsWith("this just is too old\n"), b.said());
    assert.ok(!b.said().includes("goes back in the queue"), b.said());
    assert.equal(statuses(home).at(-1), "failed");
    assert.ok(!didIn(home).some((line) => line.includes("before any test started")), didIn(home).join("\n"));
  });
}
