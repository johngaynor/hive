import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openQueue } from "../../src/runner/queue.ts";
import type { Left } from "../../src/runner/queue.ts";

/** Each row is what happens, where a letter is a run of that queue that is handed in, one with a @ after it a run that is pinned to the worker, and one with a ! last a run that is marked first, "next" is the worker asking for one, "back" is the run that was given out last going back, and "reopen" is the dispatcher starting again, and the queues whose runs it gets, the oldest first in each. */
const TURNS: [what: string, happens: string[], gets: string[]][] = [
  ["two runs of A wait, and then one of B", ["A", "A", "B", "next", "next", "next"], ["A1", "B1", "A2"]],
  ["A was served before another run of it waits, and then one of B", ["A", "next", "A", "B", "next", "next"], ["A1", "B1", "A2"]],
  ["three queues wait, and one has come back", ["A", "B", "C", "next", "A", "next", "next", "next"], ["A1", "B1", "C1", "A2"]],
  ["three queues wait with several runs each, one of them served already", ["A", "next", "A", "A", "B", "C", "C", "B", "next", "next", "next", "next", "next", "next"], ["A1", "B1", "C1", "A2", "B2", "C2", "A3"]],
  ["only one queue waits", ["A", "A", "next", "next", "next"], ["A1", "A2", "none"]],
  ["a run goes back, which is the oldest of its queue again, and that queue has the turn that it had", ["A", "A", "B", "next", "back", "next", "next", "next"], ["A1", "A1", "B1", "A2"]],
  ["the dispatcher starts again while all of them wait", ["A", "A", "B", "reopen", "next", "next", "next"], ["A1", "B1", "A2"]],
  ["the dispatcher starts again once A was served", ["A", "next", "A", "B", "reopen", "next", "next", "next"], ["A1", "B1", "A2", "none"]],
  ["a first run comes after several runs of other queues that wait", ["A", "A", "B", "C", "F!", "next", "next", "next", "next", "next", "next"], ["F1", "A1", "B1", "C1", "A2", "none"]],
  ["runs of two queues are first, and wait with one that isn't", ["A", "F!", "G!", "F!", "next", "next", "next", "next", "next"], ["F1", "G1", "F2", "A1", "none"]],
  ["a queue whose first run was served has another first run when a first run of a second queue comes", ["F!", "next", "F!", "G!", "A", "next", "next", "next", "next"], ["F1", "G1", "F2", "A1", "none"]],
  ["a queue has a first run after one that isn't", ["A", "B", "A!", "next", "next", "next"], ["A2", "B1", "A1"]],
  ["a first run goes back, and is still first", ["A", "F!", "next", "back", "next", "next"], ["F1", "F1", "A1"]],
  ["a first run comes while another runs, and the dispatcher starts again", ["A", "next", "F!", "B", "reopen", "next", "next", "next"], ["A1", "F1", "B1", "none"]],
  ["a pinned run comes after one that isn't and one that is first", ["A", "B!", "P@", "next", "next", "next", "next"], ["P1", "B1", "A1", "none"]],
  ["pinned runs of two queues wait, which go in the order they came, with no turns", ["P@", "P@", "Q@", "next", "next", "next"], ["P1", "P2", "Q1"]],
  ["pinned runs of two queues wait, the later ones first, and the dispatcher starts again", ["P@", "P@!", "P@!", "Q@!", "reopen", "next", "next", "next", "next"], ["P2", "P3", "Q1", "P1"]],
  ["pinned runs of two queues wait, and the queue of the older one was served", ["P", "next", "P@", "Q@", "next", "next"], ["P1", "P2", "Q1"]],
  ["pinned runs of two queues that are first wait, the queue of the older one was served, and the dispatcher starts again", ["P", "next", "P@!", "Q@!", "reopen", "next", "next"], ["P1", "P2", "Q1"]],
  ["a queue has a pinned run before one that isn't, which keeps its turn", ["A@", "A", "B", "next", "next", "next"], ["A1", "A2", "B1"]],
  ["a queue had only a pinned run served, and the dispatcher starts again", ["A@", "next", "A", "B", "reopen", "next", "next"], ["A1", "A2", "B1"]],
];

for (const [what, happens, gets] of TURNS) {
  test(`the queues take turns, in the order that was told before, when ${what}`, (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-queue-"));
    t.after(() => rmSync(folder, { recursive: true }));
    const file = path.join(folder, "runs.db");
    let queue = openQueue(file);
    t.after(() => queue.close());
    const names = new Map<number, string>();
    const counts = new Map<string, number>();
    const got: string[] = [];
    /** What was told before each "next": how many had gone out by then, and the rest in order. */
    const told: { at: number; order: string[] }[] = [];
    let id: number | null = null;
    for (const [i, one] of happens.entries()) {
      if (one === "back") {
        queue.putBack(id!);
        continue;
      }
      if (one === "reopen") {
        queue.close();
        queue = openQueue(file);
        continue;
      }
      if (one === "next") {
        // It holds for as long as the runs only go out.
        const stays = happens.slice(i).findIndex((later) => later !== "next");
        const order = queue.order().map((waits) => names.get(waits)!);
        told.push({ at: got.length, order: stays === -1 ? order : order.slice(0, stays) });
        id = queue.next("worker");
        got.push(id === null ? "none" : names.get(id)!);
        continue;
      }
      const agent = one.replace(/[@!]/g, "");
      counts.set(agent, (counts.get(agent) ?? 0) + 1);
      names.set(queue.add(agent, "", [], "", one.endsWith("!"), one.includes("@") ? "worker" : ""),`${agent}${counts.get(agent)}`);
    }
    assert.deepEqual(got, gets);
    for (const { at, order } of told) assert.deepEqual(order.length > 0 ? order : ["none"], got.slice(at, at + Math.max(1, order.length)));
  });
}

test("a table from before a run outlasted its dispatcher can be opened, and then takes runs, where those that it had are not first", (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-queue-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = path.join(folder, "runs.db");
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const older = new DatabaseSync(file);
  older.exec(`CREATE TABLE runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('waiting', 'running', 'passed', 'failed', 'timed out', 'cancelled')),
    worker_id TEXT, lease_expires_at INTEGER, started_at INTEGER, created_at INTEGER NOT NULL)`);
  older.exec("INSERT INTO runs (agent_id, status, worker_id, started_at, created_at) VALUES ('A', 'running', 'this Mac', 1, 1)");
  older.exec("INSERT INTO runs (agent_id, status, created_at) VALUES ('D', 'waiting', 1)");
  older.close();
  const queue = openQueue(file);
  t.after(queue.close);
  t.mock.timers.enable({ apis: ["Date"], now: 5000 });
  const added = queue.add("B", "/b", ["tests", "step"], "", true);
  assert.deepEqual(queue.order(), [added, 2], "the run that waited is not first");
  t.mock.timers.setTime(6000);
  assert.equal(queue.next("mini", [], "a process", "a take"), added);
  t.mock.timers.setTime(7000);
  const shard = queue.add("C", "/c", [], "2/4", false, "", ["herdr/mod-check", "watch"], "", ["g++", "zip"], true);
  assert.deepEqual(queue.left(), [
    { id: 1, agent: "A", checkout: null, areas: [], shard: "", without: [], packages: [], pictures: false, pinned: "", handedIn: 1, backFrom: null, by: { worker: "this Mac", process: "", take: "", tools: "" } },
    { id: 2, agent: "D", checkout: null, areas: [], shard: "", without: [], packages: [], pictures: false, pinned: "", handedIn: 1, backFrom: null, by: null },
    { id: added, agent: "B", checkout: "/b", areas: ["tests", "step"], shard: "", without: [], packages: [], pictures: false, pinned: "", handedIn: 5000, backFrom: null, by: { worker: "mini", process: "a process", take: "a take", tools: "" } },
    { id: shard, agent: "C", checkout: "/c", areas: [], shard: "2/4", without: ["herdr/mod-check", "watch"], packages: ["g++", "zip"], pictures: true, pinned: "", handedIn: 7000, backFrom: null, by: null },
  ]);
  assert.equal(queue.next("mini"), 2, "it goes out before C, whose queue came later");
});

test("the table keeps what the worker of a run runs the tests with while it has it, and the machine that the run is pinned to, the areas that it leaves out, the packages that it needs, that its pictures come back and the worker that it went back from for good", (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-queue-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = path.join(folder, "runs.db");
  let queue = openQueue(file);
  t.after(() => queue.close());
  const id = queue.add("A", "", ["tests"], "", false, "this Mac", ["tests/slow"], "", ["zip"], true);
  /** What another dispatcher finds of the run. */
  const found = () => {
    queue.close();
    queue = openQueue(file);
    const [{ pinned, without, packages, pictures, backFrom, by }] = queue.left() as [Left];
    assert.deepEqual([pinned, without, packages, pictures], ["this Mac", ["tests/slow"], ["zip"], true]);
    return [backFrom, by && [by.worker, by.tools]];
  };
  queue.next("mini", [], "", "", "just 0.1");
  assert.deepEqual(found(), [null, ["mini", "just 0.1"]]);
  queue.putBack(id, "mini");
  assert.deepEqual(found(), ["mini", null]);
  queue.next("studio", [], "", "", "just 1.0");
  assert.deepEqual(found(), ["mini", ["studio", "just 1.0"]]);
  queue.putBack(id); // Such as when studio is lost.
  assert.deepEqual(found(), ["mini", null]);
});

test("the table tells when the last run that is pinned to each machine came, also one that has ended, and once it is opened again", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const folder = mkdtempSync(path.join(tmpdir(), "hive-queue-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = path.join(folder, "runs.db");
  let queue = openQueue(file);
  t.after(() => queue.close());
  assert.deepEqual(queue.pinnedLast(), new Map());
  for (const [at, pinned] of [[1000, "mini"], [2000, "this Mac"], [3000, "mini"], [4000, ""]] as const) {
    t.mock.timers.setTime(at);
    const id = queue.add("A", "", [], "", false, pinned);
    if (at !== 3000) continue;
    t.mock.timers.setTime(3300);
    assert.equal(queue.next("mini", [id - 2, id - 1]), id);
    t.mock.timers.setTime(3600);
    queue.end(id, "passed");
  }
  const last = new Map([["mini", 3000], ["this Mac", 2000]]);
  assert.deepEqual(queue.pinnedLast(), last);
  queue.close();
  queue = openQueue(file);
  assert.deepEqual(queue.pinnedLast(), last);
});

test("how long a run has gone on counts from when a worker got it, and again from the start once it has been back in the queue", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const folder = mkdtempSync(path.join(tmpdir(), "hive-queue-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const queue = openQueue(path.join(folder, "runs.db"));
  t.after(queue.close);
  const id = queue.add("A");
  assert.deepEqual(queue.runningSince(1_000_000), [], "it only waits");

  t.mock.timers.setTime(2_000_000);
  assert.equal(queue.next("worker"), id);
  assert.deepEqual([queue.runningSince(1_999_999), queue.runningSince(2_000_000)], [[], [id]]);

  queue.putBack(id);
  assert.deepEqual(queue.runningSince(2_000_000), []);
  t.mock.timers.setTime(3_000_000);
  assert.equal(queue.next("another worker"), id);
  assert.deepEqual([queue.runningSince(2_999_999), queue.runningSince(3_000_000)], [[], [id]]);

  queue.end(id, "timed out");
  assert.deepEqual(queue.runningSince(3_000_000), []);
});
