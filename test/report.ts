// Has hive's own tests report each one as it ends, for hive to count when it
// runs them, and each test file as it starts and ends, for hive to name those
// that were still running when a test hung. Node's test runner takes this as a
// reporter, though it prints nothing itself.

import { appendFileSync } from "node:fs";
import type { TestEvent } from "node:test/reporters";

export default async function* report(events: AsyncIterable<TestEvent>): AsyncGenerator<never> {
  const file = process.env.HIVE_TESTS_REPORT;
  for await (const { type, data } of events) {
    // Node holds test:start back to keep the files in order, so only test:dequeue comes as a file starts.
    if (file === undefined || (type !== "test:dequeue" && type !== "test:complete")) continue;
    const name = data.name.replaceAll("\n", " ");
    const isFile = data.name.endsWith(".test.ts"); // Node has each file as a test too, with its path as its name.
    if (type === "test:dequeue") {
      if (isFile) appendFileSync(file, `started ${name}\n`);
      continue;
    }
    const { passed, error } = data.details;
    // A file counts as a test only when it crashed, since that says nothing of its tests.
    const crashed = !passed && (error as { failureType?: string } | undefined)?.failureType !== "subtestsFailed";
    const counted = !isFile || crashed ? `${passed ? "passed" : "failed"} ${name}\n` : "";
    appendFileSync(file, counted + (isFile ? `ended ${name}\n` : ""));
  }
}
