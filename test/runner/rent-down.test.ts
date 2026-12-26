// Starts hive: rent, dispatcher, worker, test, machine price
// hive rent down gives a rented machine back: it waits until the machine has no
// run, terminates its instance at AWS, and takes away what hive kept for its name.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { HiveError } from "../../src/error.ts";
import { giveBack } from "../../src/runner/instances.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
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

/** Starts hive rent down. */
const startDown = (t: TestContext, what: string) => startHive(t, "rent", "down", what);

/** Starts hive in a process group of its own, as in a terminal. It doesn't block this process, in which fakeDispatcher answers. */
function startHive(t: TestContext, ...args: string[]): Down {
  const running = spawn(process.execPath, [CLI, ...args], { stdio: ["ignore", "pipe", "pipe"], detached: true });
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
    { Instances: [instance("i-04", "twice"), instance("i-05", "twice"), instance("i-06", "this Mac")] },
  ],
};
const TWO = { Reservations: [{ Instances: [instance("i-01", "rent-1"), instance("i-02", "rent-2")] }] };
/** Machines with an old name and with one that hive drew, in another order than by their numbers. */
const MIXED = { Reservations: [{ Instances: [instance("i-02", "rent-48213"), instance("i-03", "rent-9"), instance("i-01", "rent-1")] }] };

/** The IDs of each call that terminates instances. */
const terminated = (calls: AwsCall[]) => calls.flatMap(({ args }) => /^ec2 terminate-instances --instance-ids (.+) --output json$/.exec(args)?.[1] ?? []);

/** The lines of a file of the dispatcher, in the home folder of the test, such as the names of the machines that are switched off or held. */
function namesNow(file: "off" | "held" | "tiers" | "prices"): string[] {
  return existsSync(dispatcherFile(file)) ? readFileSync(dispatcherFile(file), "utf8").split("\n").filter(Boolean) : [];
}
const offNow = () => namesNow("off");

function writeLines(file: "off" | "held" | "tiers" | "prices" | "up", ...lines: string[]): void {
  mkdirSync(path.dirname(dispatcherFile(file)), { recursive: true });
  writeFileSync(dispatcherFile(file), lines.map((line) => `${line}\n`).join(""));
}
const writeNames = (file: "off" | "held", ...names: string[]) => writeLines(file, ...names);

/** How a worker stands, as the dispatcher says it. */
const worker = (name: string, state: string, isConnected = true, isOff = offNow().includes(name)) => ({ name, state, why: null, isOff, tier: 4, isConnected, since: 5, checkout: null });

/** How the worker of rent-1 stands while it has no run. */
const free = () => worker("ubuntu@rent-1", offNow().includes("ubuntu@rent-1") ? "off" : "idle");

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
  writeNames("off", "this Mac"); // So that each run goes to rent-1.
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
  await setTimeout(2500);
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
  await until("the dispatcher has read that rent-1 is on again", async () => (await standsHere())!.machines.some(({ name, isOff }) => name === "ubuntu@rent-1" && isOff === false)); // Until then every machine is off, and it would end the run at once.
  const c = startNamed(t, "c");
  await until("c runs on rent-1, or has ended", () => hasBegun(machine.home, "c") || c.process.exitCode !== null);
  assert.ok(hasBegun(machine.home, "c"), c.said());
  letEnd(machine.home, "c");
  assert.equal(await c.ended, 0, c.said());
  if (runs.length > 1) {
    letEnd(home, "a");
    assert.equal(await runs[0]!.ended, 0, runs[0]!.said());
  }
});

test("once hive rent down has given a machine back, hive machine price has no line for it, and the same totals", async (t) => {
  ownHome(t, "exit 0");
  const [since, heard] = [Date.now() - 180_000, Date.now() - 60_000]; // As a dispatcher left it that stopped a minute ago.
  const up = { name: "ubuntu@rent-1", since, heard, price: 60, from: since, before: 0 };
  writeLines("up", JSON.stringify([up]));
  writeLines("prices", "60 ubuntu@rent-1");
  fakeAws(t, { prints: SOME });
  const totals = /\n\nToday +\$\d+\.\d\d\n7 days +\$2\.00\n$/;
  const price = async () => {
    const { status, stdout, stderr } = await startHive(t, "machine", "price").ended;
    assert.deepEqual([status, stderr], [0, ""]);
    return { list: stdout.replace(totals, ""), totals: totals.exec(stdout)?.[0] ?? assert.fail(stdout) };
  };
  const before = await price();
  assert.match(before.list, /^ubuntu@rent-1 +\$60 an hour +not connected +\$2\.00$/);
  assert.deepEqual(await startDown(t, "rent-1").ended, { status: 0, stdout: "Gave rent-1 back.\n", stderr: "" });
  assert.deepEqual(await price(), { list: "No machine has a price, so none counts as rented. Set one with hive machine price <name> <dollars>.", totals: before.totals });
});

/** Each row is how the worker of rent-1 stands, or null when no dispatcher runs, and the file that names the machine from before. */
const AT_ONCE: [what: string, workers: (() => object[]) | null, file: "off" | "held"][] = [
  ["switched off, with no dispatcher", null, "off"],
  ["held, with no dispatcher", null, "held"],
  ["switched off, with a worker that the dispatcher doesn't list", () => [], "off"],
  ["held, with a worker that the dispatcher doesn't list", () => [], "held"],
  ["switched off, with a worker that has gone", () => [worker("ubuntu@rent-1", "off", false)], "off"],
];

for (const [what, workers, file] of AT_ONCE) {
  test(`hive rent down terminates a machine at once that is ${what}, and ends that and takes its tier and its price away, but not for another`, async (t) => {
    if (workers === null) ownHome(t, "exit 0");
    else await answering(t, workers);
    writeNames(file, "ubuntu@rent-1", "ubuntu@rent-10", "this Mac");
    writeLines("tiers", "4 ubuntu@rent-1", "4 ubuntu@rent-10", "2 this Mac");
    writeLines("prices", "0.16 ubuntu@rent-1", "0.16 ubuntu@rent-10");
    if (workers === null) { // What a dispatcher left that stopped long ago.
      writeFileSync(dispatcherFile("did.jsonl"), "");
      utimesSync(dispatcherFile("did.jsonl"), 1, 1);
    }
    const calls = fakeAws(t, { prints: SOME });
    const began = Date.now();
    assert.deepEqual(await startDown(t, "rent-1").ended, { status: 0, stdout: "Gave rent-1 back.\n", stderr: "" });
    assert.ok(Date.now() - began < 9000, "it waits for no dispatcher");
    assert.deepEqual(terminated(calls()), ["i-01"]);
    assert.deepEqual(namesNow(file), ["ubuntu@rent-10", "this Mac"]);
    assert.deepEqual([namesNow("tiers"), namesNow("prices")], [["4 ubuntu@rent-10", "2 this Mac"], ["0.16 ubuntu@rent-10"]]);
  });
}

/** Each row is what is given back of which instances, with no dispatcher while this Mac is switched off, and then the exit code, what is printed in any order, what is said on stderr, and the IDs that are terminated. */
const NAMES: [what: string, instances: object, status: number, stdout: string[], stderr: string, ids: string[]][] = [
  ["nowhere", SOME, 1, [], "No rented machine is called nowhere.\n", []],
  ["other", SOME, 1, [], "No rented machine is called other.\n", []],
  ["i-03", SOME, 0, ["Gave i-03 back."], "", ["i-03"]],
  ["twice", SOME, 0, ["Gave twice back."], "", ["i-04 i-05"]],
  ["this Mac", SOME, 0, ["Gave this Mac back."], "", ["i-06"]],
  ["rent-48213", MIXED, 0, ["Gave rent-48213 back."], "", ["i-02"]],
  ["--all", { Reservations: [] }, 0, ["No machine is rented."], "", []],
  ["--all", TWO, 0, ["Gave rent-1 back.", "Gave rent-2 back."], "", ["i-01", "i-02"]],
];

for (const [what, instances, status, stdout, stderr, ids] of NAMES) {
  test(`hive rent down ${what} terminates ${ids.join(" and ") || "nothing"}${status === 0 ? "" : ", with exit 1"}, and never switches this Mac on`, async (t) => {
    ownHome(t, "exit 0");
    writeNames("off", "this Mac");
    const calls = fakeAws(t, { prints: instances });
    const ended = await startDown(t, what).ended;
    assert.deepEqual({ ...ended, stdout: ended.stdout.split("\n").filter(Boolean).sort() }, { status, stdout, stderr });
    assert.deepEqual(terminated(calls()).sort(), ids);
    assert.deepEqual(offNow(), ["this Mac"]);
  });
}

const NO_AWS = "hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.\n";
const cantReach = (why: string) => `hive can't reach AWS with this computer's sign-in: ${why}. Sign in, such as with aws sso login or aws configure, and run this again.\n`;
const REFUSES: AwsAnswer = { says: "\nYou are not authorized.\n" };
const REFUSED = cantReach("You are not authorized");
const FAILS = "The dispatcher didn't say how its machines stand. It answered with 500.";

/** Each row is what aws answers when it is asked for the instances, or null when there is none, and what the command says. */
const REFUSALS: [what: string, answer: AwsAnswer | null, stderr: string][] = [
  ["no aws", null, NO_AWS],
  ["no sign-in", { says: "\nUnable to locate credentials.\n" }, cantReach("Unable to locate credentials")],
];

for (const [what, answer, stderr] of REFUSALS) {
  test(`with ${what}, hive rent down rent-1 says so with exit 1, and switches no machine off`, async (t) => {
    await answering(t, () => [worker("ubuntu@rent-1", "idle")]);
    let calls = (): AwsCall[] => [];
    if (answer === null) setEnv(t, "PATH", commands(t, {}));
    else calls = fakeAws(t, answer);
    assert.deepEqual(await startDown(t, "rent-1").ended, { status: 1, stdout: "", stderr });
    assert.deepEqual(terminated(calls()), []);
    assert.ok(!existsSync(dispatcherFile("off")));
  });
}

/** Each row is how the machine was before, those that are switched off and those that are held then, and what is said of it. */
const NOT_GIVEN: [was: string, off: string[], held: string[], how: string][] = [
  ["on", [], [], "It gets test runs again."],
  ["switched off", ["ubuntu@rent-1"], [], "It is still switched off for test runs."],
  ["held", [], ["ubuntu@rent-1"], "It is held, as it was."],
];

for (const [was, before, held, how] of NOT_GIVEN) {
  test(`when AWS refuses to terminate a machine that was ${was}, it is so again, and hive rent down says why with exit 1`, async (t) => {
    await answering(t, () => [free()]);
    writeNames("off", ...before);
    writeNames("held", ...held);
    fakeAws(t, { prints: SOME }, REFUSES);
    assert.deepEqual(await startDown(t, "rent-1").ended, { status: 1, stdout: "", stderr: `${REFUSED}rent-1 wasn't given back. ${how}\n` });
    assert.deepEqual([offNow(), namesNow("held")], [before, held]);
  });
}

/** Each row is what the dispatcher says, or null for an error, why the machine is kept, and the IDs that aws was to terminate. */
const UNSWITCHED: [what: string, workers: () => object[] | null, why: string, ids: string[]][] = [
  ["the dispatcher can't say how it stands", () => null, `${FAILS}\n`, []],
  ["the dispatcher is of an older hive", () => [{ ...worker("ubuntu@rent-1", "busy"), isConnected: undefined }], "The dispatcher is of an older hive, so it can't say whether ubuntu@rent-1 is connected. Stop it, then start it again.\n", []],
  ["AWS refuses, and its worker isn't connected", () => [], REFUSED, ["i-01"]],
];

for (const [what, workers, why, ids] of UNSWITCHED) {
  test(`a machine is kept, and isn't switched off, when ${what}, with exit 1`, async (t) => {
    await answering(t, workers);
    const calls = fakeAws(t, { prints: SOME }, REFUSES);
    assert.deepEqual(await startDown(t, "rent-1").ended, { status: 1, stdout: "", stderr: `${why}rent-1 wasn't given back.\n` });
    assert.deepEqual(terminated(calls()), ids);
    assert.ok(!existsSync(dispatcherFile("off")));
  });
}

/** Each row is the file that is a folder instead, so that it can't be read or written, what is given back, the workers, whether AWS refuses, what is printed, what is said on stderr for the path of that file, the IDs that aws was to terminate, and those that are off after it. */
const UNREADABLE: [what: string, file: string, which: string, workers: () => object[], refuses: boolean, stdout: string[], stderr: (file: string) => string, ids: string[], off: string[] | null][] = [
  ["held can't be read, and no worker is connected", "held", "--all", () => [], false, ["Gave rent-1 back.", "Gave rent-48213 back.", "Gave rent-9 back."], (file) => ["rent-1", "rent-9", "rent-48213"].map((name) => `${name} was given back. ${MAY_BE_THERE} ${unheld(file, name)}\n`).join(""), ["i-01", "i-02", "i-03"], []],
  ["held can't be read, and AWS refuses", "held", "rent-1", () => [free()], true, [], (file) => `${REFUSED}rent-1 wasn't given back. It is switched on again. ${unheld(file)}\n`, ["i-01"], []],
  ["off can't be read", "off", "rent-1", () => [worker("ubuntu@rent-1", "idle", true, false)], false, [], (file) => `Which machines are switched off can't be told, since ${file} can't be read: EISDIR: illegal operation on a directory, read\nrent-1 wasn't given back.\n`, [], null],
  ["off can't be written", "off.new", "rent-1", () => [worker("ubuntu@rent-1", "idle")], false, [], (file) => `EISDIR: illegal operation on a directory, open '${file}'\nrent-1 wasn't given back.\n`, [], []],
  ["the dispatcher's token can't be read", "own-token", "rent-1", () => [worker("ubuntu@rent-1", "busy")], false, [], (file) => `${unreached(file)}\nrent-1 wasn't given back.\n`, [], []],
];
const unreached = (file: string) => `The dispatcher can't be reached, since one of its files in ${path.dirname(file)} can't be read: EISDIR: illegal operation on a directory, read`;
const MAY_BE_THERE = "What hive kept for its name may still be there.";
const unheld = (file: string, which = "it") => `Whether ${which} is held can't be told, since ${file} can't be read: EISDIR: illegal operation on a directory, read`;

for (const [what, file, which, workers, refuses, stdout, stderr, ids, off] of UNREADABLE) {
  test(`hive rent down says so with exit 1 when ${what}, and what came of each machine`, async (t) => {
    await answering(t, workers);
    const folder = path.join(path.dirname(dispatcherFile("off")), file);
    mkdirSync(folder);
    const calls = fakeAws(t, { prints: MIXED }, refuses ? REFUSES : undefined);
    const ended = await startDown(t, which).ended;
    assert.deepEqual({ ...ended, stdout: ended.stdout.split("\n").filter(Boolean).sort() }, { status: 1, stdout, stderr: stderr(folder) });
    assert.deepEqual(terminated(calls()).sort(), ids);
    if (off !== null) assert.deepEqual(offNow(), off);
    if (file === "own-token") assert.ok(!existsSync(dispatcherFile("off")), "it was never switched off");
  });
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  test(`${signal} while the machine's run goes on keeps the machine, which is switched on again, with exit 1`, async (t) => {
    await answering(t, () => [worker("ubuntu@rent-1", "busy")]);
    const calls = fakeAws(t, { prints: SOME });
    const down = startDown(t, "rent-1");
    await until("it waits", () => down.said() !== "");
    assert.deepEqual(offNow(), ["ubuntu@rent-1"]);
    down.process.kill(signal);
    assert.deepEqual(await down.ended, { status: 1, stdout: "Waiting for the run on rent-1 to end.\n", stderr: "hive was stopped.\nrent-1 wasn't given back. It gets test runs again.\n" });
    assert.deepEqual([terminated(calls()), offNow()], [[], []]);
  });
}

test("Ctrl-C while aws lists the instances, which reaches aws too, is said as such", async (t) => {
  ownHome(t, "exit 0");
  const calls = fakeAws(t, "never");
  const down = startDown(t, "rent-1");
  await until("aws is asked", () => calls().length > 0);
  process.kill(-down.process.pid!, "SIGINT");
  assert.deepEqual(await down.ended, { status: 1, stdout: "", stderr: "hive was stopped.\n" });
});

/** Each row is how aws ends while it lists the instances, the shell script that does so, and what the command says. Only in the third does hive get a signal. */
const LISTING_ENDS: [how: string, script: string, stderr: string][] = [
  ["aws is ended by a Ctrl-C before hive hears it", "kill -INT $$", "hive was stopped.\n"],
  ["aws exits with 130 at a Ctrl-C before hive hears it", "echo; exit 130", "hive was stopped.\n"],
  ["hive hears a Ctrl-C before aws fails", "kill -INT $PPID; sleep 1; exit 255", "hive was stopped.\n"],
  ["aws fails and says nothing", "exit 255", cantReach("aws failed and said nothing")],
  ["aws is ended by another signal", "kill -TERM $$", cantReach("aws failed and said nothing")],
];

for (const [how, script, stderr] of LISTING_ENDS) {
  test(`when ${how} while it lists the instances, hive rent down says ${stderr.startsWith("hive was") ? "that hive was stopped" : "that it can't reach AWS"}, with exit 1`, async (t) => {
    ownHome(t, "exit 0");
    commands(t, { aws: script });
    assert.deepEqual(await startDown(t, "rent-1").ended, { status: 1, stdout: "", stderr });
  });
}

test("Ctrl-C once the instance is terminated ends the wait for its worker, and the machine is switched on", async (t) => {
  let calls = (): AwsCall[] => [];
  let looks = 0;
  await answering(t, () => {
    if (terminated(calls()).length > 0) looks += 1;
    return [free()];
  });
  calls = fakeAws(t, { prints: SOME });
  const down = startDown(t, "rent-1");
  await until("it waits for the worker", () => looks > 1);
  assert.deepEqual([down.said(), offNow()], ["", ["ubuntu@rent-1"]]);
  down.process.kill("SIGINT");
  assert.deepEqual(await down.ended, { status: 0, stdout: "Gave rent-1 back.\n", stderr: "" });
  assert.deepEqual(offNow(), []);
});

test("when one machine of --all can't be given back, the other is all the same, with exit 1", async (t) => {
  let isOver = false;
  await answering(t, () => [...(isOver ? [] : [free()]), worker("ubuntu@rent-2", "busy")]);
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

/** Gives rent-1 back in this process, with times so short that a test can wait for them, and gives back what it said, which `said` has meanwhile. */
async function giveBackHere({ patience = 60_000, limit = 60_000, stop = new AbortController().signal } = {}, said: string[] = []): Promise<string[]> {
  await giveBack("rent-1", { say: (text) => said.push(text), stop, every: 10, patience, limit });
  return said;
}

/** Checks that giving rent-1 back fails with that message. */
const failsWith = (work: Promise<unknown>, message: string) =>
  assert.rejects(work, (error) => {
    assert.ok(error instanceof HiveError, String(error));
    assert.equal(error.message, message);
    return true;
  });

const HAS = () => [worker("ubuntu@rent-1", "busy")];
const FREE = () => [worker("ubuntu@rent-1", "off")];
/** The same after a restart of the dispatcher, until it has heard from the worker. */
const UNHEARD = () => [worker("ubuntu@rent-1", "busy", false)];
/** It has no run, but the dispatcher hasn't read yet that it is off, so it may still get one. */
const UNREAD = () => [worker("ubuntu@rent-1", "idle", true, false)];
/** Another user has a worker there too, which has no run, and is connected or not. */
const both = (isConnected: boolean, other: () => object[]) => () => [worker("a@rent-1", "off", isConnected, true), ...other()];
const HAS_TOO = () => [worker("ubuntu@rent-1", "busy", true, true)];
const UNHEARD_TOO = () => [worker("ubuntu@rent-1", "busy", false, true)];
const FREE_TOO = () => [worker("ubuntu@rent-1", "off", true, true)];

/** It has a run, and from now on the file of the machines that are off can't be read, until READS_AGAIN. */
const CANT_READ = () => {
  renameSync(dispatcherFile("off"), dispatcherFile("off") + ".kept");
  mkdirSync(dispatcherFile("off"));
  return HAS_TOO();
};
const READS_AGAIN = () => {
  rmSync(dispatcherFile("off"), { recursive: true });
  renameSync(dispatcherFile("off") + ".kept", dispatcherFile("off"));
  return HAS_TOO();
};

const WAITING = "Waiting for the run on rent-1 to end.";
const GAVE = "Gave rent-1 back.";

/** Each row is what the dispatcher says each time it is asked, or null for an error. The last is said from then on, until the instance is terminated. The first answer is before the machine is switched off, and so is the second, which switching it off asks for. */
const WAITS: [what: string, answers: ((() => object[]) | null)[]][] = [
  ["the dispatcher has started again and hasn't heard from the worker", [HAS, HAS, HAS, UNHEARD, UNHEARD, FREE]],
  ["the worker has a run that the dispatcher hasn't heard from since its start", [UNHEARD, UNHEARD, UNHEARD, FREE]],
  ["the dispatcher hasn't read yet that the machine is off", [UNREAD, UNREAD, UNREAD, HAS, FREE]],
  ["the dispatcher fails to answer for a moment", [UNREAD, UNREAD, null, null, HAS, FREE]],
  ["it has a run and the file of the machines that are off can't be read for a moment", [HAS, HAS, HAS, CANT_READ, HAS_TOO, READS_AGAIN, FREE]],
  ["the second worker there has a run", [both(true, HAS_TOO), both(true, HAS_TOO), both(true, HAS_TOO), both(true, HAS_TOO), both(true, FREE_TOO)]],
  ["the second worker there has a run that the dispatcher hasn't heard from since its start", [both(false, UNHEARD_TOO), both(false, UNHEARD_TOO), both(false, UNHEARD_TOO), both(false, FREE_TOO)]],
];

for (const [what, answers] of WAITS) {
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
      return now === null ? null : now();
    });
    calls = fakeAws(t, { prints: SOME });
    assert.deepEqual(await giveBackHere(), [WAITING, GAVE]);
    assert.deepEqual([early, terminated(calls()), offNow()], [[], ["i-01"], []]);
  });
}

test("a machine that is switched on while hive waits for its run isn't terminated, and hive says why", async (t) => {
  let asked = 0;
  await answering(t, () => {
    asked += 1;
    if (asked === 5) writeNames("off"); // As hive machine on does.
    return HAS();
  });
  const calls = fakeAws(t, { prints: SOME });
  const stop = AbortSignal.timeout(20_000); // Or it could wait for good.
  await failsWith(giveBackHere({ stop }), "rent-1 was switched on for test runs while it was being given back, so it stays.");
  assert.deepEqual([terminated(calls()), offNow()], [[], []]);
});

/** Has the dispatcher be gone as it is while it starts again, until the function it gives back is called: it can't be asked, and has let go of its lock too unless it `holds` that. When `isRecent`, it did something just now. */
function away(holds: boolean, isRecent: boolean): () => void {
  const files = [dispatcherFile("port"), ...(holds ? [] : [dispatcherFile("lock")])];
  if (isRecent) writeFileSync(dispatcherFile("did.jsonl"), "");
  for (const file of files) renameSync(file, `${file}.away`);
  return () => files.reverse().forEach((file) => renameSync(`${file}.away`, file));
}

/** Each row is whether the dispatcher holds its lock while it is away, and whether it goes only once it has said how the machine stands, before hive switches the machine off. */
const RESTARTS: [what: string, holds: boolean, hasAnswered: boolean][] = [
  ["holds its lock", true, false],
  ["has just let go of its lock", false, false],
  ["holds its lock, and went once it had said that the machine has a run", true, true],
  ["has just let go of its lock, and went once it had said that the machine has a run", false, true],
];

for (const [what, holds, hasAnswered] of RESTARTS) {
  test(`a machine isn't terminated while a dispatcher starts again that ${what}, and its run goes on to its end`, async (t) => {
    let calls = (): AwsCall[] => [];
    let isOver = false;
    let back: (() => void) | undefined;
    await answering(t, () => {
      const now = terminated(calls()).length > 0 ? [] : isOver ? FREE() : HAS();
      back ??= away(holds, !holds); // Its answer still arrives.
      return now;
    });
    calls = fakeAws(t, { prints: SOME });
    if (!hasAnswered) back = away(holds, !holds);
    const said: string[] = [];
    const giving = giveBackHere({}, said);
    await setTimeout(1000);
    assert.deepEqual([said, terminated(calls()), offNow()], [[], [], []]);
    back!();
    await until("it waits for the run", () => said.length > 0);
    assert.deepEqual([said, terminated(calls()), offNow()], [[WAITING], [], ["ubuntu@rent-1"]]);
    isOver = true;
    await giving;
    assert.deepEqual([said, terminated(calls()), offNow()], [[WAITING, GAVE], ["i-01"], []]);
  });
}

test("a machine is terminated when the dispatcher ends for good once it has said how the machine stands", async (t) => {
  let isAway = false;
  await answering(t, () => {
    const now = HAS();
    if (!isAway) away(false, false);
    isAway = true;
    return now;
  });
  const calls = fakeAws(t, { prints: SOME });
  assert.deepEqual(await giveBackHere(), [GAVE]);
  assert.deepEqual([isAway, terminated(calls()), offNow()], [true, ["i-01"], []]);
});

/** Each row is how long ago the dispatcher that ran last did something, and between which times the machine is given back, all in seconds. */
const STOPPED_AGO: [ago: number, least: number, most: number][] = [
  [7, 2.5, 20],
  [11, 0, 5],
];

for (const [ago, least, most] of STOPPED_AGO) {
  test(`with a dispatcher that stopped ${ago} seconds ago and doesn't start again, a machine is terminated ${least === 0 ? "at once" : "once 10 seconds are over"}`, async (t) => {
    ownHome(t, "exit 0");
    const calls = fakeAws(t, { prints: SOME });
    const began = Date.now();
    mkdirSync(path.dirname(dispatcherFile("did.jsonl")), { recursive: true });
    writeFileSync(dispatcherFile("did.jsonl"), "");
    utimesSync(dispatcherFile("did.jsonl"), began / 1000 - ago, began / 1000 - ago);
    assert.deepEqual(await giveBackHere(), [GAVE]);
    const took = (Date.now() - began) / 1000;
    assert.ok(took >= least && took < most, `it took ${took} seconds`);
    assert.deepEqual(terminated(calls()), ["i-01"]);
  });
}

test("Ctrl-C while hive waits for a dispatcher that starts again keeps the machine at once", async (t) => {
  await answering(t, HAS);
  const calls = fakeAws(t, { prints: SOME });
  away(true, false);
  const stop = new AbortController();
  const giving = failsWith(giveBackHere({ patience: 20_000, stop: stop.signal }), "hive was stopped.\nrent-1 wasn't given back.");
  await until("aws has said which machines there are", () => calls().length > 0);
  await setTimeout(1000);
  const stopped = Date.now();
  stop.abort();
  await giving;
  assert.ok(Date.now() - stopped < 5000, `it took ${Date.now() - stopped} ms`);
  assert.deepEqual([terminated(calls()), offNow()], [[], []]);
});

const NOT_BACK = "The dispatcher is starting or stopping, and gave no answer in 0.5 seconds.";

test("a machine is kept when the dispatcher holds its lock and doesn't get ready in time", async (t) => {
  await answering(t, HAS);
  const calls = fakeAws(t, { prints: SOME });
  away(true, false);
  await failsWith(giveBackHere({ patience: 500 }), `${NOT_BACK}\nrent-1 wasn't given back.`);
  assert.deepEqual([terminated(calls()), offNow()], [[], []]);
});

for (const holds of [true, false]) {
  test(`when the dispatcher stops while hive waits, the machine is ${holds ? "kept if that still holds its lock" : "given back if none runs"} once the time for it to come back has passed`, async (t) => {
    await answering(t, HAS);
    const calls = fakeAws(t, { prints: SOME });
    const said: string[] = [];
    const giving = giveBackHere({ patience: 500, limit: 50 }, said).then(() => null, (error: Error) => error.message);
    await until("it waits for the run", () => said.length > 0);
    away(holds, false);
    const gone = Date.now();
    await setTimeout(200);
    assert.deepEqual(terminated(calls()), [], "it doesn't go by the first look");
    const failure = await giving;
    assert.ok(Date.now() - gone >= 450, `it ended after ${Date.now() - gone} ms`);
    assert.deepEqual([failure, said, terminated(calls())], holds ? [`${NOT_BACK}\nrent-1 wasn't given back. It gets test runs again.`, [WAITING], []] : [null, [WAITING, GAVE], ["i-01"]]);
    assert.deepEqual(offNow(), []);
  });
}

for (const isBack of [true, false]) {
  test(`when the dispatcher's token can't be read while hive waits, the machine is ${isBack ? "given back once it can be read again and the run has ended" : "kept once the time for it has passed, and hive says why"}`, async (t) => {
    let calls = (): AwsCall[] => [];
    let isOver = false;
    await answering(t, () => (terminated(calls()).length > 0 ? [] : isOver ? FREE() : HAS()));
    calls = fakeAws(t, { prints: SOME });
    const said: string[] = [];
    const giving = giveBackHere({ patience: isBack ? 60_000 : 500 }, said).then(() => null, (error: Error) => error.message);
    await until("it waits for the run", () => said.length > 0);
    const token = dispatcherFile("own-token");
    mkdirSync(token);
    const broke = Date.now();
    if (isBack) {
      await setTimeout(300);
      isOver = true;
      rmSync(token, { recursive: true });
    }
    const failure = await giving;
    if (!isBack) assert.ok(Date.now() - broke >= 450, `it ended after ${Date.now() - broke} ms`);
    const why = unreached(token);
    assert.deepEqual([failure, said, terminated(calls())], isBack ? [null, [WAITING, GAVE], ["i-01"]] : [`${why}\nrent-1 wasn't given back. It still gets no test runs, and can't be switched on: ${why}. hive machine on ubuntu@rent-1 does that later.`, [WAITING], []]);
    assert.deepEqual(offNow(), isBack ? [] : ["ubuntu@rent-1"]);
  });
}

test("a failed answer after a long run doesn't end the wait, since the time counts from the last answer", async (t) => {
  const began = Date.now();
  let calls = (): AwsCall[] => [];
  let later = 0;
  await answering(t, () => {
    if (terminated(calls()).length > 0) return [];
    if (Date.now() - began < 2500) return HAS();
    later += 1;
    return later === 1 ? null : later < 4 ? HAS() : FREE();
  });
  calls = fakeAws(t, { prints: SOME });
  assert.deepEqual(await giveBackHere({ patience: 2000 }), [WAITING, GAVE]);
  assert.ok(later >= 4);
});

const STILL_OFF = `It still gets no test runs, and can't be switched on: ${FAILS} hive machine on ubuntu@rent-1 does that later.`;

test("a machine isn't given back when the dispatcher goes on failing to answer, and hive says that it still gets no runs and how to switch it on", async (t) => {
  await answering(t, () => (offNow().length > 0 ? null : HAS()));
  const calls = fakeAws(t, { prints: SOME });
  await failsWith(giveBackHere({ patience: 100 }), `${FAILS}\nrent-1 wasn't given back. ${STILL_OFF}`);
  assert.deepEqual(terminated(calls()), []);
});

test("a machine isn't terminated once hive is stopped, also when its worker isn't connected", async (t) => {
  await answering(t, () => []);
  const calls = fakeAws(t, { prints: SOME });
  await failsWith(giveBackHere({ stop: AbortSignal.abort() }), "hive was stopped.\nrent-1 wasn't given back.");
  assert.deepEqual(terminated(calls()), []);
});

/** Each row is what the dispatcher says once the instance is terminated, or null for an error, where the last is said from then on, whether the machine was held, and how often it is asked then at least. */
const AFTER: [what: string, answers: ((() => object[]) | null)[], isHeld: boolean, looks: number][] = [
  ["has its name free once its worker has gone, also when it was held", [FREE, FREE, () => []], true, 3],
  ["stays off until its worker has gone, also when the dispatcher fails to answer for a moment", [null, null, FREE, FREE, () => []], false, 5],
  ["has its name free after the limit when its worker never goes", [FREE], false, 2],
  ["has its name free after the limit when the dispatcher goes on failing to answer", [null], false, 2],
];

for (const [what, answers, isHeld, looks] of AFTER) {
  test(`a machine that is terminated ${what}`, async (t) => {
    let calls = (): AwsCall[] => [];
    const offs: string[][] = [];
    await answering(t, () => {
      if (terminated(calls()).length === 0) return [free()];
      offs.push(offNow());
      const now = answers[Math.min(offs.length, answers.length) - 1]!;
      return now === null ? null : now();
    });
    if (isHeld) writeNames("held", "ubuntu@rent-1", "ubuntu@rent-10");
    calls = fakeAws(t, { prints: SOME });
    const said: string[] = [];
    const isLong = answers.length > 1; // Then the last answer ends the wait, and otherwise the limit does.
    await giveBackHere({ limit: isLong ? 60_000 : 1000 }, said);
    assert.deepEqual([said, terminated(calls())], [[GAVE], ["i-01"]]);
    assert.ok(offs.length >= looks, `it was asked ${offs.length} times`);
    assert.ok(offs.every((names) => names.includes("ubuntu@rent-1")), "it is off for as long as hive waits");
    assert.deepEqual([offNow(), namesNow("held")], [[], isHeld ? ["ubuntu@rent-10"] : []]);
  });
}

const CANT_SWITCH = (why: string) => `It still gets no test runs, and can't be switched on: EISDIR: illegal operation on a directory, ${why}. hive machine on ubuntu@rent-1 does that later.`;

/** Why a file can't be saved, or read when `does` says so, by the path that is a folder. */
const isFolder = (folder: string, does = `open '${folder}'`) => `${folder.replace(/\.new$/, "")} can't be ${does === "read" ? "read" : "saved"}: EISDIR: illegal operation on a directory, ${does}`;

/** Each row is the file that is a folder from the moment that aws is to terminate the instance, so that it can't be read or written, whether the machine was held, whether AWS refuses, and what is said then of the machine, for the path of that file. */
const BREAKS: [what: string, file: string, isHeld: boolean, refuses: boolean, how: (file: string) => string][] = [
  ["given back, and off can't be read", "off", false, false, (file) => `Which machines are switched off can't be told, since ${isFolder(file, "read")}`],
  ["given back, and off can't be written", "off.new", false, false, (file) => `rent-1 is still switched off, since ${isFolder(file)}`],
  ["given back, and held can't be read", "held", false, false, (file) => unheld(file, "rent-1")],
  ["given back, and held can't be written", "held.new", true, false, (file) => `rent-1 is still held, since ${isFolder(file)}`],
  ["given back, and the tiers can't be read", "tiers", false, false, (file) => `The tiers of the machines can't be read from ${file}: EISDIR: illegal operation on a directory, read`],
  ["given back, and the tiers can't be written", "tiers.new", false, false, (file) => `The tiers of the machines can't be saved to ${file.replace(/\.new$/, "")}: EISDIR: illegal operation on a directory, open '${file}'`],
  ["given back, and the prices can't be read", "prices", false, false, (file) => `The prices of the rented machines can't be read from ${file}: EISDIR: illegal operation on a directory, read`],
  ["given back, and the prices can't be written", "prices.new", false, false, (file) => `The prices of the rented machines can't be saved to ${file.replace(/\.new$/, "")}: EISDIR: illegal operation on a directory, open '${file}'`],
  ["kept, and off can't be read", "off", false, true, () => CANT_SWITCH("read")],
  ["kept, and off can't be written", "off.new", false, true, (file) => CANT_SWITCH(`open '${file}'`)],
];

for (const [what, file, isHeld, refuses, how] of BREAKS) {
  test(`hive says how a machine with a worker stands that is ${what} by then`, async (t) => {
    let calls = (): AwsCall[] => [];
    let folder = "";
    await answering(t, () => {
      if (terminated(calls()).length === 0) return [free()];
      if (folder === "") {
        folder = path.join(path.dirname(dispatcherFile("off")), file);
        rmSync(folder, { force: true });
        mkdirSync(folder);
      }
      return [];
    });
    if (isHeld) writeNames("held", "ubuntu@rent-1");
    writeLines("tiers", "4 ubuntu@rent-1");
    writeLines("prices", "0.16 ubuntu@rent-1");
    calls = fakeAws(t, { prints: SOME }, refuses ? REFUSES : undefined);
    const said: string[] = [];
    const failure = await giveBackHere({}, said).then(() => null, (error: Error) => error);
    assert.ok(failure instanceof HiveError, String(failure));
    assert.equal(failure.message, refuses ? `${REFUSED}rent-1 wasn't given back. ${how(folder)}` : `rent-1 was given back. ${MAY_BE_THERE} ${how(folder)}`);
    assert.deepEqual([said, terminated(calls())], [refuses ? [] : [GAVE], ["i-01"]]);
    if (file !== "prices") assert.deepEqual(namesNow("prices"), ["0.16 ubuntu@rent-1"], "its price stays, so that the dispatcher tries again");
  });
}
