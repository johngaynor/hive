// Starts hive: worker, test
// The note of when the dispatcher last answered a worker, which rent/end.sh goes
// by on a rented machine. The other tests of the workers are in the other
// worker-*.test.ts files.
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { NAMED, TAKES, dispatchHere, finish, hasBegun, keepBusy, letEnd, network, otherComputer, ownHome, portOf, startNamed, startWorker, test, tokenOf, until } from "../dispatching.ts";

const noteIn = (home: string) => path.join(home, ".hive/answered");

/** When the dispatcher last answered the worker with that home folder, in seconds since 1970. */
function answeredIn(home: string): number {
  const text = readFileSync(noteIn(home), "utf8");
  assert.match(text, /^[1-9]\d{9}\n$/);
  return Number(text);
}

test("a worker notes when the dispatcher last answered it, while it waits for a run and while it has one, but not once it can't reach it, and the dispatcher's own worker notes nothing", async (t) => {
  const home = ownHome(t, NAMED);
  const { said } = await dispatchHere(t, { hold: 1000, lease: 3000 });
  const a = await keepBusy(t, home);
  const net = await network(t, portOf(home));
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, net.port, "mini");
  await until("it takes runs", () => said().includes(TAKES));
  await until("it has noted that", () => existsSync(noteIn(mini.home)));
  const first = answeredIn(mini.home);
  assert.ok(Math.abs(Date.now() / 1000 - first) < 30, String(first));
  await until("the note moves on while it waits", () => answeredIn(mini.home) > first);

  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(mini.home, "b"));
  const begun = answeredIn(mini.home);
  await until("the note moves on while it has a run", () => answeredIn(mini.home) > begun);

  net.cut();
  await setTimeout(1000); // An answer may have been on its way.
  const last = answeredIn(mini.home);
  await setTimeout(8000);
  assert.equal(answeredIn(mini.home), last);
  assert.ok(!existsSync(noteIn(home)), "the dispatcher's own worker needs no note");

  net.mend();
  for (const one of [home, mini.home]) letEnd(one, "b");
  await finish(a, home);
  assert.equal(await b.ended, 0, b.said());
});

/** Each row is what a worker's requests are answered with, and whether that is noted. */
const ANSWERED: [status: number, what: string, isNoted: boolean][] = [
  [401, "a dispatcher that refuses its token", true],
  [409, "a dispatcher that refuses its hive", true],
  [500, "something that isn't a dispatcher", false],
];

for (const [status, what, isNoted] of ANSWERED) {
  test(`a worker ${isNoted ? "notes" : "doesn't note"} an answer with ${status}, from ${what}`, async (t) => {
    let asked = 0;
    const server = createServer((_, to) => {
      asked++;
      to.writeHead(status, { connection: "close" }).end("no");
    });
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const mini = otherComputer(t, "a token");
    startWorker(mini, (server.address() as AddressInfo).port, "mini");
    await until("it has been answered", () => asked >= 2); // The first answer has been dealt with by then.
    assert.equal(existsSync(noteIn(mini.home)), isNoted);
    if (isNoted) assert.ok(Math.abs(Date.now() / 1000 - answeredIn(mini.home)) < 30);
  });
}
