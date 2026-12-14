import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

/** Each row is a test file, and what it adds to the report. */
const FILES: [file: string, reports: string[]][] = [
  ['import { test } from "node:test"; test("one", () => {}); test("two", () => { throw new Error("no"); }); test("three", { skip: true }, () => {});', ["passed one", "failed two", "passed three"]],
  ['import "./gone.ts";', ["failed crashes.test.ts"]],
];

test("hive's own tests add each test that has ended to the report, and a file that crashed, but no other file", (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const report = path.join(folder, "report.txt");
  writeFileSync(report, "passed before\n");
  const { NODE_TEST_CONTEXT: _, ...env } = process.env; // With it, node takes this for a test file of the run that it is in.
  for (const [i, name] of ["tests.test.ts", "crashes.test.ts"].entries()) writeFileSync(path.join(folder, name), FILES[i]![0]);
  const run = () => spawnSync(process.execPath, ["--test", `--test-reporter=${path.join(import.meta.dirname, "report.ts")}`, "--test-reporter-destination=stdout", "*.test.ts"], { cwd: folder, env: { ...env, HIVE_TESTS_REPORT: report }, encoding: "utf8" });
  assert.equal(run().stdout, "");
  assert.deepEqual(readFileSync(report, "utf8").trim().split("\n").sort(), ["passed before", ...FILES.flatMap(([, reports]) => reports)].sort());
});
