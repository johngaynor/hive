import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { lineNow } from "../herdr/mods/hive/tests.ts";
import { takeMachine } from "../src/line.ts";
import { DISPATCHING, HOST, OWN, dispatcherFile } from "../src/reach.ts";
import type { WorkerState } from "../src/reach.ts";
import { standsHere, standsIn } from "../src/stands.ts";
import { lock } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { clonedRepo, fakeGh, setEnv } from "./fake-claude.ts";

const idle = (name: string): WorkerState => ({ name, state: "idle", why: null, since: 5, checkout: null });
const busy = (name: string): WorkerState => ({ ...idle(name), state: "busy", checkout: `/code/${name}` });
const gone = (name: string): WorkerState => ({ ...idle(name), state: "unreachable", why: "it has gone" });

/** Each row is the workers as the dispatcher has them, on a computer whose hostname is Studio.local, and how the machines stand then, each with the checkout that it runs the tests of. */
const MACHINES: [what: string, workers: WorkerState[], machines: [name: string, state: string, checkout: string | null][]][] = [
  ["none has asked yet", [], [[OWN, "idle", null]]],
  ["two others are there", [busy("mini-2"), idle(OWN), gone("mini-1")], [[OWN, "idle", null], ["mini-1", "unreachable", null], ["mini-2", "busy", "/code/mini-2"]]],
  ["another worker on this computer has its hostname and a run", [idle(OWN), busy("studio.local")], [[OWN, "busy", "/code/studio.local"]]],
  ["that one has another user in front, and both have a run", [busy(OWN), busy("you@studio")], [[OWN, "busy", `/code/${OWN}`]]],
  ["that one has gone", [idle(OWN), gone("Studio")], [[OWN, "idle", null]]],
];

for (const [what, workers, machines] of MACHINES) {
  test(`this computer is the first machine, and only once, when ${what}`, () => {
    const stands = standsIn({ workers, waiting: ["/code/a", "/code/b"] }, "Studio.local");
    assert.deepEqual([stands.waiting, stands.machines.map(({ name, state, checkout }) => [name, state, checkout])], [2, machines]);
  });
}

/** Each row is how what listens on the dispatcher's port answers, or null when it doesn't, and what is said then. */
const ANSWERS: [what: string, answer: { status: number; body?: string } | null, says: RegExp][] = [
  ["is of an older hive", { status: 404 }, /^The dispatcher is of an older hive, so it can't say which machines run the tests\. Stop it, then start it again\.$/],
  ["refuses the token", { status: 401 }, /^The dispatcher didn't say how its machines stand\. It answered with 401\.$/],
  ["gives no answer", null, /^The dispatcher gave no answer in 0\.5 seconds\.$/],
];

for (const [what, answer, says] of ANSWERS) {
  test(`a dispatcher that ${what} is told of, and the watch goes on`, async (t) => {
    const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
    t.after(() => rmSync(home, { recursive: true }));
    setEnv(t, "HOME", home);
    mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
    t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
    const server = createServer((_, to) => void (answer !== null && to.writeHead(answer.status).end(answer.body)));
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    await once(server.listen(0, HOST), "listening");
    writeFileSync(dispatcherFile("token"), "a token");
    writeFileSync(dispatcherFile("port"), String((server.address() as AddressInfo).port));

    await assert.rejects(standsHere(500), (error: Error) => says.test(error.message));
    if (answer === null) return; // The watch would wait for 5 seconds.
    fakeGh(t);
    const stands = await pass(newWatch(clonedRepo(t).checkout));
    assert.deepEqual(stands.map(({ card, needsYou }) => [card, needsYou]), [["hive dispatcher", true]]);
    assert.match(stands[0]!.text, says);
  });
}

test("while the dispatcher's own worker is idle, this computer's row is busy with the tests of a routine that began before the dispatcher did and run here", async (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
  const server = createServer((_, to) => void to.writeHead(200).end(JSON.stringify({ workers: [idle(OWN)], waiting: [] })));
  t.after(() => void server.close());
  await once(server.listen(0, HOST), "listening");
  writeFileSync(dispatcherFile("token"), "a token");
  writeFileSync(dispatcherFile("port"), String((server.address() as AddressInfo).port));
  const { checkout } = clonedRepo(t);
  const shows = async () => (await lineNow([])).rows.map(({ name, state, more, since }) => [name, state, more, since === 5]);
  const free = takeMachine(null, checkout)!;
  assert.deepEqual(await shows(), [[OWN, "busy", `${path.basename(checkout)}, in ${checkout}`, false]]);
  free();
  assert.deepEqual(await shows(), [[OWN, "idle", null, true]]);
});
