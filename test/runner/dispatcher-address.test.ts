// Starts hive: dispatcher, worker, test
// Where the dispatcher listens and who it hears, the name of its computer, what
// it says when no worker can run the tests, and why it may not start at all.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { TestContext } from "node:test";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import { openQueue } from "../../src/runner/queue.ts";
import { HOST, PROTOCOL, ask, dispatcherFile, mayNotEncrypt } from "../../src/runner/reach.ts";
import { CLI, HERE, LIMIT, NAMED, WAITS, answerAt, didIn, dispatchHere, dispatcherIn, finish, hasBegun, hiveTest, letEnd, logOf, otherComputer, ownAddresses, ownHome, ownTokenOf, portOf, repoWithFile, rowsIn, runsOn, startDispatcher, startNamed, startWorker, tokenOf, uses } from "../dispatching.ts";
import { setEnv, until } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { butTurns, holdIn, ofRoutine, startAll, test } from "./dispatcher-shared.ts";

test("when no worker can run the tests, hive test says why and fails, with no count, whether that is known already or only found with its run", async (t) => {
  const { home, said } = await startDispatcher(t, "exit 0");
  await until("the worker has looked", () => said().includes("this Mac: takes runs.\n"));
  writeFileSync(process.env.SHELL!, "#!/bin/sh\nexit 1\n");
  const { checkout } = repoWithFile(t);
  const why = "just isn't installed, or isn't on the PATH of a login shell\n";
  const found = hiveTest(checkout);
  assert.deepEqual([found.status, found.stderr.replace(WAITS, "")], [1, `${HERE}this Mac: ${why}The tests couldn't be run.\n`]);
  await until("the worker has looked again", () => said().includes(`this Mac: can't run the tests: ${why}`));
  assert.deepEqual(hiveTest(checkout), { status: 1, stdout: "", stderr: `The tests couldn't be run.\nthis Mac: ${why}` });
  const failed = "repo: Failed: The tests couldn't be run.";
  const queued = "repo: Queued as one run";
  const did = [queued, "repo: Started on this Mac", `repo: Back in the queue: The tests couldn't be run on this Mac: ${why.trim()}`, failed, `this Mac: Can't run the tests: ${why.trim()}`, queued, failed];
  assert.deepEqual(didIn(home).slice(2), did);
  assert.deepEqual([uses().length, rowsIn(home).map(([, how]) => how)], [0, ["failed", "failed"]]);
});

test("when no worker can run a routine's tests, hive test says why for each machine, also for one that the run came back from", async (t) => {
  const { home, said } = await startDispatcher(t, "exit 0");
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  const names = ["mini", "this Mac"];
  await until("both workers have looked", () => names.every((name) => said().includes(`${name}: takes runs.\n`)));
  writeFileSync(process.env.SHELL!, "#!/bin/sh\nexit 1\n"); // Which both computers have.
  const { checkout } = repoWithFile(t);
  ofRoutine(home, checkout);
  const why = "just isn't installed, or isn't on the PATH of a login shell";
  for (const when of ["only found with its run", "known already"]) {
    const { status, stdout, stderr } = hiveTest(checkout);
    assert.deepEqual([status, stdout, stderr.trim().split("\n").sort()], [1, "", names.map((name) => `${name}: ${why}`)], when);
    await until("both workers have looked again", () => names.every((name) => said().includes(`${name}: can't run the tests: ${why}\n`)));
  }
  assert.deepEqual([uses().length, rowsIn(home).map(([, how]) => how)], [0, ["failed", "failed"]]);
});

/** Adds a run to the table in the file that it is given, and keeps that locked for a second before it commits. Only an exclusive lock keeps readers out too, as a commit does. */
const LOCKS = `const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const table = new DatabaseSync(process.argv[1]);
table.exec("BEGIN EXCLUSIVE; INSERT INTO runs (agent_id, status, created_at) VALUES ('B', 'waiting', 1)");
console.log("locked");
setTimeout(() => table.exec("COMMIT"), 1000);`;

test("a test that reads the dispatcher's rows while they are locked waits until they aren't", async (t) => {
  const home = ownHome(t, "exit 0");
  const file = dispatcherFile("runs.db");
  mkdirSync(path.dirname(file), { recursive: true });
  const queue = openQueue(file);
  queue.add("A");
  queue.close();
  const locks = spawn(process.execPath, ["-e", LOCKS, file], { stdio: ["ignore", "pipe", "ignore"] }); // Another process, since the read holds up this one.
  const ended = once(locks, "close");
  let said = "";
  locks.stdout.on("data", (chunk: Buffer) => (said += chunk));
  await until("the table is locked", () => said === "locked\n");
  assert.deepEqual(rowsIn(home), [["A", "waiting"], ["B", "waiting"]]);
  assert.deepEqual(await ended, [0, null]);
});

/** Who is heard on a route: this computer alone, with its own token or with either one, or any computer with the workers' token. */
type Heard = "own" | "either" | "workers";

/** Each row is a route with what would do something there, who is heard on it, and a request there that changes nothing, with the status that it gets when it is heard. */
const ROUTES: [method: string, route: string, heard: Heard, harmless: string, status: number, body?: string][] = [
  ["POST", "/runs?queue=mine&checkout=/tmp", "own", "/runs?queue=mine", 400, "files"],
  ["POST", "/runs?queue=mine&checkout=/tmp&without=herdr", "own", "/runs?queue=mine&checkout=/tmp&without=herdr+-x", 400, "files"], // An area has no - at its start.
  ...["split=0B0E7A52-6C1F-4D0C-9A55-3F1F5D2C7E10", "wanted=0", "wanted=1234567890", "shard=1/3&wanted=2", "why=", `why=${"x".repeat(201)}`, "why=one%0Atwo"].map(
    (wrong): (typeof ROUTES)[number] => ["POST", "/runs?queue=mine&checkout=/tmp&split=0b0e7a52-6c1f-4d0c-9a55-3f1f5d2c7e10&wanted=6&why=x", "own", `/runs?queue=mine&checkout=/tmp&${wrong}`, 400, "files"],
  ),
  ["GET", "/state", "own", "/state", 200],
  ["POST", "/purge", "own", "/purge?then=no", 400],
  ["POST", "/purge?waiting", "own", "/purge?waiting&then=no", 400],
  ["POST", "/cancel?run=1", "own", "/cancel?run=1&then=no", 400],
  ["POST", "/cancel?run=1", "own", "/cancel?run=x", 400],
  ["POST", "/cancel?run=1", "own", "/cancel?run=1&run=2", 400],
  ["GET", "/runs/none", "own", "/runs/none", 404],
  ["PUT", "/runs/1", "own", "/runs/1", 404],
  ["GET", "/runs/1?from=0", "either", "/runs/1?from=none", 400],
  ["DELETE", "/runs/1", "either", "/runs/999", 204],
  ["GET", `/work?worker=mini&id=1&version=${PROTOCOL}&ready=yes`, "workers", "/work", 400],
  ["POST", "/takes/1/output?from=0", "workers", "/takes/1/output?from=0", 410, '{"out":"aGk="}\n{"code":0}\n'],
  ["POST", "/takes/1/heartbeat", "workers", "/takes/1/heartbeat", 410],
  ["POST", "/leave?worker=mini&id=1", "workers", "/leave?worker=mini&id=1", 204],
  ["GET", "/nothing", "workers", "/nothing", 404],
  ["GET", "//", "workers", "//", 404], // Which is no URL.
];

test("each route hears only the token that is for it, and those of hive test and the panel only this computer, and a request that isn't heard does nothing", async (t) => {
  const other = (await ownAddresses()).find((host) => host !== "::1" && !host.startsWith("127."));
  assert.ok(other !== undefined, "this computer is on a network, so that a request can come from an address that isn't its own loopback");
  const home = ownHome(t, NAMED);
  setIn(home, "address", `${other}\n`); // So that it listens there too, where a request comes as from another computer.
  await dispatcherIn(home);
  const runs = await startAll(t, home, ["a", "b"]);
  const before = rowsIn(home);
  const [port, token, own] = [portOf(home), tokenOf(home), ownTokenOf(home)];
  const sends: [what: string, authorization: string | undefined][] = [
    ["no token", undefined],
    ["an empty token", "Bearer "],
    ["a wrong token", `Bearer ${"0".repeat(token.length)}`],
    ["the workers' token alone", token],
    ["its own token alone", own],
    ["the workers' token", `Bearer ${token}`],
    ["its own token", `Bearer ${own}`],
  ];
  const wrong: string[] = [];
  for (const [method, route, heard, harmless, status, body] of ROUTES) {
    for (const [from, host] of [["this computer", HOST], ["another", other]] as const) {
      for (const [what, authorization] of sends) {
        const isHeard = what === "the workers' token" ? heard === "workers" || (heard === "either" && host === HOST) : what === "its own token" && heard !== "workers" && host === HOST;
        const url = `http://${host.includes(":") ? `[${host}]` : host}:${port}${isHeard ? harmless : route}`;
        const answer = await fetch(url, { method, ...(body === undefined ? {} : { body }), headers: authorization === undefined ? {} : { authorization } });
        const text = answer.status === 401 ? await answer.text() : "";
        if (answer.status !== 401) await answer.body?.cancel(); // That of a run would go on for as long as the run does.
        const [got, expected] = [`${answer.status}${text}`, String(isHeard ? status : 401)];
        if (got !== expected) wrong.push(`${method} ${route} from ${from} with ${what}: ${got}, not ${expected}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(rowsIn(home), before);
  for (const { name, ended, said } of runs) {
    letEnd(home, name);
    assert.equal(await ended, 0);
    assert.equal(butTurns(said()), `${name} is done\n`);
  }
});

test("the name of the dispatcher's own worker is heard from this computer alone, and its worker takes runs after another computer has tried it", async (t) => {
  const other = (await ownAddresses()).find((host) => host !== "::1" && !host.startsWith("127."));
  assert.ok(other !== undefined, "this computer is on a network, so that a request can come from an address that isn't its own loopback");
  const home = ownHome(t, "exit 0");
  setIn(home, "address", `${other}\n`);
  const go = path.join(home, "go");
  writeFileSync(process.env.SHELL!, `#!/bin/sh\nuntil [ -e "${go}" ]; do sleep 0.05; done\nexec sh -c "$2"\n`); // The dispatcher's own worker looks for just in it, so it asks for no work until then.
  const { said } = await dispatcherIn(home);
  const [port, token] = [portOf(home), tokenOf(home)];
  const asks: [from: string, method: "GET" | "POST", route: string, worker: string, id: string, status: number][] = [
    [other, "GET", "/work", "this Mac", "x", 400],
    [HOST, "GET", "/work", "this Mac", "x", 204],
    [other, "POST", "/leave", "this Mac", "x", 400],
    [HOST, "GET", "/work", "this Mac", "y", 409], // Since x is still there.
    [HOST, "POST", "/leave", "this Mac", "x", 204],
    [other, "GET", "/work", "mini", "z", 204],
  ];
  const got: typeof asks = [];
  for (const [host, method, route, worker, id] of asks) {
    const request = ask({ host, port, token }, method, route, { worker, id, version: String(PROTOCOL) }, AbortSignal.timeout(5000)).end();
    const [answer] = (await once(request, "response")) as [IncomingMessage];
    answer.resume();
    got.push([host, method, route, worker, id, answer.statusCode!]);
  }
  assert.deepEqual(got, asks);
  const before = said().length; // The one that stood in for it was said to take runs too.
  writeFileSync(go, "");
  await until("its own worker takes runs", () => said().slice(before).includes("this Mac: takes runs.\n"));
  const { status, stderr } = hiveTest(repoWithFile(t).checkout);
  assert.deepEqual([status, stderr.replace(WAITS, "")], [0, HERE]);
});

/** Puts `text` in the file with the name of the computer that has that home folder, or in the one with the address that its dispatcher listens on. */
function setIn(home: string, file: "name" | "address", text: string): void {
  mkdirSync(path.join(home, ".hive"), { recursive: true });
  writeFileSync(path.join(home, ".hive", file), text);
}

/** What ownAddresses gave the first test that asked. */
let addresses: Promise<string[]> | undefined;

/** Each row is what ~/.hive/address has, or null when it isn't there, and the addresses of this computer that the dispatcher answers on then. */
const ANSWERS: [text: string | null, on: string[]][] = [
  [null, ["127.0.0.1"]],
  ["\n", ["127.0.0.1"]],
  ["::1\n", ["127.0.0.1", "::1"]],
  ["127.0.0.1\n", ["127.0.0.1"]],
];
for (const [text, on] of ANSWERS) {
  test(`the dispatcher answers on ${on.join(" and ")} alone when ~/.hive/address ${text === null ? "isn't there" : `has ${JSON.stringify(text)}`}`, async (t) => {
    const all = await (addresses ??= ownAddresses());
    for (const host of ["127.0.0.1", "::1"]) assert.ok(all.includes(host), host);
    const home = ownHome(t, "exit 0");
    if (text !== null) setIn(home, "address", text);
    const { port } = await dispatchHere(t, {});
    const answers = await Promise.all(all.map(async (host) => [host, await answerAt(host, port)]));
    assert.deepEqual(answers, all.map((host) => [host, on.includes(host) ? 401 : "ECONNREFUSED"]));
  });
}

test("when ~/.hive/address isn't there, the dispatcher says that no other computer can reach it, and how to name an address", async (t) => {
  const home = ownHome(t, "exit 0");
  const { said } = await dispatcherIn(home);
  const says = `Running what hive test hands in, one run at a time here. It listens on 127.0.0.1 alone, so no other computer can reach it. For other computers to take runs too, put an IP address of this one, such as its Tailscale address, in ${home}/.hive/address, and start the dispatcher again. Stop it with Ctrl-C`;
  assert.ok(said().includes(says), said());
  assert.ok(!said().includes("Warning"), said());
});

/** Each row is a kind of address, whether the dispatcher warns when it listens on one, and some of that kind. */
const KINDS: [kind: string, warns: boolean, addresses: (string | null)[]][] = [
  ["not named", false, [null]],
  ["loopback", false, ["127.0.0.1", "127.0.0.2", "127.255.255.255", "::1", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1"]],
  ["just outside loopback", true, ["126.255.255.255", "128.0.0.0", "::2"]],
  ["Tailscale's in IPv4", false, ["100.64.0.0", "100.101.102.103", "100.127.255.255", "::ffff:100.64.0.1"]],
  ["just outside Tailscale's in IPv4", true, ["100.63.255.255", "100.128.0.0", "::ffff:100.128.0.0"]],
  ["Tailscale's in IPv6", false, ["fd7a:115c:a1e0::", "fd7a:115c:a1e0:ffff:ffff:ffff:ffff:ffff"]],
  ["just outside Tailscale's in IPv6", true, ["fd7a:115c:a1df:ffff:ffff:ffff:ffff:ffff", "fd7a:115c:a1e1::"]],
  ["on a local network", true, ["192.168.1.5", "10.0.0.5", "172.16.0.5", "::ffff:192.168.1.5", "fd00::1", "fe80::1%en0"]],
  ["public", true, ["203.0.113.5", "2001:db8::1"]],
];
for (const [kind, warns, those] of KINDS) {
  test(`the dispatcher ${warns ? "warns" : "doesn't warn"} of an address that is ${kind}`, async () => {
    assert.deepEqual(those.map((address) => [address, mayNotEncrypt(address)]), those.map((address) => [address, warns]));
  });
}

test("with an address on a network that may not encrypt, the dispatcher and a worker each warn of it once, at the start, and run tests as ever", async (t) => {
  const other = (await (addresses ??= ownAddresses())).find(mayNotEncrypt);
  assert.ok(other !== undefined, "this computer is on a network besides Tailscale's, so that the dispatcher can listen on an address there");
  const home = ownHome(t, NAMED);
  setIn(home, "address", `${other}\n`);
  const { said } = await dispatcherIn(home);
  const warning = `Warning: the workers' token and your code cross the network of ${other} unencrypted, unless something else encrypts it, such as a VPN. Others on that network may read them. Put this computer's Tailscale address in ${home}/.hive/address instead, and start the dispatcher again.\n`;
  assert.ok(said().includes(warning), said());
  const a = startNamed(t, "a");
  await until("a runs here", () => hasBegun(home, "a")); // So the worker has every run after it.

  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, `${other.includes(":") ? `[${other}]` : other}:${portOf(home)}`, "mini");
  for (const name of ["b", "c"]) {
    const run = startNamed(t, name);
    await until(`${name} runs there`, () => hasBegun(mini.home, name));
    await finish(run, mini.home);
  }
  await finish(a, home);
  for (const all of [said(), worker.said()]) assert.equal(all.split("Warning: ").length, 2, all);
  assert.ok(worker.said().startsWith(`Warning: the workers' token and your code cross the network of ${other} unencrypted, `), worker.said());
});

test("with an address to listen on, the dispatcher says it, a worker takes runs by it, and hive test, the dispatcher's own worker and the panel go on as ever", async (t) => {
  const home = ownHome(t, NAMED);
  setIn(home, "address", "::1\n");
  const { said } = await dispatcherIn(home);
  const at = `[::1]:${portOf(home)}`;
  assert.ok(said().includes(`hive worker ${at}.`), said());
  assert.ok(!said().includes("Warning"), said());
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, at, "mini");
  await until("both workers take runs", () => ["this Mac", "mini"].every((name) => said().includes(`${name}: takes runs.\n`)));
  const runs = [startNamed(t, "a"), startNamed(t, "b")];
  const computers = [home, mini.home];
  await until("each has a run", () => computers.every((one) => runs.some(({ name }) => hasBegun(one, name))));
  assert.deepEqual((await lineNow()).rows.map(({ name, state }) => [name, state]), [["this Mac", "busy"], ["mini", "busy"]]);
  for (const { name, ended, said } of runs) {
    for (const one of computers) letEnd(one, name);
    assert.equal(await ended, 0, said());
  }
});

test("with a name for the dispatcher's own computer, hive test, the dispatcher and the log say that in place of this Mac, and the run is counted with no machine", async (t) => {
  const home = ownHome(t, NAMED);
  const name = "john-ms-m5m";
  setIn(home, "name", `${name}\n`);
  const { said, worker } = await dispatcherIn(home);
  await until("its worker has looked", () => said().includes(`${name}: takes runs.\n`));
  const a = startNamed(t, "a");
  await until("a runs", () => hasBegun(home, "a"));
  assert.equal(butTurns(a.said()), runsOn(name));
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes("mini: takes runs.\n"));
  const b = startNamed(t, "b");
  await until("b keeps mini busy", () => hasBegun(mini.home, "b"));

  const ahead = path.join(home, ".hive/test-runs/1000000000-1");
  mkdirSync(ahead);
  holdIn(ahead);
  remember();
  process.kill(worker(), "SIGKILL");
  const died = `The worker on ${name} has died: SIGKILL ended it`;
  await until("a waits there for the earlier run", () => a.said().endsWith(`${name}: waiting for the test runs ahead of this one: 1\n`), 30);
  assert.ok(a.said().includes(`${died}, so the run goes back in the queue.\n${runsOn(name)}`), a.said());
  assert.ok(said().includes(`${died}.\n`), said());
  rmSync(ahead, { recursive: true });
  letEnd(home, "a");
  assert.equal(await a.ended, 0, a.said());
  assert.deepEqual(logOf(a.repo).map(({ event, on }) => [event, on]), [["started", undefined], ["passed", name]]);
  assert.deepEqual(uses().map(({ on }) => on), [undefined]);

  writeFileSync(process.env.SHELL!, "#!/bin/sh\nexit 1\n"); // Which both computers have.
  const why = "just isn't installed, or isn't on the PATH of a login shell\n";
  const c = startNamed(t, "c");
  await until("c is back from there", () => c.said().endsWith(`${runsOn(name)}${name}: ${why}The tests couldn't be run on ${name}, so the run goes back in the queue.\n`));
  letEnd(mini.home, "b");
  assert.equal(await b.ended, 0, b.said());
  assert.equal(await c.ended, 1, c.said());
  await until("both workers have looked again", () => [name, "mini"].every((one) => said().includes(`${one}: can't run the tests: ${why}`)));
  assert.ok(said().includes(`${name}: couldn't start a run: ${why}`), said());
  const { status, stderr } = hiveTest(repoWithFile(t).checkout);
  assert.deepEqual([status, stderr], [1, `The tests couldn't be run.\n${name}: ${why}mini: ${why}`]);
  for (const text of [said(), a.said(), b.said(), c.said()]) assert.ok(!text.includes("this Mac"), text);
});

/** Each row is why hive dispatcher can't start, what makes it so, where `taken` is a port that is in use, and what it says. */
const NO_START: [why: string, set: (t: TestContext, home: string, taken: number) => void | Promise<void>, says: (home: string) => string | RegExp][] = [
  ["its port is no port", (t) => setEnv(t, "HIVE_DISPATCHER_PORT", "70000"), () => "HIVE_DISPATCHER_PORT is to be a port, from 0 to 65535, and not 70000.\n"],
  ["something else listens on its port", (t, _, taken) => setEnv(t, "HIVE_DISPATCHER_PORT", String(taken)), () => /^The dispatcher can't listen on port \d+, since something else does\. Set HIVE_DISPATCHER_PORT to another port\.\n$/],
  ["its computer's name has a space", (_, home) => setIn(home, "name", "john ms\n"), (home) => `This computer can't be called john ms, which is the name in ${home}/.hive/name. Put one with no spaces there, such as john-ms-m5m, or remove the file.\n`],
  ["the file with its computer's name can't be read", (_, home) => mkdirSync(path.join(home, ".hive/name"), { recursive: true }), (home) => `This computer's name can't be read from ${home}/.hive/name: EISDIR: illegal operation on a directory, read\n`],
  ["its address is a name", (_, home) => setIn(home, "address", "mac.local\n"), (home) => `The dispatcher can't listen on mac.local, which is in ${home}/.hive/address, since that is no IP address. Put one of this computer's there, such as its Tailscale address, or remove the file to listen only on 127.0.0.1, for this computer alone.\n`],
  ...["0.0.0.0", "::", "::ffff:0.0.0.0"].map((every): (typeof NO_START)[number] => [`its address is ${every}`, (_, home) => setIn(home, "address", `${every}\n`), (home) => `${every}, which is in ${home}/.hive/address, isn't one address but stands for every network. Put one of this computer's IP addresses there, such as its Tailscale address, or remove the file to listen only on 127.0.0.1, for this computer alone.\n`]),
  ["the file with its address can't be read", (_, home) => mkdirSync(path.join(home, ".hive/address"), { recursive: true }), (home) => `The address to listen on can't be read from ${home}/.hive/address: EISDIR: illegal operation on a directory, read\n`],
  ["the file with its token is empty", (_, home) => {
    const file = path.join(home, ".hive/dispatcher/token");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "\n");
  }, (home) => `There is no token in ${home}/.hive/dispatcher/token. Remove that file, and the dispatcher makes a new one.\n`],
  ["its computer doesn't have its address", (_, home) => setIn(home, "address", "192.0.2.1\n"), (home) => `The dispatcher can't listen on 192.0.2.1, which is in ${home}/.hive/address, since this computer doesn't have that address now. If it is a Tailscale address, see that Tailscale is on.\n`],
  ["something else listens on its port of 127.0.0.1 alone, and not of its address", async (t, home) => {
    const other = createServer();
    await once(other.listen(0, HOST), "listening");
    t.after(() => void other.close());
    setEnv(t, "HIVE_DISPATCHER_PORT", String((other.address() as AddressInfo).port));
    setIn(home, "address", "::1\n");
  }, () => /^The dispatcher can't listen on port [1-9]\d*, since something else does\. Set HIVE_DISPATCHER_PORT to another port\.\n$/],
];

for (const [why, set, says] of NO_START) {
  test(`hive dispatcher says so and ends when ${why}`, async (t) => {
    const { home } = await startDispatcher(t, "exit 0");
    const taken = portOf(home);
    const own = ownHome(t, "exit 0");
    await set(t, own, taken);
    const { status, stderr } = spawnSync(process.execPath, [CLI, "dispatcher"], { encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
    assert.equal(status, 1);
    const said = says(own);
    if (typeof said === "string") assert.equal(stderr, said);
    else assert.match(stderr, said);
  });
}
