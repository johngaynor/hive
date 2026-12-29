// How hive bench runs the tests at the commit that a task starts from, and what it keeps and prints of that. How they
// are stopped is in bench-stopped.test.ts.
// Starts hive: bench, test
import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { holder } from "../../src/lock.ts";
import { TAKES_AREAS, commands, spoilRecords } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import { BENCHES, atStart, benchRepo, claudeThat, done, inBenches, keptIn, linesIn, oneTask, printedIn, textIn } from "./suite-shared.ts";

interface Start {
  what: string;
  /** The exit code of the tests at the start. */
  exit?: number;
  /** What git does in place of the clone of the start's repo, as a shell script with the path of that in $repo, and the folder of what hive keeps in $kept. When the script ends, git makes the clone. */
  git?: string;
  spoil?: (t: TestContext) => void;
  testsPassed: boolean | null;
  /** What is printed after `one, at its start: `. */
  prints: RegExp;
  /** What hive says on stderr, which is nothing when left out, and then the start has its line. */
  says?: RegExp;
  /** A line of the tests.txt that hive keeps, or null when it keeps none. */
  tests: RegExp | null;
  /** What the trial's printed line ends in. */
  trial?: RegExp;
}
const RAN = /^test in \S+\/one-start\/repo$/m;
const STARTS: Start[] = [
  { what: "pass", testsPassed: true, prints: /^tests passed$/, tests: RAN },
  { what: "fail", exit: 3, testsPassed: false, prints: /^tests failed, so its trials' tests say nothing of the factories$/, tests: RAN },
  {
    what: "can't be run, since hive test refuses to",
    git: `git "$@" || exit\nprintf %s '${holder(process.pid)}' > "$repo/.git/hive-tests.lock"\nexit`,
    testsPassed: null,
    prints: /^tests not run\. Why is in \S+\/one-start\/tests\.txt$/,
    tests: /^The tests are running in this checkout already\./m,
  },
  { what: "can't be run, since their repo can't be made", git: 'printf "No room.\\nNone at all.\\n" >&2\nexit 1', testsPassed: null, prints: /^tests not run\. Couldn't make a trial's repo in \S+\/one-start: No room\.␊None at all\.$/, tests: null },
  { what: "can't be run, since the folder for what they print can't be made", git: 'touch "$kept/one-start"', testsPassed: null, prints: /^tests not run\. hive couldn't make the folder \S+\/one-start: EEXIST/, tests: null },
  { what: "pass, and their line can't be added", git: 'mkdir "$kept/starts.jsonl"', testsPassed: true, prints: /^tests passed$/, says: /^hive couldn't add this line to \S+\/starts\.jsonl: EISDIR[^\n]*\n\{"task":"one","testsPassed":true\}\n$/, tests: RAN },
  { what: "pass, and hive can't note that they are a trial's", spoil: spoilRecords, testsPassed: true, prints: /^tests passed$/, tests: RAN, trial: /: failed, \$0\.00, under 1 minute, tests not run\. hive can't keep a record / },
];
for (const { what, exit = 0, git, spoil, testsPassed, prints, says, tests, trial = /: done, \$1\.00, under 1 minute, tests passed$/ } of STARTS) {
  test(`when the tests at the commit that a task starts from ${what}, hive bench says so, keeps that with what they printed, and leaves the trial's line as it is`, (t) => {
    const repo = benchRepo(t);
    const { checkout } = repo;
    const suite = oneTask(repo);
    claudeThat(t, [done(1)], "");
    commands(t, { just: `${TAKES_AREAS}echo "$* in $PWD"\n${atStart(`exit ${exit}`)}` });
    if (git !== undefined) commands(t, { git: `PATH="${process.env.PATH}"\ncase "$*" in *clone*-start/repo)\nfor repo; do :; done\nkept=$(echo "${checkout}/.git/hive-bench/"*)\n${git}\n;; esac\nexec git "$@"` });
    spoil?.(t);
    const { status, stdout, stderr } = hive(checkout, "bench", suite);
    assert.match(stderr, says ?? /^$/);
    assert.equal(status, 0);
    const { starts, others } = printedIn(stdout);
    assert.equal(starts.length, 1, stdout);
    const [, said] = /^one, at its start: (.*)$/.exec(starts[0]!) ?? assert.fail(stdout);
    assert.match(said!, prints);
    assert.match(others[1]!, trial);

    const [id] = keptIn(checkout);
    const kept = path.join(checkout, ".git/hive-bench", id!);
    if (says === undefined) assert.deepEqual(linesIn(checkout, "hive-bench", id!, "starts.jsonl"), [{ task: "one", testsPassed }]);
    const [line, ...more] = linesIn(checkout, "hive-bench", id!, "trials.jsonl");
    assert.deepEqual(more, []);
    assert.deepEqual(Object.keys(line!).filter((key) => key !== "why"), ["task", "side", "factory", "n", "ended", "cost", "seconds", "steps", "sentBack", "asks", "testsPassed"]);
    const own = path.join(kept, "one-start");
    if (tests === null) assert.equal(existsSync(own) && statSync(own).isDirectory(), false);
    else {
      assert.deepEqual(readdirSync(own), ["tests.txt"]);
      assert.match(textIn(path.join(own, "tests.txt")), tests);
      if (tests === RAN) assert.ok(textIn(path.join(own, "tests.txt")).includes(`test in ${path.join(BENCHES, id!, "one-start/repo")}\n`));
    }
    assert.deepEqual(inBenches(), []);
  });
}

test("a task's trial doesn't wait for the tests at the commit that it starts from", (t) => {
  const repo = benchRepo(t);
  const { checkout } = repo;
  const suite = oneTask(repo);
  const began = path.join(path.dirname(checkout), "began");
  claudeThat(t, [done(1)], `touch "${began}"`);
  const waits = `tries=0; until [ -e "${began}" ]; do tries=$((tries + 1)); [ $tries -lt 600 ] || exit 1; sleep 0.05; done; exit 0`; // For 30 seconds.
  commands(t, { just: `${TAKES_AREAS}${atStart(waits)}` });
  const { status, stderr } = hive(checkout, "bench", suite);
  assert.deepEqual([status, stderr], [0, ""]);
  const [id] = keptIn(checkout);
  assert.deepEqual(linesIn(checkout, "hive-bench", id!, "starts.jsonl"), [{ task: "one", testsPassed: true }]);
  assert.deepEqual(linesIn(checkout, "hive-bench", id!, "trials.jsonl").map(({ ended }) => ended), ["done"]);
});
