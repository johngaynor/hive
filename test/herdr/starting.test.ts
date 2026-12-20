import assert from "node:assert/strict";
import { test } from "node:test";
import { SHOWS_MS, startOf } from "../../herdr/mods/hive/starting.js";

const NOW = 1_000_000;

/** Each row is the last press of Start on an issue, if there was one, and whether it can be pressed, whether it is starting, and why it failed. */
const PRESSES: [what: string, press: object | undefined, can: boolean, starting: boolean, why: string | null][] = [
  ["that was never started", undefined, true, false, null],
  ["whose hive run is under way", {}, false, true, null],
  ["whose hive run has just ended well", { ended: NOW - SHOWS_MS + 1, why: null }, false, true, null],
  ["whose hive run ended well 20 seconds ago, with no card since", { ended: NOW - 20_000, why: null }, true, false, null],
  ["whose hive run has just failed", { ended: NOW, why: "It is closed." }, true, false, "It is closed."],
];
for (const [what, press, can, starting, why] of PRESSES) {
  test(`an issue ${what} ${can ? "can" : "can't"} be started`, () => {
    assert.deepEqual(startOf(press, NOW), { can, starting, why });
  });
}
