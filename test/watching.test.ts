import assert from "node:assert/strict";
import { test } from "node:test";
import { heightOf } from "../herdr/mods/hive/watching.js";

const API = "/code/api";
const running = { since: 1 };

// How high the Watch section is, for each state it can be in. Only a running watch in the wide panel has no line under its status.
const HEIGHTS: [what: string, at: object | null, narrow: boolean, height: number][] = [
  ["runs in a tab", { repo: API, running, tab: "t1" }, false, 36],
  ["runs in a tab and is being stopped", { repo: API, running, tab: "t1", stopping: true }, false, 36],
  ["runs outside Herdr", { repo: API, running, tab: null }, false, 36],
  ["runs outside Herdr and is being stopped", { repo: API, running, tab: null, stopping: true }, false, 36],
  ["is not known yet", null, false, 64],
  ["has no repo", { repo: null }, false, 64],
  ["is off", { repo: API, running: null }, false, 64],
  ["is starting", { repo: API, running: null, starting: true }, false, 64],
  ["is unknown", { repo: API, problem: "this space is on another computer" }, false, 64],
  ["runs, in the narrow panel", { repo: API, running, tab: "t1" }, true, 64],
  ["is off, in the narrow panel", { repo: API, running: null }, true, 64],
];
for (const [what, at, narrow, height] of HEIGHTS) {
  test(`the Watch section is ${height}px high while the watch ${what}`, () => assert.equal(heightOf(at, narrow), height));
}

test("the Watch section changes height as the watch starts and stops", () => {
  const states = [
    { repo: API, running: null },
    { repo: API, running: null, starting: true },
    { repo: API, running, tab: "t1" },
    { repo: API, running, tab: "t1", stopping: true },
    { repo: API, running: null },
  ];
  assert.deepEqual(states.map((at) => heightOf(at, false)), [64, 64, 36, 36, 64]);
});
