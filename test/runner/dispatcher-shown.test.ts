// Starts hive: dispatcher, worker, test
// A run that fails before any test on a machine that hasn't shown yet that it can
// run tests goes back in its queue once, while another machine could take it.
// Here is what shows that a machine can, and the runs that don't go back. Where
// one that went back goes next is in dispatcher-goes-back.test.ts.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { hiveFolder, save } from "../../src/files.ts";
import { OWN } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { LIMIT, NAMED, TAKES, didIn, dispatcherIn, finish, hasBegun, keepBusy, network, otherComputer, ownHome, portOf, runsOn, startDispatcher, startNamed, startWorker, statuses, tokenOf, until } from "../dispatching.ts";
import type { Computer } from "../dispatching.ts";
import { remember } from "../leftovers.ts";
import { BACK, FAILS, WHY, joins, put, ranOn, stop, switchOff, take } from "./dispatcher-shared.ts";

/** A test that fails when it isn't done in time. Each one here starts many processes. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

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
