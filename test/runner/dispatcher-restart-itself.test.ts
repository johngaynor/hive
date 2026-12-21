// Starts hive: dispatcher, worker, test
// The dispatcher starts itself again when hive's code changes, with runs in its
// queues and on the workers, or can't since the new hive is broken.

import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { dispatcherOf } from "../../src/runner/reach.ts";
import { AGAIN, HERE, LOST, NAMED, RESTARTED, hasBegun, isGoing, portOf, startedBy, statuses } from "../dispatching.ts";
import { remember } from "../leftovers.ts";
import { CHANGED, dispatcherOfClone, finish, keepAllBusy, starts, test, until } from "./dispatcher-restart-shared.ts";

test("a dispatcher starts itself again when its checkout comes to other code, and only then, and no run is lost", async (t) => {
  const { home, process: dispatcher, said, checkout, merge } = await dispatcherOfClone(t, NAMED);
  const port = portOf(home);
  const { a, b, c, mini } = await keepAllBusy(t, home, port);
  const runs = [a, b, c];
  const [first, atMini] = [startedBy(home, "a"), startedBy(mini.home, "b")];
  remember();

  merge("README.md");
  writeFileSync(path.join(checkout, "src/error.ts"), `${readFileSync(path.join(checkout, "src/error.ts"), "utf8")}// Mine\n`);
  await setTimeout(5000); // It has looked twice.
  assert.ok(!said().includes(CHANGED), said());
  assert.ok(isGoing(first));

  merge("src/new.ts", "");
  await until("the dispatcher runs again", () => starts(said()) === 2);
  for (const { name, said } of runs) await until(`${name} goes on`, () => said().includes(AGAIN));
  assert.equal(said().split(CHANGED).length, 2, said());
  assert.equal(dispatcherOf()?.pid, dispatcher.pid);
  assert.equal(portOf(home), port);
  await until("a starts from the beginning", () => a.said().endsWith(`${RESTARTED}${HERE}`) && startedBy(home, "a") !== first);
  assert.ok(!isGoing(first));
  assert.equal(startedBy(mini.home, "b"), atMini, "b's tests began once");
  assert.ok(isGoing(atMini));
  assert.ok(!hasBegun(home, "c") && !hasBegun(mini.home, "c"));
  remember();
  for (const run of runs) await finish(run, 0, home, mini.home);
  for (const { name, said } of runs) {
    for (const line of [LOST, AGAIN]) assert.equal(said().split(line).length, 2, "it says so once");
    assert.ok(said().endsWith(`${name} is done\n`), said());
  }
  assert.deepEqual(statuses(home), ["passed", "passed", "passed"]);
  assert.equal(starts(said()), 2, "it starts again once");
});

test("a dispatcher that can't start again, since the new hive is broken, ends with the reason and leaves no lock", async (t) => {
  const { home, process: dispatcher, said, merge } = await dispatcherOfClone(t, NAMED);
  const ended = once(dispatcher, "close");
  merge("src/cli.ts", "const = 1;\n");
  assert.notEqual((await ended)[0], 0);
  assert.ok(said().includes(CHANGED));
  assert.match(said(), /SyntaxError/);
  assert.equal(existsSync(path.join(home, ".hive/dispatcher/lock")), false);
});
