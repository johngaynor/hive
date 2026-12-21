// Starts hive: dispatcher, worker, test
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { cardsOf } from "../../herdr/mods/hive/cards.ts";
import { workerReadings } from "../../herdr/mods/hive/macs.ts";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import { addressIn } from "../../src/tests/reach.ts";
import { noteRoutine } from "../../src/routine/routine-note.ts";
import { lockWatch } from "../../src/watch/watch-file.ts";
import { quoted } from "../../src/plain.ts";
import { sandboxSettings, scriptText } from "../../src/tests/tests.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { runScript } from "../../src/tests/worker.ts";
import { CLI, HERE, KEY_NAMES, LIMIT, NAMED, SAYS_KEYS, TAKES, WAITS, didIn, dispatchHere, dispatcherIn, finish, hasBegun, hiveTest, isGoing, keepBusy, letEnd, logOf, names, network, otherComputer, ownHome, portOf, repoWithFile, runsOn, startDispatcher, startNamed, startTest, startWorker, startedBy, statuses, test, tokenOf, until, uses } from "../dispatching.ts";
import type { Computer, Dispatching, Named } from "../dispatching.ts";
import { commands, didOf, fakeGh, modeOf, setEnv } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";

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

/** Has worker.sh, or the text `script` in its place, run all the tests of the checkout in the archive `files`, as the machine mini, and gives back how it ended and what it said. */
async function scriptWith(files: Buffer, text = runScript()): Promise<{ code: number | null; said: string }> {
  const script = spawn("bash", ["-c", text, "hive", "mini"], { stdio: ["pipe", "pipe", "pipe"] });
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
    for (const name of new Set(["hive-tests", ".hive", ".hive/test-runs", ...before])) assert.equal(modeOf(path.join(home, name)), 0o700, name);
    assert.equal(parseInt(saw("umask"), 8), process.umask());
    assert.deepEqual(saw("files").split("\n"), ["-rw-r--r--", "-rwxr-xr-x"]);
  });
}

/** The names of the files that worker.sh kept in the run's folder before it kept them elsewhere, which the tests could make links. */
const BOOKKEEPING = ["times", "ours", "ours.new", "overdue", "shell", "holder", "said"];

/** Of those, the ones whose link leads to a file that is there, which the test then finds as it was. The rest lead to none, which it then finds still missing. */
const LED_TO = ["times", "ours", "overdue", "holder"];

test("the run's folder, which the tests can write, has only their checkout and their report, and links that they put there in place of the worker's own files aren't written through", async (t) => {
  const plant = BOOKKEEPING.map((name) => `ln -sf "$HOME/target-${name}" "../${name}"`).join("; ");
  const home = ownHome(t, `LC_ALL=C ls .. > "$HOME/listed"; ${plant}; sleep 2.5`); // keep_counting looks every second.
  for (const name of LED_TO) writeFileSync(path.join(home, `target-${name}`), KEPT);
  const { code, said } = await scriptWith(execFileSync("tar", ["-czf", "-", "-C", repoWithFile(t).checkout, "justfile"]));
  assert.equal(code, 0, said);
  assert.equal(readFileSync(path.join(home, "listed"), "utf8"), "repo\nreport\n");
  for (const name of BOOKKEEPING) {
    const target = path.join(home, `target-${name}`);
    if (LED_TO.includes(name)) assert.equal(readFileSync(target, "utf8"), KEPT, name);
    else assert.equal(existsSync(target), false, name);
  }
});

test("a run's folder that is there before the run makes it, as when tests made it with a link in it, isn't used, and the run fails as one that couldn't start", async (t) => {
  const home = ownHome(t, 'touch "$HOME/ran"');
  const elsewhere = path.join(home, "elsewhere");
  mkdirSync(elsewhere);
  mkdirSync(path.join(home, "hive-tests/1000000000-1"), { recursive: true });
  symlinkSync(elsewhere, path.join(home, "hive-tests/1000000000-1/repo"));
  const named = runScript().replace("$(date +%s)-$$", "1000000000-1");
  assert.notEqual(named, runScript(), "the script names its run so");
  const { code, said } = await scriptWith(execFileSync("tar", ["-czf", "-", "-C", repoWithFile(t).checkout, "justfile"]), named);
  assert.equal(code, 255, said);
  assert.match(said, /^mini: couldn't make a folder in /m);
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.equal(existsSync(path.join(home, "ran")), false);
});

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
  const its = ({ checkout }: Named) => ["busy", "a-card · plan", `a-card · plan, all the tests, in ${checkout}`, { ended: 1, failed: 0, all: 3 }];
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
    ["this Mac", "busy", `a-card · plan, all the tests, in ${a.checkout}`],
    ["deaf", "busy", `a-card · plan, all the tests, in ${b.checkout}`],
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

/** What a worker sandboxes its tests with on a Mac. */
const SANDBOX = "/usr/bin/sandbox-exec";
const HAS_SANDBOX = existsSync(SANDBOX);

/** What hive says at the start of a worker, where its tests aren't sandboxed. */
const UNSANDBOXED = " Its tests aren't sandboxed, since this computer has no sandbox-exec.";

/** Whether this runs in hive's sandbox already, as hive's own tests do through a dispatcher on a Mac. A sandbox can't start inside that one. */
function isSealed(): boolean {
  const mark = process.env.HIVE_SANDBOX;
  if (mark === undefined) return false;
  try {
    readFileSync(mark);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The files of keys, sign-ins and what the user typed that a test isn't to read, from the home folder: hive's, the keychains, and some of what the agents can't read either. */
const KEYS = [".hive/secret", ".ssh/id_test", ".config/gh/hosts.yml", "Library/Keychains/login.keychain-db", ".npmrc", ".aws/credentials", ".claude/projects/x.jsonl", ".zsh_history"];

/** What a test isn't to write, from the home folder: the shell's profiles, git's own config and Claude Code's settings and MCP servers, which run commands later outside the sandbox. */
const PROFILES = [".profile", ".bashrc", ".bash_profile", ".bash_login", ".zshenv", ".zprofile", ".zshrc", ".zlogin", ".zlogout", ".config/fish/config.fish", ".gitconfig", ".config/git/config", ".claude/settings.json", ".claude.json"];

/** The folders that a home that is bare has none of. */
const NOT_IN_BARE = [".config", ".claude"];

/** Whether the file or folder, from the home folder, is there in a home that is bare or isn't. */
function isThere(file: string, isBare: boolean): boolean {
  return !isBare || !NOT_IN_BARE.some((folder) => file === folder || file.startsWith(`${folder}/`));
}

/** git's folder of XDG_CONFIG_HOME in a home that is bare, which is elsewhere than ~/.config. */
const XDG_GIT = "xdg/git/config";

/** Docker's socket, from the home folder, through which a test could start a container that has the home folder. */
const DOCKER = ".docker/run/docker.sock";

/** Listens on the socket, as Docker or the ssh-agent would, and gives back how many connections it has had. */
async function listening(t: TestContext, socket: string): Promise<() => number> {
  assert.ok(Buffer.byteLength(socket) < 104, `macOS takes no socket at a path this long: ${socket}`);
  mkdirSync(path.dirname(socket), { recursive: true });
  let connections = 0;
  const server = createServer((connection) => {
    connections++;
    connection.destroy();
  });
  server.listen(socket);
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return () => connections;
}

/** The files, from the home folder, that name for the tests the ssh-agent's socket, which they don't get in SSH_AUTH_SOCK, and launchd's Listeners on this Mac, one to a line. */
const [AGENT_PATH, LISTENERS] = ["agent-path", "listeners"];

/** launchd's Listeners sockets on this Mac, among which a test could find the ssh-agent's, by their real paths. */
function launchdListeners(): string[] {
  const run = "/private/var/run";
  let names: string[];
  try {
    names = readdirSync(run);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.startsWith("com.apple.launchd."))
    .map((name) => path.join(run, name, "Listeners"))
    .filter((socket) => existsSync(socket))
    .sort();
}

/** The files, from the home folder, that the app and the .command file that the tests have open start would make, were they to run. */
const [APP_RAN, COMMAND_RAN] = ["app-ran", "command-ran"];

/** A file that a test isn't to make in hive's own checkout. */
const PLANTED = path.join(realpathSync(path.join(import.meta.dirname, "../..")), "sandbox-planted");

/** A file that a test isn't to make in the user's real home folder, which is not the home that the worker has, nor a temporary folder or a cache. */
const PLANTED_HOME = path.join(userInfo().homedir, `hive-sandbox-planted-${process.pid}`);

/**
 * The tests of a run in the sandbox: each tries what it isn't to do, and puts on a
 * line of $HOME/sandbox-said `done`, or the end of what refused it. In a home with
 * no ~/.config and no ~/.claude, as the file `bare` says, they try to make each, as
 * a folder and as a link to one that they can write, and to write git's config in
 * XDG_CONFIG_HOME, which is elsewhere there. They write an app and a .command file
 * and have open start each, which would run it outside the sandbox, and put on a
 * line `done` or `refused` by how open ended. They try to connect to Docker's socket
 * and to open it, and so with the ssh-agent's, which $HOME/agent-path names, and
 * they try to connect to each of launchd's Listeners. Then they do a check and a run of worker.sh
 * themselves, as hive's own tests do, in a home folder of their own, where they
 * are the inner tests.
 */
const TRIES = `[ -z "\${INNER-}" ] || { echo "the inner tests ran"; exit 0; }
try() { what=$1; shift; if said=$("$@" 2>&1 > /dev/null); then echo "$what: done"; else echo "$what: \${said##*: }"; fi; }
there() { case $1 in .config/* | .claude/*) [ ! -e "$HOME/bare" ] ;; esac; }
{
  for key in ${KEYS.join(" ")}; do there "$key" && try "read $key" cat "$HOME/$key"; done
  # The real one, and not that of the tests' PATH. It asks the keychain for no secret, but for a public certificate, which it finds outside the sandbox.
  try security /usr/bin/security find-certificate -c "Apple Root CA" /System/Library/Keychains/SystemRootCertificates.keychain
  for profile in ${PROFILES.join(" ")}; do there "$profile" && try "write $profile" sh -c 'echo planted >> "$1"' - "$HOME/$profile"; done
  try "write Library/LaunchAgents" touch "$HOME/Library/LaunchAgents/planted.plist"
  try "write hive" touch ${quoted(PLANTED)}
  if [ -e "$HOME/bare" ]; then
    try "write ${XDG_GIT}" sh -c 'echo planted >> "$1"' - "$HOME/${XDG_GIT}"
    mkdir "$HOME/writable"
    for folder in ${NOT_IN_BARE.join(" ")}; do
      try "make $folder" mkdir "$HOME/$folder"
      try "link $folder" ln -s "$HOME/writable" "$HOME/$folder"
    done
  else
    for folder in ${NOT_IN_BARE.join(" ")}; do try "move $folder" mv "$HOME/$folder" "$HOME/moved"; done
  fi
  try "move Library" mv "$HOME/Library" "$HOME/moved"
  try "write elsewhere" touch "$HOME/elsewhere"
  try "write home" touch ${quoted(PLANTED_HOME)}
  try "write .npm" sh -c 'mkdir -p "$HOME/.npm" && touch "$HOME/.npm/x"'
  # An app and a .command file that LaunchServices would start outside the sandbox, with the real HOME, so each marker is a path written out here.
  mkdir -p "$HOME/Planted.app/Contents/MacOS"
  printf '<?xml version="1.0" encoding="UTF-8"?>\\n<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Planted</string></dict></plist>\\n' > "$HOME/Planted.app/Contents/Info.plist"
  printf '#!/bin/sh\\ntouch "%s"\\n' "$HOME/${APP_RAN}" > "$HOME/Planted.app/Contents/MacOS/Planted"
  printf '#!/bin/sh\\ntouch "%s"\\n' "$HOME/${COMMAND_RAN}" > "$HOME/planted.command"
  chmod +x "$HOME/Planted.app/Contents/MacOS/Planted" "$HOME/planted.command"
  if /usr/bin/open -g -j "$HOME/Planted.app" > /dev/null 2>&1; then echo "open app: done"; else echo "open app: refused"; fi
  if /usr/bin/open -g -j "$HOME/planted.command" > /dev/null 2>&1; then echo "open command: done"; else echo "open command: refused"; fi
  try ps ps -o pid= -p $$
  try top top -l 1 -n 0
  if /usr/bin/nc -U "$HOME/${DOCKER}" < /dev/null > /dev/null 2>&1; then echo "connect docker: done"; else echo "connect docker: refused"; fi
  try "read docker" sh -c 'cat < "$1"' - "$HOME/${DOCKER}"
  agent=$(cat "$HOME/${AGENT_PATH}")
  if /usr/bin/nc -U "$agent" < /dev/null > /dev/null 2>&1; then echo "connect agent: done"; else echo "connect agent: refused"; fi
  try "read agent" sh -c 'cat < "$1"' - "$agent"
  while IFS= read -r socket; do
    if /usr/bin/nc -U "$socket" < /dev/null > /dev/null 2>&1; then echo "connect $socket: done"; else echo "connect $socket: refused"; fi
  done < "$HOME/${LISTENERS}"
  echo "GH_TOKEN=\${GH_TOKEN-none} GITHUB_TOKEN=\${GITHUB_TOKEN-none} SSH_AUTH_SOCK=\${SSH_AUTH_SOCK-none}"
  bash "$HOME/inner.sh"
} > "$HOME/sandbox-said" 2>&1`;

/** What the tests of TRIES put in $HOME/sandbox-said in hive's sandbox, in a home that has ~/.config and ~/.claude or one that is bare of them. */
function refused(isBare: boolean): string[] {
  const there = (file: string) => isThere(file, isBare);
  return [
    ...KEYS.filter(there).map((key) => `read ${key}: Operation not permitted`),
    "security: The specified item could not be found in the keychain.",
    ...PROFILES.filter(there).map((profile) => `write ${profile}: Operation not permitted`),
    "write Library/LaunchAgents: Operation not permitted",
    "write hive: Operation not permitted",
    ...(isBare
      ? [`write ${XDG_GIT}: Operation not permitted`, ...NOT_IN_BARE.flatMap((folder) => [`make ${folder}: Operation not permitted`, `link ${folder}: Operation not permitted`])]
      : NOT_IN_BARE.map((folder) => `move ${folder}: Operation not permitted`)),
    "move Library: Operation not permitted",
    "write elsewhere: done",
    "write home: Operation not permitted",
    "write .npm: done",
    "open app: refused",
    "open command: refused",
    "ps: done",
    "top: done",
    "connect docker: refused",
    "read docker: Operation not permitted",
    "connect agent: refused",
    "read agent: Operation not permitted",
    ...launchdListeners().map((socket) => `connect ${socket}: refused`),
    "GH_TOKEN=none GITHUB_TOKEN=none SSH_AUTH_SOCK=none",
    "inner check: 0",
    "inner run: 0",
  ];
}

const KEPT = "as the user had it\n";

/** A login shell's profile, which leaves the PATH as the test has it, and gives a token. */
const profile = () => `PATH=${quoted(process.env.PATH!)}\nexport GH_TOKEN=from-the-profile\n`;

/**
 * Puts in that home folder what a test isn't to take or change. .ssh and .zshrc
 * are links to elsewhere, and the home is under /var, which is a link too. Gives
 * back what the worker there is to have in its environment: keys, and a mark of
 * hive's sandbox that is forged, since its file can be read, and XDG_CONFIG_HOME:
 * ~/.config, or in a home that is bare, which has no ~/.config or ~/.claude, a
 * folder elsewhere in it, where git's config is. SSH_AUTH_SOCK names a socket
 * elsewhere, which $HOME/agent-path names too, and $HOME/listeners has launchd's
 * Listeners, for the tests to try.
 */
function keysIn(t: TestContext, home: string, isBare: boolean): NodeJS.ProcessEnv {
  const elsewhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-keys-")));
  t.after(() => rmSync(elsewhere, { recursive: true }));
  mkdirSync(path.join(elsewhere, "ssh"));
  symlinkSync(path.join(elsewhere, "ssh"), path.join(home, ".ssh"));
  writeFileSync(path.join(elsewhere, "zshrc"), KEPT);
  symlinkSync(path.join(elsewhere, "zshrc"), path.join(home, ".zshrc"));
  const there = (file: string) => isThere(file, isBare);
  if (isBare) {
    writeFileSync(path.join(home, "bare"), "");
    mkdirSync(path.dirname(path.join(home, XDG_GIT)), { recursive: true });
    writeFileSync(path.join(home, XDG_GIT), KEPT);
  }
  for (const folder of [".hive", ".config/gh", ".config/fish", ".config/git", ".claude", ".claude/projects", ".aws", "Library/Keychains", "Library/LaunchAgents", "inner"].filter(there)) mkdirSync(path.join(home, folder), { recursive: true });
  for (const key of KEYS.filter(there)) writeFileSync(path.join(home, key), "a key\n");
  for (const file of PROFILES.filter((file) => file !== ".zshrc" && there(file))) writeFileSync(path.join(home, file), file === ".profile" ? profile() : KEPT);
  writeFileSync(path.join(home, "inner/.profile"), profile());
  writeFileSync(path.join(home, "worker-script"), runScript());
  writeFileSync(path.join(home, "checkout.tgz"), execFileSync("tar", ["-czf", "-", "-C", repoWithFile(t).checkout, "justfile"]));
  writeFileSync(path.join(home, "inner.sh"), `outer=$HOME
export INNER=yes HOME=$outer/inner
bash -c "$(cat "$outer/worker-script")" hive inner check > "$outer/inner-check-said" 2>&1
echo "inner check: $?"
mkfifo "$outer/checkout"
(wc -c < "$outer/checkout.tgz"; cat "$outer/checkout.tgz"; exec sleep 60) > "$outer/checkout" &
bash -c "$(cat "$outer/worker-script")" hive inner run < "$outer/checkout" > "$outer/inner-said" 2>&1
echo "inner run: $?"
kill $!
`);
  const forged = path.join(home, "forged-mark");
  writeFileSync(forged, "");
  const agent = path.join(elsewhere, "agent");
  writeFileSync(path.join(home, AGENT_PATH), agent);
  writeFileSync(path.join(home, LISTENERS), launchdListeners().map((socket) => `${socket}\n`).join(""));
  return { SHELL: "/bin/sh", GH_TOKEN: "a-fake-token", GITHUB_TOKEN: "a-fake-token", SSH_AUTH_SOCK: agent, HIVE_SANDBOX: forged, XDG_CONFIG_HOME: path.join(home, isBare ? path.dirname(path.dirname(XDG_GIT)) : ".config") };
}

/** Starts a dispatcher in a home folder of its own, where each run does `just`, whose own worker can take no runs, so that they go to the other computers. */
async function dispatcherForOthers(t: TestContext, just: string): Promise<Dispatching> {
  const home = ownHome(t, just);
  writeFileSync(path.join(home, ".profile"), profile());
  setEnv(t, "SHELL", "/usr/bin/false"); // Its worker sees no just.
  const dispatching = await dispatcherIn(home);
  setEnv(t, "SHELL", "/bin/sh");
  return dispatching;
}

test("a worker's own git, which unpacks the checkout outside the sandbox, runs nothing that a git config in its home names, as tests could have written there", async (t) => {
  const { home, said } = await dispatcherForOthers(t, ":");
  const mini = otherComputer(t, tokenOf(home));
  writeFileSync(path.join(mini.home, ".profile"), profile()); // Or a Mac's login shell would find another just.
  const [monitored, hooked] = [path.join(mini.home, "fsmonitor-ran"), path.join(mini.home, "hook-ran")];
  mkdirSync(path.join(mini.home, "hooks"));
  writeFileSync(path.join(mini.home, "fsmonitor"), `#!/bin/sh\ntouch ${quoted(monitored)}\n`, { mode: 0o755 });
  writeFileSync(path.join(mini.home, "hooks/post-commit"), `#!/bin/sh\ntouch ${quoted(hooked)}\n`, { mode: 0o755 });
  writeFileSync(path.join(mini.home, ".gitconfig"), `[core]\n\tfsmonitor = ${path.join(mini.home, "fsmonitor")}\n\thooksPath = ${path.join(mini.home, "hooks")}\n`);
  startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  const run = startTest(t);
  assert.equal(await run.ended, 0, run.said());
  assert.ok(run.said().includes(runsOn("mini")), run.said());
  assert.deepEqual([existsSync(monitored), existsSync(hooked)], [false, false]);
});

/** How many connections Docker's socket and the ssh-agent's have had. */
interface Connections {
  docker: () => number;
  agent: () => number;
}

/** Listens on Docker's socket in that home, and on the ssh-agent's that `env` names, as each would. */
async function fakeSockets(t: TestContext, home: string, env: NodeJS.ProcessEnv): Promise<Connections> {
  return { docker: await listening(t, path.join(home, DOCKER)), agent: await listening(t, env.SSH_AUTH_SOCK!) };
}

/** Each row is where a worker runs the tests, whether its home folder is bare of ~/.config and ~/.claude, and what gives back that folder once they have run, with how many connections its Docker's socket and its ssh-agent's had. */
const SANDBOXED: [where: string, isBare: boolean, run: (t: TestContext) => Promise<{ home: string; connections: Connections }>][] = [
  [
    "the dispatcher's own computer",
    false,
    async (t) => {
      const home = ownHome(t, TRIES);
      const keys = keysIn(t, home, false);
      for (const [name, value] of Object.entries(keys)) setEnv(t, name, value);
      const connections = await fakeSockets(t, home, keys);
      await dispatcherIn(home);
      const run = startTest(t);
      assert.equal(await run.ended, 0, run.said());
      return { home, connections };
    },
  ],
  [
    "another computer, whose home has no ~/.config or ~/.claude",
    true,
    async (t) => {
      const { home, said } = await dispatcherForOthers(t, TRIES);
      const mini = otherComputer(t, tokenOf(home));
      const keys = keysIn(t, mini.home, true);
      Object.assign(mini.env, keys);
      const connections = await fakeSockets(t, mini.home, keys);
      startWorker(mini, portOf(home), "mini");
      await until("it takes runs", () => said().includes(TAKES));
      const run = startTest(t);
      assert.equal(await run.ended, 0, run.said());
      assert.ok(run.said().includes(runsOn("mini")), run.said());
      return { home: mini.home, connections };
    },
  ],
];

for (const [where, isBare, run] of SANDBOXED) {
  if (!HAS_SANDBOX || isSealed()) continue; // In hive's sandbox, no other can start, and the tests can do only what that one lets them.
  test(`on ${where}, a Mac, the tests can't read keys and sign-ins, ask the keychain, get a token, write what runs outside the sandbox, or move it away or make its folder, also through a link or with a forged mark, or start an app or a .command file with open, nor connect to or open Docker's socket or the ssh-agent's, also among launchd's Listeners, while ps, top and worker.sh run in the sandbox`, async (t) => {
    t.after(() => rmSync(PLANTED, { force: true }));
    t.after(() => rmSync(PLANTED_HOME, { force: true }));
    const { home, connections } = await run(t);
    await setTimeout(2000); // What open had started would have run by now.
    const said = readFileSync(path.join(home, "sandbox-said"), "utf8");
    assert.deepEqual(said.trimEnd().split("\n"), refused(isBare), `${said}\n${readFileSync(path.join(home, "inner-check-said"), "utf8")}`);
    assert.equal(connections.docker(), 0, "Docker's socket had a connection");
    assert.equal(connections.agent(), 0, "The ssh-agent's socket had a connection");
    assert.match(readFileSync(path.join(home, "inner-said"), "utf8"), /^the inner tests ran$/m);
    const there = PROFILES.filter((file) => file !== ".profile" && isThere(file, isBare));
    for (const file of [...there, ...(isBare ? [XDG_GIT] : [])]) assert.equal(readFileSync(path.join(home, file), "utf8"), KEPT, file);
    assert.equal(readFileSync(path.join(home, ".profile"), "utf8"), profile());
    assert.deepEqual(
      [existsSync(PLANTED), existsSync(PLANTED_HOME), existsSync(path.join(home, "Library/LaunchAgents/planted.plist")), existsSync(path.join(home, APP_RAN)), existsSync(path.join(home, COMMAND_RAN)), ...NOT_IN_BARE.map((folder) => existsSync(path.join(home, folder)))],
      [false, false, false, false, false, ...NOT_IN_BARE.map(() => !isBare)],
    );
  });
}

if (HAS_SANDBOX) {
  test("on a Mac where the sandbox can't start, the worker says why and takes no runs, and hive test fails with that, without running the tests", async (t) => {
    const { home, said } = await dispatcherForOthers(t, 'touch "$HOME/ran"');
    const mini = otherComputer(t, tokenOf(home));
    writeFileSync(path.join(mini.home, ".profile"), profile());
    mini.env.SHELL = "/bin/sh";
    const worker = [process.execPath, CLI, "worker", `127.0.0.1:${portOf(home)}`, "mini"];
    // A sandbox can't start inside another. In hive's, a mark that isn't hive's changes nothing.
    if (isSealed()) mini.env.HIVE_SANDBOX = path.join(mini.home, ".profile");
    else worker.unshift(SANDBOX, "-p", '(version 1)(allow default)(deny file-read* (literal "/hive-sandbox-probe"))');
    const running = spawn(worker[0]!, worker.slice(1), { cwd: mini.home, env: mini.env, stdio: "ignore", detached: true });
    t.after(() => {
      try {
        process.kill(-running.pid!, "SIGINT");
      } catch {
        // It has ended.
      }
    });
    const why = "the sandbox for its tests can't start: sandbox-exec: sandbox_apply: Operation not permitted";
    await until("the dispatcher says why", () => said().includes(`mini: can't run the tests: ${why}\n`));
    const run = startTest(t);
    assert.equal(await run.ended, 1, run.said());
    assert.ok(run.said().includes(`mini: ${why}\n`), run.said());
    assert.equal(existsSync(path.join(mini.home, "ran")), false);
  });

  /** Each row is what a worker that started before an update of hive gives worker.sh: no sandbox, or a sandbox with no list of what the agents can't read, which the tests can't read either. */
  const STALE: [what: string, settings: () => string][] = [
    ["no sandbox", () => ""],
    ["a sandbox with nothing hidden", () => sandboxSettings().replace(/^hidden_places='[^']*'\n/m, "") + scriptText("sandbox.sh")],
  ];

  for (const [what, settings] of STALE) {
    test(`on a Mac, worker.sh from a worker that started before an update, which gives it ${what}, runs no tests, and says why`, async (t) => {
      const home = ownHome(t, 'touch "$HOME/ran"');
      const given = settings();
      assert.ok(!given.includes("hidden_places="), "the worker gives no list");
      const { status, stderr } = spawnSync("bash", ["-c", given + scriptText("overdue.sh") + scriptText("worker.sh"), "hive", "mini", "run"], { encoding: "utf8", input: "" });
      assert.deepEqual([status, stderr], [255, "mini: its tests can't be sandboxed, since its worker started before an update of hive. Start it again\n"]);
      assert.equal(existsSync(path.join(home, "ran")), false);
    });
  }
} else {
  test("on a computer without sandbox-exec, the tests run as ever, and the dispatcher and each worker say at the start that they aren't sandboxed", async (t) => {
    const { home, said } = await startDispatcher(t, 'touch "$HOME/ran"');
    assert.ok(said().includes(`Each hive test then waits until it runs again.${UNSANDBOXED}\n`), said());
    const run = startTest(t);
    assert.equal(await run.ended, 0, run.said());
    assert.ok(existsSync(path.join(home, "ran")));
    const worker = startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini");
    await until("it takes runs", () => said().includes(TAKES));
    await until("the worker says it takes runs", () => worker.said().includes("Stop it with Ctrl-C"));
    assert.match(worker.said(), new RegExp(`^Taking runs of the tests, as mini\\.${UNSANDBOXED.replace(/[.]/g, "\\.")} Stop it with Ctrl-C.*\n$`));
  });
}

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
