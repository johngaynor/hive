// Has hive's own tests report each one as it ends, for hive to count when it
// runs them, and to say which failed and why. It reports each test file as it
// starts and ends too, for hive to name those that were still running when a
// test hung. Node's test runner takes this as a reporter, though it prints
// nothing itself.

import { appendFileSync } from "node:fs";
import path from "node:path";
import type { TestEvent } from "node:test/reporters";
import { inspect } from "node:util";

export default async function* report(events: AsyncIterable<TestEvent>): AsyncGenerator<never> {
  const file = process.env.HIVE_TESTS_REPORT;
  /** The end of what each test file has printed on stderr, by its path. */
  const said = new Map<string, string>();
  /** The test files whose tests ran, by their paths. count.ts counts the tests of those, and not the file too. */
  const ran = new Set<string>();
  for await (const { type, data } of events) {
    if (type === "test:stderr") {
      const from = path.resolve(data.file);
      said.set(from, ((said.get(from) ?? "") + data.message).slice(-10_000));
    }
    if (type === "test:summary" && data.file !== undefined && data.counts.tests > 0) ran.add(path.resolve(data.file)); // It comes before a test:fail of the file itself.
    if (file === undefined || (type !== "test:dequeue" && type !== "test:complete" && type !== "test:fail")) continue;
    const isFile = data.name.endsWith(".test.ts"); // Node has each file as a test too, with its path as its name.
    // Node holds test:start back to keep the files in order, so only test:dequeue comes as a file starts.
    if (type === "test:dequeue") {
      if (isFile) appendFileSync(file, `started ${data.name.replaceAll("\n", " ")}\n`);
      continue;
    }
    if (type === "test:complete" && isFile) appendFileSync(file, `ended ${data.name.replaceAll("\n", " ")}\n`);
    const { error } = data.details;
    const passed = type === "test:complete" && data.details.passed;
    if (passed && data.nesting > 0) continue; // A test inside another one, which count.ts doesn't count. One that failed is reported, since only its own error says why.
    // A file counts as a test here only when it failed by itself, such as when it crashed, since no test of it says so.
    if (isFile && (passed || (error as { failureType?: string } | undefined)?.failureType === "subtestsFailed")) continue;
    // A test is reported as it ends, and a file that crashed only once Node gets to it in the order of the files, since what it said on stderr comes no sooner.
    if (type !== (isFile ? "test:fail" : "test:complete")) continue;
    const lines = [`${passed ? "passed" : "failed"} ${data.name.replaceAll("\n", " ")}`];
    if (!passed) {
      const about = [messageOf(error)];
      if (data.file !== undefined) about.unshift(`${path.relative("", data.file)}:${data.line}`);
      if (isFile) about.push(endOf(said.get(path.resolve(data.file ?? data.name)) ?? "")); // Node says only that it failed.
      lines.push(...about.join("\n").trimEnd().split("\n").map((line) => `  ${line}`));
      // One that count.ts didn't count adds itself to the total, or hive could take the run for ended while its last test still goes on.
      if (data.nesting > 0 || (isFile && ran.has(path.resolve(data.file ?? data.name)))) lines.unshift("total 1");
    }
    appendFileSync(file, `${lines.join("\n")}\n`); // In one go, so that nothing of another test comes in between.
  }
}

/** What the test itself failed with, which Node has as the cause of an error of its own. It can be anything that a test throws. */
function messageOf(error: unknown): string {
  const { cause = error } = Object(error) as { cause?: unknown };
  const { message } = Object(cause) as { message?: unknown };
  return typeof message === "string" && message !== "" ? message : typeof cause === "string" ? cause : inspect(cause);
}

/** The end of what a file that crashed said, less the lines of the stack, which would leave no room for why. */
function endOf(stderr: string): string {
  return stderr.split("\n").filter((line) => !/^\s+at /.test(line)).join("\n").trim().slice(-600);
}
