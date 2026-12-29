// Starts hive: test, dispatcher
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { lockRun, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { CLI, RUNS_HERE, cardAt, hiveTest, logOf, repoWithFile, startDispatcher, uses } from "../dispatching.ts";
import { TAKES_AREAS, clonedRepo, commands, fakeGh, newRun, setEnv, until } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";

test("what the tests print through a dispatcher comes back byte for byte, without the counts", async (t) => {
  // It prints for long enough that counts come in between, with a byte that is no text and marks like those of a count and of the tests that failed, the last of which is cut off.
  await startDispatcher(t, 'for n in 1 2 3 4 5 6; do echo passed >> "$HIVE_TESTS_REPORT"; printf "%s\\377\\036 7 \\036failed one\\036failed\\nno\\0363" $n; sleep 0.4; done; printf "\\0369\\036failed"');
  const { checkout } = repoWithFile(t);
  const { stdout } = spawnSync(process.execPath, [CLI, "test"], { cwd: checkout, encoding: "latin1" });
  assert.equal(stdout, `${[1, 2, 3, 4, 5, 6].map((n) => `${n}\xff\x1e 7 \x1efailed one\x1efailed\nno\x1e3`).join("")}\x1e9\x1efailed`);
  assert.equal(readFileSync(path.join(checkout, ".git/hive-tests-report.txt"), "utf8"), "passed\n".repeat(6));
});

test("a count that can't be saved doesn't end the tests that a dispatcher has", async (t) => {
  const { checkout } = repoWithFile(t);
  // By the time it is in the way, hive test has noted that the tests run.
  await startDispatcher(t, `sleep 1; mkdir "${checkout}/.git/hive-tests-report.txt.new"; echo passed >> "$HIVE_TESTS_REPORT"; sleep 1.5; echo "to the end"`);
  const { status, stdout } = hiveTest(checkout);
  assert.deepEqual([status, stdout], [0, "to the end\n"]);
});

/** Each row is what the next run does before its tests, and which command of it stands still there, by its program and by words that it has, if not each does. */
const BEFORE: [what: string, program: string, words: string][] = [
  ["it is logged, for which hive looks at the checkout's changes", "git", " status "],
  ["the checkout is packed for it", "tar", ""],
];
for (const [what, program, words] of BEFORE) {
  test(`the count of an earlier run is gone as the next one starts, before ${what}`, async (t) => {
    await startDispatcher(t, 'echo passed >> "$HIVE_TESTS_REPORT"');
    fakeGh(t);
    const { checkout } = repoWithFile(t);
    const card = makeWorktree(checkout, "A card");
    saveRun(newRun("A card", card.folder));
    t.after(lockRun(card.folder)!);
    assert.equal(hiveTest(card.folder).status, 0);
    // Only in the next run, since the watch below runs git too.
    const { PATH } = process.env;
    const folder = commands(t, { [program]: `case "$STANDS_STILL $*" in "yes "*"${words}"*) touch "$(dirname "$0")/stands"; exec sleep 1000 ;; esac\nPATH="${PATH}" exec ${program} "$@"` });
    spawn(process.execPath, [CLI, "test"], { cwd: card.folder, stdio: "ignore", env: { ...process.env, STANDS_STILL: "yes" } });
    await until("it stands still there", () => existsSync(path.join(folder, "stands")));
    assert.match((await pass(newWatch(checkout)))[0]!.text, /^plan is waiting to run the tests, since \d\d:\d\d$/);
  });
}

/** A command that keeps a processor busy for half a second, in a process that another one waits for. */
const BUSY = `sh -c '"${process.execPath}" -e "while (Object.values(process.cpuUsage()).reduce((a, b) => a + b) < 500_000);"; true'`;

test("hive counts the processor time of each run, with all that it started, how it ended, and the card when a step ran it, with a dispatcher and without", async (t) => {
  const { process: dispatcher } = await startDispatcher(t, `${BUSY}; sleep 1; printf "passed one\\npassed two\\n" >> "$HIVE_TESTS_REPORT"`);
  const { checkout } = repoWithFile(t);
  const card = makeWorktree(checkout, "A card");
  saveRun(newRun("LAB-1 A title\n\nLink: https://linear.app/team/issue/LAB-1/a-title", card.folder));
  let free = lockRun(card.folder)!;
  assert.equal(hiveTest(card.folder).status, 0);
  free();
  remember();
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  await ended;
  commands(t, { just: `${BUSY}; sleep 1; exit 1` });
  saveRun(newRun("A card of my own\n\nWith more to say.", card.folder));
  free = lockRun(card.folder)!;
  assert.equal(hiveTest(card.folder).status, 1);
  free();
  assert.equal(hiveTest(card.folder).status, 1); // By hand, since no step is running there.

  assert.deepEqual(uses().map(({ repo, passed, tests, card: its }) => [repo, passed, tests, its]), [
    ["repo", true, 2, { id: "LAB-1", title: "A title" }],
    ["repo", false, undefined, { id: null, title: "A card of my own" }],
    ["repo", false, undefined, undefined],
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

/** Each row is what hive can't save, or can't remove, in its folder or in git's own of the checkout, and what is in the way of it there. */
const UNSAVED: [what: string, block: (folder: string, git: string) => void][] = [
  ["use can't be saved", (folder) => mkdirSync(path.join(folder, "compute.jsonl"))],
  ["note for the panel can't be saved", (folder) => writeFileSync(path.join(folder, "tests"), "")],
  ["turn on the computer can't be saved", (folder) => mkdirSync(path.join(folder, "all-tests.lock"))],
  ["note of a wait can't be removed", (_, git) => mkdirSync(path.join(git, "hive-tests-wait.txt"))],
];

for (const [what, block] of UNSAVED) {
  test(`tests whose ${what} end as they would`, (t) => {
    commands(t, { just: "exit 3" });
    const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(home, { recursive: true }));
    setEnv(t, "HOME", home);
    mkdirSync(path.join(home, ".hive"));
    const { checkout } = clonedRepo(t);
    block(path.join(home, ".hive"), path.join(checkout, ".git"));
    assert.deepEqual(hiveTest(checkout), { status: 3, stdout: "", stderr: RUNS_HERE });
  });
}
