// Starts hive: dispatcher, worker, test
// The dispatcher is stopped and started again, with runs in its queues and on the
// workers.

import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { keep, keptOf } from "../../src/tests/kept.ts";
import { HOST, PROTOCOL, ask, dispatcherFile, dispatcherOf } from "../../src/tests/reach.ts";
import type { Line } from "../../src/tests/reach.ts";
import { git } from "../../src/git/git.ts";
import { AGAIN, HERE, LIMIT, LOST, NAMED, RESTARTED, SAYS_SHARD, WAITS, cardAt, didIn, dispatchHere, dispatcherIn, hasBegun, isGoing, letEnd, otherComputer, ownHome, ownTokenOf, portOf, rowsIn, runsOn, shardsIn, startDispatcher, startNamed, startTest, startUnfit, startWorker, startedBy, tableIn, tokenOf, uses } from "../dispatching.ts";
import type { Computer, Named, Working } from "../dispatching.ts";
import { clonedHive, until as untilIn } from "../fake-claude.ts";
import { STOPS } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";

/** Each test here starts many processes, which takes long on a busy machine. */
const until = (what: string, isSo: () => boolean, seconds = 30) => untilIn(what, isSo, seconds);

/** A test that fails when it isn't done in time, as in dispatcher.test.ts. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

const statuses = (home: string) => rowsIn(home).map(([, status]) => status);

interface Busy {
  /** Runs here. */
  a: Named;
  /** Runs on mini. */
  b: Named;
  /** Waits. */
  c: Named;
  mini: Computer;
  worker: Working;
}

/** Has a run on the dispatcher's own computer, one on another computer and one that waits. The second is of all the tests, and the others of some areas. `home` and `port` are the dispatcher's. */
async function keepAllBusy(t: TestContext, home: string, port: number): Promise<Busy> {
  const a = startNamed(t, "a", "tests", "step");
  await until("a runs here", () => hasBegun(home, "a"));
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, port, "mini");
  const b = startNamed(t, "b");
  await until("b runs on mini", () => hasBegun(mini.home, "b"));
  const c = startNamed(t, "c", "queue");
  await until("c waits", () => c.said() === WAITS);
  return { a, b, c, mini, worker };
}

/** Lets a run end on whichever computer it is. */
async function finish({ name, ended, said }: Named, code: number, ...homes: string[]): Promise<void> {
  for (const home of homes) letEnd(home, name);
  assert.equal(await ended, code, said());
}

/** Tests that note each time that they begin, with what just was given, and then print a number after another, and note that too, until a file lets them end. They fail. */
const COUNTS = `n=$(cat name)
echo "$*" >> "$HOME/$n"
i=0
until [ -e "$HOME/go-$n" ]; do i=$((i + 1)); echo "$n $i"; echo "$i" > "$HOME/at.new"; mv "$HOME/at.new" "$HOME/at-$n"; sleep 0.1; done
echo "$n is done"
exit 3`;

/** Each row is how the dispatcher ends. Ctrl-C reaches all that runs in its terminal. */
const ENDS: [how: string, end: (pid: number) => void][] = [
  ["is stopped with Ctrl-C", (pid) => process.kill(-pid, "SIGINT")],
  ["is killed", (pid) => process.kill(pid, "SIGKILL")],
];

for (const [how, end] of ENDS) {
  test(`when the dispatcher ${how} and is started again, each hive test waits and gets all of its output once, of the areas it was given, and the run of another computer goes on there`, async (t) => {
    const { home, process: dispatcher } = await startDispatcher(t, COUNTS);
    const port = portOf(home);
    const { a, b, c, mini } = await keepAllBusy(t, home, port);
    const runs = [a, b, c];
    const at = () => Number(readFileSync(path.join(mini.home, "at-b"), "utf8"));
    await until("b's output shows", () => b.said().includes("b 3\n"));

    remember();
    const ended = once(dispatcher, "exit");
    end(dispatcher.pid!);
    for (const { name, said } of runs) await until(`${name} waits for the dispatcher`, () => said().endsWith(LOST));
    for (const { doing } of runs) assert.equal(doing(), "waiting for the dispatcher");
    await ended;
    const stopped = at();
    await until("b's tests go on", () => at() > stopped + 5);
    const missed = at();
    assert.ok(!b.said().includes(`b ${missed}\n`));

    await dispatcherIn(home, port);
    for (const { name, said } of runs) await until(`${name} goes on`, () => said().includes(AGAIN));
    await until("b has what it missed", () => b.said().includes(`b ${missed + 5}\n`));
    assert.equal(b.doing(), "running the tests on mini");
    await until("a starts from the beginning", () => a.said().includes(`${RESTARTED}${HERE}`));
    await finish(b, 3, home, mini.home);
    await finish(a, 3, home, mini.home);
    await finish(c, 3, home, mini.home);

    const lines = (text: string) => text.replace(WAITS, "").replace(LOST, "").replace(AGAIN, "").split("\n");
    const count = at();
    assert.deepEqual(lines(b.said()), [...lines(runsOn("mini")).slice(0, -1), ...Array.from({ length: count }, (_, i) => `b ${i + 1}`), "b is done", ""]);
    const [before, after] = a.said().split(RESTARTED) as [string, string];
    for (const part of [before, after]) {
      const numbers = [...part.matchAll(/^a (\d+)$/gm)].map(([, number]) => Number(number));
      assert.deepEqual(numbers, numbers.map((_, i) => i + 1), part);
    }
    assert.ok(after.endsWith("a is done\n"));
    assert.ok(c.said().startsWith(`${WAITS}${LOST}${AGAIN}`), c.said());
    for (const { said } of runs) assert.equal(said().split(LOST).length, 2, "it says so once");

    const given = (name: string) => [home, mini.home].map((one) => path.join(one, name)).flatMap((file) => (existsSync(file) ? readFileSync(file, "utf8").trimEnd().split("\n") : []));
    assert.deepEqual(given("a"), ["test tests step", "test tests step"], "it has its areas again");
    assert.deepEqual(given("b"), ["test"], "its tests began once");
    assert.deepEqual(given("c"), ["test queue"]);
    assert.ok(!existsSync(path.join(home, "b")));
    assert.deepEqual([statuses(home), uses().length], [["failed", "failed", "failed"], 3]);
    await until("nothing of the runs is kept", () => readdirSync(path.join(home, ".hive/dispatcher/runs")).length === 0);
  });
}

test("when the dispatcher is started again, a shard that ran starts again as the same shard, and one that waited keeps its own", async (t) => {
  const { home, process: dispatcher, said } = await startDispatcher(t, `${SAYS_SHARD}\n${NAMED}`);
  const port = portOf(home);
  await startUnfit(t, home, port, said);
  const { folder } = cardAt(t, "a", 2);
  const run = startTest(t, folder);
  await until("a shard runs, and the other waits", () => hasBegun(home, "a") && statuses(home).length === 2 && statuses(home).includes("waiting"));
  const [ran] = shardsIn(home);
  remember();
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  await ended;
  rmSync(path.join(home, "a"));
  await dispatcherIn(home, port);
  await until("the shard that ran starts again", () => hasBegun(home, "a"));
  letEnd(home, "a");
  assert.equal(await run.ended, 0, run.said());
  // The shard that ran starts again as itself, and the one that waited keeps its own, in whichever order the restarted dispatcher gives them its worker.
  assert.deepEqual(shardsIn(home).sort(), [ran, ran, ran === "1/2" ? "2/2" : "1/2"].sort());
  assert.deepEqual(statuses(home), ["passed", "passed"]);
});

const CHANGED = "\nhive itself has changed, so the dispatcher starts again.\n";

/** How many times a dispatcher has begun to take runs, by what it said. */
const starts = (said: string) => said.split("Running what hive test hands in").length - 1;

/** Starts the dispatcher of a clone of hive. `merge` puts a file on origin's main and pulls that into the clone. */
async function dispatcherOfClone(t: TestContext, just: string) {
  const home = ownHome(t, just);
  const { checkout, commitToOrigin } = clonedHive(t);
  const merge = (file: string, text?: string) => {
    commitToOrigin(file, text);
    git(checkout, "pull", "--quiet", "--ff-only");
  };
  return { ...(await dispatcherIn(home, undefined, checkout)), checkout, merge };
}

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

/** Each row is when a dispatcher that starts itself again is stopped, by what it has said and whether its lock is there. */
const STOPPED_WHEN: [when: string, isSo: (said: string, isLocked: boolean) => boolean][] = [
  ["while the tests of its own worker still stop", (said) => said.includes(CHANGED)],
  ["once it has let go of its lock", (said, isLocked) => said.includes(CHANGED) && !isLocked],
  ["once the new code runs", (said) => starts(said) === 2],
];

for (const [when, isSo] of STOPPED_WHEN) {
  for (const [how, stop] of STOPS) {
    test(`a dispatcher that starts itself again is stopped by ${how} ${when}, and leaves nothing behind`, async (t) => {
      const { home, process: dispatcher, said, worker, merge } = await dispatcherOfClone(t, `trap 'sleep 2; exit 1' TERM\n${NAMED}`);
      const a = startNamed(t, "a");
      await until("a runs", () => hasBegun(home, "a"));
      const left = [worker(), startedBy(home, "a")];
      remember();
      const ended = once(dispatcher, "close");
      merge("src/new.ts", "");
      await until(when, () => isSo(said(), existsSync(path.join(home, ".hive/dispatcher/lock"))));
      if (starts(said()) === 2) left.push(worker());
      remember();
      stop(dispatcher.pid!);
      const [code, signal] = await ended;
      assert.ok(code === 130 || signal === "SIGINT", `${code} ${signal} ${said()}`); // The signal ends it when the new code doesn't listen yet.
      if (when.startsWith("while")) assert.deepEqual([code, starts(said())], [130, 1], "it doesn't start again");
      await until("nothing is left", () => !left.some(isGoing) && readdirSync(path.join(home, "hive-tests")).length === 0);
      assert.equal(dispatcherOf(), null);
      a.process.kill("SIGTERM");
      await a.ended;
    });
  }
}

test("a dispatcher that can't start again, since the new hive is broken, ends with the reason and leaves no lock", async (t) => {
  const { home, process: dispatcher, said, merge } = await dispatcherOfClone(t, NAMED);
  const ended = once(dispatcher, "close");
  merge("src/cli.ts", "const = 1;\n");
  assert.notEqual((await ended)[0], 0);
  assert.ok(said().includes(CHANGED));
  assert.match(said(), /SyntaxError/);
  assert.equal(existsSync(path.join(home, ".hive/dispatcher/lock")), false);
});

test("a line of the log that the dispatcher was killed partway through is dropped, and only the output of the last worker counts, with the tests that have ended by it", async (t) => {
  ownHome(t, "exit 0");
  const before = keep(1, Buffer.from("files"));
  const out = (text: string): Line => ({ out: Buffer.from(text).toString("base64") });
  const none = { ended: 0, failed: 0, total: null };
  // The marks of a count, which come split too, also where a worker is lost or the dispatcher is killed.
  const first: Line[] = [{ running: true }, out("a\x1e4 2 9\x1eb\x1e5 ")];
  const again: Line = { running: true, on: "mini" };
  const then: Line[] = [out("2 9\x1e"), out("\x1e1 0 0\x1ec\x1e2 "), { err: "Yw==" }, out("1 5\x1e"), out("d\x1e3 1")];
  const lines: Line[] = [...first, { back: "why" }, again, ...then];
  assert.deepEqual(before.tests(), none);
  for (const line of first) before.add(line);
  assert.deepEqual(before.tests(), { ended: 6, failed: 2, total: 9 });
  before.add({ back: "why" });
  before.add(again);
  assert.deepEqual(before.tests(), none);
  const counts = then.map((line) => {
    before.add(line);
    return before.tests();
  });
  const [one, three] = [{ ended: 1, failed: 0, total: null }, { ended: 3, failed: 1, total: 5 }];
  assert.deepEqual(counts, [none, one, one, three, three]);
  appendFileSync(path.join(dispatcherFile("runs"), "1", "log"), '{"out":"cut o');
  const kept = keptOf(1)!;
  assert.deepEqual([kept.size(), kept.printed(), kept.ended(), kept.tests()], [before.size(), 5, null, three]);
  lines.push(out(" 5\x1e"));
  kept.add(lines.at(-1)!);
  assert.deepEqual(kept.tests(), { ended: 4, failed: 1, total: 5 });
  kept.add({ code: 0 });
  assert.equal(kept.read(0).toString(), [...lines, { code: 0 }].map((line) => `${JSON.stringify(line)}\n`).join(""));
  assert.deepEqual([keptOf(1)!.ended(), kept.files().toString()], [{ code: 0 }, "files"]);
});

/** Begins a request to the dispatcher on `port`, as hive test or a worker does, with the token that the route is for unless one is given. `answer` is null until it has one. */
function asks(home: string, port: number, method: "GET" | "POST", route: string, query: Record<string, string>, body?: string, token = (route.startsWith("/runs") ? ownTokenOf : tokenOf)(home)): { answer: () => IncomingMessage | null } {
  const request = ask({ host: HOST, port, token }, method, route, query);
  let answer: IncomingMessage | null = null;
  request.on("response", (response: IncomingMessage) => (answer = response.on("error", () => {}).resume()));
  request.end(body);
  return { answer: () => answer };
}

test("runs that waited go out in the order and the rotation that they had, also when their hive tests come back in another", async (t) => {
  const home = ownHome(t, NAMED);
  const first = await dispatchHere(t, {});
  const a = startNamed(t, "a");
  await until("a keeps the worker here busy", () => hasBegun(home, "a"));
  const asksForWork = (port: number, worker: string) => asks(home, port, "GET", "/work", { worker, id: worker, version: String(PROTOCOL), ready: "yes" });
  const handed: [queue: string, name: string][] = [["one", "one 1"], ["one", "one 2"], ["one", "one 3"], ["two", "two 1"], ["three", "three 1"]];
  const ids = new Map<string, string>();
  for (const [queue, name] of handed) {
    const { answer } = asks(home, first.port, "POST", "/runs", { queue, checkout: name }, "files");
    await until("it has the run", () => answer() !== null);
    ids.set(name, String(answer()!.headers["x-run"]));
  }
  const given = (answer: () => IncomingMessage | null) => decodeURIComponent(String(answer()?.headers["x-checkout"]));
  const before = asksForWork(first.port, "m0");
  await until("queue one has had its turn", () => given(before.answer) === "one 1");

  await first.stop();
  writeFileSync(process.env.SHELL!, "#!/bin/sh\nexit 1\n"); // So that the worker here takes none of them.
  const token = tokenOf(home);
  rmSync(path.join(home, ".hive/dispatcher/own-token")); // As if the first was of an older hive, which has only the workers' token.
  const { port } = await dispatchHere(t, {});
  assert.equal(tokenOf(home), token, "no worker needs another");
  assert.notEqual(ownTokenOf(home), token);
  const work = [asksForWork(port, "m1")];
  for (const name of ["three 1", "one 3", "one 2", "two 1", "one 1"]) {
    assert.equal(work[0]!.answer(), null, "nothing goes out before they are all back");
    const { answer } = asks(home, port, "GET", `/runs/${ids.get(name)}`, { from: "0" }, undefined, name === "one 2" ? token : ownTokenOf(home)); // One is of an older hive test.
    await until(`${name} is back`, () => answer()?.statusCode === 200);
  }
  await until("a is back too", () => a.said().includes(AGAIN));
  const got: string[] = [];
  for (let i = 1; i <= 4; i++) {
    await until("a run goes out", () => work.at(-1)!.answer() !== null);
    got.push(given(work.at(-1)!.answer));
    work.push(asksForWork(port, `m${i + 1}`));
  }
  assert.deepEqual(got, [a.checkout, "two 1", "three 1", "one 2"], "a has its turn back, as its worker stopped");
  assert.equal(rowsIn(home)[1]![1], "running", "the one that was out stays out");
});

/** Each row is why the run of another computer goes back after a restart, what happens while the dispatcher is off, and what hive test says. */
const GOES_BACK: [why: string, meanwhile: (home: string, worker: Working) => void, says: string][] = [
  ["its worker is gone for a whole lease", (_, { process: { pid } }) => process.kill(pid!, "SIGKILL"), "The worker on mini hasn't been heard from for 6 seconds, so the run goes back in the queue.\n"],
  ["the workers talk to a new dispatcher in another way", (home) => usedBy(home, PROTOCOL - 1), "The dispatcher was started again with another version of hive, so the run starts from the beginning.\n"],
];

/** Has the runs of that home folder be those of a dispatcher with another PROTOCOL. */
function usedBy(home: string, protocol: number): void {
  const table = tableIn(home, false);
  table.exec(`PRAGMA user_version = ${protocol}`);
  table.close();
}

for (const [why, meanwhile, says] of GOES_BACK) {
  test(`after a restart, a run goes back in its queue when ${why}`, async (t) => {
    const home = ownHome(t, NAMED);
    const first = await dispatchHere(t, { lease: 6000 });
    const { a, b, c, mini, worker } = await keepAllBusy(t, home, first.port);
    remember();
    await first.stop();
    meanwhile(home, worker);
    await dispatchHere(t, { lease: 6000 }, first.port);
    const began = Date.now();
    await until("b goes back", () => b.said().includes(`${LOST}${AGAIN}${says}`));
    if (why.includes("lease")) assert.ok(Date.now() - began > 4000, "not before the lease is over");
    const did = didIn(home);
    const start = did.lastIndexOf("this Mac: The dispatcher started");
    assert.deepEqual(did.slice(start - 1, start + 2), ["this Mac: The dispatcher stopped", "this Mac: The dispatcher started", `a-card: Back in the queue: ${RESTARTED.trim()}`]);
    assert.ok(did.slice(start + 2).includes(`a-card: Back in the queue: ${says.split(", so the run goes back")[0]!.trim()}`), did.join("\n"));
    for (const run of [a, b, c]) letEnd(mini.home, run.name);
    for (const run of [a, b, c]) await finish(run, 0, home);
    assert.deepEqual(statuses(home), ["passed", "passed", "passed"]);
    assert.ok(b.said().endsWith("b is done\n"));
  });
}

const HOUR = 60 * 60_000;

/** Each row is what the tests of another computer do while the dispatcher is off for 2 hours, and how their run ends. */
const LONG_OFF: [what: string, ends: boolean, code: number, status: string][] = [
  ["passes when its tests did meanwhile", true, 0, "passed"],
  ["is timed out when its tests still go on", false, 1, "timed out"],
];

for (const [what, ends, code, status] of LONG_OFF) {
  test(`a run of another computer ${what}, though the dispatcher was off for longer than a run can take`, async (t) => {
    const home = ownHome(t, NAMED);
    const began = Date.now();
    t.mock.timers.enable({ apis: ["Date"], now: began }); // The dispatcher is in this process, and all else goes by the real time.
    const first = await dispatchHere(t, {});
    const { b, mini } = await keepAllBusy(t, home, first.port);
    const started = startedBy(mini.home, "b");
    remember();
    await first.stop();
    if (ends) letEnd(mini.home, "b");
    if (ends) await until("its tests have ended", () => readdirSync(path.join(mini.home, "hive-tests")).length === 0);
    await setTimeout(2000); // The worker knows.
    assert.equal(isGoing(started), !ends);
    t.mock.timers.setTime(began + 2 * HOUR);
    await dispatchHere(t, {}, first.port);
    assert.equal(await b.ended, code, b.said());
    assert.equal(b.said().endsWith("b is done\n"), ends, b.said());
    assert.equal(statuses(home)[1], status);
    await until("its tests have ended", () => !isGoing(started));
  });
}

/** Each row is where a run is whose hive test is killed while the dispatcher is off. */
for (const where of ["in its queue", "on another computer"]) {
  test(`a run ${where} whose hive test was killed while the dispatcher was off is cancelled soon after the start, and the others go on`, async (t) => {
    const home = ownHome(t, NAMED);
    const first = await dispatchHere(t, {});
    const { a, b, c, mini } = await keepAllBusy(t, home, first.port);
    remember();
    await first.stop();
    const own = where === "in its queue" ? c : b;
    own.process.kill("SIGKILL");
    await own.ended;
    if (own === c) { // So that the worker there is free.
      letEnd(mini.home, "b");
      await until("b's tests have ended", () => !isGoing(startedBy(mini.home, "b")));
    }
    await dispatchHere(t, { alone: 8000 }, first.port); // Longer than nothing is given out.
    const row = own === c ? 2 : 1;
    await until("it is cancelled", () => statuses(home)[row] === "cancelled");
    if (own === c) assert.ok(![home, mini.home].some((one) => hasBegun(one, "c")), "it never starts, though a worker is free");
    else await until("its tests have ended", () => !isGoing(startedBy(mini.home, "b")));
    for (const run of [a, b, c]) if (run !== own) await finish(run, 0, home, mini.home);
    assert.deepEqual(statuses(home), [a, b, c].map((run) => (run === own ? "cancelled" : "passed")));
    await until("nothing of it is kept", () => readdirSync(path.join(home, ".hive/dispatcher/runs")).length === 0);
  });
}
