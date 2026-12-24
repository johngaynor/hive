// Reports how many tests there are in the files that it is given, by their names
// or a glob, before run.sh runs them, for hive to show how far they are. Node's
// test runner only knows once it has run them all. So this loads each file with a
// `test` that counts instead, which runs none of them. It takes about a tenth of
// a second. With TEST_SHARD, it counts only the files of that shard, and with
// TEST_WITHOUT none of the areas in it. It takes its files from shards.ts, as
// run.ts does.

import { appendFileSync, globSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ownShard } from "./shards.ts";

const file = process.env.HIVE_TESTS_REPORT;
if (file !== undefined) {
  let total = 0;
  // Before any import of node:test, which would give the files the real one for good.
  Object.assign(process.getBuiltinModule("node:test"), { test: () => void total++ });
  for (const name of ownShard(globSync(process.argv.slice(2)))) {
    await import(pathToFileURL(name).href).catch(() => {}); // A file that crashes isn't a test, and report.ts adds it to the total when it fails.
  }
  appendFileSync(file, `total ${total}\n`);
  process.exit(); // Whatever the files have left open.
}
