// Tests that always fail while what they started still runs, for
// leftovers.test.ts to run. They are no part of hive's own tests, so the name of
// this file doesn't end as theirs do. Each adds the processes that its fake just
// is to the file that PARTWAY names.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { clonedRepo, commands, until } from "./fake-claude.ts";
import { remember } from "./leftovers.ts";

const CLI = path.join(import.meta.dirname, "../src/cli.ts");

/** Each row is how hive stands when the test fails, what makes it so, and the test's own limit, when that is what ends it. */
const ROWS: [how: string, make: (hive: ChildProcess) => Promise<void>, timeout?: number][] = [
  ["while hive runs", async () => {}],
  ["at its limit", () => new Promise(() => {}), 5000],
  [
    "once hive was killed",
    async (hive) => {
      remember();
      hive.kill("SIGKILL");
      await once(hive, "exit");
    },
  ],
];

for (const [how, make, timeout] of ROWS) {
  test(`fails ${how}`, { timeout }, async (t) => {
    // It waits for a file that never comes, with a process beside it in a group of its own, which sh can't make on every system.
    const folder = commands(t, { just: `exec bash -c 'set -m; sleep 1000 & set +m; echo "$$ $!" > "$0/began"; until [ -e "$0/go" ]; do sleep 0.05; done' "$(dirname "$0")"` });
    const hive = spawn(process.execPath, [CLI, "test"], { cwd: clonedRepo(t).checkout, stdio: ["ignore", "pipe", "pipe"] });
    const began = path.join(folder, "began");
    await until("the tests run", () => existsSync(began) && readFileSync(began, "utf8").endsWith("\n"));
    appendFileSync(process.env.PARTWAY!, readFileSync(began));
    await make(hive);
    assert.fail(`failed partway ${how}`);
  });
}
