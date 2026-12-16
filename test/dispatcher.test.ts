import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { dispatch } from "../src/dispatcher.ts";
import { DISPATCHING, HOST, asText, dispatcherFile } from "../src/reach.ts";
import { lock, lockRun, noteRoutine, saveRun } from "../src/store.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CLI, LIMIT, RUNS_HERE, WAITS, hiveTest, logOf, ownHome, repoWithFile, startDispatcher, startTest, uses } from "./dispatching.ts";
import type { Started } from "./dispatching.ts";
import { KEY, commitAll, newRun, setEnv, until } from "./fake-claude.ts";
import { remember } from "./leftovers.ts";

/** A test that fails when it isn't done in time. Each one here waits for other processes, and one that never did what it waits for would hold up the whole run. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: LIMIT }, work);

/**
 * Tests that say in the home folder that they began, with a process that they
 * started, and go on until a file there lets them end. Each checkout has its name
 * in a file. That process has none of their output, which would stay open for as
 * long as it goes on, and they stop it when they end by themselves.
 */
const NAMED = `n=$(cat name)
sleep 60 < /dev/null > /dev/null 2>&1 & started=$!
echo $started > "$HOME/$n.new"
mv "$HOME/$n.new" "$HOME/$n"
until [ -e "$HOME/go-$n" ]; do sleep 0.05; done
kill $started
echo "$n is done"`;

/** A card's worktree where a step is running, with a file that has `name`, which isn't committed. */
function cardAt(t: TestContext, name: string): { repo: string; folder: string } {
  const { checkout: repo } = repoWithFile(t);
  const { folder } = makeWorktree(repo, "A card");
  saveRun(newRun("A card", folder));
  t.after(lockRun(folder)!);
  writeFileSync(path.join(folder, "name"), name);
  return { repo, folder };
}

/** A step's run of hive test, whose tests are NAMED. */
interface Named extends Started {
  name: string;
  repo: string;
}

function startNamed(t: TestContext, name: string): Named {
  const { repo, folder } = cardAt(t, name);
  return { name, repo, ...startTest(t, folder) };
}

/** Starts a run for each name, one after another. The first has begun by then, and the others wait. */
async function startAll(t: TestContext, home: string, names: string[]): Promise<Named[]> {
  const runs: Named[] = [];
  for (const name of names) {
    const run = startNamed(t, name);
    await until(`${name} ${runs.length === 0 ? "runs" : "waits"}`, () => (runs.length === 0 ? existsSync(path.join(home, name)) : run.said() === WAITS));
    runs.push(run);
  }
  return runs;
}

const isGoing = (pid: string | number) => spawnSync("kill", ["-0", String(pid)]).status === 0;

/** The process that the tests called `name` have started. */
const startedBy = (home: string, name: string) => readFileSync(path.join(home, name), "utf8").trim();

const letEnd = (home: string, name: string) => writeFileSync(path.join(home, `go-${name}`), "");

/** The dispatcher's rows, as the queue of each run and how it stands. */
function rowsIn(home: string): string[][] {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const table = new DatabaseSync(path.join(home, ".hive/dispatcher/runs.db"), { readOnly: true });
  try {
    return table.prepare("SELECT agent_id, status FROM runs ORDER BY id").all().map(({ agent_id: agent, status }) => [String(agent), String(status)]);
  } finally {
    table.close();
  }
}

test("with a dispatcher running, hive test has its worker run the tests in a fresh folder, on the checkout as it stands, and shows, counts and logs them as ever", async (t) => {
  setEnv(t, "LINEAR_API_KEY", KEY);
  setEnv(t, "HIVE_TESTS_ON", "mini"); // Which is ignored.
  const just = 'env > "$HOME/env"; git status --porcelain; git log --format=%s; ls; cat kept "a new file"; printf "\\377\\n"; echo "a warning" >&2; echo passed >> "$HIVE_TESTS_REPORT"; until [ -e "$HOME/go" ]; do sleep 0.05; done; exit 3';
  const { home, process: dispatcher, said } = await startDispatcher(t, just);
  const { repo, folder } = cardAt(t, "a");
  writeFileSync(path.join(folder, ".gitignore"), "ignored\n");
  for (const name of ["kept", "gone"]) writeFileSync(path.join(folder, name), "as committed\n");
  commitAll(folder);
  rmSync(path.join(folder, "gone"));
  for (const name of ["kept", "a new file", "ignored"]) writeFileSync(path.join(folder, name), `${name}, not committed\n`);

  const tests = spawn(process.execPath, [CLI, "test"], { cwd: folder, stdio: ["ignore", "pipe", "pipe"] });
  let [stdout, stderr] = ["", ""];
  tests.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("latin1")));
  tests.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
  const ended = once(tests, "close");
  await until("the output shows while the tests run", () => stdout.endsWith("\xff\n"));
  writeFileSync(path.join(home, "go"), "");
  assert.deepEqual(await ended, [3, null]);
  assert.equal(stdout, "The checkout as it stood\na new file\njustfile\nkept\nname\nkept, not committed\na new file, not committed\n\xff\n");
  assert.equal(stderr.replace(WAITS, ""), "a warning\n"); // The worker may not have asked for a run yet.
  assert.deepEqual(readdirSync(path.join(home, "hive-tests")), [], "it leaves nothing there");
  assert.deepEqual(logOf(repo).map(({ step, event, on, tests: count, uncommitted }) => [step, event, on, count, uncommitted]), [["plan/tests", "started", undefined, undefined, true], ["plan/tests", "failed", undefined, 1, true]]);
  const [use, ...more] = uses();
  assert.deepEqual([use!.on, use!.passed, use!.tests, use!.card, typeof use!.waited, typeof use!.cpu, more], [undefined, false, 1, { id: null, title: "A card" }, "number", "number", []]);

  const token = path.join(home, ".hive/dispatcher/token");
  assert.equal(statSync(token).mode & 0o777, 0o600);
  const environment = readFileSync(path.join(home, "env"), "utf8");
  for (const [what, text] of Object.entries({ "the dispatcher": said(), "hive test": stdout + stderr, "the tests' environment": environment })) {
    assert.ok(!text.includes(readFileSync(token, "utf8")), `${what} has no token`);
    assert.doesNotMatch(text, /Warning/);
  }
  assert.doesNotMatch(environment, /LINEAR_API_KEY/, "nor a key that no agent is given");

  const second = spawnSync(process.execPath, [CLI, "dispatcher"], { cwd: home, encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  assert.equal(second.status, 1);
  assert.match(second.stderr, /^A dispatcher is running already on this computer/);
  assert.equal(dispatcher.exitCode, null);
});

test("each card has a queue, and each checkout where the human runs the tests, while a routine's runs go past them", async (t) => {
  const { home } = await startDispatcher(t, "exit 0");
  const { repo, folder } = cardAt(t, "a");
  assert.equal(hiveTest(folder).status, 0);
  rmSync(path.join(repo, ".git/worktrees/a-card/hive-run.lock")); // No step runs there any more.
  assert.equal(hiveTest(folder).status, 0);
  assert.equal(hiveTest(repo).status, 0);
  const rows = rowsIn(home);
  assert.equal(new Set(rows.map(([queue]) => queue)).size, 3);
  assert.deepEqual(rows.map(([, status]) => status), ["passed", "passed", "passed"]);
  const kept = path.join(home, "kept");
  mkdirSync(kept);
  noteRoutine(repo, { name: "flaky-tests", kept });
  const { status, stdout, stderr } = hiveTest(repo);
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, /^Run 1 passed, in \d+ seconds?\. All that it printed is in \.hive-runs\/run-1\.txt\.\n$/);
  assert.deepEqual(rowsIn(home), rows);
});

test("a worker that was told that nothing waits yet asks again, and gets a run at once", async (t) => {
  const home = ownHome(t, "exit 0");
  const stop = new AbortController();
  let port = 0;
  t.after(() => stop.abort()); // Or it would keep this file's process going when the test fails.
  const running = dispatch(0, { listening: (own) => (port = own) }, stop.signal, 50);
  await until("it can take runs", () => port > 0);
  await setTimeout(1500); // It has asked many times.
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0, said());
  const [rows, { waited }] = [rowsIn(home), uses().at(-1)!];
  stop.abort();
  await running;
  assert.deepEqual([rows.map(([, status]) => status), waited], [["passed"], 0]);
});

/**
 * NAMED, where the tests called a also start a process that leaves another one,
 * in a group of its own, and ends. They note that one too before they say that
 * they began. They report nothing, so no other rule ends them.
 */
const LEAVES = `if [ "$(cat name)" = a ]; then
  "${process.execPath}" -e 'const left = require("node:child_process").spawn("sleep", ["300"], { detached: true, stdio: "ignore" }); left.unref(); console.log(left.pid); setTimeout(() => {}, 3000)' > "$HOME/left.new"
  mv "$HOME/left.new" "$HOME/left"
fi
${NAMED}`;

const MINUTE = 60_000;

test("a run that a worker has had for 1 hour is ended as timed out, with all that it started, and the next one has an hour from when it starts", async (t) => {
  const home = ownHome(t, LEAVES);
  const began = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: began }); // The dispatcher is in this process, and all else goes by the real time.
  const stop = new AbortController();
  let port = 0;
  t.after(() => stop.abort());
  const running = dispatch(0, { listening: (own) => (port = own) }, stop.signal);
  await until("it can take runs", () => port > 0);
  const [a, b] = (await startAll(t, home, ["a", "b"])) as [Named, Named];
  const left = [startedBy(home, "a"), startedBy(home, "left")];
  remember(...left.map(Number));

  t.mock.timers.setTime(began + 59 * MINUTE);
  await setTimeout(2500); // The dispatcher has looked again.
  assert.deepEqual([a.process.exitCode, ...left.map(isGoing)], [null, true, true]);

  t.mock.timers.setTime(began + 60 * MINUTE);
  await until("the run ends", () => a.process.exitCode !== null);
  assert.equal(await a.ended, 1);
  assert.equal(a.said().replace(WAITS, ""), "The run went on for 1 hour. So hive ended it as failed, with all that it started.\n");
  await until("the next one runs", () => existsSync(path.join(home, "b")));
  assert.deepEqual(left.map(isGoing), [false, false]);
  assert.deepEqual(logOf(a.repo).map(({ event }) => event), ["started", "failed"]);
  assert.equal(uses().length, 0, "it isn't counted");

  await setTimeout(2500);
  assert.equal(b.process.exitCode, null, "its hour in the queue doesn't count");
  letEnd(home, "b");
  assert.equal(await b.ended, 0, b.said());
  assert.deepEqual(rowsIn(home).map(([, status]) => status), ["timed out", "passed"]);
  stop.abort();
  await running;
});

/** Each row is how hive test ends early, and where its run is then. */
const CUT_SHORT: ["SIGTERM" | "SIGKILL", which: "waits" | "runs"][] = [
  ["SIGTERM", "waits"],
  ["SIGKILL", "waits"],
  ["SIGTERM", "runs"],
  ["SIGKILL", "runs"],
];

for (const [signal, which] of CUT_SHORT) {
  test(`${signal} for a hive test that ${which} cancels its run, and the worker goes on to the next one`, async (t) => {
    const { home } = await startDispatcher(t, NAMED);
    const [a, b, c] = (await startAll(t, home, ["a", "b", "c"])) as [Named, Named, Named];
    const [own, others] = which === "runs" ? [a, [b, c]] : [b, [a, c]];
    remember();
    own.process.kill(signal);
    assert.equal(await own.ended, signal === "SIGTERM" ? 1 : null);
    assert.equal(own.said().replace(WAITS, ""), "", "it ends with no error of its own");
    if (signal === "SIGTERM") assert.ok(!existsSync(path.join(own.repo, ".git/worktrees/a-card/hive-tests.lock")), "it has cleared up after itself");
    if (which === "runs") await until("its tests have stopped", () => !isGoing(startedBy(home, "a")));
    for (const { name, ended, said } of others) {
      await until(`${name} runs`, () => existsSync(path.join(home, name)));
      letEnd(home, name);
      assert.equal(await ended, 0);
      assert.ok(said().endsWith(`${name} is done\n`), said());
    }
    assert.equal(existsSync(path.join(home, "b")), which === "runs", "a run that was cancelled as it waited never starts");
    assert.deepEqual(rowsIn(home).map(([, status]) => status), [a, b, c].map((run) => (run === own ? "cancelled" : "passed")));
    assert.deepEqual(logOf(own.repo).map(({ event }) => event), ["started"]);
    assert.equal(uses().length, 2, "it isn't counted");
    assert.deepEqual(readdirSync(path.join(home, "hive-tests")), []);
  });
}

/** Each row is how the dispatcher ends. Ctrl-C reaches all that runs in its terminal. */
const ENDS: [how: string, end: (pid: number) => void, code: number | null][] = [
  ["is stopped with Ctrl-C", (pid) => process.kill(-pid, "SIGINT"), 130],
  ["is killed", (pid) => process.kill(pid, "SIGKILL"), null],
];

for (const [how, end, code] of ENDS) {
  test(`when the dispatcher ${how}, each hive test says so and fails, nothing is left running, and the next one runs the tests itself`, async (t) => {
    const { home, process: dispatcher, worker } = await startDispatcher(t, NAMED);
    const runs = await startAll(t, home, ["a", "b"]);
    const left = [worker(), startedBy(home, "a")];
    assert.deepEqual(left.map(isGoing), [true, true]);
    remember();
    const ended = once(dispatcher, "exit");
    end(dispatcher.pid!);
    for (const run of runs) {
      assert.equal(await run.ended, 1);
      assert.match(run.said(), /^The dispatcher has ended, and so the tests were stopped\./m);
    }
    assert.equal((await ended)[0], code);
    await until("nothing is left", () => !left.some(isGoing) && readdirSync(path.join(home, "hive-tests")).length === 0);
    assert.ok(!existsSync(path.join(home, "b")));
    assert.equal(uses().length, 0);

    letEnd(home, "a");
    assert.deepEqual(hiveTest(runs[0]!.checkout), { status: 0, stdout: "a is done\n", stderr: RUNS_HERE });
  });
}

/** Has this process pass for the dispatcher, in a home folder of its own, where it sends `begins` as the start of each answer and then does `then`. */
async function standIn(t: TestContext, begins: string, then: (answer: ServerResponse) => void): Promise<void> {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
  const server = createServer((request, answer) => {
    request.resume().on("end", () => {
      answer.writeHead(200, { "x-run": "1", "x-checkout": "here" });
      answer.write(begins);
      then(answer);
    });
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server.listen(0, HOST), "listening");
  writeFileSync(dispatcherFile("token"), "a token");
  writeFileSync(dispatcherFile("port"), String((server.address() as AddressInfo).port));
}

test("a connection to the dispatcher that is reset partway counts as its end", async (t) => {
  let reset = () => {};
  await standIn(t, asText({ waiting: true }), (answer) => (reset = () => void answer.socket!.resetAndDestroy()));
  const { said, ended } = startTest(t);
  await until("it has heard of its run", () => said() === WAITS);
  reset();
  assert.equal(await ended, 1);
  assert.equal(said(), `${WAITS}The dispatcher has ended, and so the tests were stopped. Run them again.\n`);
});

test("a worker that is stopped while it is still being sent a run ends with no error", async (t) => {
  let sending = false;
  await standIn(t, "half of the files", () => (sending = true));
  const worker = spawn(process.execPath, [path.join(import.meta.dirname, "../src/worker.ts")], { stdio: ["ignore", "pipe", "pipe", "ipc"] });
  let said = "";
  for (const output of [worker.stdout!, worker.stderr!]) output.on("data", (chunk: Buffer) => (said += chunk));
  // Not its own "close", which node never gives when it is this side that disconnects.
  const ended = Promise.all([once(worker, "exit"), once(worker.stdout!, "close"), once(worker.stderr!, "close")]);
  await until("it is being sent a run", () => sending);
  await setTimeout(500); // It has the start of the answer.
  worker.disconnect();
  const [how] = await ended;
  assert.deepEqual([how, said], [[0, null], ""]);
});

test("when the worker dies, its run fails with why, and another worker goes on to the next", async (t) => {
  const { home, said, worker } = await startDispatcher(t, NAMED);
  const [a, b] = (await startAll(t, home, ["a", "b"])) as [Named, Named];
  const first = worker();
  remember();
  process.kill(first, "SIGKILL");
  assert.equal(await a.ended, 1);
  const why = "The worker that ran the tests has died: SIGKILL ended it.";
  assert.ok(a.said().endsWith(`${why}\n`), a.said());
  assert.ok(said().includes(why), said());
  await until("the next one runs", () => existsSync(path.join(home, "b")));
  assert.ok(!isGoing(startedBy(home, "a")), "one run at a time, also then");
  letEnd(home, "b");
  assert.equal(await b.ended, 0);
  assert.notEqual(worker(), first);
  assert.deepEqual(rowsIn(home).map(([, status]) => status), ["failed", "passed"]);
});

test("a process that the tests leave with their output open keeps no other run waiting", async (t) => {
  // It ends by itself after a while, so that the test fails then, and doesn't hang, if the worker waits for it.
  const leaver = 'const left = require("node:child_process").spawn("sleep", ["30"], { detached: true, stdio: "inherit" }); left.unref(); console.log(left.pid)';
  const { home } = await startDispatcher(t, `"${process.execPath}" -e '${leaver}'`);
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0);
  const left = /^(\d+)$/m.exec(said())![1]!;
  const wasGoing = isGoing(left);
  spawnSync("kill", ["-KILL", left]);
  assert.ok(wasGoing, "the run ended first");
  assert.deepEqual(rowsIn(home).map(([, status]) => status), ["passed"]);
});

test("when the worker can't run the tests, hive test says why and fails, with no count", async (t) => {
  const { home } = await startDispatcher(t, "exit 0");
  writeFileSync(process.env.SHELL!, "#!/bin/sh\nexit 1\n");
  const { status, stderr } = hiveTest(repoWithFile(t).checkout);
  assert.equal(status, 1);
  assert.equal(stderr.replace(WAITS, ""), "this Mac: just isn't installed, or isn't on the PATH of a login shell\nThe tests couldn't be run.\n");
  assert.deepEqual([uses().length, rowsIn(home).map(([, how]) => how)], [0, ["failed"]]);
});

test("a request without the dispatcher's token does nothing", async (t) => {
  const { home, worker } = await startDispatcher(t, NAMED);
  const runs = await startAll(t, home, ["a", "b"]);
  const before = rowsIn(home);
  const port = readFileSync(path.join(home, ".hive/dispatcher/port"), "utf8");
  const token = readFileSync(path.join(home, ".hive/dispatcher/token"), "utf8");
  /** Each row is a route, with what would do something there. */
  const routes: [method: string, route: string, body?: string][] = [
    ["POST", "/runs?queue=mine&checkout=/tmp", "files"],
    ["GET", "/work?worker=1"],
    ["POST", `/runs/1/output?worker=${worker()}`, '{"out":"aGk="}\n{"code":0}\n'],
    ["GET", "/nothing"],
  ];
  const wrong = [undefined, "Bearer ", `Bearer ${"0".repeat(token.length)}`, token];
  for (const [method, route, body] of routes) {
    for (const authorization of wrong) {
      const answer = await fetch(`http://127.0.0.1:${port}${route}`, { method, ...(body === undefined ? {} : { body }), headers: authorization === undefined ? {} : { authorization } });
      assert.deepEqual([answer.status, await answer.text()], [401, ""], `${method} ${route}`);
    }
  }
  const right = await fetch(`http://127.0.0.1:${port}/nothing`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(right.status, 404, "with the token, it is heard");
  assert.deepEqual(rowsIn(home), before);
  for (const { name, ended, said } of runs) {
    letEnd(home, name);
    assert.equal(await ended, 0);
    assert.equal(said().replace(WAITS, ""), `${name} is done\n`);
  }
});

/** Each row is a HIVE_DISPATCHER_PORT that can't be used, and what hive dispatcher says. */
const PORTS: [what: string, port: (taken: number) => string, says: RegExp][] = [
  ["is no port", () => "70000", /^HIVE_DISPATCHER_PORT is to be a port, from 0 to 65535, and not 70000\.\n$/],
  ["something else listens on", String, /^The dispatcher can't listen on port \d+, since something else does\. Set HIVE_DISPATCHER_PORT to another port\.\n$/],
];

for (const [what, port, says] of PORTS) {
  test(`hive dispatcher says so and ends when its port ${what}`, async (t) => {
    const { home } = await startDispatcher(t, "exit 0");
    const taken = Number(readFileSync(path.join(home, ".hive/dispatcher/port"), "utf8"));
    setEnv(t, "HOME", ownHome(t, "exit 0"));
    setEnv(t, "HIVE_DISPATCHER_PORT", port(taken));
    const { status, stderr } = spawnSync(process.execPath, [CLI, "dispatcher"], { encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
    assert.equal(status, 1);
    assert.match(stderr, says);
  });
}
