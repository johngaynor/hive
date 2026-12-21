// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { globSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { dealt, readTimes } from "./shards.ts";

// What report.test.ts leaves out too, and why.
const { NODE_TEST_CONTEXT: _, TEST_SHARD: __, TEST_TIMEOUT: ___, ...env } = process.env;

/** The TEST_SHARD of each of that many shards. */
const shardsOf = (total: number) => Array.from({ length: total }, (_, at) => `${at + 1}/${total}`);

test("each of hive's own test files is in exactly one shard, for 1 to 8 shards", () => {
  const root = path.join(import.meta.dirname, "..");
  const files = globSync("test/**/*.test.ts", { cwd: root }).sort();
  const times = readTimes(path.join(root, "test/times.txt"));
  assert.equal(times.get("test/space/space-commands.test.ts"), 165.4);
  for (let total = 1; total <= 8; total++) {
    assert.deepEqual(shardsOf(total).flatMap((shard) => dealt(files, times, shard)).sort(), files, `${total} shards`);
  }
});

/** Each row is the test files, in no order, the times that are listed, each TEST_SHARD, and the files that each of those gets, in their order. */
const DEALT: [what: string, files: string, times: Record<string, number>, shards: (string | undefined)[], expected: string[]][] = [
  ["the longest first, each to the shard with the least time, and ties by path and by number", "f e d c b a", { a: 1, b: 3, c: 3, d: 5, e: 1, f: 2 }, shardsOf(2), ["d f e", "b c a"]],
  ["a tie between shards whose times add up to the same only in decimals", "a b c d e", { a: 0.8, b: 0.6, c: 0.3, d: 0.1, e: 0.1 }, shardsOf(2), ["a d e", "b c"]],
  ["a file that isn't listed, as the median", "a b c d x", { a: 10, b: 6, c: 4, d: 1 }, shardsOf(2), ["a c", "b x d"]],
  ["none of a file that is listed and isn't there", "a b c", { a: 1, b: 3, c: 1, gone: 9 }, shardsOf(2), ["b", "a c"]],
  ["files with no times at all in turn", "a b c", {}, shardsOf(2), ["a c", "b"]],
  ["every file to one shard", "a b c", { a: 1, b: 3, c: 2 }, shardsOf(1), ["b c a"]],
  ["every file with no TEST_SHARD, or an empty one", "a b c", { a: 1, b: 3, c: 2 }, [undefined, ""], ["b c a", "b c a"]],
];

for (const [what, files, times, shards, expected] of DEALT) {
  test(`the test files are dealt out to the shards by their times: ${what}`, () => {
    assert.deepEqual(shards.map((shard) => dealt(files.split(" "), new Map(Object.entries(times)), shard).join(" ")), expected);
  });
}

test("a TEST_SHARD that is no shard is refused, so that a run of no tests doesn't pass", () => {
  for (const shard of ["0/4", "5/4", "2", "a/b"]) assert.throws(() => dealt(["a"], new Map(), shard), { message: `TEST_SHARD has to be a shard such as 1/4, not ${shard}` });
});

/** The tests in each file of a folder whose test/times.txt has the times below. */
const FILES: Record<string, string[]> = { one: ["a"], two: ["b", "c"], three: ["d", "e", "f"], four: ["g", "h", "i", "j"] };
const TIMES = "2.0 test/four.test.ts\n1.0 test/one.test.ts\n3.0 test/three.test.ts\n5.0 test/two.test.ts\n";

for (const [shard, files] of [["1/2", ["two", "one"]], ["2/2", ["three", "four"]]] as const) {
  test(`shard ${shard} of hive's own tests runs its files with the longest first, and counts the tests of those`, (t) => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(folder, { recursive: true }));
    mkdirSync(path.join(folder, "test"));
    writeFileSync(path.join(folder, "test/times.txt"), TIMES);
    for (const [file, names] of Object.entries(FILES)) writeFileSync(path.join(folder, `test/${file}.test.ts`), `import { test } from "node:test";\n${names.map((name) => `test("${name}", () => {});\n`).join("")}`);
    const report = path.join(folder, "report.txt");
    writeFileSync(report, "");
    const { status, stdout, stderr } = spawnSync("sh", [path.join(import.meta.dirname, "run.sh")], { cwd: folder, env: { ...env, TEST_SHARD: shard, HIVE_TESTS_REPORT: report }, encoding: "utf8" });
    assert.equal(status, 0, stdout + stderr);
    const lines = readFileSync(report, "utf8").split("\n");
    const tests = files.flatMap((file) => FILES[file]!);
    assert.deepEqual(lines.filter((line) => line.startsWith("started ")), files.map((file) => `started test/${file}.test.ts`));
    assert.deepEqual(lines.filter((line) => line.startsWith("passed ")).sort(), tests.map((name) => `passed ${name}`).sort());
    assert.deepEqual(lines.filter((line) => line.startsWith("total ")), [`total ${tests.length}`]);
  });
}
