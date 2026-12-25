// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { globSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { leftIn, readTimes } from "../src/runner/times.ts";
import { dealt, unlisted } from "./shards.ts";

// What report.test.ts leaves out too, and why.
const { NODE_TEST_CONTEXT: _, TEST_SHARD: __, TEST_TIMEOUT: ___, TEST_TIMES: ____, TEST_WITHOUT: _____, ...env } = process.env;

/** The TEST_SHARD of each of that many shards. */
const shardsOf = (total: number) => Array.from({ length: total }, (_, at) => `${at + 1}/${total}`);

test("each of hive's own test files is in exactly one shard, for 1 to 12 shards, and with TEST_WITHOUT each but those that it leaves out", () => {
  const root = path.join(import.meta.dirname, "..");
  const files = globSync("test/**/*.test.ts", { cwd: root }).sort();
  const times = readTimes(path.join(root, "test/times.txt"));
  assert.ok(times.size > 0, "test/times.txt lists times");
  const check = "test/herdr/mod-check.test.ts";
  assert.ok(files.includes(check), `${check} is there`);
  for (const [without, expected] of [[undefined, files], ["herdr/mod-check", files.filter((file) => file !== check)]] as const) {
    const left = leftIn(files, without);
    for (let total = 1; total <= 12; total++) {
      assert.deepEqual(shardsOf(total).flatMap((shard) => dealt(left, times, shard)).sort(), expected, `${total} shards, without ${without ?? "none"}`);
    }
  }
});

test("each of hive's own test files has a line in test/times.txt, and one with none is named", () => {
  const root = path.join(import.meta.dirname, "..");
  const none = unlisted(globSync("test/**/*.test.ts", { cwd: root }).sort(), readTimes(path.join(root, "test/times.txt")));
  assert.deepEqual(none, [], `these have no line in test/times.txt, and docs/tests.md says how to get their times: ${none.join(", ")}`);
  assert.deepEqual(unlisted(["test/a.test.ts", "test/b.test.ts"], new Map([["test/a.test.ts", 1]])), ["test/b.test.ts"]);
});

test("the workflow of hive's own pull requests and pushes to main runs every shard of the tests, and its check waits for them", () => {
  const file = ".github/workflows/tests.yml";
  const { on, jobs } = parse(readFileSync(path.join(import.meta.dirname, "..", file), "utf8"));
  // Only these forms, since a filter such as paths: would leave the tests out of some pull requests, or of some commits on main.
  assert.deepEqual(on, { pull_request: null, push: { branches: ["main"] } }, `${file} has to run on pull_request, with no filter, and on push to main alone, with no other filter, not on ${JSON.stringify(on)}`);
  const shards: string[] = jobs.shard.strategy.matrix.shard;
  assert.ok(shards.length > 0, `${file} lists no shards`);
  assert.deepEqual(shards, shardsOf(shards.length), `the list of shards in ${file} isn't whole, from 1/N to N/N with each there once: ${shards.join(", ")}`);
  assert.ok([jobs.tests.needs].flat().includes("shard"), `the job tests in ${file} has to need the job shard, so that it waits for every shard and goes by their result`);
});

/** Each row is the test files, in no order, the times that are listed, each TEST_SHARD, and the files that each of those gets, in their order. */
const DEALT: [what: string, files: string, times: Record<string, number>, shards: (string | undefined)[], expected: string[]][] = [
  ["the longest first, each to the shard with the least time, and ties by path and by number", "f e d c b a", { a: 1, b: 3, c: 3, d: 5, e: 1, f: 2 }, shardsOf(2), ["d f e", "b c a"]],
  ["a tie between shards whose times add up to the same only in decimals", "a b c d e", { a: 0.8, b: 0.6, c: 0.3, d: 0.1, e: 0.1 }, shardsOf(2), ["a d e", "b c"]],
  // Files a and z aren't listed. The path of z is after that of b, which has the longest time, so that z before b shows more than a tie.
  ["files that aren't listed before every listed one, by path", "z e d c b a", { b: 100, c: 6, d: 4, e: 1 }, shardsOf(2), ["a b", "z c d e"]],
  // File a isn't listed. As the median, 4, or as less, it would leave d to its own shard too.
  ["a file that isn't listed as the longest listed time", "a b c d", { b: 10, c: 4, d: 4 }, shardsOf(2), ["a c", "b d"]],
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

const NO_TIME = "has to be the seconds, a space and the path of a test file, as in 165.4 test/space/space-commands.test.ts, not";

/** Each row is what is at the path of the times, which is a file with that text, a folder, or nothing when it is null, and the times that it gives, or why it can't be used, after its path. */
const READ: [what: string, at: string | { folder: true } | null, gives: Record<string, number> | string][] = [
  ["with times, one of them whole, and an empty line", "1.5 test/a.test.ts\n\n20 test/b/c.test.ts\n", { "test/a.test.ts": 1.5, "test/b/c.test.ts": 20 }],
  ["with nothing in it", "", {}],
  ["that isn't there", null, {}],
  ["that is a folder", { folder: true }, " can't be read: EISDIR: illegal operation on a directory, read"],
  ...[
    "165,4 test/a.test.ts",
    "1.5  test/a.test.ts",
    "1.5 test/a.test.ts ",
    "1.5\ttest/a.test.ts",
    "1.5 test/a.test.ts\r",
    "-1 test/a.test.ts",
    "test/a.test.ts 1.5",
    "1.5",
  ].map((line): [string, string, string] => [`with the line ${JSON.stringify(line)}`, `2.0 test/b.test.ts\n${line}\n`, ` can't be used: line 2 ${NO_TIME} ${JSON.stringify(line)}`]),
  ["with a file on two lines", "1.5 test/a.test.ts\n2.0 test/a.test.ts\n", ' can\'t be used: line 2 lists "test/a.test.ts" again'],
];

for (const [what, at, gives] of READ) {
  test(`a list of times ${what} ${typeof gives === "string" ? "is refused with why" : "gives its times"}`, (t) => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(folder, { recursive: true }));
    const file = path.join(folder, "times.txt");
    if (typeof at === "string") writeFileSync(file, at);
    else if (at !== null) mkdirSync(file);
    if (typeof gives === "string") assert.throws(() => readTimes(file), { message: `${file}${gives}` });
    else assert.deepEqual(Object.fromEntries(readTimes(file)), gives);
  });
}

test("a TEST_SHARD that is no shard is refused, so that a run of no tests doesn't pass", () => {
  for (const shard of ["0/4", "5/4", "2", "a/b"]) assert.throws(() => dealt(["a"], new Map(), shard), { message: `TEST_SHARD has to be a shard such as 1/4, not ${shard}` });
});

/** The tests in each file of a folder whose test/times.txt has the times below. */
const FILES: Record<string, string[]> = { one: ["a"], two: ["b", "c"], three: ["d", "e", "f"], four: ["g", "h", "i", "j"] };
const TIMES = "2.0 test/four.test.ts\n1.0 test/one.test.ts\n3.0 test/three.test.ts\n5.0 test/two.test.ts\n";

/** Each row is a shard, the areas that run.sh is given, or none for all the tests, and the files that it runs, in their order. The file two takes the longest, so a shard of the other three would be another one if two were dealt out too. */
const OWN_SHARDS: [shard: string, areas: string[], files: string[]][] = [
  ["1/2", [], ["two", "one"]],
  ["2/2", [], ["three", "four"]],
  ["1/2", ["one", "three", "four"], ["three"]],
  ["2/2", ["one", "three", "four"], ["four", "one"]],
];

for (const [shard, areas, files] of OWN_SHARDS) {
  test(`shard ${shard} of ${areas.length === 0 ? "hive's own tests" : `the areas ${areas.join(" ")} of hive's own tests`} runs its files with the longest first, and counts the tests of those`, (t) => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(folder, { recursive: true }));
    mkdirSync(path.join(folder, "test"));
    writeFileSync(path.join(folder, "test/times.txt"), TIMES);
    for (const [file, names] of Object.entries(FILES)) writeFileSync(path.join(folder, `test/${file}.test.ts`), `import { test } from "node:test";\n${names.map((name) => `test("${name}", () => {});\n`).join("")}`);
    const report = path.join(folder, "report.txt");
    writeFileSync(report, "");
    const { status, stdout, stderr } = spawnSync("sh", [path.join(import.meta.dirname, "run.sh"), ...areas], { cwd: folder, env: { ...env, TEST_SHARD: shard, HIVE_TESTS_REPORT: report }, encoding: "utf8" });
    assert.equal(status, 0, stdout + stderr);
    const lines = readFileSync(report, "utf8").split("\n");
    const tests = files.flatMap((file) => FILES[file]!);
    assert.deepEqual(lines.filter((line) => line.startsWith("started ")), files.map((file) => `started test/${file}.test.ts`));
    assert.deepEqual(lines.filter((line) => line.startsWith("passed ")).sort(), tests.map((name) => `passed ${name}`).sort());
    assert.deepEqual(lines.filter((line) => line.startsWith("total ")), [`total ${tests.length}`]);
  });
}

test("a run of hive's own tests with a bad line in test/times.txt fails before any test starts, and says which line it is", (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(path.join(folder, "test"));
  writeFileSync(path.join(folder, "test/times.txt"), "2.0 test/one.test.ts\n165,4 test/two.test.ts\n");
  writeFileSync(path.join(folder, "test/one.test.ts"), 'import { test } from "node:test";\ntest("a", () => {});\n');
  const report = path.join(folder, "report.txt");
  for (const HIVE_TESTS_REPORT of [report, undefined]) { // Without it, count.ts reads no list, and only run.ts can refuse it.
    writeFileSync(report, "");
    const { status, stdout, stderr } = spawnSync("sh", [path.join(import.meta.dirname, "run.sh")], { cwd: folder, env: { ...env, HIVE_TESTS_REPORT }, encoding: "utf8" });
    assert.notEqual(status, 0, stdout + stderr);
    assert.ok(stderr.includes(`test/times.txt can't be used: line 2 ${NO_TIME} "165,4 test/two.test.ts"`), stderr);
    assert.deepEqual([readFileSync(report, "utf8"), stdout], ["", ""], "no test started");
  }
});

/** What each file of a folder holds. The first ends last, and the second fails, which node says more of at the end of all that it prints. */
const TIMED = {
  "test/a.test.ts": 'import { test } from "node:test";\ntest("slow", () => new Promise((done) => setTimeout(done, 1000)));\n',
  "test/b.test.ts": 'import { test } from "node:test";\ntest("no", () => { throw new Error("no"); });\n',
};

test("hive's own tests print how long each file took at the very end with TEST_TIMES=1, as test/times.txt has it, and nothing of it without", (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(path.join(folder, "test"));
  for (const [file, text] of Object.entries(TIMED)) writeFileSync(path.join(folder, file), text);
  const isTime = (line: string) => /^\d+\.\d test\/\S+$/.test(line);
  const linesWith = (more: Record<string, string>) => {
    const { status, stdout, stderr } = spawnSync("sh", [path.join(import.meta.dirname, "run.sh")], { cwd: folder, env: { ...env, HIVE_TESTS_REPORT: undefined, ...more }, encoding: "utf8" });
    assert.equal(status, 1, stdout + stderr);
    return stdout.split("\n");
  };
  assert.deepEqual(linesWith({}).filter(isTime), []);
  const lines = linesWith({ TEST_TIMES: "1" });
  const last = lines.slice(-3);
  assert.deepEqual(lines.filter(isTime), last.slice(0, 2), lines.join("\n"));
  writeFileSync(path.join(folder, "times.txt"), last.join("\n"));
  const times = readTimes(path.join(folder, "times.txt"));
  assert.deepEqual([...times.keys()], Object.keys(TIMED));
  assert.ok(times.get("test/a.test.ts")! >= 1, last.join("\n"));
  assert.ok(times.get("test/b.test.ts")! < times.get("test/a.test.ts")!, `the time of b ends with b, though node holds what it says of b back until a has ended:\n${last.join("\n")}`);
});
