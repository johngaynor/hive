// Tests that leftovers.test.ts runs as a file of their own, to stop its process
// by a signal partway through the first. They are no part of hive's own tests, so
// the name of this file doesn't end as theirs do. The first adds a line to the file
// that STOPPED names, with the processes that it has started: a hive in a session
// of its own, that hive's fake just, and what this has put in a group of its own.
// Then it waits until that hive ends, as many tests do. So the second one, which
// adds a line too, starts when the hive is killed and this process goes on. With
// STOPPED_HEARS, the first also has something else listen for the signals, as
// hive's own code does when a test runs it in the file's process.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { clonedRepo, commands, until } from "./fake-claude.ts"; // It loads leftovers.ts, as it does for most test files.

const CLI = path.join(import.meta.dirname, "../src/cli.ts");

test("is stopped while hive runs", async (t) => {
  if (process.env.STOPPED_HEARS !== undefined) for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => {});
  // As in partway.ts, it waits for a file that never comes, with a process beside it in a group of its own.
  const folder = commands(t, { just: `exec bash -c 'set -m; sleep 1000 & set +m; echo "$$ $!" > "$0/began"; until [ -e "$0/go" ]; do sleep 0.05; done' "$(dirname "$0")"` });
  const hive = spawn(process.execPath, [CLI, "test"], { cwd: clonedRepo(t).checkout, stdio: "ignore", detached: true });
  const ended = once(hive, "exit");
  const began = path.join(folder, "began");
  await until("the tests run", () => existsSync(began) && readFileSync(began, "utf8").endsWith("\n"), 30);
  appendFileSync(process.env.STOPPED!, `${hive.pid} ${readFileSync(began, "utf8")}`);
  await ended;
});

test("comes after the one that is stopped", () => appendFileSync(process.env.STOPPED!, "another test ran\n"));
