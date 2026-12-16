import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const MIXED = `import { test } from "node:test";
test("one", () => {});
test("two", () => { throw new Error("no\\n\\nfailed to say more"); });
test("three", { skip: true }, () => {});
test("four", () => { throw "only text"; });`;

/** Each row is a test file, what it holds, and what it adds to the report for each test. The slow one is before the one that crashes, so that Node gets to what that says late. */
const FILES: [name: string, text: string, reports: (string | RegExp)[]][] = [
  ["a-slow.test.ts", 'import { test } from "node:test"; test("slow", () => new Promise((resolve) => setTimeout(resolve, 1500)));', ["passed slow"]],
  ["crashes.test.ts", 'import "./gone.ts";', [/^failed test\/crashes\.test\.ts\n  test\/crashes\.test\.ts:1\n  test failed\n(?!.*^ +at )(  .*\n)*.*Cannot find module '.*gone\.ts'/ms]],
  ["tests.test.ts", MIXED, ["passed one", "failed two\n  test/tests.test.ts:3\n  no\n  \n  failed to say more", "passed three", "failed four\n  test/tests.test.ts:5\n  only text"]],
];

test("hive's own tests report how many there are, then each one that has ended, with the file and error of one that failed, and a file that crashed, but no other file", (t) => {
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
  const ended = FILES.flatMap(([, , reports]) => reports);
  const before = `passed before\ntotal ${ended.length}\n`;
  assert.equal(readFileSync(report, "utf8"), before);
  assert.equal(node("--test", `--test-reporter=${path.join(import.meta.dirname, "report.ts")}`, "--test-reporter-destination=stdout", "test/*.test.ts").stdout, "");
  const text = readFileSync(report, "utf8");
  assert.ok(text.startsWith(before) && text.endsWith("\n"), text);
  const reported = text.slice(before.length, -1).split(/\n(?! {2})/); // Each test with the lines below it.
  assert.equal(reported.length, ended.length, text);
  for (const expected of ended) assert.ok(reported.some((one) => (typeof expected === "string" ? one === expected : expected.test(one))), `${expected} isn't in:\n${text}`);
});
