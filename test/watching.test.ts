import assert from "node:assert/strict";
import { test } from "node:test";
import { heightOf, tipOf } from "../herdr/mods/hive/watching.js";

const API = "/code/api";
const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const running = { since: SINCE };

// How high the Watch section is, for each state it can be in. It is one row in all of them, so that it never changes height.
const STATES: [what: string, at: object | null, narrow: boolean][] = [
  ["runs in a tab", { repo: API, running, tab: "t1" }, false],
  ["runs in a tab and is being stopped", { repo: API, running, tab: "t1", stopping: true }, false],
  ["runs outside Herdr", { repo: API, running, tab: null }, false],
  ["runs outside Herdr and is being stopped", { repo: API, running, tab: null, stopping: true }, false],
  ["is not known yet", null, false],
  ["has no repo", { repo: null }, false],
  ["is off", { repo: API, running: null }, false],
  ["is starting", { repo: API, running: null, starting: true }, false],
  ["is unknown", { repo: API, problem: "this space is on another computer" }, false],
  ["runs, in the narrow panel", { repo: API, running, tab: "t1" }, true],
  ["is off, in the narrow panel", { repo: API, running: null }, true],
];
for (const [what, at, narrow] of STATES) {
  test(`the Watch section is 36px high while the watch ${what}`, () => assert.equal(heightOf(at, narrow), 36));
}

// What hovering the status says, for each state.
const TIPS: [what: string, at: object | null, tip: string][] = [
  ["is not known yet", null, ""],
  ["has no repo", { repo: null }, "Open a terminal in a repo to watch it."],
  ["is unknown", { repo: API, problem: "this space is on another computer" }, "this space is on another computer"],
  ["is off", { repo: API, running: null }, "The pull requests of api wait until it runs."],
  ["is starting", { repo: API, running: null, starting: true }, "The pull requests of api wait until it runs."],
  ["runs in a tab", { repo: API, running, tab: "t1" }, "api, since 14:02"],
  ["runs outside Herdr", { repo: API, running, tab: null }, "api, since 14:02, outside Herdr"],
];
for (const [what, at, tip] of TIPS) {
  test(`hovering the status says "${tip}" while the watch ${what}`, () => assert.equal(tipOf(at), tip));
}
