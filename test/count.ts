// Reports how many tests hive has before they run, for hive to show how far
// they are. Node's test runner only knows once it has run them all. So this
// loads every test file with a `test` that counts instead, which runs none of
// them. It takes about a tenth of a second.

import { appendFileSync, globSync } from "node:fs";
import { pathToFileURL } from "node:url";

const file = process.env.HIVE_TESTS_REPORT;
if (file !== undefined) {
  let total = 0;
  // Before any import of node:test, which would give the files the real one for good.
  Object.assign(process.getBuiltinModule("node:test"), { test: () => void total++ });
  for (const name of globSync("test/**/*.test.ts")) {
    await import(pathToFileURL(name).href).catch(() => total++); // A file that crashes is one that fails, as in report.ts.
  }
  appendFileSync(file, `total ${total}\n`);
  process.exit(); // Whatever the files have left open.
}
