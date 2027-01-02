// Starts hive: none
// Starts file: herdr/mods/hive/ports.ts
// Which port a dev instance's URL means, and whether it answers, against servers of
// the test's own.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { answers, placeOf } from "../../herdr/mods/hive/ports.ts";

const PLACES: [url: string, place: ReturnType<typeof placeOf>][] = [
  ["http://localhost", { host: "localhost", port: 80 }],
  ["https://localhost", { host: "localhost", port: 443 }],
  ["http://localhost:5173", { host: "localhost", port: 5173 }],
  ["https://app.test:8443", { host: "app.test", port: 8443 }],
  ["https://app.test:80", { host: "app.test", port: 80 }],
  ["http://127.0.0.1:3000/admin?tab=1", { host: "127.0.0.1", port: 3000 }],
  ["http://[::1]:5173", { host: "::1", port: 5173 }],
  ["http://", null],
  ["http://localhost:99999", null],
];
for (const [url, place] of PLACES) {
  test(`${url} means ${place === null ? "no port" : `the port ${place.port} of ${place.host}`}`, () => assert.deepEqual(placeOf(url), place));
}

/** Longer than a machine that stalls takes, for what isn't about the limit. */
const LONG = 60_000;

/** A server on a free port of this computer, and its URL. */
async function serve(t: TestContext) {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return { server, url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}` };
}

test("a port that takes a connection is up, and gets nothing over it before it is closed", async (t) => {
  const { server, url } = await serve(t);
  let bytes = 0;
  const closed = new Promise<void>((resolve) => {
    server.on("connection", (socket) => {
      socket.on("data", (data) => (bytes += data.length));
      socket.on("error", () => {}); // It can be closed by a reset.
      socket.on("close", () => resolve());
    });
  });
  assert.equal(await answers(url, { limit: LONG }), true);
  await closed;
  assert.equal(bytes, 0);
});

test("a port that refuses is down, without a wait for the limit", async (t) => {
  const { server, url } = await serve(t);
  server.close();
  await once(server, "close");
  const began = Date.now();
  assert.equal(await answers(url, { limit: LONG }), false);
  assert.ok(Date.now() - began < LONG);
});

test("a URL that means no port is down, and nothing is connected to", async () => {
  assert.equal(await answers("http://", { connect: () => assert.fail("it connects") }), false);
});

test("a port that gives no answer is down after 1 second and not before, and its connection is dropped", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const socket = new net.Socket(); // It never connects.
  let said: boolean | undefined;
  const asked = answers("http://localhost:5173", { connect: () => socket }).then((is) => (said = is));
  t.mock.timers.tick(999);
  await new Promise(setImmediate);
  assert.deepEqual([said, socket.destroyed], [undefined, false]);
  t.mock.timers.tick(1);
  await asked;
  assert.deepEqual([said, socket.destroyed], [false, true]);
});

const SCRIPT = path.join(import.meta.dirname, "../../herdr/mods/hive/ports.ts");

test("run as a script, it ends once it has printed, also while something would keep it running, as the lookup of a name that no one answers does", async () => {
  // Work of a few minutes on a thread of Node's pool, where a lookup runs too, which a test can't have hang.
  const held = 'data:text/javascript,import { pbkdf2 } from "node:crypto"; pbkdf2("a", "b", 1e9, 64, "sha512", () => {});';
  const ended = await promisify(execFile)(process.execPath, ["--import", held, SCRIPT, "http://"], { timeout: 20_000, killSignal: "SIGKILL" }).catch((error) => error);
  assert.deepEqual([ended.stdout, ended.signal, ended.killed], ["[]\n", "SIGKILL", false], "it ends itself, and not by the limit of this test");
});

test("run as a script, it prints those of its URLs that answer, as JSON", async (t) => {
  const { url } = await serve(t);
  const gone = await serve(t);
  gone.server.close();
  await once(gone.server, "close");
  let said: string[] = [];
  // The script has only its 1 second, which a machine that stalls can use up.
  for (let i = 0; i < 10 && said.length === 0; i++) said = JSON.parse((await promisify(execFile)(process.execPath, [SCRIPT, gone.url, url, "http://"])).stdout);
  assert.deepEqual(said, [url]);
});
