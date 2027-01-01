// Starts hive: remote
// Each test here has the dispatcher's table in the tests' own home folder, which goes
// when it ends, and starts a hive remote there. No dispatcher runs: where one is to,
// the test's own process holds its lock.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { hiveFolder } from "../../src/files.ts";
import { lock } from "../../src/lock.ts";
import { openQueue } from "../../src/runner/queue.ts";
import { DISPATCHING, OWN, dispatcherFile } from "../../src/runner/reach.ts";
import { tableIn, test } from "../dispatching.ts";
import { listTestRuns, startRemote } from "./remote-shared.ts";

/** Where the dispatcher's table is, which is removed when the test ends. */
function tableFile(t: TestContext): string {
  hiveFolder("dispatcher");
  const file = dispatcherFile("runs.db");
  t.after(() => rmSync(file, { force: true }));
  return file;
}

test("list_test_runs gives the runs that run and then those that wait, each by number, also once no dispatcher runs", async (t) => {
  const queue = openQueue(tableFile(t));
  queue.add("A", "/code/a-card");
  queue.add("B", "/code/b-card", ["remote", "runner/queue"], "2/4");
  queue.add("C", "/code/the repo");
  queue.add("D", "/code/d-card", ["docs"], "", true);
  queue.add("E", "/code/e-card");
  assert.equal(queue.next(OWN, [1, 2, 4, 5]), 3, "it starts before 2, so that the order by start is another");
  assert.equal(queue.next("you@mini-1", [1, 4, 5]), 2);
  assert.equal(queue.next("mini-2", [1, 4]), 5);
  queue.end(5, "passed");
  const table = tableIn(homedir(), true);
  const startOf = (id: number) => new Date(Number(table.prepare("SELECT started_at FROM runs WHERE id = ?").get(id)!.started_at)).toISOString();
  const [second, third] = [startOf(2), startOf(3)];
  table.close();
  const free = lock(dispatcherFile("lock"), DISPATCHING) ?? assert.fail("it is locked already");
  t.after(free);
  const remote = await startRemote(t);

  const all = {
    dispatcher_runs: true,
    runs: [
      { id: 2, checkout: "b-card", areas: ["remote", "runner/queue"], shard: "2/4", status: "running", machine: "you@mini-1", started: second },
      { id: 3, checkout: "the repo", areas: [], shard: null, status: "running", machine: OWN, started: third },
      { id: 1, checkout: "a-card", areas: [], shard: null, status: "waiting", machine: null, started: null },
      { id: 4, checkout: "d-card", areas: ["docs"], shard: null, status: "waiting", machine: null, started: null },
    ],
  };
  const { isError, found } = await listTestRuns(remote);
  assert.equal(isError, false);
  assert.deepEqual(found, all);

  free();
  queue.close();
  assert.deepEqual((await listTestRuns(remote)).found, { ...all, dispatcher_runs: false });
});

/** Each row is what there is in place of a table, and what its file has, or null for no file. */
const NO_TABLE: [what: string, has: string | null][] = [["no file", null], ["an empty file", ""]];
for (const [what, has] of NO_TABLE) {
  test(`list_test_runs gives no runs with ${what} in place of the table, and makes none`, async (t) => {
    const file = tableFile(t);
    if (has !== null) writeFileSync(file, has);
    const { isError, found } = await listTestRuns(await startRemote(t));
    assert.equal(isError, false);
    assert.deepEqual(found, { dispatcher_runs: false, runs: [] });
    assert.equal(existsSync(file) ? readFileSync(file, "utf8") : null, has);
  });
}

test("list_test_runs reads a table of an older hive, and leaves it as it is", async (t) => {
  const file = tableFile(t);
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const older = new DatabaseSync(file);
  older.exec(`CREATE TABLE runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT NOT NULL, status TEXT NOT NULL,
    worker_id TEXT, lease_expires_at INTEGER, started_at INTEGER, created_at INTEGER NOT NULL)`);
  older.exec("INSERT INTO runs (agent_id, status, created_at) VALUES ('A', 'waiting', 1)");
  older.exec("INSERT INTO runs (agent_id, status, worker_id, started_at, created_at) VALUES ('B', 'running', 'mini', 1000, 1)");
  older.close();
  const before = readFileSync(file);
  const { isError, found } = await listTestRuns(await startRemote(t));
  assert.equal(isError, false);
  const unknown = { checkout: null, areas: [], shard: null };
  assert.deepEqual(found!.runs, [
    { id: 2, ...unknown, status: "running", machine: "mini", started: "1970-01-01T00:00:01.000Z" },
    { id: 1, ...unknown, status: "waiting", machine: null, started: null },
  ]);
  assert.ok(readFileSync(file).equals(before), "the file is as it was");
});

/** Each row is what can't be read, which of the dispatcher's files that is, what puts it there, and what the tool says. SQLite words a folder in its own way on each system. */
const UNREAD: [what: string, name: "runs.db" | "lock", put: (file: string) => void, says: RegExp][] = [
  ["the table is a file that is no table", "runs.db", (file) => writeFileSync(file, "This is no table. ".repeat(100)), /^hive can't read the dispatcher's runs: file is not a database$/],
  ["the table is a folder", "runs.db", (file) => mkdirSync(file), /^hive can't read the dispatcher's runs: (?:disk I\/O error|unable to open database file)$/],
  ["the table is a link to where nothing is", "runs.db", (file) => symlinkSync("/Volumes/No such/runs.db", file), /^hive can't read the dispatcher's runs: <path> leads to <path>, which isn't there$/],
  ["the dispatcher's lock can't be read", "lock", (file) => mkdirSync(file), /^hive couldn't list the test runs\. What hive remote prints says why\.$/],
];
for (const [what, name, put, says] of UNREAD) {
  test(`list_test_runs says so as its own failure, and names no path, when ${what}`, async (t) => {
    hiveFolder("dispatcher");
    const file = dispatcherFile(name);
    t.after(() => rmSync(file, { recursive: true }));
    put(file);
    const { isError, text, found } = await listTestRuns(await startRemote(t));
    assert.deepEqual([isError, found], [true, null]);
    assert.match(text, says);
  });
}

test("list_test_runs hides each token, path and address", async (t) => {
  const file = tableFile(t);
  const remote = await startRemote(t);
  const queue = openQueue(file);
  t.after(queue.close);
  const folder = path.join(homedir(), "some-work");
  const address = "100.101.102.103";
  queue.add("A", path.join(folder, remote.token), ["/etc/hosts"]);
  queue.add("B", path.join(folder, "b-card"));
  queue.add("C", path.join(folder, "c-card"));
  assert.deepEqual([`you@${address}`, "mini=/srv/x", "fd7a:115c:a1e0::1"].map((worker) => queue.next(worker)), [1, 2, 3]);
  const { text, found } = await listTestRuns(remote);
  assert.deepEqual(found!.runs.map(({ checkout, areas, machine }) => [checkout, areas, machine]), [
    ["<token>", ["<path>"], "you@<address>"],
    ["b-card", [], "mini=<path>"],
    ["c-card", [], "<address>"],
  ]);
  for (const hidden of [remote.token, remote.act, homedir(), "some-work", address, "fd7a"]) assert.ok(!text.includes(hidden), `${hidden} is in ${text}`);
});
