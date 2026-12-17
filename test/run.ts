// Runs the test files that it is given after the limit of each test in them, in
// milliseconds, by their names or a glob, for run.sh. With TEST_SHARD, it runs
// only the files of that shard. It prints each test, and report.ts reports it.
//
// It does what node --test does, but for how a file ends whose test has left
// something open, such as a timer. With --test-force-exit, Node 26 ends a file
// before all that it printed has arrived, so some of its tests are never reported.

import { globSync } from "node:fs";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import report from "./report.ts";

const [limit, ...names] = process.argv.slice(2);
const [index, total] = (process.env.TEST_SHARD || "1/1").split("/").map(Number);
const events = run({
  files: globSync(names).sort(), // As count.ts has them, so that both take the same shard.
  shard: { index: index!, total: total! },
  concurrency: true,
  execArgv: [`--test-timeout=${limit}`], // For each file's own process, so that the limit is each test's and not the file's.
  forceExit: true, // Or what a test that hangs has left open would keep its file from ending.
});
events.on("test:fail", () => (process.exitCode = 1));
events.compose(spec).pipe(process.stdout);
for await (const _ of report(events)); // It yields nothing.
