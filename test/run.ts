// Runs the test files that it is given after the limit of each test in them, in
// milliseconds, by their names or a glob, for run.sh. With TEST_SHARD, it runs
// only the files of that shard. It prints each test, and report.ts reports it.
//
// It is here in place of node --test for ends.ts, which ends a file whose test has
// left something open, such as a timer. Node can do that with --test-force-exit, or
// forceExit here, but with either, some tests were never reported, though the run
// passed.

import { globSync } from "node:fs";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import report from "./report.ts";

const [limit, ...names] = process.argv.slice(2);
const [index, total] = (process.env.TEST_SHARD || "1/1").split("/").map(Number);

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
  files: globSync(names).sort(), // As count.ts has them, so that both take the same shard.
  shard: { index: index!, total: total! },
  concurrency: true,
  execArgv: [`--test-timeout=${limit}`, `--import=${import.meta.resolve("./ends.ts")}`], // For each file's own process, so that the limit is each test's and not the file's.
});
events.on("test:fail", () => (process.exitCode = 1));
events.compose(spec).pipe(process.stdout);
for await (const _ of report(events)); // It yields nothing.
