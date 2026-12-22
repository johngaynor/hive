// Starts hive: rent, dispatcher, worker, test
// hive rent down gives a rented machine back: it waits until the machine has no
// run, terminates its instance at AWS, and leaves its name free for another one.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { HiveError } from "../../src/error.ts";
import { giveBack } from "../../src/runner/instances.ts";
import { CLI, NAMED, hasBegun, letEnd, otherComputer, ownHome, portOf, startDispatcher, startNamed, startWorker, test, tokenOf, until } from "../dispatching.ts";
import { fakeAws } from "../fake-aws.ts";
import type { AwsAnswer, AwsCall } from "../fake-aws.ts";
import { commands, setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

interface Down {
  process: ChildProcess;
  said: () => string;
  ended: Promise<{ status: number | null; stdout: string; stderr: string }>;
}

/** Starts hive rent down. It doesn't block this process, in which fakeDispatcher answers. */
function startDown(t: TestContext, what: string): Down {
  const running = spawn(process.execPath, [CLI, "rent", "down", what], { stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => running.kill("SIGKILL"));
  let [stdout, stderr] = ["", ""];
  running.stdout.on("data", (chunk: Buffer) => (stdout += chunk));
  running.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
  return { process: running, said: () => stdout, ended: once(running, "close").then(([status]) => ({ status: status as number | null, stdout, stderr })) };
}

const instance = (id: string, name: string | null, state = "running", isTagged = true) => ({
  InstanceId: id,
  InstanceType: "c8g.2xlarge",
  LaunchTime: "2026-12-21T14:02:00+00:00",
  State: { Name: state },
  Tags: [...(isTagged ? [{ Key: "hive-rent", Value: "yes" }] : []), ...(name === null ? [] : [{ Key: "Name", Value: name }])],
});

/** Beside the instances that are rented, one of the same name with no tag, one that is stopped, and one with no tag whose name no other has. */
const SOME = {
  Reservations: [
    { Instances: [instance("i-untagged", "rent-1", "running", false), instance("i-stopped", "rent-1", "stopped"), instance("i-other", "other", "running", false)] },
    { Instances: [instance("i-01", "rent-1"), instance("i-02", "rent-2", "pending"), instance("i-03", null)] },
    { Instances: [instance("i-04", "twice"), instance("i-05", "twice")] },
  ],
};
const TWO = { Reservations: [{ Instances: [instance("i-01", "rent-1"), instance("i-02", "rent-2")] }] };

/** The IDs of each call that terminates instances. */
const terminated = (calls: AwsCall[]) => calls.flatMap(({ args }) => /^ec2 terminate-instances --instance-ids (.+) --output json$/.exec(args)?.[1] ?? []);

/** The names of the machines that are switched off, in the home folder of the test. */
function offNow(): string[] {
  const file = path.join(process.env.HOME!, ".hive/dispatcher/off");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

function writeOff(...names: string[]): void {
  mkdirSync(path.join(process.env.HOME!, ".hive/dispatcher"), { recursive: true });
  writeFileSync(path.join(process.env.HOME!, ".hive/dispatcher/off"), names.map((name) => `${name}\n`).join(""));
}

/** How a worker stands, as the dispatcher says it. */
const worker = (name: string, state: string, isConnected = true, isOff = offNow().includes(name)) => ({ name, state, why: null, isOff, tier: 4, isConnected, since: 5, checkout: null });

/** Has a dispatcher that answers with those workers each time it is asked, or with an error for null. */
const answering = (t: TestContext, workers: () => object[] | null) =>
  fakeDispatcher(t, (to) => {
    const now = workers();
    to.writeHead(now === null ? 500 : 200).end(JSON.stringify({ workers: now ?? [], waiting: [] }));
  });

test("hive rent down waits until the machine's run has ended, terminates its instance alone, and a new machine by that name gets runs", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const calls = fakeAws(t, { prints: SOME });
  const machine = otherComputer(t, tokenOf(home));
  const first = startWorker(machine, portOf(home), "ubuntu@rent-1");
  const takes = () => said().split("ubuntu@rent-1: takes runs.\n").length - 1;
  await until("rent-1 takes runs", () => takes() === 1);
  await until("this Mac takes runs", () => said().includes("this Mac: takes runs.\n"));
  writeOff("this Mac"); // So that each run goes to rent-1.
  const runs = [startNamed(t, "a")];
  await until("a runs somewhere", () => hasBegun(machine.home, "a") || hasBegun(home, "a"));
  if (hasBegun(home, "a")) { // It was given out before the dispatcher read that file.
    runs.push(startNamed(t, "b"));
    await until("b runs on rent-1", () => hasBegun(machine.home, "b"));
  }
  const its = runs.at(-1)!;

  const down = startDown(t, "rent-1");
  await until("it waits", () => down.said() === "Waiting for the run on rent-1 to end.\n");
  assert.deepEqual(offNow(), ["this Mac", "ubuntu@rent-1"]);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.deepEqual(terminated(calls()), [], "nothing is terminated while the run goes on");

  letEnd(machine.home, its.name);
  assert.equal(await its.ended, 0, its.said());
  assert.ok(!its.said().includes("back in the queue"), its.said());
  await until("the instance is terminated", () => terminated(calls()).length > 0);
  assert.deepEqual(offNow(), ["this Mac", "ubuntu@rent-1"], "it stays off until its worker has gone");
  process.kill(-first.process.pid!, "SIGINT"); // As the machine does when it shuts down.
  assert.deepEqual(await down.ended, { status: 0, stdout: "Waiting for the run on rent-1 to end.\nGave rent-1 back.\n", stderr: "" });
  assert.deepEqual(terminated(calls()), ["i-01"]);
  assert.deepEqual(offNow(), ["this Mac"]);

  startWorker(machine, portOf(home), "ubuntu@rent-1");
  await until("the new rent-1 takes runs", () => takes() === 2);
  const c = startNamed(t, "c");
  await until("c runs on rent-1", () => hasBegun(machine.home, "c"));
  letEnd(machine.home, "c");
  assert.equal(await c.ended, 0, c.said());
  if (runs.length > 1) {
    letEnd(home, "a");
    assert.equal(await runs[0]!.ended, 0, runs[0]!.said());
  }
});

/** Each row is how the worker of rent-1 stands, or null when no dispatcher runs. */
const AT_ONCE: [what: string, workers: (() => object[]) | null][] = [
  ["with no dispatcher", null],
  ["with a worker that the dispatcher doesn't list", () => []],
  ["with a worker that has gone", () => [worker("ubuntu@rent-1", "off", false)]],
];

for (const [what, workers] of AT_ONCE) {
  test(`hive rent down terminates a machine at once ${what}, and takes out that it was switched off, but not for another`, async (t) => {
    if (workers === null) ownHome(t, "exit 0");
    else await answering(t, workers);
    writeOff("ubuntu@rent-1", "ubuntu@rent-10", "this Mac");
    const calls = fakeAws(t, { prints: SOME });
    assert.deepEqual(await startDown(t, "rent-1").ended, { status: 0, stdout: "Gave rent-1 back.\n", stderr: "" });
    assert.deepEqual(terminated(calls()), ["i-01"]);
    assert.deepEqual(offNow(), ["ubuntu@rent-10", "this Mac"]);
  });
}

/** Each row is what is given back of which instances, with no dispatcher, and then the exit code, what is printed in any order, what is said on stderr, and the IDs that are terminated. */
const NAMES: [what: string, instances: object, status: number, stdout: string[], stderr: string, ids: string[]][] = [
  ["nowhere", SOME, 1, [], "No rented machine is called nowhere.\n", []],
  ["other", SOME, 1, [], "No rented machine is called other.\n", []],
  ["i-03", SOME, 0, ["Gave i-03 back."], "", ["i-03"]],
  ["twice", SOME, 0, ["Gave twice back."], "", ["i-04 i-05"]],
  ["--all", { Reservations: [] }, 0, ["No machine is rented."], "", []],
  ["--all", TWO, 0, ["Gave rent-1 back.", "Gave rent-2 back."], "", ["i-01", "i-02"]],
];

for (const [what, instances, status, stdout, stderr, ids] of NAMES) {
  test(`hive rent down ${what} terminates ${ids.join(" and ") || "nothing"}${status === 0 ? "" : ", with exit 1"}`, async (t) => {
    ownHome(t, "exit 0");
    const calls = fakeAws(t, { prints: instances });
    const ended = await startDown(t, what).ended;
    assert.deepEqual({ ...ended, stdout: ended.stdout.split("\n").filter(Boolean).sort() }, { status, stdout, stderr });
    assert.deepEqual(terminated(calls()).sort(), ids);
  });
}

const NO_AWS = "hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.\n";
const cantReach = (why: string) => `hive can't reach AWS with this computer's sign-in: ${why}. Sign in, such as with aws sso login or aws configure, and run this again.\n`;

/** Each row is what aws answers when it is asked for the instances, or null when there is none, and what the command says. */
const REFUSALS: [what: string, answer: AwsAnswer | null, stderr: string][] = [
  ["no aws", null, NO_AWS],
  ["no sign-in", { says: "\nUnable to locate credentials.\n" }, cantReach("Unable to locate credentials")],
];

for (const [what, answer, stderr] of REFUSALS) {
  for (const which of ["rent-1", "--all"]) {
    test(`with ${what}, hive rent down ${which} says so with exit 1, and switches no machine off`, async (t) => {
      await answering(t, () => [worker("ubuntu@rent-1", "idle")]);
      let calls = (): AwsCall[] => [];
      if (answer === null) setEnv(t, "PATH", commands(t, {}));
      else calls = fakeAws(t, answer);
      assert.deepEqual(await startDown(t, which).ended, { status: 1, stdout: "", stderr });
      assert.deepEqual(terminated(calls()), []);
      assert.ok(!existsSync(path.join(process.env.HOME!, ".hive/dispatcher/off")));
    });
  }
}

/** Each row is how the machine was before, those that are switched off and those that are held then, and what is said of it. */
const NOT_GIVEN: [was: string, off: string[], held: string[], how: string][] = [
  ["on", [], [], "It gets test runs again."],
  ["switched off", ["ubuntu@rent-1"], [], "It is still switched off for test runs."],
  ["held", [], ["ubuntu@rent-1"], "It is held, as it was."],
];

for (const [was, before, held, how] of NOT_GIVEN) {
  test(`when AWS refuses to terminate a machine that was ${was}, it is so again, and hive rent down says why with exit 1`, async (t) => {
    await answering(t, () => [worker("ubuntu@rent-1", offNow().length > 0 ? "off" : "idle")]);
    writeOff(...before);
    const file = path.join(process.env.HOME!, ".hive/dispatcher/held");
    const text = held.map((name) => `${name}\n`).join("");
    writeFileSync(file, text);
    fakeAws(t, { prints: SOME }, { says: "\nYou are not authorized.\n" });
    assert.deepEqual(await startDown(t, "rent-1").ended, { status: 1, stdout: "", stderr: `${cantReach("You are not authorized")}rent-1 wasn't given back. ${how}\n` });
    assert.deepEqual([offNow(), readFileSync(file, "utf8")], [before, text]);
  });
}

test("Ctrl-C while the machine's run goes on keeps the machine, which is switched on again, with exit 1", async (t) => {
  await answering(t, () => [worker("ubuntu@rent-1", "busy")]);
  const calls = fakeAws(t, { prints: SOME });
  const down = startDown(t, "rent-1");
  await until("it waits", () => down.said() !== "");
  assert.deepEqual(offNow(), ["ubuntu@rent-1"]);
  down.process.kill("SIGINT");
  assert.deepEqual(await down.ended, { status: 1, stdout: "Waiting for the run on rent-1 to end.\n", stderr: "hive was stopped.\nrent-1 wasn't given back. It gets test runs again.\n" });
  assert.deepEqual([terminated(calls()), offNow()], [[], []]);
});

test("Ctrl-C once the instance is terminated ends the wait for its worker, and the machine is switched on", async (t) => {
  await answering(t, () => [worker("ubuntu@rent-1", offNow().length > 0 ? "off" : "idle")]);
  const calls = fakeAws(t, { prints: SOME });
  const down = startDown(t, "rent-1");
  await until("the instance is terminated", () => terminated(calls()).length > 0);
  down.process.kill("SIGINT");
  assert.deepEqual(await down.ended, { status: 0, stdout: "Gave rent-1 back.\n", stderr: "" });
  assert.deepEqual(offNow(), []);
});

test("when one machine of --all can't be given back, the other is all the same, with exit 1", async (t) => {
  let isOver = false;
  await answering(t, () => [...(isOver ? [] : [worker("ubuntu@rent-1", offNow().includes("ubuntu@rent-1") ? "off" : "idle")]), worker("ubuntu@rent-2", "busy")]);
  const calls = fakeAws(t, { prints: TWO });
  const down = startDown(t, "--all");
  await until("rent-1 is terminated", () => terminated(calls()).length > 0);
  assert.deepEqual(offNow().sort(), ["ubuntu@rent-1", "ubuntu@rent-2"], "both are off from the start");
  isOver = true;
  await until("rent-1 is given back", () => down.said().includes("Gave rent-1 back.\n"));
  down.process.kill("SIGINT");
  const { status, stderr } = await down.ended;
  assert.deepEqual([status, stderr], [1, "hive was stopped.\nrent-2 wasn't given back. It gets test runs again.\n"]);
  assert.deepEqual([terminated(calls()), offNow()], [["i-01"], []]);
});

/** Gives rent-1 back in this process, with times so short that a test can wait for them, and gives back what it said. */
async function giveBackHere(patience = 60_000, limit = 60_000): Promise<string[]> {
  const said: string[] = [];
  await giveBack("rent-1", { say: (text) => said.push(text), stop: new AbortController().signal, every: 10, patience, limit });
  return said;
}

const HAS = () => worker("ubuntu@rent-1", "busy");
const FREE = () => worker("ubuntu@rent-1", "off");
/** The same after a restart of the dispatcher, until it has heard from the worker. */
const UNHEARD = () => worker("ubuntu@rent-1", "busy", false);
/** It has no run, but the dispatcher hasn't read yet that it is off, so it may still get one. */
const UNREAD = () => worker("ubuntu@rent-1", "idle", true, false);

/** Each row is what the dispatcher says each time it is asked, or null for an error. The last is said from then on, until the instance is terminated. The first answer is before the machine is switched off, and so is the second, which switching it off asks for. */
const WAITS: [what: string, answers: ((() => object) | null)[], said: string[]][] = [
  ["the dispatcher has started again and hasn't heard from the worker", [HAS, HAS, HAS, UNHEARD, UNHEARD, FREE], ["Waiting for the run on rent-1 to end.", "Gave rent-1 back."]],
  ["the worker has a run that the dispatcher hasn't heard from since its start", [UNHEARD, UNHEARD, UNHEARD, FREE], ["Waiting for the run on rent-1 to end.", "Gave rent-1 back."]],
  ["the dispatcher hasn't read yet that the machine is off", [UNREAD, UNREAD, UNREAD, HAS, FREE], ["Waiting for the run on rent-1 to end.", "Gave rent-1 back."]],
  ["the dispatcher fails to answer for a moment", [UNREAD, UNREAD, null, null, HAS, FREE], ["Waiting for the run on rent-1 to end.", "Gave rent-1 back."]],
];

for (const [what, answers, said] of WAITS) {
  test(`a machine isn't terminated while ${what}`, async (t) => {
    let asked = 0;
    let calls = (): AwsCall[] => [];
    const early: number[] = [];
    await answering(t, () => {
      if (terminated(calls()).length > 0) {
        if (asked < answers.length) early.push(asked);
        return [];
      }
      const now = answers[Math.min(asked, answers.length - 1)]!;
      asked += 1;
      return now === null ? null : [now()];
    });
    calls = fakeAws(t, { prints: SOME });
    assert.deepEqual(await giveBackHere(), said);
    assert.deepEqual([early, terminated(calls()), offNow()], [[], ["i-01"], []]);
  });
}

test("a machine isn't given back when the dispatcher goes on failing to answer, and hive says that it is still off and how to switch it on", async (t) => {
  await answering(t, () => (offNow().length > 0 ? null : [worker("ubuntu@rent-1", "busy")]));
  const calls = fakeAws(t, { prints: SOME });
  const why = "The dispatcher didn't say how its machines stand. It answered with 500.";
  await assert.rejects(giveBackHere(100), (error) => {
    assert.ok(error instanceof HiveError);
    assert.equal(error.message, `${why}\nrent-1 wasn't given back. It is still switched off for test runs, and can't be switched on: ${why} hive machine on ubuntu@rent-1 does that later.`);
    return true;
  });
  assert.deepEqual(terminated(calls()), []);
});

test("a machine whose worker never goes is switched on again after the limit", async (t) => {
  await answering(t, () => [worker("ubuntu@rent-1", offNow().length > 0 ? "off" : "idle")]);
  const calls = fakeAws(t, { prints: SOME });
  assert.deepEqual(await giveBackHere(60_000, 300), ["Gave rent-1 back."]);
  assert.deepEqual([terminated(calls()), offNow()], [["i-01"], []]);
});
