// Starts hive: worker, test
// After the dispatcher is started again, its log and its queues are as they
// were, a run goes back in its queue when it can't go on, and one whose log is
// damaged is dropped.

import assert from "node:assert/strict";
import { appendFileSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { keep, keptOf } from "../../src/runner/kept.ts";
import { HOST, PROTOCOL, ask, dispatcherFile } from "../../src/runner/reach.ts";
import type { Line } from "../../src/runner/reach.ts";
import { AGAIN, LOST, NAMED, RESTARTED, WAITS, didIn, dispatchHere, hasBegun, letEnd, markedIn, ownHome, ownTokenOf, rowsIn, startNamed, statuses, tableIn, tokenOf } from "../dispatching.ts";
import type { Working } from "../dispatching.ts";
import { remember } from "../leftovers.ts";
import { finish, keepAllBusy, test, until } from "./dispatcher-restart-shared.ts";

test("a line of the log that the dispatcher was killed partway through is dropped, and only the output of the last worker counts, with the tests that have ended by it", async (t) => {
  ownHome(t, "exit 0");
  const before = keep(1, Buffer.from("files"));
  const out = (text: string): Line => ({ out: Buffer.from(text).toString("base64") });
  const none = { ended: 0, failed: 0, total: null };
  // The marks of a count, which come split too, also where a worker is lost or the dispatcher is killed.
  const first: Line[] = [{ running: true }, out("a\x1e4 2 9\x1eb\x1e5 ")];
  const again: Line = { running: true, on: "mini" };
  const then: Line[] = [out("2 9\x1e"), out("\x1e1 0 0\x1ec\x1e2 "), { err: "Yw==" }, out("1 5\x1e"), out("d\x1e3 1")];
  const lines: Line[] = [...first, { back: "why" }, again, ...then];
  assert.deepEqual(before.tests(), none);
  for (const line of first) before.add(line);
  assert.deepEqual(before.tests(), { ended: 6, failed: 2, total: 9 });
  before.add({ back: "why" });
  before.add(again);
  assert.deepEqual(before.tests(), none);
  const counts = then.map((line) => {
    before.add(line);
    return before.tests();
  });
  const [one, three] = [{ ended: 1, failed: 0, total: null }, { ended: 3, failed: 1, total: 5 }];
  assert.deepEqual(counts, [none, one, one, three, three]);
  appendFileSync(path.join(dispatcherFile("runs"), "1", "log"), '{"out":"cut o');
  const kept = keptOf(1)!;
  assert.deepEqual([kept.size(), kept.printed(), kept.ended(), kept.tests()], [before.size(), 5, null, three]);
  lines.push(out(" 5\x1e"));
  kept.add(lines.at(-1)!);
  assert.deepEqual(kept.tests(), { ended: 4, failed: 1, total: 5 });
  kept.add({ code: 0 });
  assert.equal(kept.read(0).toString(), [...lines, { code: 0 }].map((line) => `${JSON.stringify(line)}\n`).join(""));
  assert.deepEqual([keptOf(1)!.ended(), kept.files().toString()], [{ code: 0 }, "files"]);
});

test("a log with each kind of line that a run is told, with all of its fields, is kept, and so is how the run ended", async (t) => {
  ownHome(t, "exit 0");
  const before: Line[] = [{ waiting: true }, { place: 0 }, { running: true, on: "mini" }, { out: "YQ==" }, { err: "Yg==" }, { back: "why" }];
  const ends: Line[] = [{ code: 0 }, { code: 1, overdue: true }, { failed: "why" }, { failed: "why", why: ["mini: why", "this Mac: why"] }];
  for (const [id, end] of ends.entries()) {
    const kept = keep(id, Buffer.from("files"));
    for (const line of [...before, end]) kept.add(line);
    assert.deepEqual(keptOf(id)!.ended(), end);
  }
});

/** Begins a request to the dispatcher on `port`, as hive test or a worker does, with the token that the route is for unless one is given. `answer` is null until it has one. */
function asks(home: string, port: number, method: "GET" | "POST", route: string, query: Record<string, string>, body?: string, token = (route.startsWith("/runs") ? ownTokenOf : tokenOf)(home)): { answer: () => IncomingMessage | null } {
  const request = ask({ host: HOST, port, token }, method, route, query);
  let answer: IncomingMessage | null = null;
  request.on("response", (response: IncomingMessage) => (answer = response.on("error", () => {}).resume()));
  request.end(body);
  return { answer: () => answer };
}

test("runs that waited go out in the order and the rotation that they had, also when their hive tests come back in another, and one that is first is still first", async (t) => {
  const home = ownHome(t, NAMED);
  const first = await dispatchHere(t, {});
  const a = startNamed(t, "a");
  await until("a keeps the worker here busy", () => hasBegun(home, "a"));
  const asksForWork = (port: number, worker: string) => asks(home, port, "GET", "/work", { worker, id: worker, version: String(PROTOCOL), ready: "yes" });
  const ids = new Map<string, string>();
  const handIn = async (queue: string, name: string, mark: Record<string, string> = {}) => {
    const { answer } = asks(home, first.port, "POST", "/runs", { queue, checkout: name, ...mark }, "files");
    await until("it has the run", () => answer() !== null);
    ids.set(name, String(answer()!.headers["x-run"]));
  };
  // These are handed in as a hive test of an older hive does, with no mark.
  for (const [queue, name] of [["one", "one 1"], ["one", "one 2"], ["one", "one 3"], ["two", "two 1"]] as const) await handIn(queue, name);
  const given = (answer: () => IncomingMessage | null) => decodeURIComponent(String(answer()?.headers["x-checkout"]));
  const before = asksForWork(first.port, "m0");
  await until("queue one has had its turn", () => given(before.answer) === "one 1");
  await handIn("three", "three 1", { first: "yes" });

  await first.stop();
  writeFileSync(process.env.SHELL!, "#!/bin/sh\nexit 1\n"); // So that the worker here takes none of them.
  const token = tokenOf(home);
  rmSync(path.join(home, ".hive/dispatcher/own-token")); // As if the first was of an older hive, which has only the workers' token.
  const { port } = await dispatchHere(t, { back: 60_000, hold: 60_000, lease: 60_000, alone: 60_000 }); // So that none runs out before they are all back, also on a busy machine.
  assert.equal(tokenOf(home), token, "no worker needs another");
  assert.notEqual(ownTokenOf(home), token);
  const work = [asksForWork(port, "m1")];
  for (const name of ["three 1", "one 3", "one 2", "one 1", "two 1"]) { // The last is one that waited, since the dispatcher doesn't wait for one 1, which is out.
    assert.equal(work[0]!.answer(), null, "nothing goes out before they are all back");
    const { answer } = asks(home, port, "GET", `/runs/${ids.get(name)}`, { from: "0" }, undefined, name === "one 2" ? token : ownTokenOf(home)); // One is of an older hive test.
    await until(`${name} is back`, () => answer()?.statusCode === 200);
  }
  await until("a is back too", () => a.said().includes(AGAIN));
  const got: string[] = [];
  for (let i = 1; i <= 4; i++) {
    await until("a run goes out", () => work.at(-1)!.answer() !== null);
    got.push(given(work.at(-1)!.answer));
    work.push(asksForWork(port, `m${i + 1}`));
  }
  assert.deepEqual(got, ["three 1", a.checkout, "two 1", "one 2"], "three 1 is still first, and then a has its turn back, as its worker stopped");
  assert.equal(rowsIn(home)[1]![1], "running", "the one that was out stays out");
});

/** Each row is what the damaged line of a log is, the line, what comes after it, and why it can't be read. */
const DAMAGED: [what: string, line: string, after: string, why: string][] = [
  ["text that isn't JSON", "not JSON", "", "it isn't JSON"],
  ["text that isn't JSON, with a good line after it", "not JSON", '{"waiting":true}\n', "it isn't JSON"],
  ["an empty line", "", "", "it isn't JSON"],
  ["null", "null", "", "it isn't a line of a run"],
  ["an array", "[]", "", "it isn't a line of a run"],
  ["an object that is no kind of line", "{}", "", "it isn't a line of a run"],
  ["output that isn't text", '{"out":5}', "", "it isn't a line of a run"],
];

for (const [what, line, after, why] of DAMAGED) {
  test(`a dispatcher starts though the log of a run has a damaged line, which is ${what}, and drops that run alone`, async (t) => {
    const home = ownHome(t, NAMED);
    const first = await dispatchHere(t, {});
    const a = startNamed(t, "a");
    await until("a runs", () => hasBegun(home, "a"));
    const b = startNamed(t, "b");
    await until("b waits", () => b.said() === WAITS);
    remember();
    await first.stop();
    const logOf = (id: number) => path.join(dispatcherFile("runs"), String(id), "log");
    appendFileSync(logOf(1), '{"out":"cut o'); // As when the dispatcher was killed partway through it, which damages nothing.
    keep(99, Buffer.from("files")).add({ code: 0 }); // One that has ended, which the queue has no more.
    const [since, sinceOfEnded] = [2, 99].map((id) => {
      const at = readFileSync(logOf(id), "utf8").split("\n").length;
      appendFileSync(logOf(id), `${line}\n${after}`);
      return `since line ${at} of its log can't be read: ${why}.`;
    });

    const { port, said } = await dispatchHere(t, {}, first.port);
    assert.ok(said().includes(`a-card: run 2 was dropped, ${since}\n`), said());
    assert.ok(said().includes(`Run 99 was dropped, ${sinceOfEnded}\n`), said());
    assert.ok(markedIn(home).includes(`a-card: Dropped, ${since}`), didIn(home).join("\n"));
    assert.deepEqual(readdirSync(dispatcherFile("runs")), ["1"]);
    const { answer } = asks(home, port, "GET", "/runs/99", { from: "0" });
    await until("the dispatcher answers", () => answer() !== null);
    assert.equal(answer()!.statusCode, 404);
    assert.equal(await b.ended, 1, b.said());
    assert.ok(b.said().endsWith("The dispatcher runs again, but doesn't have this run any more. Run the tests again.\n"), b.said());
    await until("a starts from the beginning", () => a.said().includes(`${AGAIN}${RESTARTED}`));
    await finish(a, 0, home);
    assert.ok(!hasBegun(home, "b"));
    assert.deepEqual(statuses(home), ["passed", "cancelled"]);
  });
}

/** Each row is why the run of another computer goes back after a restart, what happens while the dispatcher is off, and what hive test says. */
const GOES_BACK: [why: string, meanwhile: (home: string, worker: Working) => void, says: string][] = [
  ["its worker is gone for a whole lease", (_, { process: { pid } }) => process.kill(pid!, "SIGKILL"), "The worker on mini hasn't been heard from for 6 seconds, so the run goes back in the queue.\n"],
  ["the workers talk to a new dispatcher in another way", (home) => usedBy(home, PROTOCOL - 1), "The dispatcher was started again with another version of hive, so the run starts from the beginning.\n"],
];

/** Has the runs of that home folder be those of a dispatcher with another PROTOCOL. */
function usedBy(home: string, protocol: number): void {
  const table = tableIn(home, false);
  table.exec(`PRAGMA user_version = ${protocol}`);
  table.close();
}

for (const [why, meanwhile, says] of GOES_BACK) {
  test(`after a restart, a run goes back in its queue when ${why}`, async (t) => {
    const home = ownHome(t, NAMED);
    const first = await dispatchHere(t, { lease: 6000 });
    const { a, b, c, mini, worker } = await keepAllBusy(t, home, first.port);
    remember();
    await first.stop();
    meanwhile(home, worker);
    await dispatchHere(t, { lease: 6000 }, first.port);
    const began = Date.now();
    await until("b goes back", () => b.said().includes(`${LOST}${AGAIN}${says}`));
    if (why.includes("lease")) assert.ok(Date.now() - began > 4000, "not before the lease is over");
    const did = didIn(home);
    const start = did.lastIndexOf("this Mac: The dispatcher started");
    assert.deepEqual(did.slice(start - 1, start + 2), ["this Mac: The dispatcher stopped", "this Mac: The dispatcher started", `a-card: Back in the queue: ${RESTARTED.trim()}`]);
    assert.ok(did.slice(start + 2).includes(`a-card: Back in the queue: ${says.split(", so the run goes back")[0]!.trim()}`), did.join("\n"));
    assert.equal(did.some((line) => line.startsWith("mini: Vanished: ")), why.includes("lease"), did.join("\n"));
    assert.deepEqual(markedIn(home).filter((line) => line.startsWith("mini: ")), [], "a line on a machine isn't one on a run");
    for (const run of [a, b, c]) letEnd(mini.home, run.name);
    for (const run of [a, b, c]) await finish(run, 0, home);
    assert.deepEqual(statuses(home), ["passed", "passed", "passed"]);
    assert.ok(b.said().endsWith("b is done\n"));
  });
}
