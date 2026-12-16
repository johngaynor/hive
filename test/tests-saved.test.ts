import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { git, lockRun, saveRun } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CLI, RUNS_HERE, cardAt, hiveTest, logOf, repoWithFile, uses } from "./dispatching.ts";
import { TAKES_AREAS, clonedRepo, commands, fakeGh, newRun, setEnv, until } from "./fake-claude.ts";
import { freeHere, otherMachine } from "./fake-machines.ts";
import "./leftovers.ts";

test("what the tests print on another machine comes back byte for byte, without the counts", (t) => {
  // It prints for long enough that counts come in between, with a byte that is no text and marks like those of a count and of the tests that failed, the last of which is cut off.
  const just = 'for n in 1 2 3 4 5 6; do echo passed >> "$HIVE_TESTS_REPORT"; printf "%s\\377\\036 7 \\036failed one\\036failed\\nno\\0363" $n; sleep 0.4; done; printf "\\0369\\036failed"';
  otherMachine(t, just);
  const { checkout } = repoWithFile(t);
  const { stdout } = spawnSync(process.execPath, [CLI, "test"], { cwd: checkout, encoding: "latin1" });
  assert.equal(stdout, `test on mini\n${[1, 2, 3, 4, 5, 6].map((n) => `${n}\xff\x1e 7 \x1efailed one\x1efailed\nno\x1e3`).join("")}\x1e9\x1efailed`);
  assert.equal(readFileSync(path.join(checkout, ".git/hive-tests-report.txt"), "utf8"), "passed\n".repeat(6));
});

test("a count that can't be saved here doesn't end the tests on the other machine", (t) => {
  const { checkout } = repoWithFile(t);
  otherMachine(t, `mkdir "${checkout}/.git/hive-tests-report.txt.new"; echo passed >> "$HIVE_TESTS_REPORT"; sleep 1.5; echo "to the end"`);
  const { status, stdout } = hiveTest(checkout);
  assert.deepEqual([status, stdout], [0, "test on mini\nto the end\n"]);
});

test("the count of an earlier run is gone before the checkout is packed for the next one", async (t) => {
  otherMachine(t, 'echo passed >> "$HIVE_TESTS_REPORT"');
  fakeGh(t);
  const { checkout } = repoWithFile(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("A card", card.folder));
  t.after(lockRun(card.folder)!);
  assert.equal(hiveTest(card.folder).status, 0);
  const folder = commands(t, { tar: 'touch "$(dirname "$0")/packs"; exec sleep 1000' });
  spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: "ignore" });
  await until("it packs", () => existsSync(path.join(folder, "packs")));
  assert.match((await pass(newWatch(checkout)))[0]!.text, /^plan is running the tests on mini, since \d\d:\d\d$/);
});

/** A command that keeps a processor busy for half a second, in a process that another one waits for. */
const BUSY = `sh -c '"${process.execPath}" -e "while (Object.values(process.cpuUsage()).reduce((a, b) => a + b) < 500_000);"; true'`;

test("hive counts the processor time of each run, with all that it started, where it ran, how it ended, and the card when a step ran it", (t) => {
  otherMachine(t, `${BUSY}; sleep 1; printf "passed one\\npassed two\\n" >> "$HIVE_TESTS_REPORT"`);
  const { checkout } = repoWithFile(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("LAB-1 A title\n\nLink: https://linear.app/team/issue/LAB-1/a-title", card.folder));
  let free = lockRun(card.folder)!;
  assert.equal(hiveTest(card.folder).status, 0);
  free();
  freeHere();
  commands(t, { just: `${BUSY}; sleep 1; exit 1` });
  saveRun(newRun("A card of my own\n\nWith more to say.", card.folder));
  free = lockRun(card.folder)!;
  assert.equal(hiveTest(card.folder).status, 1);
  free();
  assert.equal(hiveTest(card.folder).status, 1); // By hand, since no step is running there.

  assert.deepEqual(uses().map(({ repo, on, passed, tests, card: its }) => [repo, on, passed, tests, its]), [
    ["repo", "mini", true, 2, { id: "LAB-1", title: "A title" }],
    ["repo", undefined, false, undefined, { id: null, title: "A card of my own" }],
    ["repo", undefined, false, undefined, undefined],
  ]);
  for (const { time, seconds, cpu } of uses()) {
    assert.equal(new Date(time).toISOString(), time);
    assert.ok(cpu > 0.45, `${cpu} seconds of processor time`); // Linux's sh rounds down, which can make it less than the half a second.
    assert.ok(seconds > cpu, `${seconds} seconds, for ${cpu} of processor time`);
  }
});

test("the log and the count of use have the areas of a run that had some, each once, and none for a run of all the tests", (t) => {
  commands(t, { just: `${TAKES_AREAS}echo passed >> "$HIVE_TESTS_REPORT"` });
  const { repo, folder } = cardAt(t, "a");
  const before = uses().length;
  assert.equal(hiveTest(folder, "tests", "step", "tests").status, 0);
  assert.equal(hiveTest(folder).status, 0);
  const areas = ["tests", "step"];
  assert.deepEqual(logOf(repo).map((line) => [line.event, line.areas]), [["started", areas], ["passed", areas], ["started", undefined], ["passed", undefined]]);
  assert.deepEqual(uses().slice(before).map((use) => [use.tests, use.areas]), [[1, areas], [1, undefined]]);
});

/** Each row is what hive can't save in its folder, and what is in the way of it there. */
const UNSAVED: [what: string, block: (folder: string) => void][] = [
  ["use can't be saved", (folder) => mkdirSync(path.join(folder, "compute.jsonl"))],
  ["note for the panel can't be saved", (folder) => writeFileSync(path.join(folder, "tests"), "")],
];

for (const [what, block] of UNSAVED) {
  test(`tests whose ${what} end as they would`, (t) => {
    commands(t, { just: "exit 3" });
    const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(home, { recursive: true }));
    setEnv(t, "HOME", home);
    setEnv(t, "HIVE_TESTS_ON", undefined);
    mkdirSync(path.join(home, ".hive"));
    block(path.join(home, ".hive"));
    assert.deepEqual(hiveTest(clonedRepo(t).checkout), { status: 3, stdout: "", stderr: RUNS_HERE });
  });
}

test("the log says which machine a step's tests ran on", (t) => {
  otherMachine(t, "exit 0");
  const { checkout } = repoWithFile(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("A card", card.folder));
  const free = lockRun(card.folder)!;
  assert.equal(hiveTest(card.folder).status, 0);
  freeHere();
  assert.equal(hiveTest(card.folder).status, 4);
  free();
  const commit = git(card.folder, "rev-parse", "HEAD");
  assert.deepEqual(
    logOf(checkout).map(({ event, on, commit: ranOn }) => [event, on, ranOn]),
    [["started", undefined, commit], ["passed", "mini", commit], ["started", undefined, commit], ["failed", undefined, commit]],
  );
});
