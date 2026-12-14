// Has hive's own tests report each one as it ends, for hive to count when it
// runs them. Node's test runner takes this as a reporter, though it prints
// nothing itself.

import { appendFileSync } from "node:fs";
import type { TestEvent } from "node:test/reporters";

export default async function* report(events: AsyncIterable<TestEvent>): AsyncGenerator<never> {
  const file = process.env.HIVE_TESTS_REPORT;
  for await (const { type, data } of events) {
    if (file === undefined || type !== "test:complete") continue;
    const { passed, error } = data.details;
    // Node counts each file as a test too, with its path as its name. One counts here only when it crashed, since that says nothing of its tests.
    const crashed = !passed && (error as { failureType?: string } | undefined)?.failureType !== "subtestsFailed";
    if (!data.name.endsWith(".test.ts") || crashed) appendFileSync(file, `${passed ? "passed" : "failed"} ${data.name.replaceAll("\n", " ")}\n`);
  }
}
