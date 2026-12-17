// Reports how many tests there are in the files that it is given, by their names
// or a glob, before run.sh runs them, for hive to show how far they are. Node's
// test runner only knows once it has run them all. So this loads each file with a
// `test` that counts instead, which runs none of them. It takes about a tenth of
// a second. With TEST_SHARD, it counts only the files of that shard.

import { appendFileSync, globSync } from "node:fs";
import { pathToFileURL } from "node:url";

const file = process.env.HIVE_TESTS_REPORT;
if (file !== undefined) {
  let total = 0;
  // Before any import of node:test, which would give the files the real one for good.
  Object.assign(process.getBuiltinModule("node:test"), { test: () => void total++ });
  const [shard, shards] = (process.env.TEST_SHARD || "1/1").split("/").map(Number);
  // The files that node's --test-shard picks: it sorts them all, then deals them out to the shards in turn.
  const files = globSync(process.argv.slice(2)).sort().filter((_, index) => index % shards! === shard! - 1);
  for (const name of files) {
    await import(pathToFileURL(name).href).catch(() => total++); // A file that crashes is one that fails, as in report.ts.
  }
  appendFileSync(file, `total ${total}\n`);
  process.exit(); // Whatever the files have left open.
}
