// Starts hive: dispatcher, test
// What becomes of the processes that the tests of a run leave running as it ends,
// also when ps fails or one of them starts another meanwhile. The slowest of these
// tests are in dispatcher-left-kill.test.ts and dispatcher-left-cant-stop.test.ts.
// The last one here is on putInBash, by which these files give the worker a kill.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dispatcherIn, isGoing, ownHome, rowsIn, startDispatcher, startTest, startedBy } from "../dispatching.ts";
import { setEnv, until } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { CANT_BE_STOPPED, FAILS, FOR_MARK, FOR_PARENTS, GOES_ON, JUMPS, NEXT, STARTS_MORE, STARTS_NEXT, putInBash, putPs } from "./dispatcher-left-shared.ts";
import { butTurns, test } from "./dispatcher-shared.ts";

test("a process that the tests leave with their output open keeps no other run waiting", async (t) => {
  // It ends by itself after a while, so that the test fails then, and doesn't hang, if the worker waits for it.
  // Its environment is made from nothing, so the worker doesn't find it by the run's mark, and doesn't stop it.
  const leaver = 'const left = require("node:child_process").spawn("/bin/sleep", ["30"], { detached: true, stdio: "inherit", env: {} }); left.unref(); console.log(left.pid)';
  const { home } = await startDispatcher(t, `"${process.execPath}" -e '${leaver}'`);
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0);
  const left = /^(\d+)$/m.exec(said())![1]!;
  const wasGoing = isGoing(left);
  spawnSync("kill", ["-KILL", left]);
  assert.ok(wasGoing, "the run ended first");
  assert.deepEqual(rowsIn(home).map(([, status]) => status), ["passed"]);
});

/** Each row is how the tests exit, what they report, what the run ends as, and what hive test says of it. */
const LEFT_AT_END: [code: number, report: string, status: string, says: RegExp][] = [
  [0, "passed one\\n", "passed", /^(?![\s\S]*The tests that failed)/],
  [1, "failed a test\\n  a.test.ts:1\\n", "failed", /The tests that failed:\n {2}a test\n {4}a\.test\.ts:1\n$/],
];

for (const [code, report, status, says] of LEFT_AT_END) {
  test(`when the tests exit with ${code} by themselves, what they left running in a group of its own is stopped, also what lost its parent at once, the run ends as ${status}, and a process that the run didn't start goes on, also with the mark of another run`, async (t) => {
    // Its parent ends at once, before the worker's first look, so the worker knows it only by the run's mark, which comes after a variable of two lines.
    const loser = `const left = require("node:child_process").spawn(process.execPath, ["-e", "${GOES_ON}"], { detached: true, stdio: "ignore", env: { TWO_LINES: "one\\ntwo", ...process.env } }); left.unref(); require("node:fs").writeFileSync(process.env.HOME + "/orphan", String(left.pid))`;
    // Its parent stays 2 seconds, so the worker has seen the process as the run's by then.
    const leaver = 'const left = require("node:child_process").spawn("sleep", ["300"], { detached: true, stdio: "ignore" }); left.unref(); require("node:fs").writeFileSync(process.env.HOME + "/left", String(left.pid)); setTimeout(() => {}, 2000)';
    const { home } = await startDispatcher(t, `"${process.execPath}" -e '${loser}'; "${process.execPath}" -e '${leaver}'; printf "${report}" >> "$HIVE_TESTS_REPORT"; exit ${code}`);
    // No other test file has a run of this name, since they run side by side.
    const other = spawn(process.execPath, ["-e", GOES_ON], { detached: true, stdio: "ignore", env: { ...process.env, HIVE_TEST_RUN_1000000002_0: "1" } });
    other.unref();
    remember(other.pid!);
    t.after(() => spawnSync("kill", ["-KILL", String(other.pid)]));
    const { said, ended } = startTest(t);
    assert.equal(await ended, code, said());
    const left = ["orphan", "left"].map((name) => startedBy(home, name));
    for (const pid of left) assert.match(pid, /^\d+$/);
    remember(...left.map(Number));
    await until("what the tests left has stopped", () => !left.some(isGoing));
    assert.ok(isGoing(other.pid!), "what the run didn't start goes on");
    assert.match(said(), says);
    assert.deepEqual(rowsIn(home).map(([, how]) => how), [status]);
  });
}

const IN_GROUP = `exec "${process.execPath}" "$HOME/starts.cjs"`;

/** Each row is where the process is that starts another one once it gets the TERM, how just starts it, and whether it leaves the tests' own group then. Node can't do that by itself, so ps says so of it. */
const STARTS_AT_TERM: [where: string, just: string, leaves: boolean][] = [
  ["in the tests' own group", IN_GROUP, false],
  ["in the tests' own group, which it then leaves for one of its own,", IN_GROUP, true],
  ["in a session of its own", `"${process.execPath}" -e 'require("node:child_process").spawn(process.execPath, [process.env.HOME + "/starts.cjs"], { detached: true, stdio: "ignore" })'`, false],
];

/** Notes itself in the file "waits" once it waits for a TERM, and each TERM in the file "terms". Half a second after the first, it starts LATE in a session of its own, and ends once that waits for a TERM. */
const STARTS = `const { spawn } = require("node:child_process");
const { appendFileSync, existsSync, writeFileSync } = require("node:fs");
process.chdir(process.env.HOME);
process.on("SIGTERM", () => appendFileSync("terms", "the first\\n"));
process.once("SIGTERM", () => setTimeout(() => {
  spawn(process.execPath, ["late.cjs"], { detached: true, stdio: "ignore" });
  setInterval(() => existsSync("left") && process.exit(), 20);
}, 500));
${GOES_ON};
writeFileSync("waits", String(process.pid));
`;

/** Notes itself in the file "left" and each TERM in the file "terms", and takes a second to end after the first, as one that cleans up does. */
const LATE = `const { appendFileSync, renameSync, writeFileSync } = require("node:fs");
process.on("SIGTERM", () => appendFileSync("terms", "the late one\\n"));
process.once("SIGTERM", () => setTimeout(() => process.exit(), 1000));
${GOES_ON};
writeFileSync("left.new", String(process.pid));
renameSync("left.new", "left");
`;

for (const [where, just, leaves] of STARTS_AT_TERM) {
  test(`when a run is stopped, what a process ${where} starts only once it got the TERM, and leaves in a session of its own, gets a TERM too, and no process gets two`, async (t) => {
    if (leaves) putPs(t, `case "$*" in ${FOR_PARENTS}) [ ! -e terms ] || { PATH="${process.env.PATH}" ps "$@" | awk -v pid="$(cat waits)" '$1 == pid { $3 = pid } 1'; exit; } ;; esac`);
    const { home } = await startDispatcher(t, just);
    writeFileSync(path.join(home, "starts.cjs"), STARTS);
    writeFileSync(path.join(home, "late.cjs"), LATE);
    const { process: running, said, ended } = startTest(t);
    await until("it waits for the TERM", () => existsSync(path.join(home, "waits")));
    remember();
    running.kill("SIGTERM");
    assert.equal(await ended, 1, said());
    await until("it has started the other one", () => existsSync(path.join(home, "left")));
    const left = startedBy(home, "left");
    assert.match(left, /^\d+$/);
    remember(Number(left));
    await until("what it started has stopped", () => !isGoing(left));
    assert.equal(readFileSync(path.join(home, "terms"), "utf8"), "the first\nthe late one\n");
  });
}

/** Notes itself in the file "left" of the folder that it is given, and each TERM in the file "terms" there, with which it ends. */
const SERVER = `const { appendFileSync, writeFileSync } = require("node:fs");
process.chdir(process.argv[2]);
process.on("SIGTERM", () => {
  appendFileSync("terms", "TERM\\n");
  process.exit();
});
${GOES_ON};
writeFileSync("left", String(process.pid));
`;

/** How just starts SERVER, by how the worker can know that one once its parent has ended: only by the run's mark, since the parent ends at once, or only since it saw the parent, which stays until there is a file "go", as the environment is made from nothing. */
const KNOWN_BY = {
  mark: 'require("node:child_process").spawn(process.execPath, ["server.cjs", process.cwd()], { detached: true, stdio: "ignore" }).unref()',
  parent: 'require("node:child_process").spawn(process.execPath, ["server.cjs", process.cwd()], { detached: true, stdio: "ignore", env: {} }); setInterval(() => require("node:fs").existsSync("go") && process.exit(), 20)',
};

const CANT_TELL = "this Mac: ps can't tell what the tests left running, so some of it may go on\n";

/**
 * Each row is when ps fails, how the worker can know what the tests left, and
 * what hive test says, which is nothing when that is stopped. As a run ends,
 * each look calls ps up to three times: for the run's mark, for the children of
 * what is known, and for which of all those are outside the tests' own group.
 * `calls` has the numbers of those that fail, or "each", or "before" for one call while the tests still run.
 */
const PS_FAILS: [when: string, calls: string, by: keyof typeof KNOWN_BY, says: string][] = [
  ["once while the tests run, after the parent of what they left has ended", "before", "parent", ""],
  ["at the first 20 looks as a run ends, after which the tests' own group gets its TERM anyway", Array.from({ length: 60 }, (_, i) => i + 1).join(" "), "parent", ""],
  ["only as the worker first looks for the run's mark", "1", "mark", ""],
  ["only as the worker first looks for the children of what it knows", "2", "parent", ""],
  ["only as the worker first looks what is outside the tests' own group", "3", "parent", ""],
  ["each time as a run ends, and the worker knows of nothing that they left", "each", "mark", CANT_TELL],
  ["each time as a run ends, and the worker has seen what they left", "each", "parent", CANT_TELL],
];

/** What the worker noted at its last look at the one run in that home folder: the processes, and a sign of when that was. */
function notedIn(home: string): { processes: string; at: string } {
  const books = path.join(home, ".hive/test-runs");
  const file = path.join(books, readdirSync(books)[0]!, "ours");
  if (!existsSync(file)) return { processes: "", at: "" };
  const { ino, mtimeMs } = statSync(file);
  return { processes: readFileSync(file, "utf8"), at: `${ino} ${mtimeMs}` };
}

for (const [when, calls, by, says] of PS_FAILS) {
  test(`when ps fails ${when}, what the tests left ${says === "" ? "gets its TERM all the same" : "may go on, and hive test says so"}, and the run ends as they did`, async (t) => {
    putPs(t, `case "$*" in
  ${FOR_MARK}) [ -e calls ] || echo 0 > calls ;;
  ${FOR_PARENTS}) [ ! -e before ] || { rm before; ${FAILS}; } ;;
  *) PATH="${process.env.PATH}" exec ps "$@" ;;
esac
if [ -e calls ]; then
  call=$(($(cat calls) + 1))
  echo $call > calls
  case " ${calls} " in " each " | *" $call "*) ${FAILS} ;; esac
fi`);
    const { home } = await startDispatcher(t, `cd "$HOME"; "${process.execPath}" -e '${KNOWN_BY[by]}'; : > parted; until [ -e end ]; do sleep 0.05; done; exit 3`);
    const make = (name: string) => writeFileSync(path.join(home, name), "");
    const has = (name: string) => existsSync(path.join(home, name));
    writeFileSync(path.join(home, "server.cjs"), SERVER);
    const { said, ended } = startTest(t);
    await until("the tests have started it", () => has("left") && startedBy(home, "left") !== "");
    const left = startedBy(home, "left");
    remember(Number(left));
    if (by === "parent") await until("the worker has seen it", () => new RegExp(`^${left} `, "m").test(notedIn(home).processes));
    make("go");
    await until("its parent has ended", () => has("parted"));
    if (calls === "before") {
      make("before");
      await until("ps has failed", () => !has("before"));
      const { at } = notedIn(home);
      await until("the worker has noted what it knows after that", () => notedIn(home).at !== at);
    }
    make("end");
    assert.equal(await ended, 3, said());
    if (says === "") await until("what the tests left has stopped", () => !isGoing(left));
    else assert.ok(isGoing(left));
    assert.equal(has("terms") ? readFileSync(path.join(home, "terms"), "utf8") : "", says === "" ? "TERM\n" : "");
    assert.equal(butTurns(said()), says);
  });
}

/**
 * A ps for the end of a run that has a NEXT. In each look of the worker whose
 * number is in `ends`, the last NEXT starts another of itself and ends, once the
 * worker has looked for the run's mark and before it looks for the children of what
 * it knows. So that look can't find the other. After each look whose number is in
 * `jumps`, the clock of JUMPS jumps. Both are patterns of sh.
 */
const endsInLook = (ends: string, jumps: string) => `case "$*" in
  ${FOR_MARK})
    look=$(($(cat look 2> /dev/null || echo 0) + 1))
    echo "$look" > look
    case $look in ${ends}) : > ending ;; esac
    case $look in ${jumps}) : > jump ;; esac ;;
  ${FOR_PARENTS})
    if [ -e ending ]; then
      rm ending
      ${STARTS_NEXT}
      kill -KILL "$id"
      while kill -0 "$id"; do sleep 0.05; done 2> /dev/null
      echo "$id" >> ended
    fi ;;
esac`;

/** A kill for the worker's bash that sends no signal to the tests' own group, as if all in it were another user's. The first KILL that goes to a NEXT by its own id comes only once that has started another of itself. */
const SPARES_GROUP = `kill() {
  local one id tries IFS=" "
  local -a to=()
  for one in "$@"; do
    [ "$1" != -0 ] && [ "$one" = "-\${job-}" ] || to+=("$one")
  done
  if [ "$1" = -KILL ] && [ ! -e "$HOME/killed" ] && [ -s "$HOME/keeper" ] && [[ " \${to[*]} " = *" $(cat "$HOME/keeper") "* ]]; then
    : > "$HOME/killed"
    ${STARTS_NEXT}
  fi
  builtin kill "\${to[@]}"
}
`;

/** How just starts a NEXT, with those options of spawn. Its parent stays until there is a file "go", and notes the run's mark in the file "marks". */
const startsNext = (options: string) => `cd "$HOME"; "${process.execPath}" -e 'const { existsSync, writeFileSync } = require("node:fs"); writeFileSync("marks", JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith("HIVE_TEST_RUN_"))))); require("node:child_process").spawn(process.execPath, ["keeper.cjs"], { stdio: "ignore", ${options} }); setInterval(() => existsSync("go") && process.exit(), 20)'`;

/**
 * Each row is which process starts another and ends in the middle of a look, how
 * just starts it, in which looks that is, after which looks the clock jumps, and
 * what hive test says. The first look sends the TERM. With a jump after it, the
 * second sends the KILL, and with one after that, the third comes later than what a
 * KILL reaches has to end. STUCK stands for the id in the file "stuck".
 */
const ENDS_IN_LOOK: [which: string, just: string, ends: string, jumps: string, says: string][] = [
  ["which the worker knows only by its parent,", startsNext("detached: true, env: { HOME: process.env.HOME }"), "1", "2", ""],
  ["in their own group, which its KILL hasn't stopped,", startsNext("detached: false"), "3", "1 | 2", ""],
  ["beside one in their own group that can't be stopped", `sleep 300 < /dev/null > /dev/null 2>&1 & echo $! > "$HOME/stuck"; ${startsNext("detached: true")}`, "3", "1 | 2", `${CANT_BE_STOPPED} STUCK\n`],
  ["which the worker knows only by the run's mark,", startsNext("detached: true"), "3 | 4 | 5", "1 | 2 | 4", `${STARTS_MORE}\n`],
];

for (const [which, just, ends, jumps, says] of ENDS_IN_LOOK) {
  const goesOn = says.startsWith(STARTS_MORE);
  test(`when a process that the tests left ${which} starts another and ends in the middle of ${goesOn ? "each look" : "a look"} of the worker, the other ${goesOn ? "goes on, and hive test says that it may" : "is stopped too"}`, async (t) => {
    putPs(t, endsInLook(ends, jumps));
    const home = ownHome(t, `${just}; exit 3`);
    writeFileSync(path.join(home, "keeper.cjs"), NEXT);
    putInBash(t, home, SPARES_GROUP + JUMPS);
    await dispatcherIn(home);
    const { said, ended } = startTest(t);
    await until("it runs", () => existsSync(path.join(home, "keeper")));
    const keeper = startedBy(home, "keeper");
    await until("the worker has seen it", () => new RegExp(`^${keeper} `, "m").test(notedIn(home).processes));
    writeFileSync(path.join(home, "go"), "");
    assert.equal(await ended, 3, said());
    const [last, stuck] = [startedBy(home, "keeper"), says.includes("STUCK") ? startedBy(home, "stuck") : ""];
    remember(...[last, stuck].filter((id) => id !== "").map(Number));
    assert.equal(startedBy(home, "ended").split("\n").length, ends.split("|").length, "one ended in the middle of each of those looks");
    if (goesOn) assert.ok(isGoing(last));
    else await until("the other has stopped", () => !isGoing(last), 5);
    assert.equal(butTurns(said()), says.replace("STUCK", stuck));
  });
}

test("the worker's bash reads the script that a test gives it, also where SHLVL is 0, as where the tests run as hive-tests", async (t) => {
  setEnv(t, "SHLVL", "0");
  const home = ownHome(t, "echo ran");
  putInBash(t, home, 'kill() { : > "$HOME/called"; builtin kill "$@"; }\n'); // The worker calls it as each run ends, to stop its counter.
  await dispatcherIn(home);
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0, said());
  assert.ok(existsSync(path.join(home, "called")), "the worker's bash called the test's kill");
});
