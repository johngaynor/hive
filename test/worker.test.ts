import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { cardsOf } from "../herdr/mods/hive/cards.ts";
import { workerReadings } from "../herdr/mods/hive/macs.ts";
import { lineNow } from "../herdr/mods/hive/tests.ts";
import { addressIn } from "../src/reach.ts";
import { lockWatch, noteRoutine } from "../src/store.ts";
import { scriptText } from "../src/tests.ts";
import { newWatch, pass } from "../src/watch.ts";
import { HERE, KEY_NAMES, LIMIT, NAMED, SAYS_KEYS, TAKES, WAITS, didIn, dispatchHere, dispatcherIn, finish, hasBegun, hiveTest, isGoing, keepBusy, letEnd, logOf, names, network, otherComputer, ownHome, portOf, repoWithFile, runsOn, startDispatcher, startNamed, startTest, startWorker, startedBy, statuses, test, tokenOf, until, uses } from "./dispatching.ts";
import type { Computer, Named } from "./dispatching.ts";
import { commands, didOf, fakeGh, modeOf, setEnv } from "./fake-claude.ts";
import { remember } from "./leftovers.ts";

test("a worker on another computer takes runs from the same queues, hive test says which machine has its run and shows its output as it comes, the log and the count name it, and each run has only the areas it was given", async (t) => {
  const { home, said } = await startDispatcher(t, `echo "$(cat name) begins: $*"; ${NAMED}`);
  const a = startNamed(t, "a", "tests", "step");
  await until("a runs", () => hasBegun(home, "a"));
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  const b = startNamed(t, "b", "check"); // Also what worker.sh is given when it is to run none.
  await until("b runs there", () => hasBegun(mini.home, "b"));
  await until("its output shows while it runs", () => b.said().endsWith("b begins: test check\n"));
  assert.equal(b.said().replace(WAITS, ""), `${runsOn("mini")}b begins: test check\n`);
  assert.equal(b.doing(), "running the tests on mini");
  assert.equal(a.said().replace(WAITS, ""), `${HERE}a begins: test tests step\n`);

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
  assert.match(c.said(), /^c begins: test$/m, "with no areas, all of them run");

  assert.deepEqual(statuses(home), ["passed", "passed", "passed"]);
  assert.deepEqual(uses().map(({ on, areas }) => [on, areas]), [["mini", ["check"]], [undefined, ["tests", "step"]], ["mini", undefined]]);
  for (const [run, on] of [[a, undefined], [b, "mini"]] as const) assert.deepEqual(logOf(run.repo).map(({ event, on }) => [event, on]), [["started", undefined], ["passed", on]]);
  for (const text of [said(), worker.said(), b.said()]) assert.ok(!text.includes(tokenOf(home)));
  assert.match(worker.said(), /^Taking runs of the tests, as mini\. .*\n$/);
});

/** Has worker.sh run all the tests of the checkout in the archive `files`, as the machine mini, and gives back how it ended and what it said. */
async function scriptWith(files: Buffer): Promise<{ code: number | null; said: string }> {
  const script = spawn("bash", ["-c", scriptText("overdue.sh") + scriptText("worker.sh"), "hive", "mini"], { stdio: ["pipe", "pipe", "pipe"] });
  let said = "";
  for (const output of [script.stdout, script.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
  script.stdin.on("error", () => {}); // It may end without reading it all.
  script.stdin.write(`${files.length}\n`);
  script.stdin.write(files); // It stays open, since the script stops the tests when it ends.
  const [code] = await once(script, "close");
  return { code, said };
}

test("a worker from before an update, which gives worker.sh only the machine's name, has it run all the tests", async (t) => {
  ownHome(t, 'echo "just was given: $*"; exit 3');
  const { code, said } = await scriptWith(execFileSync("tar", ["-czf", "-", "-C", repoWithFile(t).checkout, "justfile"]));
  assert.equal(code, 3, said);
  assert.match(said, /just was given: test$/m); // A count can come right before it.
});

/** Each row is which of hive's folders there are in the home folder before a run, which all can open. */
const OPEN: [what: string, before: string[]][] = [
  ["is there yet", []],
  ["was closed to others", ["hive-tests", ".hive"]],
];

for (const [what, before] of OPEN) {
  test(`only the user can open hive's folders on the machine of a run when none ${what}, and the tests have the umask and the files that they would have`, async (t) => {
    const home = ownHome(t, 'umask > "$HOME/umask"; ls -ld plain script | cut -c 1-10 > "$HOME/files"; ls -ldn "$HOME/hive-tests" | cut -c 1-10 > "$HOME/folder"');
    for (const name of before) {
      mkdirSync(path.join(home, name));
      chmodSync(path.join(home, name), 0o755);
    }
    const { checkout } = repoWithFile(t);
    for (const [name, mode] of [["plain", 0o644], ["script", 0o755]] as const) {
      writeFileSync(path.join(checkout, name), "");
      chmodSync(path.join(checkout, name), mode);
    }
    const { code, said } = await scriptWith(execFileSync("tar", ["-czf", "-", "-C", checkout, "justfile", "plain", "script"]));
    assert.equal(code, 0, said);
    const saw = (name: string) => readFileSync(path.join(home, name), "utf8").trim();
    assert.equal(saw("folder"), "drwx------");
    for (const name of new Set(["hive-tests", ...before])) assert.equal(modeOf(path.join(home, name)), 0o700, name);
    assert.equal(parseInt(saw("umask"), 8), process.umask());
    assert.deepEqual(saw("files").split("\n"), ["-rw-r--r--", "-rwxr-xr-x"]);
  });
}

/** Each row is where a worker's machine has hive's keys, and what sets them there. */
const KEYS_IN: [where: string, set: (t: TestContext) => void][] = [
  ["the worker's environment", (t) => KEY_NAMES.forEach((name) => setEnv(t, name, "made-up"))],
  ["the profile of the login shell", () => writeFileSync(process.env.SHELL!, `#!/bin/sh\nexport ${KEY_NAMES.map((name) => `${name}=made-up`).join(" ")}\nexec sh -c "$2"\n`)],
];

for (const [where, set] of KEYS_IN) {
  test(`the tests that a worker runs have none of hive's keys, also when ${where} has them`, async (t) => {
    const home = ownHome(t, SAYS_KEYS);
    set(t);
    await dispatcherIn(home);
    const { status, stdout, stderr } = hiveTest(repoWithFile(t).checkout);
    assert.deepEqual([status, stdout], [0, "keys:\n"], stderr);
  });
}

test("the panel and the watch say whose tests each machine runs, how far they are, and who waits in the order that the runs go out, while workers come and go", async (t) => {
  const { home, said } = await startDispatcher(t, `printf "total 3\\npassed\\n" >> "$HIVE_TESTS_REPORT"; ${NAMED}`);
  fakeGh(t);
  assert.deepEqual(await names(), ["this Mac"]);
  const a = await keepBusy(t, home);
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  assert.deepEqual(await names(), ["this Mac", "mini"]);
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(mini.home, "b"));

  const place = (nth: string) => `waiting to run the tests, ${nth} in line`;
  const c = startNamed(t, "c");
  await until("c is next", () => c.doing() === place("next"));
  remember();
  b.process.kill("SIGTERM");
  await b.ended;
  await until("c runs there", () => hasBegun(mini.home, "c"));
  const again: Named = { ...b, ...startTest(t, b.checkout) };
  await until("b is next", () => again.doing() === place("next"));
  const d = startNamed(t, "d");
  await until("d goes before b, which had its turn", () => d.doing() === place("next") && again.doing() === place("2nd"));

  const shows = async () => {
    const { waiting, rows, dispatcher } = await lineNow();
    return [dispatcher, waiting, ...rows.map(({ name, state, text, more, tests }) => [name, state, text, more, tests])];
  };
  const its = ({ checkout }: Named) => ["busy", "a-card · plan", `a-card · plan, in ${checkout}`, { ended: 1, failed: 0, all: 3 }];
  const busy = [true, 2, ["this Mac", ...its(a)], ["mini", ...its(c)]];
  await until("each has told of its first test", async () => JSON.stringify(await shows()) === JSON.stringify(busy), 5).catch(() => {});
  assert.deepEqual(await shows(), busy);
  for (const { since } of (await lineNow()).rows) assert.ok(since! > Date.now() - LIMIT && since! <= Date.now());
  for (const [run, text] of [[a, "running the tests on this Mac, since T: 1 of 3"], [c, "running the tests on mini, since T: 1 of 3"], [d, `${place("next")}, since T`], [again, `${place("2nd")}, since T`]] as const) {
    assert.deepEqual((await pass(newWatch(run.repo))).map((card) => card.text.replace(/\d\d:\d\d/, "T")), [`plan is ${text}`]);
  }

  remember();
  process.kill(-worker.process.pid!, "SIGINT");
  await until("c is before both again", () => [c, d, again].map((run) => run.doing()).join() === [place("next"), place("2nd"), place("3rd")].join());
  assert.deepEqual(await names(), ["this Mac"]);
  for (const run of [a, c, d, again]) await finish(run, home);
  const { waiting, rows } = await lineNow();
  assert.deepEqual([waiting, rows.map(({ state, text, tests }) => [state, text, tests])], [0, [["idle", "idle", null]]]);
});

test("while a routine's runs go on two machines at once, the row of each counts its own tests, also once one run has ended, and a run that starts again elsewhere counts from zero", async (t) => {
  const tests = (count: string) => `printf "${count}" >> "$HIVE_TESTS_REPORT"; ${NAMED}`;
  const { home, said } = await startDispatcher(t, tests("total 3\\npassed\\n"));
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), "a");
  noteRoutine(checkout, { name: "flaky-tests", kept: home });
  const here = startTest(t, checkout);
  await until("one runs here", () => hasBegun(home, "a"));
  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", tests("total 5\\npassed\\nfailed\\n"));
  const worker = startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes(TAKES));
  const there = startTest(t, checkout);
  await until("the other runs on mini", () => hasBegun(mini.home, "a"));

  const shows = async () => (await lineNow()).rows.map(({ name, state, tests }) => [name, state, tests]);
  /** Waits until the rows are so, and fails with what they are when they don't get there. */
  const show = async (what: string, rows: unknown[]) => {
    await until(what, async () => JSON.stringify(await shows()) === JSON.stringify(rows), 10).catch(() => {});
    assert.deepEqual(await shows(), rows);
  };
  const [its, minis] = [{ ended: 1, failed: 0, all: 3 }, { ended: 2, failed: 1, all: 5 }];
  await show("each has told of its tests", [["this Mac", "busy", its], ["mini", "busy", minis]]);
  letEnd(home, "a");
  assert.equal(await here.ended, 0, here.said());
  assert.deepEqual(await shows(), [["this Mac", "idle", null], ["mini", "busy", minis]]);

  rmSync(path.join(home, "go-a"), { force: true }); // Or the run that comes here would end at once.
  remember();
  process.kill(-worker.process.pid!, "SIGINT");
  await show("mini's run starts again here", [["this Mac", "busy", its]]);
  letEnd(home, "a");
  assert.equal(await there.ended, 0, there.said());
});

test("the panel reads how busy each worker's machine is over SSH by its name, and one that SSH can't read still shows its run", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  commands(t, { ssh: 'while [ "$1" != -- ]; do shift; done; [ "$2" != deaf ] || { echo "Operation timed out" >&2; exit 255; }; exec sh -c "$3"' });
  const a = await keepBusy(t, home);
  const deaf = otherComputer(t, tokenOf(home));
  startWorker(deaf, portOf(home), "deaf");
  await until("deaf takes runs", () => said().includes("deaf: takes runs.\n"));
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(deaf.home, "b"));
  startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini");
  await until("mini takes runs", () => said().includes(TAKES));

  const [first, second, ...more] = await workerReadings();
  assert.deepEqual([first, second?.name, more], [{ name: "deaf", reading: null }, "mini", []]);
  const { cpu, memory } = second!.reading!;
  assert.ok(cpu >= 0 && cpu <= 100 && memory > 0 && memory <= 100, `${cpu}% and ${memory}% are no shares`);
  assert.deepEqual((await lineNow()).rows.map(({ name, state, more }) => [name, state, more]), [
    ["this Mac", "busy", `a-card · plan, in ${a.checkout}`],
    ["deaf", "busy", `a-card · plan, in ${b.checkout}`],
    ["mini", "idle", null],
  ]);
  await finish(a, home);
  await finish(b, deaf.home);
});

/** Each row is how a worker is no longer heard from, and how it is again. */
const SILENT: [how: string, lose: (pid: number, cut: () => void) => void, find: (pid: number, mend: () => void) => void][] = [
  ["its computer is off the network", (_, cut) => cut(), (_, mend) => mend()],
  ["its computer stands still", (pid) => process.kill(pid, "SIGSTOP"), (pid) => process.kill(pid, "SIGCONT")],
];

for (const [how, lose, find] of SILENT) {
  test(`when a worker isn't heard from since ${how}, its run starts again on the next one, its own tests end once it is back, and the run counts once`, async (t) => {
    const home = ownHome(t, NAMED);
    const { said } = await dispatchHere(t, { lease: 6000 });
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
    await until("b is next in line", () => b.doing() === "waiting to run the tests, next in line");
    assert.ok(said().includes(`${why}.\n`), said());
    const isCutOff = how.includes("network");
    if (!isCutOff) letEnd(mini.home, "b"); // They pass, and the worker would say so once it goes on.

    await finish(a, home);
    await until("b runs here, from the beginning", () => hasBegun(home, "b"));
    if (isCutOff) assert.ok(isGoing(startedBy(mini.home, "b")), "it can't tell this from a dispatcher that starts again");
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

/** The folder's file that says that just is there, for a login shell that looks for it. */
const hasJust = ({ home }: Computer) => path.join(home, "has-just");

/** Each row is how a worker is lost, why that is, and how it is back. */
const LOST: [how: string, lose: (mini: Computer, cut: () => void) => void, why: string, find: (mini: Computer, mend: () => void) => void][] = [
  ["is off the network", (_, cut) => cut(), "its worker hasn't been heard from for 4 seconds", (_, mend) => mend()],
  ["has no just", (mini) => rmSync(hasJust(mini)), "just isn't installed, or isn't on the PATH of a login shell", (mini) => writeFileSync(hasJust(mini), "")],
];

for (const [how, lose, why, find] of LOST) {
  test(`the panel, the watch and the Dashboard say why a machine that ${how} can't be reached, until it is back`, async (t) => {
    const home = ownHome(t, NAMED);
    const { said } = await dispatchHere(t, { lease: 4000, hold: 500 });
    fakeGh(t);
    const { checkout } = repoWithFile(t);
    t.after(lockWatch(checkout)!);
    const watch = newWatch(checkout);
    const shows = async () => {
      const { rows } = await lineNow();
      const stands = (await pass(watch)).map(({ card, text, needsYou }) => [card, text, needsYou]);
      return [rows.map(({ name, state, more }) => [name, state, more]), stands, cardsOf([checkout]).watch!.needs];
    };
    const net = await network(t, portOf(home));
    const mini = otherComputer(t, tokenOf(home));
    mini.put("login", `[ -e "$HOME/has-just" ] || exit 1; exec sh -c "$2"`);
    mini.env.SHELL = path.join(mini.home, "bin/login");
    writeFileSync(hasJust(mini), "");
    const isFine = how.includes("network"); // A worker that is fine looks for just again only once a run couldn't start.
    if (!isFine) lose(mini, net.cut);
    startWorker(mini, net.port, "mini");
    await until("the dispatcher knows it", () => said().includes(isFine ? TAKES : `mini: can't run the tests: ${why}`));
    const fine = [[["this Mac", "idle", null], ["mini", "idle", null]], [], []];
    if (isFine) {
      assert.deepEqual(await shows(), fine);
      lose(mini, net.cut);
    }

    const text = `can't run the tests: ${why}`;
    await until("its row says so", async () => (await lineNow()).rows[1]!.state === "unreachable");
    const down = [[["this Mac", "idle", null], ["mini", "unreachable", text]], [["mini", text, true]], [{ kind: "machine", name: "mini", text: why }]];
    assert.deepEqual([await shows(), await shows()], [down, down]);
    find(mini, net.mend);
    await until("it is back", async () => (await lineNow()).rows[1]!.state === "idle");
    assert.deepEqual(await shows(), fine);
    assert.deepEqual(didOf(checkout), ["mini: Can't run the tests", "mini: Can run the tests again"]);
  });
}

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
