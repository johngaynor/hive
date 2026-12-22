// Starts hive: dispatcher, worker, test
// A run that fails before any test on a machine that hasn't shown yet that it can
// run tests goes back in its queue once, while another machine could take it.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { hiveFolder, save } from "../../src/files.ts";
import { OWN } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { AGAIN, LIMIT, NAMED, TAKES, didFor, didIn, dispatchHere, dispatcherIn, finish, hasBegun, keepBusy, letEnd, network, otherComputer, ownHome, portOf, repoWithFile, rowsIn, runsOn, startDispatcher, startNamed, startTest, startWorker, statuses, tokenOf, until } from "../dispatching.ts";
import type { Computer, Dispatching } from "../dispatching.ts";
import { SAYS_VERSION, setEnv } from "../fake-claude.ts";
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
  await setTimeout(1500); // mini normally asks for another within that, once it has looked at its tools.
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

/** A login shell that does `first` before what it is given, where $2 is that. */
const shellThat = (first: string) => `${first}\nexec sh -c "$2"`;

/** Each row is how a machine is, what makes it so, and what the dispatcher keeps of what it runs the tests with, or null for nothing, once a run has passed there. */
const TOOLS: [what: string, set: (mini: Computer) => void, keeps: (() => string) | null][] = [
  ["whose node and just don't say their versions", ({ put }) => (put("node", "echo broken; exit 1"), put("just", FAILS.replace('echo "just 1.0"; exit;', "exit 1;"))), () => toolsWith("no just").replace(/, v[^,]+,/, ", no node,")],
  ["whose login shell prints something first", ({ put }) => put("login", shellThat("echo Welcome; echo")), () => toolsWith("just 1.0")],
  ["whose tools can't be looked at", ({ put }) => put("login", shellThat('case $2 in *uname*) echo "a part"; exit 1 ;; esac')), null],
  ["whose tools take longer than 10 seconds to look at", ({ put }) => put("login", shellThat('case $2 in *uname*) echo "a part"; exec sleep 15 ;; esac')), null], // It ends by itself soon after.
];

for (const [what, set, keeps] of TOOLS) {
  test(`a machine ${what} still takes runs, and ${keeps === null ? "nothing is kept of it" : "what it does say is kept"} once one has passed`, async (t) => {
    const home = ownHome(t, NAMED);
    hiveFolder("dispatcher");
    switchOff(home); // So that mini gets the run.
    const { said } = await dispatcherIn(home);
    const mini = otherComputer(t, tokenOf(home));
    mini.put("just", FAILS);
    set(mini);
    if (existsSync(path.join(mini.home, "bin/login"))) mini.env.SHELL = path.join(mini.home, "bin/login");
    put(mini.home, "passes");
    startWorker(mini, portOf(home), "mini");
    await until("mini takes runs", () => said().includes(TAKES));
    const b = startNamed(t, "b");
    await until("b ends", () => b.process.exitCode !== null);
    assert.equal(await b.ended, 0, b.said());
    const file = path.join(home, ".hive/dispatcher/shown");
    assert.equal(existsSync(file) ? readFileSync(file, "utf8") : null, keeps && `mini\t${keeps()}\n`);
  });
}

test("the dispatcher says in its terminal when it can't read which machines have shown that they can run tests, or can't keep that, and goes on", async (t) => {
  const home = ownHome(t, "exit 0");
  hiveFolder("dispatcher");
  const file = path.join(home, ".hive/dispatcher/shown");
  mkdirSync(file);
  put(file, "a file"); // So that it can be neither read nor written, also by root.
  const { said } = await dispatcherIn(home);
  assert.ok(said().includes(`Which machines have shown that they can run tests can't be read from ${file}: EISDIR`), said());
  for (const run of [startNamed(t, "a"), startNamed(t, "b")]) assert.equal(await run.ended, 0, run.said());
  assert.equal(said().split(`That this Mac has shown that it can run tests can't be kept in ${file}: `).length, 2, said());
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
  [
    "the other machine couldn't start it",
    async (t) => {
      const dispatcher = await startDispatcher(t, NAMED);
      const { home } = dispatcher;
      save(path.join(home, ".hive/dispatcher/tiers"), "2 mini\n"); // So that b goes to this Mac first.
      put(home, "hive-tests"); // A file where its folder goes.
      await joins(t, dispatcher);
      const inTier = async () => (await standsHere())!.machines.find(({ name }) => name === "mini")?.tier === 2;
      await until("the dispatcher has read the tiers", inTier);
      return dispatcher;
    },
  ],
  [
    "the other machine was there and has gone",
    async (t) => {
      const dispatcher = await startDispatcher(t, FAILS);
      const { home, said } = dispatcher;
      let hasAsked = false;
      const net = await network(t, portOf(home), (text) => {
        hasAsked ||= text.includes("ready=yes");
        return text;
      });
      const { process: worker } = startWorker(otherComputer(t, tokenOf(home)), net.port, "mini");
      await until("mini has asked for a run", () => hasAsked); // It takes runs a moment before that, when it has no connection that could break.
      worker.kill("SIGKILL");
      await until("it has gone", () => said().includes("The connection to the worker on mini broke."));
      return dispatcher;
    },
  ],
];

for (const [what, set] of ENDS) {
  test(`a run that fails before any test ends as its tests did when ${what}`, async (t) => {
    const { home, meanwhile } = await set(t);
    const b = startNamed(t, "b");
    await meanwhile?.();
    await until("b ends", () => b.process.exitCode !== null);
    assert.equal(await b.ended, 7, b.said());
    assert.ok(b.said().endsWith("this just is too old\n"), b.said());
    assert.ok(!b.said().includes("before any test started"), b.said());
    assert.equal(statuses(home).at(-1), "failed");
    assert.ok(!didIn(home).some((line) => line.includes("before any test started")), didIn(home).join("\n"));
  });
}
