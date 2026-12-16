import assert from "node:assert/strict";
import { test } from "node:test";
import { openQueue } from "../src/queue.ts";

/** Each row is what happens, where a letter is a run of that queue that is handed in, "next" is the worker asking for one, and "back" is the run that was given out last going back, and the queues whose runs it gets, the oldest first in each. */
const TURNS: [what: string, happens: string[], gets: string[]][] = [
  ["two runs of A wait, and then one of B", ["A", "A", "B", "next", "next", "next"], ["A1", "B1", "A2"]],
  ["A was served before another run of it waits, and then one of B", ["A", "next", "A", "B", "next", "next"], ["A1", "B1", "A2"]],
  ["three queues wait, and one has come back", ["A", "B", "C", "next", "A", "next", "next", "next"], ["A1", "B1", "C1", "A2"]],
  ["only one queue waits", ["A", "A", "next", "next", "next"], ["A1", "A2", "none"]],
  ["a run goes back, which is the oldest of its queue again, and that queue has the turn that it had", ["A", "A", "B", "next", "back", "next", "next", "next"], ["A1", "A1", "B1", "A2"]],
];

for (const [what, happens, gets] of TURNS) {
  test(`the queues take turns when ${what}`, (t) => {
    const queue = openQueue(":memory:");
    t.after(queue.close);
    const names = new Map<number, string>();
    const counts = new Map<string, number>();
    const got: string[] = [];
    let id: number | null = null;
    for (const one of happens) {
      if (one === "back") {
        queue.putBack(id!);
        continue;
      }
      if (one === "next") {
        id = queue.next("worker");
        got.push(id === null ? "none" : names.get(id)!);
        continue;
      }
      counts.set(one, (counts.get(one) ?? 0) + 1);
      names.set(queue.add(one), `${one}${counts.get(one)}`);
    }
    assert.deepEqual(got, gets);
  });
}
