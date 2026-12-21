import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openQueue } from "../../src/runner/queue.ts";

/** Each row is what happens, where a letter is a run of that queue that is handed in, "next" is the worker asking for one, "back" is the run that was given out last going back, and "reopen" is the dispatcher starting again, and the queues whose runs it gets, the oldest first in each. */
const TURNS: [what: string, happens: string[], gets: string[]][] = [
  ["two runs of A wait, and then one of B", ["A", "A", "B", "next", "next", "next"], ["A1", "B1", "A2"]],
  ["A was served before another run of it waits, and then one of B", ["A", "next", "A", "B", "next", "next"], ["A1", "B1", "A2"]],
  ["three queues wait, and one has come back", ["A", "B", "C", "next", "A", "next", "next", "next"], ["A1", "B1", "C1", "A2"]],
  ["three queues wait with several runs each, one of them served already", ["A", "next", "A", "A", "B", "C", "C", "B", "next", "next", "next", "next", "next", "next"], ["A1", "B1", "C1", "A2", "B2", "C2", "A3"]],
  ["only one queue waits", ["A", "A", "next", "next", "next"], ["A1", "A2", "none"]],
  ["a run goes back, which is the oldest of its queue again, and that queue has the turn that it had", ["A", "A", "B", "next", "back", "next", "next", "next"], ["A1", "A1", "B1", "A2"]],
  ["the dispatcher starts again while all of them wait", ["A", "A", "B", "reopen", "next", "next", "next"], ["A1", "B1", "A2"]],
  ["the dispatcher starts again once A was served", ["A", "next", "A", "B", "reopen", "next", "next", "next"], ["A1", "B1", "A2", "none"]],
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
      counts.set(one, (counts.get(one) ?? 0) + 1);
      names.set(queue.add(one), `${one}${counts.get(one)}`);
    }
    assert.deepEqual(got, gets);
    for (const { at, order } of told) assert.deepEqual(order.length > 0 ? order : ["none"], got.slice(at, at + Math.max(1, order.length)));
  });
}

test("a table from before a run outlasted its dispatcher can be opened, and then takes runs", (t) => {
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
  older.close();
  const queue = openQueue(file);
  t.after(queue.close);
  const added = queue.add("B", "/b", ["tests", "step"]);
  assert.equal(queue.next("mini", [], "a process", "a take"), added);
  const shard = queue.add("C", "/c", [], "2/4");
  assert.deepEqual(queue.left(), [
    { id: 1, checkout: null, areas: [], shard: "", by: { worker: "this Mac", process: "", take: "" } },
    { id: added, checkout: "/b", areas: ["tests", "step"], shard: "", by: { worker: "mini", process: "a process", take: "a take" } },
    { id: shard, checkout: "/c", areas: [], shard: "2/4", by: null },
  ]);
});

test("how long a run has gone on counts from when a worker got it, and again from the start once it has been back in the queue", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const folder = mkdtempSync(path.join(tmpdir(), "hive-queue-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = path.join(folder, "runs.db");
  const queue = openQueue(file);
  t.after(queue.close);
  const id = queue.add("A");
  assert.deepEqual(queue.runningSince(1_000_000), [], "it only waits");

  t.mock.timers.setTime(2_000_000);
  assert.equal(queue.next("worker"), id);
  assert.deepEqual([queue.runningSince(1_999_999), queue.runningSince(2_000_000)], [[], [id]]);

  // Nothing in hive puts a run back yet.
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const other = new DatabaseSync(file);
  other.exec("UPDATE runs SET status = 'waiting', worker_id = NULL");
  other.close();
  assert.deepEqual(queue.runningSince(2_000_000), []);
  t.mock.timers.setTime(3_000_000);
  assert.equal(queue.next("another worker"), id);
  assert.deepEqual([queue.runningSince(2_999_999), queue.runningSince(3_000_000)], [[], [id]]);

  queue.end(id, "timed out");
  assert.deepEqual(queue.runningSince(3_000_000), []);
});
