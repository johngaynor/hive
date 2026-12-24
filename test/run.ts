// Runs the test files that it is given after the limit of each test in them, in
// milliseconds, by their names or a glob, for run.sh. With TEST_SHARD, it runs
// only the files of that shard, which shards.ts deals out by how long each takes.
// With TEST_WITHOUT, it leaves out those of the areas in it. The longest go first,
// so that none of them runs by itself at the end. It prints each test, and
// report.ts reports it. With TEST_TIMES=1, it prints at the very end how long each
// file took, from its start to its end, as test/times.txt has it.
//
// It is here in place of node --test for ends.ts, which has the process of a file pass
// on what each test reports before the next one starts, and ends a file whose test has
// left something open, such as a timer. Node can do the second with --test-force-exit,
// or forceExit here, but with either, some tests were never reported, though the run
// passed.

import { globSync } from "node:fs";
import { finished } from "node:stream/promises";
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

const files = ownShard(globSync(names)); // As count.ts has them, so that it counts the tests that run. Node starts them in this order.
const events = run({
  signal: stopping.signal,
  files,
  concurrency: true,
  execArgv: [`--test-timeout=${limit}`, `--import=${import.meta.resolve("./ends.ts")}`], // For each file's own process, so that the limit is each test's and not the file's.
});
events.on("test:fail", () => (process.exitCode = 1));

/** When each test file started, and the seconds that each one that has ended took, by its path. */
const started = new Map<string, number>();
const took = new Map<string, number>();
// Node has each file as a test too, with its path as its name. As in report.ts, only test:dequeue comes as a file starts.
events.on("test:dequeue", ({ name }) => void (files.includes(name) && started.set(name, performance.now())));
events.on("test:complete", ({ name }) => void (started.has(name) && took.set(name, (performance.now() - started.get(name)!) / 1000)));

const printed = events.compose(spec);
printed.pipe(process.stdout);
for await (const _ of report(events)); // It yields nothing.
if (process.env.TEST_TIMES === "1") {
  await finished(printed, { writable: false }); // The reporter prints its summary last.
  for (const file of [...took.keys()].sort()) process.stdout.write(`${took.get(file)!.toFixed(1)} ${file}\n`);
}
