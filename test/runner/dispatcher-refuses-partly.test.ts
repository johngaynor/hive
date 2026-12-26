// Starts hive: dispatcher, worker, test
// The workers that get some runs and not others: one whose name is taken later,
// one that can't reach the dispatcher at first, and one that can't start a run.
// Those that get none at all are in dispatcher-refuses.test.ts.

import assert from "node:assert/strict";
import { once } from "node:events";
import { rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { hostname } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { NAMED, TAKES, WAITS, didFor, finish, hasBegun, keepBusy, letEnd, names, otherComputer, ownHome, portOf, runsOn, startDispatcher, startNamed, startWorker, statuses, test, tokenOf, until, uses } from "../dispatching.ts";
import { fakeGh, setEnv } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { NAME_TAKEN, NO_TOKEN, nameThisMac } from "./dispatcher-shared.ts";

test("a worker whose name the dispatcher's own computer gets is no longer among the machines and gets no more runs, but ends the one it has", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, portOf(home), "you@Mini.local");
  const takes = "you@Mini.local: takes runs.\n";
  await until("it takes runs", () => said().includes(takes));
  await setTimeout(1000); // It has asked for a run, and waits for one.
  nameThisMac("mini");
  const b = startNamed(t, "b");
  await until("b waits", () => b.said() === WAITS);
  assert.deepEqual(await names(), ["mini"]);
  await until("both say why", () => worker.said().includes(`The dispatcher refuses this machine: ${NAME_TAKEN}`) && said().includes(`you@Mini.local: can't run the tests: ${NAME_TAKEN}\n`));
  assert.deepEqual([hasBegun(mini.home, "b"), b.said()], [false, WAITS]);

  rmSync(path.join(home, ".hive/name"));
  await until("it takes b", () => hasBegun(mini.home, "b"));
  nameThisMac("mini");
  const c = startNamed(t, "c");
  await until("c waits", () => c.said() === WAITS);
  assert.deepEqual(await names(), ["mini", "you@Mini.local"]);
  await finish(b, mini.home);
  assert.deepEqual(await names(), ["mini"]);
  await finish(a, home);
  await until("c runs on the dispatcher's own computer", () => hasBegun(home, "c"));
  assert.equal(c.doing(), "running the tests on mini");
  fakeGh(t);
  assert.match((await pass(newWatch(c.repo)))[0]!.text, /^plan is running the tests on mini, since /);
  await finish(c, home);
  assert.deepEqual(uses().map(({ on }) => on), ["you@Mini.local", undefined, undefined]);
});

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

test("a run that a worker can't start goes back, and not to that worker again, also when it starts again under another form of its name", async (t) => {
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
  remember();
  process.kill(-worker.process.pid!, "SIGINT");
  await worker.ended;
  startWorker(mini, portOf(home), "Mini.local");
  await until("it takes runs again", () => said().includes("Mini.local: takes runs.\n"));
  await setTimeout(2000);
  assert.ok(b.said().endsWith(back), b.said());
  assert.match(didFor(home, "a-card").slice(2).join("\n"), /^a-card: Queued as one run\na-card: Started on mini\na-card: Back in the queue: The tests couldn't be run on mini: couldn't make a folder in [^\n]*$/);
  await finish(a, home);
  await finish(b, home);
  assert.deepEqual(statuses(home), ["passed", "passed"]);
});
