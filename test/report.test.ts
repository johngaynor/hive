// Starts hive: none
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { until } from "./fake-claude.ts";
import { remember } from "./leftovers.ts";

// With NODE_TEST_CONTEXT, node takes what is run here for a test file of the run that it is in. CI sets TEST_SHARD, and hive's dispatcher that and TEST_WITHOUT, which would have run.sh run only some of the tests here, and CI sets TEST_TIMES, which would have it print more. Only the tests of the limit set TEST_TIMEOUT.
const { NODE_TEST_CONTEXT: _, TEST_SHARD: __, TEST_TIMEOUT: ___, TEST_TIMES: ____, TEST_WITHOUT: _____, ...env } = process.env;

/** The tests in each file of a folder where run.sh runs them. */
const AREAS: Record<string, string[]> = { "test/one.test.ts": ["a", "b"], "test/two.test.ts": ["c"], "test/more/three.test.ts": ["d"], "test/more.test.ts": ["e"], "test/only/four.test.ts": ["f"] };

/** Each row is the areas that run.sh is given, its TEST_SHARD, the tests that it then runs, what it says when it refuses to run, and its TEST_WITHOUT, when it has one. The two shards of every file have each test once between them, and so do those of every file but the ones that are left out. */
const RUN: [what: string, areas: string[], shard: string, ran: string[], says: string, without?: string][] = [
  ["the files of the areas it is given", ["one", "more/three"], "", ["a", "b", "d"], ""],
  ["every file in the folder of an area with no file of that name beside it", ["only"], "", ["f"], ""],
  ["every file in the folder of an area, and the file of that name beside it", ["more"], "", ["d", "e"], ""],
  ["every file with no areas", [], "", ["a", "b", "c", "d", "e", "f"], ""],
  ["nothing when an area has no folder and no file", ["one", "nope", "three"], "", [], "There is no area nope, since there is no folder test/nope/ and no file test/nope.test.ts.\nThere is no area three, since there is no folder test/three/ and no file test/three.test.ts.\n"],
  ["the first of two shards", [], "1/2", ["a", "b", "c", "e"], ""],
  ["the second of two shards", [], "2/2", ["d", "f"], ""],
  ["the first of two shards of the areas it is given", ["one", "more/three"], "1/2", ["d"], ""],
  ["every file but that of an area that is left out", [], "", ["a", "b", "d", "e", "f"], "", "two"],
  ["every file but those of a folder that is left out, and the file of that name beside it", [], "", ["a", "b", "c", "f"], "", "more"],
  ["the files of an area but that of one inside it that is left out", ["more"], "", ["e"], "", "more/three"],
  ["every file but those of two areas that are left out", [], "", ["c", "d", "e"], "", "one only"],
  ["the first of two shards of every file but one that is left out", [], "1/2", ["e", "f"], "", "more/three"],
  ["the second of two shards of every file but one that is left out", [], "2/2", ["a", "b", "c"], "", "more/three"],
  ["no file of an area whose only one is left out, and pass", ["only"], "", [], "", "only/four"],
];

for (const [what, areas, shard, ran, says, without] of RUN) {
  test(`hive's own tests run ${what}, and report how many tests those have`, (t) => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(folder, { recursive: true }));
    for (const area of ["more", "only"]) mkdirSync(path.join(folder, "test", area), { recursive: true });
    for (const [file, names] of Object.entries(AREAS)) writeFileSync(path.join(folder, file), `import { test } from "node:test";\n${names.map((name) => `test("${name}", () => {});\n`).join("")}`);
    const report = path.join(folder, "report.txt");
    writeFileSync(report, "");
    const { status, stdout, stderr } = spawnSync("sh", [path.join(import.meta.dirname, "run.sh"), ...areas], { cwd: folder, env: { ...env, TEST_SHARD: shard, TEST_WITHOUT: without, HIVE_TESTS_REPORT: report }, encoding: "utf8" });
    assert.deepEqual([status, stderr], [says === "" ? 0 : 1, says]);
    const lines = readFileSync(report, "utf8").split("\n");
    assert.deepEqual(lines.filter((line) => line.startsWith("passed ")).sort(), ran.map((name) => `passed ${name}`));
    assert.deepEqual(lines.filter((line) => line.startsWith("total ")), says !== "" ? [] : [`total ${ran.length}`]);
    if (says !== "") assert.equal(stdout, "");
    else assert.match(stdout, new RegExp(`^ℹ tests ${ran.length}$`, "m"), "it prints them too");
  });
}

/** How long each test has in the runs below, in milliseconds. */
const LIMIT = 3000;

/** Three tests that only block, so that their process never waits. The second and the third each pass once the report has the one before, and fail when it doesn't within 10 seconds. */
const BLOCKS = `import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
function waitFor(name) {
  const end = Date.now() + 10_000;
  while (!readFileSync(process.env.HIVE_TESTS_REPORT, "utf8").includes("\\npassed " + name + "\\n")) {
    if (Date.now() > end) throw new Error(name + " isn't reported while the next one runs");
    spawnSync("sleep", ["0.05"]);
  }
}
test("one", async () => {
  await null;
  spawnSync("sleep", ["0.1"]);
});
test("two", async () => {
  await null;
  waitFor("one");
});
test("three", async () => {
  await null;
  waitFor("two");
});
`;

/** Each row is what a test file has, what it holds, what run.sh ends with, and what the file's tests report. */
const LIMITED: [what: string, text: string, status: number, reports: string[]][] = [
  ...([
    ["waits for what never comes", ""],
    ["hangs with a timer still open", "setInterval(() => {}, 1000); "],
  ] as const).map(([what, open]): [string, string, number, string[]] => [
    `a test that ${what} fails by its name, and the others of its file run`,
    `test("before", () => {});\ntest("hangs", async () => { ${open}await new Promise(() => {}); });\ntest("after", () => {});\n`,
    1,
    ["passed before", `failed hangs\n  test/one.test.ts:4\n  test timed out after ${LIMIT}ms`, "passed after"],
  ]),
  ["a file of many quick tests that leaves a timer open reports each of them", 'setInterval(() => {}, 1000);\nfor (let i = 1; i <= 2000; i++) test(`quick ${i}`, () => {});\n', 0, Array.from({ length: 2000 }, (_, i) => `passed quick ${i + 1}`)],
  ["a file that takes longer than that passes", 'for (const name of ["a", "b", "c", "d", "e"]) test(name, () => setTimeout(1000));\n', 0, ["a", "b", "c", "d", "e"].map((name) => `passed ${name}`)],
  ["a file whose tests block and never wait reports each of them as it ends", BLOCKS, 0, ["passed one", "passed two", "passed three"]],
];
for (const [what, text, expected, reports] of LIMITED) {
  test(`when each of hive's own tests has a limit, ${what}`, (t) => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(folder, { recursive: true }));
    mkdirSync(path.join(folder, "test"));
    writeFileSync(path.join(folder, "test/one.test.ts"), `import { test } from "node:test"; import { writeFileSync } from "node:fs"; writeFileSync("pid", String(process.pid));\nimport { setTimeout } from "node:timers/promises";\n${text}`);
    const report = path.join(folder, "report.txt");
    writeFileSync(report, "");
    const { status, stdout, stderr } = spawnSync("sh", [path.join(import.meta.dirname, "run.sh")], { cwd: folder, env: { ...env, TEST_TIMEOUT: String(LIMIT), HIVE_TESTS_REPORT: report }, encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
    assert.equal(readFileSync(report, "utf8").split("\n").filter((line) => /^(passed|failed) /.test(line)).length, reports.length, "each test is reported");
    assert.equal(readFileSync(report, "utf8"), [`total ${reports.length}`, "started test/one.test.ts", ...reports, "ended test/one.test.ts", ""].join("\n"), stdout + stderr);
    assert.equal(status, expected, stdout + stderr);
    assert.match(stdout, new RegExp(`^ℹ tests ${reports.length}$`, "m"), "it prints them all too");
    assert.throws(() => process.kill(Number(readFileSync(path.join(folder, "pid"), "utf8")), "SIGKILL"), { code: "ESRCH" }, "the file's process has ended");
  });
}

/** What a file reports whose only test passes, and which then fails. */
const FAILS_ITSELF = /^total 1\nstarted test\/one\.test\.ts\npassed passes\nended test\/one\.test\.ts\ntotal 1\nfailed test\/one\.test\.ts\n  test\/one\.test\.ts:1\n  test failed\n/;

/** Each row is when a test file fails though none of its tests did, what it holds, and what it reports. */
const FAILING: [when: string, text: string, reports: RegExp][] = [
  ["it crashes, with why", 'import "./gone.ts";', /^total 0\nstarted test\/one\.test\.ts\nended test\/one\.test\.ts\ntotal 1\nfailed test\/one\.test\.ts\n  test\/one\.test\.ts:1\n  test failed\n(  .*\n)*.*Cannot find module '.*gone\.ts'/],
  ["it throws below its tests", 'import { test } from "node:test";\ntest("passes", () => {});\nthrow new Error("no more");', FAILS_ITSELF],
  ["a test that has passed left something that throws", 'import { test } from "node:test";\ntest("passes", () => void setTimeout(() => { throw new Error("late"); }, 10));', FAILS_ITSELF],
  ["a test that has passed left something that throws, and a timer open", 'import { test } from "node:test";\ntest("passes", () => { setInterval(() => {}, 1000); setTimeout(() => { throw new Error("late"); }, 10); });', FAILS_ITSELF],
];
for (const [when, content, reports] of FAILING) {
  test(`a file of hive's own tests fails by its name, and adds itself to the total, when ${when}`, (t) => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(folder, { recursive: true }));
    mkdirSync(path.join(folder, "test"));
    writeFileSync(path.join(folder, "test/one.test.ts"), content);
    const report = path.join(folder, "report.txt");
    writeFileSync(report, "");
    const { status } = spawnSync("sh", [path.join(import.meta.dirname, "run.sh")], { cwd: folder, env: { ...env, HIVE_TESTS_REPORT: report }, encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
    const text = readFileSync(report, "utf8");
    assert.equal(status, 1, text);
    assert.match(text, reports);
  });
}

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  test(`hive's own tests fail and leave no test file running when only what runs them gets a ${signal}`, async (t) => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(folder, { recursive: true }));
    mkdirSync(path.join(folder, "test"));
    // It notes its process in the test, since count.ts loads the file too.
    writeFileSync(path.join(folder, "test/one.test.ts"), `import { writeFileSync } from "node:fs";\nimport { test } from "node:test";\ntest("goes on", () => { writeFileSync("pid", process.pid + "\\n"); return new Promise((done) => setTimeout(done, 60_000)); });\n`);
    const running = spawn("sh", [path.join(import.meta.dirname, "run.sh")], { cwd: folder, env: { ...env, HIVE_TESTS_REPORT: undefined }, stdio: "ignore" }); // Or it would report in the file of the run that this is in.
    const ended = once(running, "exit", { signal: AbortSignal.timeout(20_000) });
    const noted = path.join(folder, "pid");
    await until("the test runs", () => existsSync(noted) && readFileSync(noted, "utf8").endsWith("\n"));
    const file = Number(readFileSync(noted, "utf8"));
    remember();
    running.kill(signal);
    const [code] = (await ended) as [number | null];
    await until("the test file has ended", () => !isGoing(file));
    assert.notEqual(code, 0);
  });
}

/** Whether there is such a process. */
function isGoing(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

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
test("four", () => { throw "only text"; });
test("five", async (t) => { await t.test("a part of five", () => {}); });
test("six", async (t) => { await t.test("a part of six", () => { throw new Error("no part"); }); });`;

/** Each row is a test file, in the order that node starts them, what it holds, and what it adds to the report for each test. One that the total at the start leaves out has a total of its own with it: a test inside another one that failed, and a file that crashed. The file that waits is before the one that crashes, and runs until that has ended, so that Node gets to what that says late. */
const FILES: [name: string, text: string, reports: (string | RegExp)[]][] = [
  ["a-first.test.ts", WAITS, ["passed waits"]],
  ["b-second.test.ts", MIXED, ["passed one", "failed two\n  test/b-second.test.ts:3\n  no\n  \n  failed to say more", "passed three", "failed four\n  test/b-second.test.ts:5\n  only text", "passed five", "total 1\nfailed a part of six\n  test/b-second.test.ts:7\n  no part", "failed six\n  test/b-second.test.ts:7\n  1 subtest failed"]],
  ["c-crashes.test.ts", 'import "./gone.ts";', [/^total 1\nfailed test\/c-crashes\.test\.ts\n  test\/c-crashes\.test\.ts:1\n  test failed\n(?!.*^ +at )(  .*\n)*.*Cannot find module '.*gone\.ts'/ms]],
];

test("hive's own tests report how many there are, then each one that has ended, with the file and error of one that failed, and a file that crashed, and each file as it starts and ends", (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(path.join(folder, "test"));
  const report = path.join(folder, "report.txt");
  writeFileSync(report, "passed before\n");
  for (const [name, text] of FILES) writeFileSync(path.join(folder, "test", name), text);
  const node = (...args: string[]) => spawnSync(process.execPath, args, { cwd: folder, env: { ...env, HIVE_TESTS_REPORT: report }, encoding: "utf8" });
  const { status, stdout, stderr } = node(path.join(import.meta.dirname, "count.ts"), "test/**/*.test.ts");
  assert.deepEqual([status, stdout, stderr], [0, "", ""]);
  const tests = FILES.flatMap(([, , reports]) => reports);
  const before = `passed before\ntotal ${tests.filter((one) => !String(one).includes("total 1")).length}\n`;
  assert.equal(readFileSync(report, "utf8"), before);
  // Two files at a time, so that the third has to wait for one to end.
  assert.equal(node("--test", "--test-concurrency=2", `--test-reporter=${path.join(import.meta.dirname, "report.ts")}`, "--test-reporter-destination=stdout", "test/*.test.ts").stdout, "");
  const text = readFileSync(report, "utf8");
  assert.ok(text.startsWith(before) && text.endsWith("\n"), text);
  const reported = text.slice(before.length, -1).split(/(?<!^total 1)\n(?! {2})/m); // Each test, with the total of its own above it, and each file as it starts and ends, with the lines below it.
  const files = FILES.flatMap(([name]) => [`started test/${name}`, `ended test/${name}`]);
  assert.equal(reported.length, tests.length + files.length, text);
  for (const expected of [...tests, ...files]) assert.ok(reported.some((one) => (typeof expected === "string" ? one === expected : expected.test(one))), `${expected} isn't in:\n${text}`);
  const totals = [...text.matchAll(/^total (\d+)$/gm)].map(([, total]) => Number(total));
  assert.equal(text.match(/^(passed|failed) /gm)!.length - 1, totals.reduce((sum, total) => sum + total), `without the one before, the count ends at the total:\n${text}`);
  for (const [name] of FILES) assert.ok(reported.indexOf(`started test/${name}`) < reported.indexOf(`ended test/${name}`), `${name} ends before it starts:\n${text}`);
  // The tests of a file come in between, in their order. A file that crashed is reported after its end, once Node gets to it.
  for (const [name, , reports] of FILES.slice(0, 2)) {
    const lines = [`started test/${name}`, ...reports, `ended test/${name}`];
    assert.deepEqual(reported.filter((one) => lines.includes(one)), lines, text);
  }
  // The first file waits for the others, so no start or end is held back, and the third starts when a file has ended, not when it is queued.
  assert.ok(reported.indexOf("started test/c-crashes.test.ts") > Math.min(...FILES.map(([name]) => reported.indexOf(`ended test/${name}`))), text);
});
