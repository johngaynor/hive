import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openQueue } from "../src/queue.ts";

/** Each row is what happens, where a letter is a run of that queue that is handed in and "next" is the worker asking for one, and the queues whose runs it gets, the oldest first in each. */
const TURNS: [what: string, happens: string[], gets: string[]][] = [
  ["two runs of A wait, and then one of B", ["A", "A", "B", "next", "next", "next"], ["A1", "B1", "A2"]],
  ["A was served before another run of it waits, and then one of B", ["A", "next", "A", "B", "next", "next"], ["A1", "B1", "A2"]],
  ["three queues wait, and one has come back", ["A", "B", "C", "next", "A", "next", "next", "next"], ["A1", "B1", "C1", "A2"]],
  ["only one queue waits", ["A", "A", "next", "next", "next"], ["A1", "A2", "none"]],
];

for (const [what, happens, gets] of TURNS) {
  test(`the queues take turns when ${what}`, (t) => {
    const queue = openQueue(":memory:");
    t.after(queue.close);
    const names = new Map<number, string>();
    const counts = new Map<string, number>();
    const got: string[] = [];
    for (const one of happens) {
      if (one === "next") {
        const id = queue.next("worker");
        got.push(id === null ? "none" : names.get(id)!);
        continue;
      }
      counts.set(one, (counts.get(one) ?? 0) + 1);
      names.set(queue.add(one), `${one}${counts.get(one)}`);
    }
    assert.deepEqual(got, gets);
  });
}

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
