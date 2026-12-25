// Starts hive: dispatcher, test
// What a worker does about the earlier runs in its home folder, before a run starts
// and as it checks its machine: those that go on, and those that were cut off, with
// what their tests left running.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dispatcherIn, isGoing, ownHome, startDispatcher, startTest, startedBy } from "../dispatching.ts";
import { commands, until } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { FAILS, FOR_MARK, GOES_ON, JUMPS, SPARES, putInBash, putPs } from "./dispatcher-left-shared.ts";
import { butTurns, holdIn, test } from "./dispatcher-shared.ts";

/**
 * Goes on in the folder that its script is in, as what the tests of the run of that
 * name left. It notes its id in the file "waits-<run>" once it waits for a TERM, and
 * each TERM in the file "terms-<run>". With the name of a run after that, it ends at
 * its TERM once there is that file of the other run too, which can be its own. With
 * none, it goes on, and starts another of itself then, as of the run "<run>-late".
 * While one of the folders that come last isn't there, it notes that in "outlived".
 */
const LEFT_BY = `const { spawn } = require("node:child_process");
const { appendFileSync, existsSync, renameSync, writeFileSync } = require("node:fs");
const [, , run, other, ...folders] = process.argv;
process.chdir(__dirname);
const look = () => folders.forEach((folder) => existsSync(folder) || appendFileSync("outlived", run + " " + folder + "\\n"));
setInterval(look, 20);
process.on("SIGTERM", () => {
  look();
  appendFileSync("terms-" + run, "TERM\\n");
  if (other !== "") setInterval(() => existsSync("terms-" + other) && process.exit(), 20);
  else spawn(process.execPath, [__filename, run + "-late", "", ...folders], { detached: true, stdio: "ignore" });
});
${GOES_ON};
writeFileSync("new-" + run, String(process.pid));
renameSync("new-" + run, "waits-" + run);
`;

/** Starts a LEFT_BY with the mark of that run, and waits until it waits for a TERM. */
async function leftBy(home: string, run: string, other = "", folders: string[] = []): Promise<ChildProcess> {
  const script = path.join(home, "left-by.cjs");
  writeFileSync(script, LEFT_BY);
  const mark = `HIVE_TEST_RUN_${run.replace("-", "_")}`;
  const left = spawn(process.execPath, [script, run, other, ...folders], { detached: true, stdio: "ignore", env: { ...process.env, [mark]: "1" } });
  await until(`what ${run} left waits for a TERM`, () => existsSync(path.join(home, `waits-${run}`)));
  return left;
}

/** The TERMs that the LEFT_BY of that run has had. */
const termsOf = (home: string, run: string) => (existsSync(path.join(home, `terms-${run}`)) ? readFileSync(path.join(home, `terms-${run}`), "utf8") : "");

/** How it ended, by its exit code or the signal that ended it, or null while it goes on. */
const howEnded = ({ exitCode, signalCode }: ChildProcess) => exitCode ?? signalCode;

/** The name of the nth of the earlier runs of a test, which come before all real ones. No other test file has runs of these names, and no other run of this file at the same time, since each would stop the other's processes. */
const earlier = (n: number) => `100000000${n}-${process.pid}`;

/** The folder in which hive keeps what it notes of that run. */
const bookOf = (home: string, run: string) => path.join(home, ".hive/test-runs", run);

/** The folder of that run's tests. */
const testsOf = (home: string, run: string) => path.join(home, "hive-tests", run);

/** Makes the folders of a run whose script has gone, and gives them back. By the holder that it has when none is given, another process has the script's id by now. */
function cutOffIn(home: string, run: string, holder = "1 at some other time\n"): string[] {
  const folders = [bookOf(home, run), testsOf(home, run)];
  for (const folder of folders) mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(bookOf(home, run), "holder"), holder);
  return folders;
}

/** Makes the folder of a run that goes on for as long as the test does. */
function goesOnIn(home: string, run: string, hold = holdIn): void {
  mkdirSync(bookOf(home, run), { recursive: true });
  hold(bookOf(home, run));
}

/** Removes that folder, as the run does as it ends. */
const endsIn = (home: string, run: string) => rmSync(bookOf(home, run), { recursive: true });

const WAITS_FOR_ONE = "this Mac: waiting for the test runs ahead of this one: 1\n";

test("a worker's run waits for an earlier one that still goes on in its folder, as after a worker that was killed, and those that were cut off there are cleared away, once all that has their marks was stopped together", async (t) => {
  const { home, said: says } = await startDispatcher(t, "echo ran");
  await until("the worker has looked", () => says().includes("this Mac: takes runs.\n"));
  const [one, two, goesOn] = [earlier(1), earlier(2), earlier(3)];
  const folders = [one, two].flatMap((run) => cutOffIn(home, run));
  goesOnIn(home, goesOn);
  const ends = await leftBy(home, one, two, folders);
  const needsKill = await leftBy(home, two, "", folders);
  const ofAhead = await leftBy(home, goesOn);

  const { said, ended } = startTest(t);
  await until("the second has started another at its TERM", () => existsSync(path.join(home, `waits-${two}-late`)), 30);
  const late = startedBy(home, `waits-${two}-late`);
  remember(Number(late));
  await until("it waits there", () => butTurns(said()) === WAITS_FOR_ONE, 40); // Two of them get their KILL only 10 seconds after the TERM.
  assert.deepEqual(folders.filter((folder) => existsSync(folder)), [], "the folders of their tests go too");
  await until("what they left has stopped", () => howEnded(ends) !== null && howEnded(needsKill) !== null && !isGoing(late), 5);
  assert.deepEqual([howEnded(ends), howEnded(needsKill)], [0, "SIGKILL"], "the first ended by itself, since the second had its TERM meanwhile");
  assert.deepEqual([one, two, `${two}-late`].map((run) => termsOf(home, run)), ["TERM\n", "TERM\n", ""], "what started after the TERM got only the KILL");
  assert.ok(!existsSync(path.join(home, "outlived")), "no folder went before all of it had stopped");

  endsIn(home, goesOn);
  assert.equal(await ended, 0);
  assert.equal(butTurns(said()), `${WAITS_FOR_ONE}ran\n`);
  assert.deepEqual([howEnded(ofAhead), termsOf(home, goesOn)], [null, ""], "what the run that went on has started goes on");
});

test("what the tests of a run go on with once its script was killed outright is stopped by the next run, before that removes the run's folders", async (t) => {
  const { home } = await startDispatcher(t, `[ ! -e "$HOME/again" ] || { echo ran; exit 0; }; exec "${process.execPath}" "$HOME/left-by.cjs" killed killed "$PWD"`);
  writeFileSync(path.join(home, "left-by.cjs"), LEFT_BY);
  const killed = startTest(t);
  await until("its tests go on", () => existsSync(path.join(home, "waits-killed")), 30);
  const left = startedBy(home, "waits-killed");
  const run = readdirSync(path.join(home, ".hive/test-runs"))[0]!;
  const folders = [bookOf(home, run), testsOf(home, run)];
  remember();
  process.kill(Number(readFileSync(path.join(bookOf(home, run), "holder"), "utf8").split(" ")[0]), "SIGKILL");
  assert.equal(await killed.ended, 1, killed.said());
  assert.ok(isGoing(left), "it goes on");
  assert.deepEqual(folders.filter((folder) => !existsSync(folder)), [], "the run has removed none of its folders");

  writeFileSync(path.join(home, "again"), "");
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0, said());
  assert.equal(butTurns(said()), "ran\n");
  await until("it has stopped", () => !isGoing(left), 5);
  assert.equal(termsOf(home, "killed"), "TERM\n");
  assert.deepEqual(folders.filter((folder) => existsSync(folder)), []);
  assert.ok(!existsSync(path.join(home, "outlived")), "the folder of its tests was there until then");
});

/** What hive test says while ps can't tell whether so many earlier runs go on. */
const cantTellRuns = (count: number) => `this Mac: waiting for the test runs ahead of this one, since ps can't tell whether they go on: ${count}\n`;

/** A ps that does that at the first look at the earlier runs. It makes the file "looked" then, and "looked-again" at each later one. */
const atFirstLook = (does: string) => `if [ "$*" = "-A -o pid= -o lstart=" ]; then
  if [ -e looked ]; then
    : > looked-again
  else
    : > looked
    ${does}
  fi
fi`;

/** What a ps does that is cut short at a look at the earlier runs, before it has told of any process of a test. */
const CUT_SHORT = 'echo "1 Thu Jan  1 00:00:00 2026"; exit 1';

/** A ps that does that at each look for the marks of the runs of CUT_OFF, until those are cleared away. */
const atMarks = (does: string) => `case "$*" in ${FOR_MARK}) if [ -e ".hive/test-runs/${earlier(1)}" ]; then
  ${does}
fi ;; esac`;

/** A ps that fails partway through what it prints at the first three looks for those marks. At the third, it has told of what the first run left, and not of what the second did, and makes the file "told". */
const PARTWAY = atMarks(`if [ ! -e partly ]; then
    echo look >> looks
    echo "1 Thu Jan  1 00:00:00 2026 init"
    if [ "$(grep -c . looks)" = 3 ]; then
      PATH="${process.env.PATH}" ps "$@" | awk '/left-by[.]cjs ${earlier(1)} / { print; exit }' > partly
      cat partly
      [ ! -s partly ] || : > told
    fi
    exit 1
  fi`);

/** A ps that fails at each look from the TERM on, at more than 20 of them, until both runs' LEFT_BY have started another. Then it has the KILL be due, with JUMPS, and makes the file "failed". */
const FAILS_UNTIL_KILL = atMarks(`if [ -e "terms-${earlier(1)}" ] && [ ! -e failed ]; then
    echo look >> looks
    if [ "$(grep -c . looks)" -ge 25 ] && [ -e "waits-${earlier(1)}-late" ] && [ -e "waits-${earlier(2)}-late" ]; then
      : > failed
      : > jump
    fi
    ${FAILS}
  fi`);

/** How it goes as a worker stops what two runs that were cut off have left. */
interface CutOff {
  /** What becomes of that. */
  what: string;
  /** The worker's check of its machine finds the runs, before another run does. */
  isCheck?: true;
  /** What their holders say, when that isn't what cutOffIn writes. */
  holder?: string;
  /** Their folders in .hive/test-runs can't be removed. */
  isKept?: true;
  ps?: string;
  /** What the worker's bash reads first. */
  bash?: string;
  /** How each of the two processes ends, or null when they go on. */
  ends: 0 | "SIGKILL" | null;
  /** What hive test says before the run starts. */
  says?: string;
  /** The file that shows that it went as the row says. */
  shows?: string;
}

const CUT_OFF: CutOff[] = [
  { what: "is stopped by the worker as it checks its machine", isCheck: true, ends: 0 },
  { what: "is stopped, also when their holders have no start time, and an id that no process has", holder: "99999999 \n", ends: 0 },
  { what: "is stopped once, also when their folders can't be removed after that", isKept: true, ends: 0 },
  { what: "is stopped once ps works, when that fails at the first look at the earlier runs", ps: atFirstLook(CUT_SHORT), ends: 0, says: cantTellRuns(2), shows: "looked-again" },
  { what: "is stopped all at once, also when ps fails partway through what it prints at the first looks for it", ps: PARTWAY, ends: 0, shows: "told" },
  { what: "gets its KILL, also when ps fails at more than 20 looks between the TERM and that", ps: FAILS_UNTIL_KILL, bash: JUMPS, ends: "SIGKILL", shows: "failed" },
  { what: "goes on when ps fails at each look for it", ps: atMarks(`: > failed; ${FAILS}`), ends: null, shows: "failed" },
  { what: "goes on when it can't be stopped", ps: atMarks(": > jump"), bash: SPARES + JUMPS, ends: null, shows: "killed" },
];

for (const { what, isCheck = false, holder, isKept = false, ps = "", bash = "", ends, says = "", shows = "left-by.cjs" } of CUT_OFF) {
  const tells = isKept ? "only what rm does of the folders" : says === "" ? "nothing of it" : "that ps can't tell whether they go on";
  test(`what two runs that were cut off have left ${what}, and hive test says ${tells}`, async (t) => {
    putPs(t, ps);
    const home = ownHome(t, "echo ran");
    if (bash !== "") putInBash(t, home, bash);
    const runs = [earlier(1), earlier(2)];
    const there = (folders: string[]) => folders.filter((folder) => existsSync(folder));
    const leave = async () => {
      const folders = runs.flatMap((run) => cutOffIn(home, run, holder));
      const left: ChildProcess[] = [];
      for (const run of runs) left.push(await leftBy(home, run, ends === "SIGKILL" ? "" : run, ends === null ? [] : folders));
      writeFileSync(path.join(home, "keeper"), left.map(({ pid }) => `${pid}\n`).join("")); // For SPARES.
      return { folders, left };
    };
    const before = isCheck ? await leave() : null;
    const { said: dispatcherSays } = await dispatcherIn(home);
    await until("the worker has looked", () => dispatcherSays().includes("this Mac: takes runs.\n"), 30);
    if (before !== null) assert.deepEqual(there(before.folders), [], "the check has cleared them away");
    const { folders, left } = before ?? (await leave());
    const books = runs.map((run) => bookOf(home, run));
    if (isKept) for (const book of books) chmodSync(book, 0o500);

    const { said, ended } = startTest(t);
    const late = ends === "SIGKILL" ? runs.map((run) => `waits-${run}-late`) : [];
    await until("each that goes on after its TERM has started another", () => late.every((name) => existsSync(path.join(home, name))), 30);
    const others = late.map((name) => startedBy(home, name));
    remember(...others.map(Number));
    const code = await ended;
    if (isKept) for (const book of books) chmodSync(book, 0o700); // So that the test's own cleanup can remove them.
    assert.equal(code, 0, said());
    const lines = butTurns(said()).split(/(?<=\n)/);
    const ofRm = lines.filter((line) => line.startsWith("rm: "));
    assert.deepEqual(books.map((book) => ofRm.some((line) => line.includes(book))), [isKept, isKept], said());
    assert.equal(lines.filter((line) => !ofRm.includes(line)).join(""), `${says}ran\n`);
    assert.deepEqual(there(folders), isKept ? books : []);
    if (ends !== null) await until("they have ended", () => left.every((one) => howEnded(one) !== null) && !others.some(isGoing), 5);
    assert.deepEqual(left.map(howEnded), [ends, ends]);
    assert.deepEqual(runs.map((run) => termsOf(home, run)), Array(2).fill(ends === null ? "" : "TERM\n"));
    assert.ok(!existsSync(path.join(home, "outlived")), "no folder went before both had stopped");
    assert.ok(existsSync(path.join(home, shows)), "it went as this row says");
  });
}

/** Each row is what an earlier run does while what one that was cut off has left is being stopped, what is done for that in the home folder, what hive test says before the run starts, and whether the worker's check of its machine is what stops it. */
const MEANWHILE: [what: string, does: (home: string) => void, says: string, isCheck: boolean][] = [
  ["ends isn't waited for", (home) => endsIn(home, earlier(2)), "", false],
  ["is cut off too is cleared away as well, and isn't waited for", (home) => cutOffIn(home, earlier(2)), "", false],
  ["ends as another earlier one begins isn't waited for, and that one is", (home) => (endsIn(home, earlier(2)), goesOnIn(home, earlier(3))), WAITS_FOR_ONE, false],
  ["is cut off too is left to the next run when that is the worker's check of its machine, which has only 30 seconds", (home) => cutOffIn(home, earlier(2)), "", true],
];

for (const [what, does, says, isCheck] of MEANWHILE) {
  test(`an earlier run that, while what another one left is being stopped, ${what}`, async (t) => {
    const home = ownHome(t, "echo ran");
    const [cutOff, goesOn, begins] = [earlier(1), earlier(2), earlier(3)];
    const leave = () => {
      cutOffIn(home, cutOff);
      goesOnIn(home, goesOn);
      return leftBy(home, cutOff, goesOn);
    };
    const before = isCheck ? await leave() : null;
    const { said: dispatcherSays } = await dispatcherIn(home);
    const hasLooked = () => until("the worker has looked", () => dispatcherSays().includes("this Mac: takes runs.\n"), 30);
    if (!isCheck) await hasLooked();
    const left = before ?? (await leave());
    const started = isCheck ? null : startTest(t);
    await until("what the first left has had its TERM", () => termsOf(home, cutOff) !== "", 30);
    does(home);
    writeFileSync(path.join(home, `terms-${goesOn}`), ""); // With which what the first left ends.
    if (isCheck) {
      await hasLooked();
      assert.deepEqual([cutOff, goesOn].map((run) => existsSync(bookOf(home, run))), [false, true], "the check has cleared away only the first");
    }
    const { said, ended } = started ?? startTest(t);
    if (says !== "") {
      await until("it waits for the one that began", () => butTurns(said()) === says, 30);
      endsIn(home, begins);
    }
    assert.equal(await ended, 0, said());
    assert.equal(butTurns(said()), `${says}ran\n`);
    assert.equal(howEnded(left), 0);
    assert.deepEqual([cutOff, goesOn].filter((run) => existsSync(bookOf(home, run))), []);
  });
}

/** Each row is why ps can't tell whether an earlier run goes on, what it does then at the first look at the earlier runs, what notes the run's holder in its folder, and what hive test says before it waits for that run. */
const CANT_TELL_RUN: [why: string, first: string, hold: (folder: string) => void, says: string][] = [
  ["fails partway through what it prints", CUT_SHORT, holdIn, cantTellRuns(1)],
  ["failed as that one began, so that its holder has no start time", "", (folder) => writeFileSync(path.join(folder, "holder"), `${process.pid} \n`), ""],
];

for (const [why, first, hold, before] of CANT_TELL_RUN) {
  test(`a worker's run waits for an earlier one that goes on, and stops nothing of it, also when ps ${why}`, async (t) => {
    putPs(t, atFirstLook(first));
    const { home, said: says } = await startDispatcher(t, "echo ran");
    await until("the worker has looked", () => says().includes("this Mac: takes runs.\n"));
    const run = earlier(1);
    goesOnIn(home, run, hold);
    const left = await leftBy(home, run);

    const { said, ended } = startTest(t);
    await until("it waits there", () => butTurns(said()) === before + WAITS_FOR_ONE, 30);
    await until("it has looked again", () => existsSync(path.join(home, "looked-again")));
    assert.ok(existsSync(bookOf(home, run)), "its folder is still there");
    endsIn(home, run);
    assert.equal(await ended, 0);
    assert.equal(butTurns(said()), `${before}${WAITS_FOR_ONE}ran\n`);
    assert.deepEqual([howEnded(left), termsOf(home, run)], [null, ""], "what it has started goes on");
  });
}

test("when a run has waited for an earlier one and then can't start, the dispatcher says why it can't, and not that it waited", async (t) => {
  putPs(t, atFirstLook(CUT_SHORT));
  commands(t, { tar: `[ "$1" != -xzf ] || { echo "tar: it failed" >&2; exit 1; }\nPATH="${process.env.PATH}" exec tar "$@"` });
  const { home, said: dispatcherSays } = await startDispatcher(t, "echo ran");
  await until("the worker has looked", () => dispatcherSays().includes("this Mac: takes runs.\n"));
  goesOnIn(home, earlier(1));
  const { said, ended } = startTest(t);
  await until("it waits there", () => butTurns(said()) === cantTellRuns(1) + WAITS_FOR_ONE, 30);
  endsIn(home, earlier(1));
  assert.equal(await ended, 1, said());
  assert.ok(said().includes(`${WAITS_FOR_ONE}this Mac: couldn't unpack the checkout: tar: it failed\n`), said());
  await until("the dispatcher says why", () => dispatcherSays().includes("this Mac: couldn't start a run: "));
  assert.match(dispatcherSays(), /^this Mac: couldn't start a run: couldn't unpack the checkout: tar: it failed$/m);
});

test("a holder that tests put in the folder of an earlier run, where they can write, holds up no later run", async (t) => {
  const { home, said: says } = await startDispatcher(t, "echo ran");
  await until("the worker has looked", () => says().includes("this Mac: takes runs.\n"));
  const planted = path.join(home, "hive-tests/1000000000-1");
  mkdirSync(planted, { recursive: true });
  holdIn(planted);
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0, said());
  assert.ok(!said().includes("waiting for the test runs ahead"), said());
  assert.ok(said().endsWith("ran\n"), said());
});
