// Runs the test files that it is given after the limit of each test in them, in
// milliseconds, by their names or a glob, for run.sh. With TEST_SHARD, it runs
// only the files of that shard, which shards.ts deals out by how long each takes.
// The longest go first, so that none of them runs by itself at the end. It prints
// each test, and report.ts reports it.
//
// It is here in place of node --test for ends.ts, which ends a file whose test has
// left something open, such as a timer. Node can do that with --test-force-exit, or
// forceExit here, but with either, some tests were never reported, though the run
// passed.

import { globSync } from "node:fs";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import report from "./report.ts";
import { ownShard } from "./shards.ts";

const [limit, ...names] = process.argv.slice(2);

// Each file runs in a process of its own, which a signal to this one alone doesn't reach.
const stopping = new AbortController();
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => {
    process.exitCode = 1;
    stopping.abort();
  });
}

const events = run({
  signal: stopping.signal,
  files: ownShard(globSync(names)), // As count.ts has them, so that it counts the tests that run. Node starts them in this order.
  concurrency: true,
  execArgv: [`--test-timeout=${limit}`, `--import=${import.meta.resolve("./ends.ts")}`], // For each file's own process, so that the limit is each test's and not the file's.
});
events.on("test:fail", () => (process.exitCode = 1));
events.compose(spec).pipe(process.stdout);
for await (const _ of report(events)); // It yields nothing.
