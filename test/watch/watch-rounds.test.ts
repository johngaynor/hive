// Starts hive: carry-on
import { CONFLICT, FAILED, round } from "../fake-watch.ts";
import type { Round } from "../fake-watch.ts";

/** Each row is what a card is sent back for, and what GitHub says after each time: that it is put right, or not yet. */
const ROUNDS: Round[] = [
  ["a conflict that is settled each time", CONFLICT, { checks: [{ name: "tests", state: "QUEUED" }] }, false],
  ["a check that passes each time", FAILED, {}, false],
];

for (const row of ROUNDS) round(row);
