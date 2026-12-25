// Starts hive: dispatcher, worker, test
// Stopping a worker or its run, and how a worker keeps its Mac awake until it
// ends. The other tests of the workers are in the other worker-*.test.ts files.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { NAMED, TAKES, didIn, finish, hasBegun, isGoing, keepBusy, markedIn, network, otherComputer, portOf, runsOn, startDispatcher, startNamed, startWorker, startedBy, statuses, test, tokenOf, until, uses } from "../dispatching.ts";
import { remember } from "../leftovers.ts";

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

test("Ctrl-C on a worker ends its tests, and its run goes back at once, with its areas", async (t) => {
  const { home, said } = await startDispatcher(t, `echo "$*" > "$HOME/$(cat name)-was-given"; ${NAMED}`);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  const b = startNamed(t, "b", "tests", "step");
  await until("b runs there", () => hasBegun(mini.home, "b"));
  remember();
  process.kill(-worker.process.pid!, "SIGINT"); // As a terminal does, to all that runs in it.
  await until("b goes back", () => b.said().endsWith(`${runsOn("mini")}The worker on mini was stopped, so the run goes back in the queue.\n`), 5);
  assert.equal(await worker.ended, 130);
  assert.ok(!isGoing(startedBy(mini.home, "b")));
  assert.ok(said().endsWith("mini: was stopped.\n"), said());
  assert.deepEqual(didIn(home).slice(-2), ["mini: Its worker was stopped", "a-card: Back in the queue: The worker on mini was stopped"]);
  assert.deepEqual(markedIn(home).slice(-2), ["a-card: Started on mini", "a-card: Back in the queue: The worker on mini was stopped"], "that its worker was stopped isn't on a run");
  assert.equal(uses().length, 0);
  await finish(a, home);
  await finish(b, home);
  assert.deepEqual(statuses(home), ["passed", "passed"]);
  assert.deepEqual([mini.home, home].map((one) => readFileSync(path.join(one, "b-was-given"), "utf8")), ["test tests step\n", "test tests step\n"]);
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

/** Each row is how a worker ends, also with no chance to do anything first. */
const ENDS: [how: string, end: (pid: number) => void][] = [
  ["Ctrl-C", (pid) => process.kill(-pid, "SIGINT")],
  ["SIGKILL", (pid) => process.kill(pid, "SIGKILL")],
];

for (const [how, end] of ENDS) {
  test(`a worker keeps its Mac awake while it has no run and while it can't reach the dispatcher, until ${how} ends it`, async (t) => {
    const { process: dispatcher, home, said } = await startDispatcher(t, NAMED);
    const mini = otherComputer(t, tokenOf(home));
    mini.put("caffeinate", 'echo "$$ $*" >> "$HOME/caffeinated"; while kill -0 "$3" 2> /dev/null; do sleep 0.1; done');
    mini.env.HIVE_WORKER_AWAKE = String(process.pid); // As when another worker, whose own this is, has started it.
    const worker = startWorker(mini, portOf(home), "mini");
    await until("it takes runs", () => said().includes(TAKES));
    const started = () => (hasBegun(mini.home, "caffeinated") ? readFileSync(path.join(mini.home, "caffeinated"), "utf8") : "");
    await until("its Mac is kept awake", () => started().endsWith("\n"));
    const [awake] = started().split(" ");
    const onlyOne = `${awake} -i -w ${worker.process.pid}\n`;
    assert.equal(started(), onlyOne);

    remember();
    process.kill(-dispatcher.pid!, "SIGINT");
    await until("it can't reach the dispatcher", () => worker.said().includes("The dispatcher can't be reached: "));
    assert.equal(started(), onlyOne);
    assert.ok(isGoing(awake!));

    remember();
    end(worker.process.pid!);
    await worker.ended;
    await until("nothing keeps its Mac awake", () => !isGoing(awake!), 5);
  });
}

test("a worker on a computer with no caffeinate takes runs, and says nothing of it", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const mini = otherComputer(t, tokenOf(home));
  for (const name of ["just", "git"]) mini.put(name, "exit 0");
  mini.env.PATH = `${path.join(mini.home, "bin")}${path.delimiter}/bin`; // A Mac has its caffeinate in /usr/bin.
  const worker = startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  await setTimeout(1000); // It has asked for a run, and waits for one.
  assert.equal(worker.process.exitCode, null);
  assert.match(worker.said(), /^Taking runs of the tests, as mini\. .*\n$/);
});
