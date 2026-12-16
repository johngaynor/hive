import assert from "node:assert/strict";
import { once } from "node:events";
import { rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { hostname } from "node:os";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { dispatch } from "../src/dispatcher.ts";
import { addressIn } from "../src/reach.ts";
import { HERE, LIMIT, NAMED, WAITS, hasBegun, isGoing, letEnd, logOf, network, otherComputer, ownHome, portOf, rowsIn, runsOn, startDispatcher, startNamed, startWorker, startedBy, tokenOf, uses } from "./dispatching.ts";
import type { Computer, Named } from "./dispatching.ts";
import { setEnv, until as untilIn } from "./fake-claude.ts";
import { remember } from "./leftovers.ts";

/** Each test here starts many processes, which takes long on a busy machine. */
const until = (what: string, isSo: () => boolean, seconds = 30) => untilIn(what, isSo, seconds);

/** A test that fails when it isn't done in time, as in dispatcher.test.ts. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: LIMIT }, work);

const TAKES = "mini: takes runs.\n";

/** Starts a run called "a" and waits until a worker has it, so that the next one is for another. With only the dispatcher's own there, that has it. */
async function keepBusy(t: TestContext, ...homes: string[]): Promise<Named> {
  const a = startNamed(t, "a");
  await until("a runs", () => homes.some((home) => hasBegun(home, "a")));
  return a;
}

async function finish({ name, ended, said }: Named, home: string): Promise<void> {
  letEnd(home, name);
  assert.equal(await ended, 0, said());
}

const statuses = (home: string) => rowsIn(home).map(([, status]) => status);

test("a worker on another computer takes runs from the same queues, hive test says which machine has its run and shows its output as it comes, and the log and the count name it", async (t) => {
  const { home, said } = await startDispatcher(t, `echo "$(cat name) begins"; ${NAMED}`);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(mini.home, "b"));
  await until("its output shows while it runs", () => b.said().endsWith("b begins\n"));
  assert.equal(b.said().replace(WAITS, ""), `${runsOn("mini")}b begins\n`);
  assert.equal(b.doing(), "running the tests on mini");
  assert.equal(a.said().replace(WAITS, ""), `${HERE}a begins\n`);

  const second = startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini");
  const why = "another worker has this name. Give one of them another, after the address.";
  await until("a second one is told that the name is taken", () => second.said().includes(why) && said().includes(`mini: can't run the tests: ${why}\n`));

  // While both are free, the one that has waited longest is next, and that is the other computer's.
  await finish(b, mini.home);
  await setTimeout(1000); // It has asked for another.
  await finish(a, home);
  await until("this Mac has its turn after mini", () => uses().length === 2);
  const c = startNamed(t, "c");
  await until("c runs there", () => hasBegun(mini.home, "c"));
  await finish(c, mini.home);

  assert.deepEqual(statuses(home), ["passed", "passed", "passed"]);
  assert.deepEqual(uses().map(({ on }) => on), ["mini", undefined, "mini"]);
  for (const [run, on] of [[a, undefined], [b, "mini"]] as const) assert.deepEqual(logOf(run.repo).map(({ event, on }) => [event, on]), [["started", undefined], ["passed", on]]);
  for (const text of [said(), worker.said(), b.said()]) assert.ok(!text.includes(tokenOf(home)));
  assert.match(worker.said(), /^Taking runs of the tests, as mini\. .*\n$/);
});

/** Runs the dispatcher in this process, with a lease so short that a test can wait for it. Gives back its home folder and what it says. */
async function quickDispatcher(t: TestContext, lease: number): Promise<{ home: string; said: () => string }> {
  const home = ownHome(t, NAMED);
  const stop = new AbortController();
  let [port, said] = [0, ""];
  const running = dispatch(0, { listening: (own) => (port = own), says: (text) => (said += `${text}\n`) }, stop.signal, { lease });
  t.after(() => {
    stop.abort();
    return running;
  });
  await until("it can take runs", () => port > 0);
  return { home, said: () => said };
}

/** Each row is how a worker is no longer heard from, and how it is again. */
const SILENT: [how: string, lose: (pid: number, cut: () => void) => void, find: (pid: number, mend: () => void) => void][] = [
  ["its computer is off the network", (_, cut) => cut(), (_, mend) => mend()],
  ["its computer stands still", (pid) => process.kill(pid, "SIGSTOP"), (pid) => process.kill(pid, "SIGCONT")],
];

for (const [how, lose, find] of SILENT) {
  test(`when a worker isn't heard from since ${how}, its run starts again on the next one, its own tests end, and the run counts once`, async (t) => {
    const { home, said } = await quickDispatcher(t, 6000);
    const a = await keepBusy(t, home);
    const net = await network(t, portOf(home));
    const mini = otherComputer(t, tokenOf(home));
    const worker = startWorker(mini, net.port, "mini");
    await until("it takes runs", () => said().includes(TAKES));
    const b = startNamed(t, "b");
    await until("b runs there", () => hasBegun(mini.home, "b"));
    await setTimeout(7000);
    assert.ok(!b.said().includes("goes back"), "a run goes on for longer than the lease while its worker is heard");

    remember();
    const lost = Date.now();
    lose(worker.process.pid!, net.cut);
    const why = "The worker on mini hasn't been heard from for 6 seconds";
    await until("hive test says so", () => b.said().endsWith(`${runsOn("mini")}${why}, so the run goes back in the queue.\n`));
    assert.ok(Date.now() - lost > 3000,"not before the lease is over");
    assert.equal(b.doing(), "waiting to run the tests");
    assert.ok(said().includes(`${why}.\n`), said());
    if (how.includes("network")) await until("the worker ends the tests by itself", () => !isGoing(startedBy(mini.home, "b")), 20);
    else letEnd(mini.home, "b"); // They pass, and the worker would say so once it goes on.

    await finish(a, home);
    await until("b runs here, from the beginning", () => hasBegun(home, "b"));
    find(worker.process.pid!, net.mend);
    await until("the worker takes runs again", () => said().split(TAKES).length === 3, 30);
    assert.ok(!isGoing(startedBy(mini.home, "b")));
    assert.equal(uses().length, 1, "what it did before doesn't count");
    await finish(b, home);
    assert.ok(b.said().endsWith(`goes back in the queue.\n${HERE}b is done\n`), b.said());
    assert.deepEqual([statuses(home), uses().map(({ on }) => on)], [["passed", "passed"], [undefined, undefined]]);
    assert.deepEqual(logOf(b.repo).map(({ event }) => event), ["started", "passed"]);
  });
}

const NO_TOKEN = "The dispatcher refuses this machine, whose token in ~/.hive/dispatcher/token is missing or wrong.";

/** Each row is why a worker can't do runs, what makes it so, what it says, and what the dispatcher says. */
const UNABLE: [why: string, set: (mini: Computer) => void, says: string, dispatcherSays: string, change?: (text: string) => string][] = [
  ["it has no just", ({ env, home, put }) => (put("no-just", "exit 1"), (env.SHELL = path.join(home, "bin/no-just"))), "This machine can't run the tests: just isn't installed", "just isn't installed"],
  ["its git doesn't work", ({ put }) => put("git", "echo 'xcrun: error' >&2; exit 1"), "This machine can't run the tests: git doesn't work: xcrun: error", "git doesn't work: xcrun: error"],
  ["it has no token", ({ home }) => rmSync(path.join(home, ".hive/dispatcher/token")), NO_TOKEN, "it has no token."],
  ["its token is wrong", ({ home }) => writeFileSync(path.join(home, ".hive/dispatcher/token"), "another"), NO_TOKEN, "its token isn't this dispatcher's."],
  ["its hive doesn't match", () => {}, "The dispatcher refuses this machine: its hive doesn't match the dispatcher's.", "its hive doesn't match the dispatcher's.", (text) => text.replace(/version=\d+/, "version=0")],
];

for (const [why, set, says, dispatcherSays, change] of UNABLE) {
  test(`a worker takes no runs when ${why}, and says so in its own terminal and in the dispatcher's, once`, async (t) => {
    const { home, said } = await startDispatcher(t, NAMED);
    const a = await keepBusy(t, home);
    const mini = otherComputer(t, tokenOf(home));
    set(mini);
    const worker = startWorker(mini, (await network(t, portOf(home), change)).port, "mini");
    await until("both say so", () => worker.said().includes(says) && said().includes(`mini: can't run the tests: ${dispatcherSays}`));
    const b = startNamed(t, "b");
    await until("b waits", () => b.said() === WAITS);
    await setTimeout(6000); // It has tried again.
    assert.deepEqual([hasBegun(mini.home, "b"), b.said()], [false, WAITS]);
    assert.deepEqual([worker.said().split(says).length, said().split("mini: ").length], [2, 2]);
    await finish(a, home);
    await finish(b, home);
  });
}

test("a worker that can't reach the dispatcher says so, and takes runs once it can, under its hostname when it is given no name", async (t) => {
  const taken = createServer().listen(0);
  await once(taken, "listening");
  const { port } = taken.address() as AddressInfo;
  await new Promise((resolve) => taken.close(resolve)); // A port that is free.
  ownHome(t, NAMED); // For the just and the shell that the other computer has too.
  const mini = otherComputer(t, "not the token yet");
  const worker = startWorker(mini, port);
  await until("it says so", () => worker.said().includes("The dispatcher can't be reached: connect ECONNREFUSED"));
  setEnv(t, "HIVE_DISPATCHER_PORT", String(port));
  const { home, said } = await startDispatcher(t, NAMED);
  await until("it has reached it", () => worker.said().includes(NO_TOKEN));
  writeFileSync(path.join(mini.home, ".hive/dispatcher/token"), tokenOf(home));
  await until("it takes runs", () => said().includes(`${hostname()}: takes runs.\n`));
  const a = await keepBusy(t, home, mini.home);
  const b = startNamed(t, "b");
  await until("each has a run", () => [a, b].some((run) => run.said().includes(runsOn(hostname()))));
  for (const run of [a, b]) for (const one of [home, mini.home]) letEnd(one, run.name);
  for (const { ended, said } of [a, b]) assert.equal(await ended, 0, said());
});

test("a run that a worker can't start goes back, and not to that worker again", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  writeFileSync(path.join(mini.home, "hive-tests"), "a file where its folder goes");
  const worker = startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  const b = startNamed(t, "b");
  const back = "The tests couldn't be run on mini, so the run goes back in the queue.\n";
  await until("b goes back", () => b.said().endsWith(back));
  await until("both say why", () => [said(), worker.said()].every((text) => /couldn't (start a run|start here): couldn't make a folder in /.test(text)));
  await setTimeout(2000); // It has asked for another.
  assert.ok(b.said().endsWith(back), b.said());
  assert.equal(b.said().split(runsOn("mini")).length, 2);
  await finish(a, home);
  await finish(b, home);
  assert.deepEqual(statuses(home), ["passed", "passed"]);
});

test("stopping hive test ends its tests on another computer, whose worker goes on to the next run", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(mini.home, "b"));
  remember();
  b.process.kill("SIGTERM");
  assert.equal(await b.ended, 1);
  await until("its tests have ended", () => !isGoing(startedBy(mini.home, "b")), 8); // Less than until the next heartbeat.
  const c = startNamed(t, "c");
  await until("c runs there", () => hasBegun(mini.home, "c"), 20);
  await finish(c, mini.home);
  await finish(a, home);
  assert.deepEqual(statuses(home), ["passed", "cancelled", "passed"]);
});

test("Ctrl-C on a worker ends its tests, and its run goes back at once", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(mini.home, "b"));
  remember();
  process.kill(-worker.process.pid!, "SIGINT"); // As a terminal does, to all that runs in it.
  await until("b goes back", () => b.said().endsWith(`${runsOn("mini")}The worker on mini was stopped, so the run goes back in the queue.\n`), 5);
  assert.equal(await worker.ended, 130);
  assert.ok(!isGoing(startedBy(mini.home, "b")));
  assert.ok(said().endsWith("mini: was stopped.\n"), said());
  assert.equal(uses().length, 0);
  await finish(a, home);
  await finish(b, home);
  assert.deepEqual(statuses(home), ["passed", "passed"]);
});

/** Each row is how a worker is stopped. Ctrl-C reaches all that runs in its terminal, also what checks the machine. */
const STOPS: [how: string, stop: (pid: number) => void][] = [
  ["Ctrl-C", (pid) => process.kill(-pid, "SIGINT")],
  ["SIGTERM", (pid) => process.kill(pid, "SIGTERM")],
];

for (const [how, stop] of STOPS) {
  test(`${how} on a worker while it checks its machine ends it at once, and another one can have its name`, async (t) => {
    const { home, said } = await startDispatcher(t, NAMED);
    const mini = otherComputer(t, tokenOf(home));
    mini.put("slow", '[ -e "$HOME/be-slow" ] || exit 1; touch "$HOME/checks"; exec sleep 6');
    mini.env.SHELL = path.join(mini.home, "bin/slow");
    const worker = startWorker(mini, portOf(home), "mini");
    await until("the dispatcher knows it", () => said().includes("mini: can't run the tests: just isn't installed"));
    writeFileSync(path.join(mini.home, "be-slow"), "");
    await until("it checks again", () => hasBegun(mini.home, "checks"));
    remember();
    stop(worker.process.pid!);
    await until("it has ended", () => worker.process.exitCode !== null, 4);
    assert.equal(await worker.ended, 130);
    assert.ok(said().endsWith("mini: was stopped.\n"), said());
    startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini");
    await until("the next one takes runs", () => said().endsWith(`mini: was stopped.\n${TAKES}`), 10);
  });
}

test("Ctrl-C on a worker that waits for a dispatcher that doesn't answer ends it soon", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const net = await network(t, portOf(home));
  net.cut();
  const mini = otherComputer(t, tokenOf(home));
  mini.put("noted", 'touch "$HOME/checks"; exit 0');
  mini.env.SHELL = path.join(mini.home, "bin/noted");
  const worker = startWorker(mini, net.port, "mini");
  await until("it checks its machine", () => hasBegun(mini.home, "checks"));
  await setTimeout(1500); // It has told the dispatcher how it stands.
  process.kill(-worker.process.pid!, "SIGINT");
  await until("it has ended", () => worker.process.exitCode !== null, 5);
  assert.deepEqual([await worker.ended, worker.said()], [130, ""]);
  assert.ok(!said().includes("mini"), said());
});

/** Each row is an address for hive worker, and the host and port that it is, or null when it is none. */
const ADDRESSES: [text: string, is: [host: string, port: number] | null][] = [
  ["mac.local", ["mac.local", 4483]],
  ["10.0.0.5:80", ["10.0.0.5", 80]],
  ["[fe80::1]:5000", ["fe80::1", 5000]],
  ["[fe80::1]", ["fe80::1", 4483]],
  ["fe80::1", null],
  ["http://mac.local", null],
  ["mac.local:0", null],
  ["mac.local:70000", null],
  ["you@mac.local", null],
];

test("the address of a dispatcher is a host, with a port when it isn't the usual one", async () => {
  for (const [text, is] of ADDRESSES) {
    if (is === null) assert.throws(() => addressIn(text), /is no address of a dispatcher/, text);
    else assert.deepEqual(addressIn(text), { host: is[0], port: is[1] });
  }
});
