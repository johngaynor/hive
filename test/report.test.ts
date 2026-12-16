import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

/** Passes once the report says that the second file has started, and fails when it doesn't within 10 seconds. */
const WAITS = `import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
test("waits", async () => {
  for (let i = 0; i < 200; i++) {
    if (readFileSync(process.env.HIVE_TESTS_REPORT, "utf8").includes("started test/second.test.ts\\n")) return;
    await setTimeout(50);
  }
  throw new Error("the second file isn't reported as started");
});`;

/** Each row is a test file, in the order that node starts them, what it holds, and what it adds to the report between its start and its end. */
const FILES: [file: string, holds: string, reports: string[]][] = [
  ["test/first.test.ts", WAITS, ["passed waits"]],
  ["test/second.test.ts", 'import { test } from "node:test"; test("one", () => {}); test("two", () => { throw new Error("no"); }); test("three", { skip: true }, () => {});', ["passed one", "failed two", "passed three"]],
  ["test/third.test.ts", 'import "./gone.ts";', ["failed test/third.test.ts"]],
];

test("hive's own tests report how many there are, then each one that has ended, a file that crashed, and each file as it starts and ends", (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(path.join(folder, "test"));
  const report = path.join(folder, "report.txt");
  writeFileSync(report, "passed before\n");
  const { NODE_TEST_CONTEXT: _, ...env } = process.env; // With it, node takes this for a test file of the run that it is in.
  for (const [file, holds] of FILES) writeFileSync(path.join(folder, file), holds);
  const node = (...args: string[]) => spawnSync(process.execPath, args, { cwd: folder, env: { ...env, HIVE_TESTS_REPORT: report }, encoding: "utf8" });
  const { status, stdout, stderr } = node(path.join(import.meta.dirname, "count.ts"));
  assert.deepEqual([status, stdout, stderr], [0, "", ""]);
  const total = `total ${FILES.flatMap(([, , reports]) => reports).length}`;
  assert.equal(readFileSync(report, "utf8"), `passed before\n${total}\n`);
  // Two files at a time, so that the third has to wait for one to end.
  assert.equal(node("--test", "--test-concurrency=2", `--test-reporter=${path.join(import.meta.dirname, "report.ts")}`, "--test-reporter-destination=stdout", "test/*.test.ts").stdout, "");

  const lines = readFileSync(report, "utf8").trim().split("\n");
  const ofFiles = FILES.map(([file, , reports]) => [`started ${file}`, ...reports, `ended ${file}`]);
  assert.deepEqual([...lines].sort(), ["passed before", total, ...ofFiles.flat()].sort());
  for (const expected of ofFiles) assert.deepEqual(lines.filter((line) => expected.includes(line)), expected);
  assert.ok(lines.indexOf("started test/third.test.ts") > lines.findIndex((line) => line.startsWith("ended ")), lines.join("\n"));
});
