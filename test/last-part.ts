// The tests of what hive test prints once a run has ended: the tests that failed,
// and for an agent less of a long output. They are the same for each place where
// tests run, and a file for each place runs them.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CLI, LIMIT, NONE_RUNS, HERE as ON_OWN, RUNS_HERE, WAITS, hiveTest, repoWithFile, runsOn } from "./dispatching.ts";
import { setEnv } from "./fake-claude.ts";
import { DISPATCHED, HERE, ON_ANOTHER } from "./fake-machines.ts";
import type { Where } from "./fake-machines.ts";

export const HEADING = "\nThe tests that failed:\n";

/** What is printed in each place before the tests print anything: by just on stdout, and by hive on stderr. */
const BEFORE: Record<string, [just: string, hive: string]> = {
  [HERE[0]]: ["", RUNS_HERE],
  [ON_ANOTHER[0]]: ["test on mini\n", `${NONE_RUNS}${runsOn("mini")}`],
  [DISPATCHED[0]]: ["", ON_OWN],
};

/** Each row is what the tests report, the code that they exit with, and what hive test prints after all that they printed. */
const PARTS: [what: string, report: string, code: number, part: string][] = [
  [
    "two failed, with their files and errors",
    "total 3\nfailed one\n  test/a.test.ts:3\n  1 is not 2\n  \n  failed to add\npassed two\n  not of a failed test\nfailed three\n  test/b.test.ts:7\n  no\n",
    3,
    `${HEADING}  one\n    test/a.test.ts:3\n    1 is not 2\n\n    failed to add\n  three\n    test/b.test.ts:7\n    no\n`,
  ],
  ["only their names are known", "failed one\nfailed two\n", 1, `${HEADING}  one\n  two\n`],
  ["one has no name", "failed one\nfailed\n", 1, `${HEADING}  one\nAnd 1 more failed.\n`],
  ["none has a name", "failed\nfailed\n", 1, ""],
  [
    "a hundred failed, with long errors",
    Array.from({ length: 100 }, (_, i) => `failed test ${i}\n  a.test.ts:1\n  ${"x".repeat(2000)}\n`).join(""),
    1,
    `${HEADING}${[0, 1, 2, 3, 4].map((i) => `  test ${i}\n    a.test.ts:1\n    ${"x".repeat(787)}…\n`).join("")}And 95 more failed.\n`,
  ],
  [
    "the error of the first is huge",
    `failed one\n${`  ${"x".repeat(50)}\n`.repeat(4000)}failed two\n  b.test.ts:1\n`,
    1,
    `${HEADING}  one\n${`    ${"x".repeat(50)}\n`.repeat(15)}    ${"x".repeat(34)}…\n  two\n    b.test.ts:1\n`,
  ],
  ["an error has colours and control characters", "failed one\n  a.test.ts:1\n  \x1b[31mred\x1b[39m\x07\rall is well\n", 1, `${HEADING}  one\n    a.test.ts:1\n    red␇␍all is well\n`],
  ["an error has letters of other languages and what hive's own marks start with", "failed één\n  a.test.ts:1\n  ü is not 語\x1e1 2 3\x1e\n", 1, `${HEADING}  één\n    a.test.ts:1\n    ü is not 語␞1 2 3␞\n`],
  ["some failed, and yet the run passed", "failed one\npassed one\n", 0, ""],
];

/** Tests which failed tests hive test lists after a run in that place. */
export function lists([where, set]: Where): void {
  const [just, hive] = BEFORE[where]!;
  for (const [what, report, code, part] of PARTS) {
    test(`what hive test prints last after a run ${where}, when ${what}`, async (t) => {
      await set(t, `cat to-report >> "$HIVE_TESTS_REPORT"; echo "all of it"; exit ${code}`);
      const { checkout } = repoWithFile(t);
      writeFileSync(path.join(checkout, "to-report"), report);
      const { status, stdout, stderr } = hiveTest(checkout);
      assert.deepEqual({ status, stdout, stderr: stderr.replace(WAITS, "") }, { status: code, stdout: `${just}all of it\n${part}`, stderr: hive });
    });
  }
}

/** Each row is a run whose tests print a number of lines on stdout and as many on stderr, how it ends, whether an agent runs it, and whether some of the lines are left out. */
const PRINTED: [what: string, lines: number, code: number, forAgent: boolean, isCut: boolean][] = [
  ["a long run of an agent's that failed, less its middle", 500, 1, true, true],
  ["all of a long run of an agent's that passed", 500, 0, true, false],
  ["all of a short run of an agent's that failed", 5, 1, true, false],
  ["all of a long run by hand that failed", 500, 1, false, false],
];

/** Whether all characters of `text` are in `all`, in their order. */
function isWithin(text: string, all: string): boolean {
  let at = 0;
  for (const character of all) if (character === text[at]) at++;
  return at === text.length;
}

/** Tests how much hive test prints of a run in that place. Only a run in the checkout has stdout and stderr in the order that they were printed, since they come apart from anywhere else. */
export function prints([where, set]: Where): void {
  const [just, hive] = BEFORE[where]!;
  for (const [what, lines, code, forAgent, isCut] of PRINTED) {
    test(`hive test prints ${what}, ${where}`, async (t) => {
      const odd = isCut ? "" : "\xff"; // It is no text in UTF-8.
      const says = (stream: string, n: number) => `${stream} ${n} ${"-".repeat(50)}${odd}\n`;
      const print = (stream: string) => `printf '${stream} %s ${"-".repeat(50)}${isCut ? "" : "\\377"}\\n' $n`;
      const home = await set(t, `printf "failed one\\n  a.test.ts:1\\n  no\\n" >> "$HIVE_TESTS_REPORT"; echo "\${HIVE_FOR_AGENT-none}" > "$HOME/given"
n=0; while [ $n -lt ${lines} ]; do ${print("out")}; ${print("err")} >&2; n=$((n + 1)); done; exit ${code}`);
      const { checkout } = repoWithFile(t);
      setEnv(t, "HIVE_FOR_AGENT", forAgent ? "yes" : undefined);
      const ran = spawnSync(process.execPath, [CLI, "test"], { cwd: checkout, encoding: isCut ? "utf8" : "latin1", timeout: LIMIT, killSignal: "SIGKILL" });
      const [stdout, stderr] = [ran.stdout, ran.stderr.replace(WAITS, "")];
      assert.equal(ran.status, code);
      const all = (...streams: string[]) => Array.from({ length: lines }, (_, n) => streams.map((stream) => says(stream, n)).join("")).join("");
      const printed = just + all("out", "err");
      const part = code === 0 ? "" : `${HEADING}  one\n    a.test.ts:1\n    no\n`;
      if (isCut) {
        assert.equal(stderr, hive);
        assert.ok(printed.length > 50_000 && stdout.length + ran.stderr.length <= 10_000, `it printed ${stdout.length} and ${ran.stderr.length}`);
        const [, start = "", left, end = ""] = /^(.+)\n\n… hive left out (\d+) characters here …\n\n(.+)$/s.exec(stdout) ?? [];
        assert.ok(start.length > 1000 && end.length > start.length, stdout);
        assert.ok(end.endsWith(part), end);
        assert.equal(start.length + Number(left) + end.length - part.length, printed.length);
        if (where === HERE[0]) assert.ok(printed.startsWith(start) && printed.endsWith(end.slice(0, -part.length)), stdout);
        assert.match(start, /^(out|err) 0 -+$/m);
        assert.match(end, /^(out|err) 499 -+$/m);
        for (const stream of ["out", "err"]) {
          const numbers = [...stdout.matchAll(new RegExp(`^${stream} (\\d+) -{50}$`, "gm"))].map(([, n]) => Number(n));
          assert.deepEqual(numbers, numbers.toSorted((a, b) => a - b), `${stream} is in its order`);
        }
      } else if (!forAgent) assert.deepEqual([stdout, stderr], [just + all("out") + part, hive + all("err")]);
      else if (where === HERE[0]) assert.deepEqual([stdout, stderr], [printed + part, hive], "in the order that it was printed");
      else {
        assert.equal(stderr, hive);
        assert.ok(stdout.endsWith(part), stdout);
        assert.equal(stdout.length, printed.length + part.length);
        for (const text of [just + all("out"), all("err")]) assert.ok(isWithin(text, stdout), stdout);
      }
      assert.equal(readFileSync(path.join(home, "given"), "utf8"), "none\n", "the tests aren't told whose run it is");
      assert.deepEqual(readdirSync(path.join(checkout, ".git")).filter((name) => name.includes("output")), []);
    });
  }
}
