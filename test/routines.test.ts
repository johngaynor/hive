import assert from "node:assert/strict";
import { test } from "node:test";
import { routineRows } from "../herdr/mods/hive/routines.js";

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const running = (more: object = {}) => ({ name: "flaky-tests", pid: 7, since: SINCE, ended: 4, waiting: 2, ...more });

/** Each row is what the panel read, and the name and the words of each row of the Dashboard's Routines. */
const ROWS: [what: string, at: object, rows: [name: string, words: string][]][] = [
  ["a routine runs", { routines: { running: [running()] } }, [["flaky-tests", "since 14:02 · 4 runs ended · 2 wait"]]],
  ["one of its runs has ended and one waits", { routines: { running: [running({ ended: 1, waiting: 1 })] } }, [["flaky-tests", "since 14:02 · 1 run ended · 1 waits"]]],
  ["it has run no tests yet", { routines: { running: [running({ ended: 0, waiting: 0 })] } }, [["flaky-tests", "since 14:02 · 0 runs ended · 0 wait"]]],
  ["no one knows how many of its runs wait", { routines: { running: [running({ waiting: null })] } }, [["flaky-tests", "since 14:02 · 4 runs ended"]]],
  ["it has run since the day before", { routines: { running: [running({ since: SINCE - 24 * 3600_000 })] } }, [["flaky-tests", "since Jan 4 14:02 · 4 runs ended · 2 wait"]]],
  [
    "two run at once",
    { routines: { running: [running(), running({ pid: 8, ended: 0 })] } },
    [["flaky-tests", "since 14:02 · 4 runs ended · 2 wait"], ["flaky-tests", "since 14:02 · 0 runs ended · 2 wait"]],
  ],
  ["none runs", { routines: { running: [] } }, []],
  ["an older cards.ts read the repo", { repo: "/code/api", cards: [] }, []],
  ["nothing is read yet", {}, []],
];
for (const [what, at, rows] of ROWS) {
  test(`the Dashboard has ${rows.length === 0 ? "no row" : rows.map(([, words]) => `"${words}"`).join(" and ")} under Routines when ${what}`, () => {
    const found = routineRows(at, NOW);
    assert.deepEqual(found.map(({ name, words }: { name: string; words: string }) => [name, words]), rows);
    assert.equal(new Set(found.map(({ key }: { key: string }) => key)).size, rows.length, "each has a key of its own");
  });
}
