import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { lineNow } from "../herdr/mods/hive/tests.ts";
import { noteInUse } from "../src/in-use.ts";
import { DISPATCHING, HOST, OWN, dispatcherFile } from "../src/reach.ts";
import type { WorkerState } from "../src/reach.ts";
import { standsHere, standsIn } from "../src/stands.ts";
import { lock, noteRoutine, readLook, reportTests } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { clonedRepo, didOf, fakeGh, setEnv } from "./fake-claude.ts";

const idle = (name: string): WorkerState => ({ name, state: "idle", why: null, since: 5, checkout: null });
const busy = (name: string): WorkerState => ({ ...idle(name), state: "busy", checkout: `/code/${name}` });
const gone = (name: string): WorkerState => ({ ...idle(name), state: "unreachable", why: "it has gone" });

/** Each row is the workers as the dispatcher has them, on a computer whose hostname is Studio.local, and how the machines stand then, each with the checkout that it runs the tests of. */
const MACHINES: [what: string, workers: WorkerState[], machines: [name: string, state: string, checkout: string | null][], name?: string][] = [
  ["none has asked yet", [], [[OWN, "idle", null]]],
  ["two others are there", [busy("mini-2"), idle(OWN), gone("mini-1")], [[OWN, "idle", null], ["mini-1", "unreachable", null], ["mini-2", "busy", "/code/mini-2"]]],
  ["another worker on this computer has its hostname and a run", [idle(OWN), busy("studio.local")], [[OWN, "busy", "/code/studio.local"]]],
  ["that one has another user in front, and both have a run", [busy(OWN), busy("you@studio")], [[OWN, "busy", `/code/${OWN}`]]],
  ["that one has gone", [idle(OWN), gone("Studio")], [[OWN, "idle", null]]],
  ["it has a name, and none has asked yet", [], [["john", "idle", null]], "john"],
  ["it has a name, and its own worker can't run the tests", [busy("a-mini"), gone(OWN)], [["john", "unreachable", null], ["a-mini", "busy", "/code/a-mini"]], "john"],
  ["it has a name, and another worker on it has a run", [idle(OWN), busy("studio.local")], [["john", "busy", "/code/studio.local"]], "john"],
];

for (const [what, workers, machines, name = OWN] of MACHINES) {
  test(`this computer is the first machine, and only once, when ${what}`, () => {
    const stands = standsIn({ workers, waiting: ["/code/a", "/code/b"] }, "Studio.local", name);
    assert.deepEqual([stands.waiting, stands.machines.map(({ name, state, checkout }) => [name, state, checkout])], [2, machines]);
  });
}

/** Has something that answers so pass for the dispatcher, in a home folder of its own. */
async function fakeDispatcher(t: TestContext, answer: (to: ServerResponse) => void): Promise<void> {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
  const server = createServer((_, to) => answer(to));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server.listen(0, HOST), "listening");
  writeFileSync(dispatcherFile("token"), "a token");
  writeFileSync(dispatcherFile("port"), String((server.address() as AddressInfo).port));
}

/** Names this computer, in the home folder that fakeDispatcher made. */
const nameIt = (name: string) => writeFileSync(path.join(process.env.HOME!, ".hive/name"), `${name}\n`);

test("the watch has the name of this computer when it can't run the tests, also for the Dashboard", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [gone(OWN)], waiting: [] })));
  nameIt("john-ms-m5m");
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  assert.deepEqual((await pass(newWatch(checkout))).map(({ card, text }) => [card, text]), [["john-ms-m5m", "can't run the tests: it has gone"]]);
  assert.deepEqual(readLook(checkout)!.needs, [{ kind: "machine", name: "john-ms-m5m", text: "it has gone" }]);
});

test("the panel gets the name of this computer also when the dispatcher can't say how its machines stand", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(401).end());
  nameIt("john-ms-m5m");
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/tests.ts")]);
  assert.deepEqual(JSON.parse(stdout), { name: "john-ms-m5m", problem: "The dispatcher didn't say how its machines stand. It answered with 401." });
});

/** Each row is how what listens on the dispatcher's port answers, or null when it doesn't, and what is said then. */
const ANSWERS: [what: string, answer: { status: number; body?: string } | null, says: RegExp][] = [
  ["is of an older hive", { status: 404 }, /^The dispatcher is of an older hive, so it can't say which machines run the tests\. Stop it, then start it again\.$/],
  ["refuses the token", { status: 401 }, /^The dispatcher didn't say how its machines stand\. It answered with 401\.$/],
  ["gives no answer", null, /^The dispatcher gave no answer in 0\.5 seconds\.$/],
];

for (const [what, answer, says] of ANSWERS) {
  test(`a dispatcher that ${what} is told of, and the watch goes on`, async (t) => {
    await fakeDispatcher(t, (to) => answer !== null && to.writeHead(answer.status).end(answer.body));
    await assert.rejects(standsHere(500), (error: Error) => says.test(error.message));
    if (answer === null) return; // The watch would wait for 5 seconds.
    fakeGh(t);
    const stands = await pass(newWatch(clonedRepo(t).checkout));
    assert.deepEqual(stands.map(({ card, needsYou }) => [card, needsYou]), [["hive dispatcher", true]]);
    assert.match(stands[0]!.text, says);
  });
}

test("the Watch tab isn't told that a machine can run the tests again when the dispatcher that had lost it has stopped, since no one knows", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [idle(OWN), gone("mini")], waiting: [] })));
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  const watch = newWatch(checkout);
  const says = async () => (await pass(watch)).map(({ card, text }) => [card, text]);
  assert.deepEqual(await says(), [["mini", "can't run the tests: it has gone"]]);
  rmSync(dispatcherFile("port"));
  assert.deepEqual(await says(), []);
  assert.deepEqual(didOf(checkout), ["mini: Can't run the tests"]);
});

/** Each row is whose run the only busy worker has, its name, and whether its row has the count that is kept in the checkout. */
const COUNTED: [whose: string, isRoutine: boolean, worker: string, hasCount: boolean][] = [
  ["a routine's run on the dispatcher's own worker", true, OWN, true],
  ["a routine's run on another worker of this computer", true, hostname(), false],
  ["a run by hand on another worker of this computer", false, hostname(), true],
  ["a run by hand on another computer", false, "mini", true],
];

for (const [whose, isRoutine, worker, hasCount] of COUNTED) {
  test(`the row of ${whose} has ${hasCount ? "its count" : "no count, since the one in the checkout may be another run's"}`, async (t) => {
    const { checkout } = clonedRepo(t);
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [{ ...busy(worker), checkout }], waiting: [] })));
    if (isRoutine) noteRoutine(checkout, { name: "flaky-tests", kept: checkout });
    reportTests(checkout, { passed: 2, failed: 1, total: 9 });
    const { rows } = await lineNow();
    assert.deepEqual(rows.find(({ state }) => state === "busy")!.tests, hasCount ? { ended: 3, failed: 1, all: 9 } : null);
  });
}

test("while the dispatcher's own worker is idle, this computer's row is busy with the tests of a routine that began before the dispatcher did and run here", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [idle(OWN)], waiting: [] })));
  const { checkout } = clonedRepo(t);
  const shows = async () => (await lineNow()).rows.map(({ name, state, more, since }) => [name, state, more, since === 5]);
  const free = noteInUse(checkout)!;
  assert.deepEqual(await shows(), [[OWN, "busy", `${path.basename(checkout)}, in ${checkout}`, false]]);
  nameIt("john-ms-m5m");
  assert.deepEqual(await shows(), [["john-ms-m5m", "busy", `${path.basename(checkout)}, in ${checkout}`, false]]);
  rmSync(path.join(process.env.HOME!, ".hive/name"));
  free();
  assert.deepEqual(await shows(), [[OWN, "idle", null, true]]);
});
