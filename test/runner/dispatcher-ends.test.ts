// Starts hive: dispatcher, test
// Runs that end before their tests do: timed out, cut short by their hive test,
// left by a dispatcher that ends or is of an older hive, or by a worker that dies.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { dispatch } from "../../src/runner/dispatcher.ts";
import { DISPATCHING, HOST, OWN, asText, dispatcherFile } from "../../src/runner/reach.ts";
import { TURN_TAKEN, takeTurn } from "../../src/runner/turn.ts";
import { hiveFolder, save } from "../../src/files.ts";
import { git } from "../../src/git/git.ts";
import { lock } from "../../src/lock.ts";
import { HERE, LOST, NAMED, PINNED_AREA, RUNS_HERE, WAITS, cardAt, countedBefore, didFor, didIn, dispatchHere, hiveTest, isGoing, letEnd, logOf, ownHome, pinnedRepo, pinsTo, repoWithFile, rowsIn, startDispatcher, startTest, startedBy, uses } from "../dispatching.ts";
import type { Named } from "../dispatching.ts";
import { clonedRepo, commands, plantObject, setEnv, until } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { MINUTE, butTurns, startAll, test } from "./dispatcher-shared.ts";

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
  assert.equal(butTurns(a.said()), "The run went on for 1 hour. So hive ended it as failed, with all that it started.\n");
  await until("the next one runs", () => existsSync(path.join(home, "b")));
  assert.deepEqual(left.map(isGoing), [false, false]);
  assert.deepEqual(logOf(a.repo).map(({ event }) => event), ["started", "failed"]);
  assert.equal(uses().length, 0, "it isn't counted");

  await setTimeout(2500);
  assert.equal(b.process.exitCode, null, "its hour in the queue doesn't count");
  letEnd(home, "b");
  assert.equal(await b.ended, 0, b.said());
  assert.deepEqual(rowsIn(home).map(([, status]) => status), ["timed out", "passed"]);
  const did = ["Queued as one run", "Started on this Mac", "Queued as one run", "Timed out on this Mac, after 1 hour", "Started on this Mac", "Passed on this Mac"];
  assert.deepEqual(didFor(home, "a-card"), did.map((text) => `a-card: ${text}`));
  stop.abort();
  await running;
});

/** Each row is how hive test ends early, where its run is then, and whose that is. */
const CUT_SHORT: ["SIGTERM" | "SIGKILL", which: "waits" | "runs", whose: "by hand" | "for an agent"][] = [
  ["SIGTERM", "waits", "by hand"],
  ["SIGKILL", "waits", "by hand"],
  ["SIGTERM", "runs", "by hand"],
  ["SIGTERM", "runs", "for an agent"],
  ["SIGKILL", "runs", "by hand"],
];

for (const [signal, which, whose] of CUT_SHORT) {
  test(`${signal} for a hive test ${whose} that ${which} cancels its run, and the worker goes on to the next one`, async (t) => {
    const home = ownHome(t, NAMED);
    setEnv(t, "HIVE_FOR_AGENT", whose === "for an agent" ? "yes" : undefined);
    await dispatchHere(t, signal === "SIGKILL" ? { alone: 2000 } : {}); // One that is stopped says so, and needs no such time.
    const [a, b, c] = (await startAll(t, home, ["a", "b", "c"])) as [Named, Named, Named];
    const [own, others] = which === "runs" ? [a, [b, c]] : [b, [a, c]];
    remember();
    own.process.kill(signal);
    assert.equal(await own.ended, signal === "SIGTERM" ? 1 : null);
    assert.equal(butTurns(own.said()), "", "it ends with no error of its own");
    if (signal === "SIGTERM") assert.ok(!existsSync(path.join(own.repo, ".git/worktrees/a-card/hive-tests.lock")), "it has cleared up after itself");
    if (which === "runs") await until("its tests have stopped", () => !isGoing(startedBy(home, "a")));
    await until("its run is cancelled", () => rowsIn(home)[which === "runs" ? 0 : 1]![1] === "cancelled");
    for (const { name, ended, said } of others) {
      await until(`${name} runs`, () => existsSync(path.join(home, name)));
      letEnd(home, name);
      assert.equal(await ended, 0);
      assert.ok(said().endsWith(`${name} is done\n`), said());
    }
    assert.equal(existsSync(path.join(home, "b")), which === "runs", "a run that was cancelled as it waited never starts");
    assert.deepEqual(rowsIn(home).map(([, status]) => status), [a, b, c].map((run) => (run === own ? "cancelled" : "passed")));
    const [queued, started, passed, cancelled] = ["Queued as one run", "Started on this Mac", "Passed on this Mac", "Cancelled, since its hive test has ended"].map((text) => `a-card: ${text}`);
    const did = [queued, started, queued, queued, ...(which === "runs" ? [cancelled, started, passed, started, passed] : [cancelled, passed, started, passed])];
    assert.deepEqual(didFor(home, "a-card"), did);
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
  test(`when the dispatcher ${how}, each hive test waits for it until it is stopped, nothing is left running, and one that starts then runs the tests itself`, async (t) => {
    const { home, process: dispatcher, worker } = await startDispatcher(t, NAMED);
    const runs = await startAll(t, home, ["a", "b"]);
    const left = [worker(), startedBy(home, "a")];
    assert.deepEqual(left.map(isGoing), [true, true]);
    remember();
    const ended = once(dispatcher, "exit");
    end(dispatcher.pid!);
    for (const { said } of runs) await until("it waits", () => butTurns(said()) === LOST);
    assert.equal((await ended)[0], code);
    await until("nothing is left", () => !left.some(isGoing) && readdirSync(path.join(home, "hive-tests")).length === 0);
    assert.ok(!existsSync(path.join(home, "b")));

    letEnd(home, "c");
    assert.deepEqual(hiveTest(cardAt(t, "c").folder), { status: 0, stdout: "c is done\n", stderr: RUNS_HERE });
    for (const run of runs) {
      run.process.kill("SIGTERM");
      assert.equal(await run.ended, 1);
      assert.equal(butTurns(run.said()), LOST, "it ends with no error of its own");
    }
    assert.equal(uses().length, 1, "only the one that ran to its end is counted");
  });
}

/** Says that the dispatcher's own worker and one called mini are free, and that no run waits. */
const TWO_FREE = (answer: ServerResponse) => answer.writeHead(200).end(JSON.stringify({ workers: [{ name: "mini", state: "idle", why: null, since: 5, checkout: null }], waiting: [] }));

/** Has this process pass for the dispatcher, in a home folder of its own, where it sends `begins` as the start of each answer, when there is one, and then does `then`. `headers` has what else is in the answer to a request. A worker that only says how it stands is heard, and `state` answers who asks how the machines stand. */
async function standIn(t: TestContext, begins: string | null, then: (answer: ServerResponse, request: IncomingMessage) => void, headers: (request: IncomingMessage) => Record<string, string> = () => ({}), state = TWO_FREE): Promise<void> {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
  const server = createServer((request, answer) => {
    request.resume().on("end", () => {
      if (request.url!.startsWith("/work?") && !request.url!.includes("ready=")) return void answer.writeHead(204).end();
      if (request.method === "GET" && request.url!.split("?")[0] === "/state") return void state(answer);
      if (begins !== null) answer.writeHead(200, { "x-take": "1", "x-lease": "30000", "x-checkout": "here", ...headers(request) }).write(begins);
      then(answer, request);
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

/** Each row is when the connection to the dispatcher is reset, what that has answered by then, whether another run of all the tests goes on here meanwhile with no dispatcher, what hive test then says, and its exit code. */
const RESETS: [when: string, begins: string | null, isTaken: boolean, says: string, code: number][] = [
  ["before it has answered that it has the run, so the tests run here", null, false, RUNS_HERE, 0],
  ["before it has answered that it has the run, so the tests run here once another run of all the tests has ended", null, true, `${RUNS_HERE}${TURN_TAKEN}\n`, 0],
  ["once an older one, which can't go on with a run, has it", asText({ waiting: true }), false, `${WAITS}The dispatcher has ended, and so the tests were stopped. Run them again.\n`, 1],
];

for (const [when, begins, isTaken, says, code] of RESETS) {
  test(`the connection to the dispatcher is reset ${when}`, async (t) => {
    let reset: (() => void) | undefined;
    await standIn(t, begins, (answer) => (reset = () => void answer.socket!.resetAndDestroy()));
    const other = isTaken ? await takeTurn(assert.fail) : null;
    const { process: running, said, ended } = startTest(t);
    await until("it has heard what there is", () => reset !== undefined && said() === (begins === null ? "" : WAITS));
    reset!();
    if (other !== null) {
      await until("it waits for its turn", () => said() === says);
      await setTimeout(1500); // It has looked again.
      assert.equal(running.exitCode, null, "it still waits");
      other.free();
    }
    assert.equal(await ended, code);
    assert.equal(said(), says);
  });
}

const TOO_OLD = "The dispatcher runs an older hive, which can't run the tests by area. Start the dispatcher again, then run the tests again.\n";

const TOO_OLD_TO_PIN = TOO_OLD.replace("by area", "on the machine that an area is pinned to");

/** Each row is what the run is of, when the dispatcher is an older one, the headers by which each of its answers says what it knows, the requests whose answer says all that this hive needs, what hive test then says, and what it has asked for. A pinned run is of the one area that the repo's hive.yaml pins to mini. */
const OLDER: [of: "areas" | "a pinned area", when: string, older: Record<string, string>, knows: string[], says: string, asks: string[]][] = [
  ["areas", "takes a run", {}, [], TOO_OLD, ["POST /runs", "DELETE /runs/7"]],
  ["areas", "is there after a newer one that took a run", {}, ["POST"], `${WAITS}${LOST}${TOO_OLD}`, ["POST /runs", "GET /runs/7", "DELETE /runs/7"]],
  ["a pinned area", "takes a run", { "x-areas": "yes" }, [], `${pinsTo("mini")}${TOO_OLD_TO_PIN}`, ["POST /runs", "DELETE /runs/7"]],
  ["a pinned area", "is there after a newer one that took a run", { "x-areas": "yes" }, ["POST"], `${pinsTo("mini")}${WAITS}${LOST}${TOO_OLD_TO_PIN}`, ["POST /runs", "GET /runs/7", "DELETE /runs/7"]],
];

for (const [of, when, older, knows, says, asks] of OLDER) {
  test(`hive test with ${of} cancels its run and says why when a dispatcher of an older hive ${when}`, async (t) => {
    const asked: string[] = [];
    const sent = new Set<string | undefined>();
    const answers = (answer: ServerResponse, { method, url, headers }: IncomingMessage) => {
      asked.push(`${method} ${url!.split("?")[0]}`);
      sent.add(headers.authorization);
      answer.end();
    };
    await standIn(t, asText({ waiting: true }), answers, ({ method }) => ({ "x-run": "7", ...older, ...(knows.includes(method!) ? { "x-areas": "yes", "x-pinned": "yes" } : {}) }));
    const { said, ended } = of === "areas" ? startTest(t, undefined, "tests", "step") : startTest(t, pinnedRepo(t, "mini").checkout, PINNED_AREA);
    assert.equal(await ended, 1);
    assert.deepEqual([said(), asked], [says, asks]);
    assert.deepEqual([...sent], ["Bearer a token"], "the only token that an older dispatcher has");
  });
}

/** Each row is what a dispatcher of an older hive knows, the headers by which it says so, and what it is asked for: the rest is handed in only when it takes the pinned area as one. */
const OLDER_THAN_WITHOUT: [knows: string, headers: Record<string, string>, asks: string[]][] = [
  ["neither pins nor TEST_WITHOUT", { "x-areas": "yes", "x-shards": "yes" }, ["DELETE /runs/1", "POST /runs"]],
  ["pins, but not TEST_WITHOUT", { "x-areas": "yes", "x-shards": "yes", "x-pinned": "yes" }, ["DELETE /runs/1", "DELETE /runs/2", "POST /runs", "POST /runs"]],
];

for (const [knows, headers, asks] of OLDER_THAN_WITHOUT) {
  test(`hive test with the folder of a pinned area cancels all of its runs and says why when a dispatcher of an older hive takes them that knows ${knows}`, async (t) => {
    const asked: string[] = [];
    const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
      asked.push(`${method} ${url!.split("?")[0]}`);
      answer.end();
    };
    let runs = 0;
    await standIn(t, asText({ waiting: true }), answers, ({ method }) => ({ ...(method === "POST" ? { "x-run": String(++runs) } : {}), ...headers }));
    const { said, ended } = startTest(t, pinnedRepo(t, "mini").checkout, "herdr");
    assert.equal(await ended, 1);
    assert.ok(said().startsWith(pinsTo("mini")) && said().endsWith(TOO_OLD_TO_PIN), said());
    assert.deepEqual(asked.filter((one) => !one.startsWith("GET ")).sort(), asks);
  });
}

test("hive test cancels its shards and says why when a dispatcher of an older hive takes them", async (t) => {
  const asked: string[] = [];
  const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
    asked.push(`${method} ${url!.split("?")[0]}`);
    answer.end();
  };
  await standIn(t, asText({ waiting: true }), answers, () => ({ "x-run": "7", "x-areas": "yes" }));
  countedBefore(600);
  const { said, ended } = startTest(t, repoWithFile(t, 2).checkout);
  assert.equal(await ended, 1);
  assert.match(said(), /The dispatcher runs an older hive, which can't run the tests in shards\. Start the dispatcher again, then run the tests again\.\n$/);
  assert.ok(asked.includes("DELETE /runs/7"), asked.join(", "));
});

test("with test-shards, a run of all the tests goes as one when the dispatcher can't say which machines are free, and hive test says why", async (t) => {
  const asked: URL[] = [];
  const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
    if (method === "POST") asked.push(new URL(url!, "http://dispatcher"));
    answer.end();
  };
  await standIn(t, `${asText({ running: true })}${asText({ code: 0 })}`, answers, () => ({ "x-run": "7" }), (answer) => answer.writeHead(500).end());
  countedBefore(600);
  const { said, ended } = startTest(t, repoWithFile(t, 2).checkout);
  assert.equal(await ended, 0, said());
  assert.deepEqual(said().match(/^The tests run as .*$/gm), ["The tests run as one, since the dispatcher can't say which machines are free: The dispatcher didn't say how its machines stand. It answered with 500."]);
  assert.deepEqual(asked.map(({ pathname, searchParams }) => [pathname, searchParams.get("shard")]), [["/runs", null]], "one run reached the queue, and it is no shard");
});

const CANT_SAY = "the dispatcher couldn't say which machines are free";

/** Says that the dispatcher's own worker, which is the only one, stands so. */
const ONLY_OWN = (stands: object) => (answer: ServerResponse) => answer.writeHead(200).end(JSON.stringify({ workers: [{ name: OWN, why: null, since: 5, checkout: null, ...stands }], waiting: [] }));

/** Each row is why a run that wanted more shards goes as one, what comes of the question how the dispatcher's machines stand, why the dispatcher is told that it goes so, and what hive test says of it, or null for nothing. */
const NO_STATE: [why: string, state: typeof TWO_FREE, told: string, says: string | null][] = [
  ["the dispatcher answers with 500", (answer) => answer.writeHead(500).end(), CANT_SAY, "The tests run as one, since the dispatcher can't say which machines are free: The dispatcher didn't say how its machines stand. It answered with 500."],
  ["the dispatcher has just ended", (answer) => {
    rmSync(dispatcherFile("lock"));
    return answer.destroy(); // The stand-in still takes the run, so that the test sees what is sent with it.
  }, CANT_SAY, null],
  ["the only machine is busy", ONLY_OWN({ state: "busy", isOff: false, isConnected: true }), "only 1 machine could take them", "The tests run as one, since only 1 machine could take them."],
  ["the only machine is switched off", ONLY_OWN({ state: "off", isOff: true, isConnected: true }), "no machine could take them now", "The tests run as one, since no machine could take them now."],
];

for (const [why, state, told, says] of NO_STATE) {
  test(`hive test tells the dispatcher how many shards its run wanted, and why it goes as one, when ${why}`, async (t) => {
    const asked: URLSearchParams[] = [];
    const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
      if (method === "POST") asked.push(new URL(url!, "http://dispatcher").searchParams);
      answer.end();
    };
    await standIn(t, `${asText({ running: true })}${asText({ code: 0 })}`, answers, () => ({ "x-run": "7" }), state);
    countedBefore(600);
    const { said, ended } = startTest(t, repoWithFile(t, 2).checkout);
    assert.equal(await ended, 0, said());
    assert.deepEqual(asked.map((query) => [query.get("shard"), query.get("wanted"), query.get("why")]), [[null, "6", told]]);
    assert.deepEqual(said().match(/^The tests run as .*$/gm), says === null ? null : [says]);
  });
}

const BY_TIME = "by how long they took before";
const BY_FILE = "as the repo's hive.yaml says";
const BY_MACHINES = "one for each machine that could take them";

/** A machine for each reason not to count, as the dispatcher says how it stands. */
const NOT_COUNTED = [
  { name: "off", state: "off", isOff: true, isConnected: true },
  { name: "off-and-busy", state: "busy", isOff: true, isConnected: true },
  { name: "lost-and-busy", state: "busy", isOff: false, isConnected: false },
  { name: "unreachable", state: "unreachable", why: "just isn't installed", isOff: false, isConnected: true },
  { name: "kept", state: "idle", isOff: false, isConnected: true, isKept: true },
];

/** How things stand in a row of SMALLEST where the machines that count aren't just all idle: what the title says of that, how many of them are busy, how many runs wait, the machines beside them, and what the dispatcher says of how it rents. */
interface Standing {
  what: string;
  busy?: number;
  waiting?: number;
  beside?: object[];
  renting?: object;
}

/** Each row is how many seconds the tests took before, as countedBefore takes them, the repo's test-shards, how many machines could take the run, how many shards the run goes as, and what decided that, or null when nothing is said of it. Then the level that the dispatcher says that it rents at, when it isn't of an older hive, and the areas that the run is of and how many tests they had, when it isn't of all the tests. Then what is at test/times.txt in the checkout, when anything is: what the title calls it, and the text of the list, or a folder. Then how things stand, when it isn't that those machines are idle and all that there is. */
const SMALLEST: [seconds: number | number[], testShards: number | boolean, machines: number, shards: number, why: string | null, given?: { level?: string; areas?: string[]; tests?: number; times?: [what: string, at: string | { folder: true }]; stands?: Standing }][] = [
  [149, true, 8, 1, null, { level: "low" }],
  [150, true, 8, 2, BY_TIME, { level: "low" }],
  [630, true, 8, 6, BY_TIME, { level: "low" }],
  [3200, true, 32, 32, BY_TIME, { level: "low" }],
  [630, false, 8, 1, null, { level: "low" }],
  [[1100, 640, 650, 620, 630], 32, 8, 6, BY_TIME, { level: "low" }], // The newest alone would give 11, and the mean 7.
  [[200, 900, 800, 300, 250, 5000], 32, 8, 3, BY_TIME, { level: "low" }], // The newest 5 give 300 seconds. The oldest 5 would give 800, and all 6 would give 550.
  [630, true, 3, 3, BY_MACHINES, { level: "low" }],
  [630, true, 3, 3, BY_MACHINES, { level: "low", stands: { what: "2 of them are busy and a run waits", busy: 2, waiting: 1 } }],
  [630, true, 3, 3, BY_MACHINES, { level: "low", stands: { what: "a machine for each reason not to count is there too", beside: NOT_COUNTED } }],
  [630, true, 3, 3, BY_MACHINES, { level: "low", stands: { what: "one of them is a spare", renting: { rented: 1, why: null, spare: 1 } } }],
  [630, 4, 8, 4, BY_FILE, { level: "low" }],
  [630, 4, 8, 4, BY_FILE, { level: "max" }],
  [630, 4, 8, 4, BY_FILE],
  [400, 4, 4, 4, BY_TIME, { level: "low" }],
  [630, 4, 4, 4, BY_FILE, { level: "low" }],
  [300, 32, 8, 3, BY_TIME, { level: "low", areas: ["runner", "card"], tests: 300 }],
  [90, 32, 8, 1, null, { level: "low", areas: ["runner", "card"], tests: 600 }],
  [600, 32, 8, 1, null, { level: "low", areas: ["runner/", "runner/a"], tests: 500, times: ["a list with one file, which both areas hold", "300.0 test/runner/a.test.ts\n"] }],
  [600, 32, 8, 2, BY_TIME, { level: "low", areas: ["runner", "card"], tests: 500, times: ["a list with one file in each area and one in no area of the run", "1.0 test/card/b.test.ts\n300.0 test/runner/a.test.ts\n1.0 test/watch/c.test.ts\n"] }],
  [200, 32, 8, 2, BY_TIME, { level: "low", areas: ["runner", "card"], tests: 500, times: ["a list with more files in the areas than that", "1.0 test/card/b.test.ts\n1.0 test/card/c.test.ts\n300.0 test/runner/a.test.ts\n"] }],
  [600, 32, 8, 6, BY_TIME, { level: "low", areas: ["runner", "card"], tests: 500, times: ["a folder in place of the list", { folder: true }] }],
  [600, 32, 8, 6, BY_TIME, { level: "low", areas: ["runner", "card"], tests: 500, times: ["a list with a bad line", "1.0 test/card/b.test.ts\n300.0 test/runner/a.test.ts\n165,4 test/a.test.ts\n"] }],
  [600, 32, 8, 6, BY_TIME, { level: "low", areas: ["runner", "card"], tests: 500, times: ["a list with no file in one of the areas", "300.0 test/runner/a.test.ts\n"] }],
  [600, 32, 8, 6, BY_TIME, { level: "low", times: ["a list with one file", "300.0 test/runner/a.test.ts\n"] }],
];

for (const [seconds, testShards, machines, n, why, { level, areas = [], tests, times, stands } = {}] of SMALLEST) {
  const of = areas.length === 0 ? "all the tests" : `areas that had ${tests} tests and`;
  test(`a run of ${of} that took ${[seconds].flat().join(", ")} seconds before goes as ${n === 1 ? "one" : `${n} shards`}, with test-shards: ${testShards}, ${machines} machines that could take it and a dispatcher that ${level === undefined ? "doesn't say its level" : `is at the level ${level}`}${times === undefined ? "" : `, and ${times[0]}`}${stands === undefined ? "" : `, while ${stands.what}`}`, async (t) => {
    const { busy = 0, waiting = 0, beside = [], renting } = stands ?? {};
    const shards: string[] = [];
    const told: (string | null)[] = [];
    let looks = 0;
    const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
      if (method === "POST") {
        const query = new URL(url!, "http://dispatcher").searchParams;
        shards.push(query.get("shard") ?? "none");
        told.push(query.get("why"));
      }
      answer.end();
    };
    const others = Array.from({ length: machines - 1 }, (_, i) => ({ name: `mini-${i + 1}`, state: i < busy ? "busy" : "idle" })); // The dispatcher's own is idle too, as in TWO_FREE.
    const workers = [...others, ...beside].map((one) => ({ why: null, since: 5, checkout: null, ...one }));
    const state = (answer: ServerResponse) => {
      looks++;
      return answer.writeHead(200).end(JSON.stringify({ workers, waiting: Array.from({ length: waiting }, () => "/tmp"), level, renting }));
    };
    await standIn(t, `${asText({ running: true })}${asText({ code: 0 })}`, answers, () => ({ "x-run": "7", "x-areas": "yes", "x-shards": "yes" }), state);
    countedBefore(seconds, areas, [], tests);
    const { checkout } = repoWithFile(t, testShards);
    if (times !== undefined) {
      const list = path.join(checkout, "test/times.txt");
      mkdirSync(path.dirname(list));
      if (typeof times[1] === "string") writeFileSync(list, times[1]);
      else mkdirSync(list);
    }
    const { said, ended } = startTest(t, checkout, ...areas);
    assert.equal(await ended, 0, said());
    assert.ok(!said().includes("times.txt"), `nothing is said of the list: ${said()}`);
    assert.deepEqual(shards.sort(), n === 1 ? ["none"] : Array.from({ length: n }, (_, i) => `${i + 1}/${n}`).sort());
    assert.deepEqual(said().match(/^The tests run as .*$/gm) ?? [], why === null ? [] : [`The tests run as ${n} shards, ${why}, and what they print shows once all have ended.`]);
    const fewer = why === BY_MACHINES ? `only ${n} machines could take them` : why === BY_FILE ? `test-shards in hive.yaml is ${n}` : null;
    assert.deepEqual(told, shards.map(() => fewer), "the dispatcher is told why it got fewer than it wanted");
    assert.equal(looks, n === 1 ? 0 : 1, "it asks how the machines stand only when it could split the run");
  });
}

/** Each row is why hive test can't split the tests into shards, or tell whether the one area that it runs is pinned, the repo's hive.yaml, or the real one and what was put in its place in git's objects, how the dispatcher's machines stand, what hive test prints, with signs for the control characters in it, and that area. */
const CANT_TELL: [why: string, file: string | { real: string; planted: string }, state: typeof TWO_FREE, says: RegExp, ...area: string[]][] = [
  ["a hive.yaml with a key that hive doesn't know, for a run of one area", '"a\\e[2Kb": 1\ntest-on: {tests: mini}\n', TWO_FREE, /^The tests run as one, since hive can't tell whether to run them in shards: .*\n- hive doesn't know the key a␛\[2Kb\n[^]*^The tests run with no area pinned, since hive can't tell which are: .*\n- hive doesn't know the key a␛\[2Kb$/m, "tests"],
  ["a hive.yaml with a key that hive doesn't know", '"a\\e[2Kb": 1\n', TWO_FREE, /^The tests run as one, since hive can't tell whether to run them in shards: .*\n- hive doesn't know the key a␛\[2Kb\n[^]*^The tests run with no area pinned, since hive can't tell which are: .*\n- hive doesn't know the key a␛\[2Kb$/m],
  ["a hive.yaml that doesn't match its hash", { real: "test-shards: 2\n", planted: "test-shards: 9\n" }, TWO_FREE, /^The tests run as one, since hive can't tell whether to run them in shards: The content of the blob [0-9a-f]{40} in git's objects doesn't match its hash, .* Run git fsck in the repo, .*\nThe tests run with no area pinned, since hive can't tell which are: The content of the blob [0-9a-f]{40} in git's objects doesn't match its hash, .* Run git fsck in the repo, .*$/m],
  ["a dispatcher whose answer isn't JSON", "test-shards: 2\n", (answer) => answer.writeHead(200).end("\u001b[2Kb"), /^The tests run as one, since the dispatcher can't say which machines are free: .*␛\[2Kb/m],
];

for (const [why, file, state, says, ...area] of CANT_TELL) {
  test(`why the tests run as one and with nothing pinned can't act on the terminal, with ${why}`, async (t) => {
    const asked: URLSearchParams[] = [];
    const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
      if (method === "POST") asked.push(new URL(url!, "http://dispatcher").searchParams);
      answer.end();
    };
    await standIn(t, `${asText({ running: true })}${asText({ code: 0 })}`, answers, () => ({ "x-run": "7", "x-areas": "yes" }), state);
    countedBefore(600);
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("justfile");
    commitToOrigin("hive.yaml", typeof file === "string" ? file : file.real);
    git(checkout, "pull", "--quiet");
    if (typeof file !== "string") plantObject(checkout, git(checkout, "rev-parse", "HEAD:hive.yaml"), "blob", file.planted);
    const { said, ended } = startTest(t, checkout, ...area);
    assert.equal(await ended, 0, said());
    assert.match(said(), says);
    assert.deepEqual(asked.map((query) => [query.get("shard"), query.get("pinned")]), [[null, null]]);
    assert.doesNotMatch(said(), /[^\P{Cc}\n\t]/u, "no control character is left but line breaks and tabs");
  });
}

/** Each row is what a run is of that isn't pinned, in a repo whose hive.yaml pins PINNED_AREA, and the areas that hive test is given for it. */
const NOT_PINNED: [of: string, ...areas: string[]][] = [
  ["an area inside the pinned one", `${PINNED_AREA}/deep`],
  ["an area with the name of something that every object has", "constructor"],
];

for (const [of, ...areas] of NOT_PINNED) {
  test(`a run of ${of} is handed in with no pin, and hive test says nothing of one`, async (t) => {
    const asked: (string | null)[] = [];
    const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
      if (method === "POST") asked.push(new URL(url!, "http://dispatcher").searchParams.get("pinned"));
      answer.end();
    };
    await standIn(t, `${asText({ running: true })}${asText({ code: 0 })}`, answers, () => ({ "x-run": "7", "x-areas": "yes", "x-pinned": "yes" }));
    const { said, ended } = startTest(t, pinnedRepo(t, "mini").checkout, ...areas);
    assert.equal(await ended, 0, said());
    assert.deepEqual([asked, said()], [[null], HERE]);
  });
}

const PINS_ONE = `test-on:\n  ${PINNED_AREA}: mini\n`;

/** A just whose test recipe takes no areas. */
const NO_AREAS = `[ "$1" != --dump ] || echo '{"recipes":{"test":{"parameters":[]}}}'`;

/** A just that can't read the justfile. */
const BROKEN = '[ "$1" != --dump ] || { echo "error: the justfile is broken" >&2; exit 1; }';

/** Says that only the dispatcher's own worker is there, and free. */
const ONE_FREE = ONLY_OWN({ state: "idle", isOff: false, isConnected: true });

/** The runs that hive test hands in for all the tests of a repo that pins PINNED_AREA, when the rest isn't split. */
const REST_AS_ONE = [`${PINNED_AREA} on mini`, `all without ${PINNED_AREA}`];

/** Those that it hands in for the folder that holds PINNED_AREA then. */
const HERDR_AS_ONE = [`${PINNED_AREA} on mini`, `herdr without ${PINNED_AREA}`];

/** What hive test says when it hands either in, and could have split the rest, but for this. */
const restAsOne = (why: string) => `${pinsTo("mini")}The other tests run as one, since ${why}\nThe tests go as 2 runs, and what they print shows once all have ended.\n`;

/** Has the history say that all the tests but PINNED_AREA took long enough before to be split. */
const ALL_BEFORE = () => countedBefore(600, [], [PINNED_AREA]);

/** Writes hive's history of the runs that it has counted, with a split run that passed, whose shards took so many seconds and had 250 tests each. It is of all the tests, or of what `of` says. */
function splitBefore(seconds: number[], of: { areas?: string[]; without?: string[] } = {}): void {
  const lines = seconds.map((took, i) => ({ time: "2026-12-20T10:00:00.000Z", repo: "repo", seconds: took, cpu: 900, passed: true, tests: 250, shard: `${i + 1}/${seconds.length}`, split: "before", ...of }));
  save(path.join(hiveFolder(), "compute.jsonl"), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
}

const IN_2 = "The tests run as 2 shards, as the repo's hive.yaml says, and what they print shows once all have ended.\n";

/** What hive test says after that when the shards of the last split run took 289, 61 and 62 seconds, so that the others took 61.5 on average. */
const WERE_UNEVEN = "The shards of the last such run were uneven: shard 1 of 3 took 289 seconds, and the others 62 on average.\n";

/** Each row is what a run is of, the repo's hive.yaml, the areas that hive test is given, each run that it hands in, in no order, and what it says first: the area and machine of each pin, or the whole of it, which has all that it says of pins and of uneven shards. Then the just that it finds, when that isn't the usual one, and how the dispatcher's machines stand, when that isn't TWO_FREE. Then what makes the history that hive has of earlier runs, when it has one, the text of test/times.txt in the checkout, when there is one, and whether an agent runs hive test, which is then told nothing of what just said. */
const WIDER: [of: string, file: string, areas: string[], runs: string[], says: [area: string, machine: string][] | string, given?: { just?: string; state?: typeof TWO_FREE; history?: () => void; times?: string; forAgent?: true }][] = [
  ["all the tests as one", PINS_ONE, [], [`${PINNED_AREA} on mini`, `all without ${PINNED_AREA}`], [[PINNED_AREA, "mini"]]],
  ["all the tests in 2 shards", `test-shards: 2\n${PINS_ONE}`, [], [`${PINNED_AREA} on mini`, `all without ${PINNED_AREA} shard 1/2`, `all without ${PINNED_AREA} shard 2/2`], [[PINNED_AREA, "mini"]], { history: ALL_BEFORE }],
  ["all the tests, with test-shards and no earlier run,", `test-shards: 2\n${PINS_ONE}`, [], REST_AS_ONE, restAsOne("hive has counted no run of these tests that passed, so it can't tell how long they take.")],
  ["the folder that holds the pinned area", PINS_ONE, ["herdr"], [`${PINNED_AREA} on mini`, `herdr without ${PINNED_AREA}`], [[PINNED_AREA, "mini"]]],
  ["the folder that holds the pinned area, with test-shards and no earlier run,", `test-shards: 2\n${PINS_ONE}`, ["herdr"], HERDR_AS_ONE, restAsOne("hive has counted no run of these tests that passed, so it can't tell how long they take.")],
  ["the folder that holds the pinned area, with test-shards and a history that can't be read,", `test-shards: 2\n${PINS_ONE}`, ["herdr"], HERDR_AS_ONE, restAsOne("hive can't read how long these tests took: EISDIR: illegal operation on a directory, read"), { history: () => mkdirSync(path.join(hiveFolder(), "compute.jsonl")) }],
  ["the folder that holds the pinned area, with test-shards and 600 seconds before, while 1 machine is free", `test-shards: 2\n${PINS_ONE}`, ["herdr"], HERDR_AS_ONE, restAsOne("only 1 machine could take them."), { state: ONE_FREE, history: () => countedBefore(600, ["herdr"], [PINNED_AREA]) }],
  ["the folder that holds the pinned area, with test-shards and an estimate of 150 seconds, while 1 machine is free", `test-shards: 2\n${PINS_ONE}`, ["herdr"], HERDR_AS_ONE, restAsOne("only 1 machine could take them."), { state: ONE_FREE, history: ALL_BEFORE, times: `10.0 test/herdr/a.test.ts\n15.0 test/herdr/b.test.ts\n300.0 test/${PINNED_AREA}.test.ts\n75.0 test/watch/c.test.ts\n` }],
  ["the pinned area and two others that took 600 seconds before, with test-shards,", `test-shards: 2\n${PINS_ONE}`, [PINNED_AREA, "runner", "card"], [`${PINNED_AREA} on mini`, `runner card without ${PINNED_AREA} shard 1/2`, `runner card without ${PINNED_AREA} shard 2/2`], `${pinsTo("mini")}The tests run as 2 shards, as the repo's hive.yaml says, and`, { history: () => countedBefore(600, ["runner", "card"], [PINNED_AREA]) }],
  ["the pinned area and another", PINS_ONE, [PINNED_AREA, "runner"], [`${PINNED_AREA} on mini`, `runner without ${PINNED_AREA}`], [[PINNED_AREA, "mini"]]],
  ["two pinned areas and nothing else", "test-on: {watch: mini, card: this Mac}\n", ["card", "watch"], ["card on this Mac", "watch on mini"], [["watch", "mini"], ["card", "this Mac"]]],
  ["a pinned area that holds another, and a third area", `test-on: {herdr: mini, ${PINNED_AREA}: this Mac}\n`, ["herdr", "runner"], [`herdr on mini without ${PINNED_AREA}`, `${PINNED_AREA} on this Mac`, `runner without herdr ${PINNED_AREA}`], [["herdr", "mini"], [PINNED_AREA, "this Mac"]]],
  ["a pinned area with a / at its end where it is asked for", PINS_ONE, [`${PINNED_AREA}/`], [`${PINNED_AREA} on mini`], [[PINNED_AREA, "mini"]]],
  ["a pinned area with a / at its end where it is pinned", "test-on: {herdr/: mini}\n", ["herdr"], ["herdr on mini"], [["herdr", "mini"]]],
  ["a pinned folder and an area inside it", "test-on: {herdr: mini}\n", ["herdr", "herdr/bar"], ["herdr on mini"], [["herdr", "mini"]]],
  ["an area whose name only starts as the pinned one's folder does", PINS_ONE, ["herd", "herdr/mod"], ["herd herdr/mod"], []],
  ["all the tests of a repo whose just test takes no areas", PINS_ONE, [], ["all"], "The tests run with no area pinned, since hive can't tell which are: this repo's just test takes no areas.\n", { just: NO_AREAS }],
  ["all the tests of a repo where just can't say whether it takes areas", PINS_ONE, [], ["all"], "The tests run with no area pinned, since hive can't tell which are: just can't say whether this repo's just test takes areas: ", { just: BROKEN }],
  ["all the tests by an agent, of a repo where just can't say whether it takes areas,", PINS_ONE, [], ["all"], "The tests run with no area pinned, since hive can't tell which are: just can't read this repo's justfile, so hive can't tell whether its just test takes areas\n", { just: BROKEN, forAgent: true }],
  ["all the tests with test-shards while 1 machine is free", `test-shards: 2\n${PINS_ONE}`, [], REST_AS_ONE, restAsOne("only 1 machine could take them."), { state: ONE_FREE, history: ALL_BEFORE }],
  ["all the tests with test-shards while the only machine is switched off", `test-shards: 2\n${PINS_ONE}`, [], REST_AS_ONE, restAsOne("no machine could take them now."), { state: ONLY_OWN({ state: "off", isOff: true, isConnected: true }), history: ALL_BEFORE }],
  ["all the tests with test-shards while the dispatcher can't say how its machines stand", `test-shards: 2\n${PINS_ONE}`, [], REST_AS_ONE, restAsOne("the dispatcher can't say which machines are free: The dispatcher didn't say how its machines stand. It answered with 500."), { state: (answer) => answer.writeHead(500).end(), history: ALL_BEFORE }],
  ["all the tests in 2 shards after an uneven split run", "test-shards: 2\n", [], ["all shard 1/2", "all shard 2/2"], `${IN_2}${WERE_UNEVEN}`, { history: () => splitBefore([289, 61, 62]) }],
  ["all the tests in 2 shards after an even split run", "test-shards: 2\n", [], ["all shard 1/2", "all shard 2/2"], IN_2, { history: () => splitBefore([170, 158]) }],
  ["all the tests, with test-shards and a history that can't be read,", "test-shards: 2\n", [], ["all"], "The tests run as one, since hive can't read how long these tests took: EISDIR: illegal operation on a directory, read\n", { history: () => mkdirSync(path.join(hiveFolder(), "compute.jsonl")) }],
  ["all the tests after an uneven split run, while 1 machine is free,", "test-shards: 2\n", [], ["all"], "The tests run as one, since only 1 machine could take them.\n", { state: ONE_FREE, history: () => splitBefore([289, 61, 62]) }],
  ["the folder that holds the pinned area after an uneven split run of the rest", `test-shards: 2\n${PINS_ONE}`, ["herdr"], [`${PINNED_AREA} on mini`, `herdr without ${PINNED_AREA} shard 1/2`, `herdr without ${PINNED_AREA} shard 2/2`], `${pinsTo("mini")}${IN_2}${WERE_UNEVEN}`, { history: () => splitBefore([289, 61, 62], { areas: ["herdr"], without: [PINNED_AREA] }) }],
];

for (const [of, file, areas, runs, says, { just, state, history, times, forAgent } = {}] of WIDER) {
  test(`a run of ${of} is handed in as ${runs.join(", and ")}, and hive test says first which areas are pinned, or why none is, why the rest isn't split, and whether the last shards were uneven`, async (t) => {
    const asked: string[] = [];
    const answers = (answer: ServerResponse, { method, url }: IncomingMessage) => {
      if (method === "POST") {
        const query = new URL(url!, "http://dispatcher").searchParams;
        const parts = [["on", "pinned"], ["without", "without"], ["shard", "shard"]].map(([word, name]) => (query.has(name!) ? ` ${word} ${query.get(name!)}` : ""));
        asked.push(`${query.get("areas") ?? "all"}${parts.join("")}`);
      }
      answer.end();
    };
    await standIn(t, `${asText({ running: true })}${asText({ code: 0 })}`, answers, () => ({ "x-run": "7", "x-areas": "yes", "x-shards": "yes", "x-pinned": "yes", "x-without": "yes" }), state);
    if (just !== undefined) commands(t, { just });
    if (forAgent) setEnv(t, "HIVE_FOR_AGENT", "yes");
    history?.(); // In the home folder that standIn made.
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("justfile");
    commitToOrigin("hive.yaml", file);
    git(checkout, "pull", "--quiet");
    if (times !== undefined) {
      mkdirSync(path.join(checkout, "test"));
      writeFileSync(path.join(checkout, "test/times.txt"), times);
    }
    const { said, ended } = startTest(t, checkout, ...areas);
    assert.equal(await ended, 0, said());
    assert.deepEqual(asked.sort(), [...runs].sort());
    const first = typeof says === "string" ? says : says.map(([area, machine]) => pinsTo(machine).replace(PINNED_AREA, area)).join("");
    assert.ok(said().startsWith(first), said());
    if (forAgent) assert.doesNotMatch(said(), /the justfile is broken/);
    const pins = (text: string) => text.match(/ pins it\.$/gm)?.length ?? 0;
    assert.equal(pins(said()), pins(first), said());
    const uneven = (text: string) => text.match(/^The shards of the last such run /gm)?.length ?? 0;
    assert.equal(uneven(said()), uneven(first), said());
    if (first.endsWith(IN_2) || first.endsWith(WERE_UNEVEN)) assert.match(said().slice(first.length), /^(Shard [12] of 2|herdr\/mod-check) passed on /, "nothing else is said before a run ends");
  });
}

test("a worker that is stopped while it is still being sent a run ends with no error", async (t) => {
  let sending = false;
  await standIn(t, "half of the files", () => (sending = true));
  const worker = spawn(process.execPath, [path.join(import.meta.dirname, "../../src/runner/own-worker.ts")], { stdio: ["ignore", "pipe", "pipe", "ipc"] });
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

/** Each row is whose run it is, what hive test is given for that, and how many starts of the tests it shows the output of. */
const DIES: [whose: string, forAgent: string | undefined, shows: number][] = [
  ["by hand", undefined, 2],
  ["of an agent's", "yes", 1],
];

for (const [whose, forAgent, shows] of DIES) {
  test(`when the dispatcher's own worker dies, its run ${whose} goes back with why, and starts again with another worker before the next one`, async (t) => {
    const { home, said, worker } = await startDispatcher(t, `echo "$(cat name) begins"; ${NAMED}`);
    setEnv(t, "HIVE_FOR_AGENT", forAgent);
    const [a, b] = (await startAll(t, home, ["a", "b"])) as [Named, Named];
    const begins = "a begins\n";
    if (forAgent === undefined) await until("a's output shows", () => a.said().includes(begins));
    const [first, began] = [worker(), startedBy(home, "a")];
    remember();
    process.kill(first, "SIGKILL");
    const why = "The worker on this Mac has died: SIGKILL ended it";
    await until("a runs again", () => startedBy(home, "a") !== began, 30);
    assert.ok(a.said().replaceAll(begins, "").endsWith(`${HERE}${why}, so the run goes back in the queue.\n${HERE}`), a.said());
    assert.ok(said().includes(`${why}.\n`), said());
    const vanished = "this Mac: Vanished: its worker has died: SIGKILL ended it";
    const did = didIn(home);
    assert.deepEqual(did.slice(did.indexOf(vanished)), [vanished, `a-card: Back in the queue: ${why}`, "this Mac: Takes runs", "a-card: Started on this Mac"]);
    assert.ok(!isGoing(began), "one run at a time, also then");
    assert.equal(b.said(), WAITS);
    for (const { name, ended } of [a, b]) {
      letEnd(home, name);
      assert.equal(await ended, 0);
    }
    assert.ok(a.said().endsWith(`${begins}a is done\n`), a.said());
    assert.equal(a.said().split(begins).length - 1, shows, a.said());
    assert.notEqual(worker(), first);
    assert.deepEqual(rowsIn(home).map(([, status]) => status), ["passed", "passed"]);
  });
}
