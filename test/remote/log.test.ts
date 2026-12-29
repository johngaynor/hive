// Starts hive: remote
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there.

import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { logOf } from "../../src/card/log.ts";
import type { Entry } from "../../src/card/log.ts";
import { fileOf } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { test } from "../dispatching.ts";
import { inSpace } from "../fake-claude.ts";
import { aRepo, getCard, getCardLog, logs, newCard, startRemote } from "./remote-shared.ts";

/** When an earlier card of the same name as a new one began. */
const EARLIER = "2025-12-31T00:00:00.000Z";

test("get_card_log gives the last lines of a card's current run, the oldest first, 20 or as many as it is asked for", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const folder = newCard(checkout, "LAB-12 Export orders", "LAB-12 Export orders\n\nLink: https://linear.app/acme/issue/LAB-12");
  const other = newCard(checkout, "Another card");
  const time = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
  for (let i = 1; i <= 101; i++) {
    logs(folder, "earlier", "started", { run: EARLIER, time: time(i) });
    logs(folder, "plan", "done", { seconds: i, time: time(i) });
    logs(other, "another", "started", { time: time(i) });
  }
  const remote = await startRemote(t);
  for (const card of ["LAB-12", "lab-12-export-orders"]) {
    for (const [lines, given] of [[undefined, 20], [1, 1], [5, 5], [100, 100]] as const) {
      const last = Array.from({ length: given }, (_, i) => 101 - given + 1 + i).map((i) => ({ time: time(i), step: "plan", event: "done", seconds: i }));
      const { isError, found } = await getCardLog(remote, { card, ...(lines !== undefined && { lines }) });
      assert.deepEqual([isError, found], [false, { lines: last }], `${lines} lines of ${card}`);
    }
  }
});

test("get_card_log gives no lines for a card that has none yet", async (t) => {
  const [none, some] = [aRepo(t), aRepo(t)];
  inSpace(t, none.checkout, { name: "acme" });
  inSpace(t, some.checkout, { name: "beta" });
  newCard(none.checkout, "No log");
  logs(newCard(some.checkout, "Only before"), "plan", "done", { run: EARLIER });
  makeWorktree(some.checkout, "Cut off"); // It has no run.
  const remote = await startRemote(t);
  for (const card of ["no-log", "only-before", "cut-off"]) assert.deepEqual(await getCardLog(remote, { card }), { isError: false, text: '{"lines":[]}', found: { lines: [] } }, card);
});

const NO_COUNT = "get_card_log needs lines as a whole number from 1 to 100.";
const NO_TEXT = "get_card_log needs card as text: an issue such as LAB-123 or #12, or the name of a card's worktree.";

/** Each row is what get_card_log is given that it can't take, and what it says. */
const REFUSED: [given: unknown, says: string][] = [
  ...[0, -1, 101, 1.5, "5", null].map((lines): [unknown, string] => [{ card: "a-card", lines }, NO_COUNT]),
  [{ card: "LAB-13" }, "No card has that issue or worktree name."],
  [{ lines: 5 }, NO_TEXT],
  [{ card: 12 }, NO_TEXT],
  [{ card: "a-card", space: "acme" }, "get_card_log takes only card and lines, and was given space."],
];

test("get_card_log says so as its own failure when it is given a card or a number of lines that it can't take", async (t) => {
  const [one, two] = [aRepo(t), aRepo(t)];
  inSpace(t, one.checkout, { name: "acme" });
  inSpace(t, two.checkout, { name: "beta" });
  newCard(one.checkout, "A card");
  newCard(one.checkout, "Twice");
  newCard(two.checkout, "Twice");
  const remote = await startRemote(t);
  for (const [given, text] of REFUSED) assert.deepEqual(await getCardLog(remote, given), { isError: true, text, found: null }, JSON.stringify(given));
  const twice = await getCard(remote, { card: "twice" });
  assert.match(twice.text, /^2 cards have that issue or worktree name:\n/);
  assert.deepEqual(await getCardLog(remote, { card: "twice" }), twice);
});

/** Each row is what of a card can't be read, what makes it so, and what get_card_log says. */
const UNREAD: [what: string, spoil: (folder: string) => void, says: string][] = [
  ["log", (folder) => mkdirSync(logOf(folder)), "hive can't read the card's log: EISDIR: illegal operation on a directory, read"],
  ["run", (folder) => rmSync(fileOf(folder)), "hive can't read the card's run: The run that hive saved in <path> is gone, so this card can't go on."],
];
for (const [what, spoil, text] of UNREAD) {
  test(`get_card_log says why when it can't read the ${what} of a card`, async (t) => {
    const { checkout } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    spoil(newCard(checkout, "A card"));
    assert.deepEqual(await getCardLog(await startRemote(t), { card: "a-card" }), { isError: true, text, found: null });
  });
}

test("get_card_log gives only some fields of a line, hides each path and token in its texts, and cuts them", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const [workers, own] = ["1".repeat(64), "2".repeat(64)];
  const dispatcher = path.join(homedir(), ".hive/dispatcher");
  mkdirSync(dispatcher, { recursive: true });
  for (const [name, token] of [["token", workers], ["own-token", own]] as const) {
    t.after(() => rmSync(path.join(dispatcher, name)));
    writeFileSync(path.join(dispatcher, name), token, { flag: "wx" });
  }
  const remote = await startRemote(t);
  const folder = newCard(checkout, "A card");
  const long = `In ${folder}/src with ${remote.token}, ${workers} and ${own} ${"x".repeat(5000)}`;
  const whole = `In <path> with <token>, <token> and <token> ${"x".repeat(5000)}`;
  const cut = `${whole.slice(0, 4000)} … (cut, ${whole.length.toLocaleString("en-US")} characters in all)`;
  const time = "2026-01-01T00:01:00.000Z";
  /** What no answer may have. With the lines below, these are all the fields of the log. */
  const kept: Partial<Entry> = {
    session: "a-session", skipped: true, findings: [{ grade: "Minor", class: "a finding" }], heard: true, limit: "usage", resets: time, code: "ENOENT", path: "/a-folder/bin:/usr/bin", on: "a-machine", waited: 3, turn: 2, cpu: 4, commit: "a-commit", uncommitted: true, tree: "a-tree",
    areas: ["an-area"], scorer: "a-scorer", scope: "stage", round: 1, factory: "a-factory", imports: { base: "a-sha" }, passing: 0.5, passed: true,
  };
  const add = (step: string, event: Entry["event"], more: Partial<Entry>) => logs(folder, step, event, { ...kept, time, ...more });
  add("plan", "done", { next: "build", seconds: 60, cost: 0.25 });
  add("plan/score", "scored", { label: long, score: 0.75, seconds: 5, cost: 0.01 });
  add("build/tests", "failed", { seconds: 30, tests: 12, failedTests: [{ name: "it ends", file: "test/timer.test.ts" }, { name: long }] });
  add("build", "crashed", { why: long, seconds: 90 });
  add("build", "crashed", { why: "Command failed: ps -o stat= -p 4711\nSign in with:\n  claude auth login" });
  add("build", "crashed", { why: `The MCP server docs isn't approved. Approve its entry with hive mcp allow ${folder} docs, which prints it.` });
  const { isError, found } = await getCardLog(remote, { card: "a-card" });
  assert.deepEqual([isError, found], [false, {
    lines: [
      { time, step: "plan", event: "done", next: "build", seconds: 60, cost: 0.25 },
      { time, step: "plan/score", event: "scored", seconds: 5, cost: 0.01, label: cut, score: 0.75 },
      { time, step: "build/tests", event: "failed", seconds: 30, tests: 12, failedTests: ["it ends", cut] },
      { time, step: "build", event: "crashed", seconds: 90, why: cut },
      { time, step: "build", event: "crashed", why: "a command failed" },
      { time, step: "build", event: "crashed", why: "The MCP server docs isn't approved." },
    ],
  }]);
});
