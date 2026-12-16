import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

/** Passes once the report says that the second file has started and the third has ended, and fails when it doesn't within 10 seconds. */
const WAITS = `import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
test("waits", async () => {
  for (let i = 0; i < 200; i++) {
    const report = readFileSync(process.env.HIVE_TESTS_REPORT, "utf8");
    if (["started test/b-second.test.ts\\n", "ended test/c-crashes.test.ts\\n"].every((line) => report.includes(line))) return;
    await setTimeout(50);
  }
  throw new Error("the other files aren't reported while this one runs");
});`;

const MIXED = `import { test } from "node:test";
test("one", () => {});
test("two", () => { throw new Error("no\\n\\nfailed to say more"); });
test("three", { skip: true }, () => {});
test("four", () => { throw "only text"; });`;

/** Each row is a test file, in the order that node starts them, what it holds, and what it adds to the report for each test. The one that waits is before the one that crashes, and runs until that has ended, so that Node gets to what that says late. */
const FILES: [name: string, text: string, reports: (string | RegExp)[]][] = [
  ["a-first.test.ts", WAITS, ["passed waits"]],
  ["b-second.test.ts", MIXED, ["passed one", "failed two\n  test/b-second.test.ts:3\n  no\n  \n  failed to say more", "passed three", "failed four\n  test/b-second.test.ts:5\n  only text"]],
  ["c-crashes.test.ts", 'import "./gone.ts";', [/^failed test\/c-crashes\.test\.ts\n  test\/c-crashes\.test\.ts:1\n  test failed\n(?!.*^ +at )(  .*\n)*.*Cannot find module '.*gone\.ts'/ms]],
];

test("hive's own tests report how many there are, then each one that has ended, with the file and error of one that failed, and a file that crashed, and each file as it starts and ends", (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(path.join(folder, "test"));
  const report = path.join(folder, "report.txt");
  writeFileSync(report, "passed before\n");
  const { NODE_TEST_CONTEXT: _, ...env } = process.env; // With it, node takes this for a test file of the run that it is in.
  for (const [name, text] of FILES) writeFileSync(path.join(folder, "test", name), text);
  const node = (...args: string[]) => spawnSync(process.execPath, args, { cwd: folder, env: { ...env, HIVE_TESTS_REPORT: report }, encoding: "utf8" });
  const { status, stdout, stderr } = node(path.join(import.meta.dirname, "count.ts"));
  assert.deepEqual([status, stdout, stderr], [0, "", ""]);
  const tests = FILES.flatMap(([, , reports]) => reports);
  const before = `passed before\ntotal ${tests.length}\n`;
  assert.equal(readFileSync(report, "utf8"), before);
  // Two files at a time, so that the third has to wait for one to end.
  assert.equal(node("--test", "--test-concurrency=2", `--test-reporter=${path.join(import.meta.dirname, "report.ts")}`, "--test-reporter-destination=stdout", "test/*.test.ts").stdout, "");
  const text = readFileSync(report, "utf8");
  assert.ok(text.startsWith(before) && text.endsWith("\n"), text);
  const reported = text.slice(before.length, -1).split(/\n(?! {2})/); // Each test, and each file as it starts and ends, with the lines below it.
  const files = FILES.flatMap(([name]) => [`started test/${name}`, `ended test/${name}`]);
  assert.equal(reported.length, tests.length + files.length, text);
  for (const expected of [...tests, ...files]) assert.ok(reported.some((one) => (typeof expected === "string" ? one === expected : expected.test(one))), `${expected} isn't in:\n${text}`);
  for (const [name] of FILES) assert.ok(reported.indexOf(`started test/${name}`) < reported.indexOf(`ended test/${name}`), `${name} ends before it starts:\n${text}`);
  // The tests of a file come in between, in their order. A file that crashed is reported after its end, once Node gets to it.
  for (const [name, , reports] of FILES.slice(0, 2)) {
    const lines = [`started test/${name}`, ...reports, `ended test/${name}`];
    assert.deepEqual(reported.filter((one) => lines.includes(one)), lines, text);
  }
  // The first file waits for the others, so no start or end is held back, and the third starts when a file has ended, not when it is queued.
  assert.ok(reported.indexOf("started test/c-crashes.test.ts") > Math.min(...FILES.map(([name]) => reported.indexOf(`ended test/${name}`))), text);
});
