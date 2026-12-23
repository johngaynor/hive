// Starts hive: none
// How worker.sh runs the tests on a rented machine whose image has a user for
// them, with stand-ins for sudo, id and pgrep. All is one user here, so what only a
// second one shows, such as that it can't read the workers' token, isn't tested.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { runScript } from "../../src/runner/worker.ts";
import { isGoing, ownHome, repoWithFile, test, until } from "../dispatching.ts";
import { commands } from "../fake-claude.ts";
import { clock } from "../fake-machines.ts";
import { remember } from "../leftovers.ts";

/** The processes in $BOX/started that still run are all that the tests' user has. No other is ever stopped. */
const RUNNING = 'for pid in $(cat "$BOX/started" 2> /dev/null); do ! kill -0 "$pid" 2> /dev/null || echo "$pid"; done';

/**
 * Notes each call, and does it as this user. pkill reaches only what is noted in
 * $BOX/started, where each shell that it starts as the tests' user is too. That
 * one has a home folder of its own, and no login shell, which could change the PATH.
 */
const SUDO = `echo "$*" | head -n 1 >> "$BOX/calls"
[ ! -e "$BOX/refuses" ] || { echo "sudo: a password is required" >&2; exit 1; }
[ "$1" = -n ] || exit 1
shift
case $1 in
  install) while [ "$1" != -m ]; do shift; done; exec mkdir -m "$2" "$3" ;;
  pkill) for pid in $(${RUNNING}); do kill "$2" "$pid"; done; exit ;;
  rm) exec "$@" ;;
esac
[ "$1" != -H ] || { export HOME="$BOX/tester"; shift; }
[ "$1 $2" = "-u tester" ] || exit 1
shift 2
export RUNS_AS=tester
[ "$1" != bash ] || echo $$ >> "$BOX/started"
[ "$1 $2" != "bash -lc" ] || exec sh -c "$3"
exec "$@"`;

interface Machine {
  at: (...parts: string[]) => string;
  home: string;
  /** Starts worker.sh with these arguments after the machine's name. */
  start: (...args: string[]) => Running;
  calls: () => string[];
}

interface Running {
  said: () => string;
  /** Closes stdin, with which the worker stops a run. */
  stop: () => void;
  ended: Promise<number | null>;
}

/** A rented machine whose tests do `just`, and whose mark says `mark`, or that has none when that is null. With a shard, such as 2/4, its runs are that one. */
function machine(t: TestContext, just: string, mark: string | null = "tester\n", shard = ""): Machine {
  const box = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-box-")));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const at = (...parts: string[]) => path.join(box, ...parts);
  for (const folder of ["runs", "tester"]) mkdirSync(at(folder));
  if (mark !== null) writeFileSync(at("mark"), mark);
  const home = ownHome(t, `BOX='${box}'\n${just}`);
  commands(t, { sudo: `BOX='${box}'\n${SUDO}`, id: '[ "$2" != tester ] || set -- "$1"; exec /usr/bin/id "$@"', pgrep: `BOX='${box}'\nleft=$(${RUNNING})\n[ -n "$left" ]` });
  let text = `shard=${shard}\n${runScript()}`; // As worker.ts gives it.
  for (const [real, own] of [["/usr/bin/sandbox-exec", "no-sandbox"], ["/etc/hive-tests-user", "mark"], ["/var/lib/hive-tests", "runs"]] as const) {
    assert.ok(text.includes(`=${real}\n`), `the script names ${real}`);
    text = text.replaceAll(`=${real}\n`, `=${at(own)}\n`);
  }
  const files = execFileSync("tar", ["-czf", "-", "-C", repoWithFile(t).checkout, "justfile"]);
  const start = (...args: string[]) => {
    const script = spawn("bash", ["-c", text, "hive", "mini", ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let said = "";
    for (const output of [script.stdout, script.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
    script.stdin.on("error", () => {}); // It may end without reading it all.
    script.stdin.write(`${files.length}\n`);
    script.stdin.write(files); // It stays open, since the script stops the tests when it ends.
    return { said: () => said, stop: () => script.stdin.end(), ended: once(script, "close").then(([code]) => code as number | null) };
  };
  return { at, home, start, calls: () => (existsSync(at("calls")) ? readFileSync(at("calls"), "utf8").trim().split("\n") : []) };
}

/** What the script said without what differs from run to run: the processor time, and the load. */
const steady = (said: string) => said.replace(/\x1e\d+m[^\x1e]*\x1e/g, "<time>").replace(/\x1eload\n[^\x1e]*\x1e/g, "<load>").replace(/\x1e0 0 0\x1e|\x1e1 1 2\x1e(?=.*\x1e1 1 2\x1e)/gs, "");

const REPORTS = `echo "$RUNS_AS" >> "$BOX/ran-as"
echo "given: $*, shard \${TEST_SHARD-none}, token \${GH_TOKEN-none}"
git log --format=%s; git status --porcelain; ls
printf 'total 2\\npassed one\\nfailed two\\n  a.test.ts:1\\n  no\\n' >> "$HIVE_TESTS_REPORT"
exit 3`;

test("the tests run as the user that the image made for them, with the output, count, areas, shard and result that they have without one", async (t) => {
  const results: string[] = [];
  const ranAs: string[] = [];
  for (const mark of ["tester\n", null, `${userInfo().username}\n`]) {
    const { at, start, calls } = machine(t, REPORTS, mark, "2/4");
    const run = start("run", "card", "watch");
    assert.equal(await run.ended, 3, run.said());
    results.push(steady(run.said()));
    ranAs.push(readFileSync(at("ran-as"), "utf8").trim());
    const asTester = calls().filter((call) => /^-n -H -u tester bash -lc .*just test card watch$/.test(call));
    assert.equal(asTester.length, mark === "tester\n" ? 1 : 0);
    if (mark !== "tester\n") assert.deepEqual(calls(), [], "sudo isn't called with no mark, or when the script runs as that user already");
  }
  assert.deepEqual(ranAs, ["tester", "", ""]);
  assert.match(results[0]!, /given: test card watch, shard 2\/4, token none\nThe checkout as it stood\njustfile\n/);
  assert.match(results[0]!, /\x1e1 1 2\x1e/);
  assert.match(results[0]!, /\x1efailed\nfailed two\n {2}a\.test\.ts:1\n {2}no\n\x1e/);
  assert.deepEqual(results.slice(1), [results[0], results[0]]);
});

/** Starts a process in a group of its own, whose parent has ended by the time that the tests go on. */
const LEAVES = `"${process.execPath}" -e 'const left = require("node:child_process").spawn("sleep", ["300"], { detached: true, stdio: "ignore" }); left.unref(); console.log(left.pid)' > "$BOX/left.new"
cat "$BOX/left.new" >> "$BOX/started"
mv "$BOX/left.new" "$BOX/left"`;

/** Each row is how a run ends, what its tests do for that once they have left a process, how it exits, and whether it is stopped from outside. */
const ENDS: [how: string, then: string, code: number, isStopped: boolean][] = [
  ["passes", "exit 0", 0, false],
  ["fails", "exit 1", 1, false],
  ["is stopped", "while :; do sleep 0.05; done", 143, true],
];

for (const [how, then, code, isStopped] of ENDS) {
  test(`when a run of the tests' user ${how}, all that the user still runs is stopped, and its folder goes`, async (t) => {
    const { at, home, start } = machine(t, `${LEAVES}\n${then}`);
    const run = start("run");
    await until("the tests have left a process", () => existsSync(at("left")));
    const left = readFileSync(at("left"), "utf8").trim();
    remember(Number(left));
    if (isStopped) run.stop();
    assert.equal(await run.ended, code, run.said());
    await until("it has stopped", () => !isGoing(left), 5);
    for (const folder of [at("runs"), path.join(home, ".hive/test-runs")]) assert.deepEqual(readdirSync(folder), []);
  });
}

test("a run that still goes on after its last test is ended through sudo, as the tests' user", async (t) => {
  const { start, calls } = machine(t, 'printf "total 1\\npassed one\\n" >> "$HIVE_TESTS_REPORT"; sleep 1001 & echo $! >> "$BOX/started"; wait');
  const setAhead = clock(t);
  const run = start("run");
  await until("its test has reported", () => run.said().includes("\x1e1 0 1\x1e"));
  await setTimeout(2500); // It has looked again, and so noted since when nothing has changed.
  setAhead(61);
  assert.equal(await run.ended, 254, run.said());
  assert.match(run.said(), /^ {2}\d+ sleep 1001$/m);
  assert.ok(calls().some((call) => call.startsWith("-n -u tester kill -TERM ")), calls().join("\n"));
});

test("what a run whose worker was killed has left is stopped, and its folder goes, before the next one starts", async (t) => {
  const { at, home, start } = machine(t, 'ls "$BOX/runs" > "$BOX/listed"; ! kill -0 "$(cat "$BOX/before")" 2> /dev/null');
  const before = spawn("sleep", ["300"], { stdio: "ignore" });
  for (const name of ["before", "started"]) writeFileSync(at(name), `${before.pid}\n`);
  const dead = "1000000000-1";
  for (const folder of [at("runs", dead), path.join(home, ".hive/test-runs", dead)]) mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(home, ".hive/test-runs", dead, "holder"), "1 long ago\n");
  const run = start("run");
  assert.equal(await run.ended, 0, run.said());
  assert.doesNotMatch(readFileSync(at("listed"), "utf8"), new RegExp(dead));
});

test("a run that waits for its turn and is stopped stops nothing of the run ahead of it", async (t) => {
  const { at, start } = machine(t, `echo $$ > "$BOX/ran"; until [ -e "$BOX/go" ]; do sleep 0.05; done`);
  const first = start("run");
  await until("the first runs", () => existsSync(at("ran")));
  const second = start("run");
  await until("the second waits", () => second.said().includes("waiting for the test runs ahead of this one: 1"));
  second.stop();
  assert.equal(await second.ended, 143);
  writeFileSync(at("go"), "");
  assert.equal(await first.ended, 0, first.said());
});

test("the tests can add to their report, but not put a link in its place, since they get only the folder of their checkout as their own", async (t) => {
  const { at, start, calls } = machine(t, 'cd "$(dirname "$HIVE_TESTS_REPORT")"; ls -ld "$BOX/runs" . report repo | cut -c 1-10 > "$BOX/modes"; pwd > "$BOX/folder"');
  const run = start("run");
  assert.equal(await run.ended, 0, run.said());
  assert.deepEqual(readFileSync(at("modes"), "utf8").trim().split("\n").sort(), ["-rw-rw-rw-", "drwx--x--x", "drwx--x--x", "drwx------"].sort());
  const own = readFileSync(at("folder"), "utf8").trim();
  assert.equal(path.dirname(own), at("runs"));
  assert.ok(calls().includes(`-n install -d -o tester -g tester -m 700 ${own}/repo`), calls().join("\n"));
});

const CANT = "mini: its tests can't run as the user that rent/image.sh made for them: ";
/** Each row is why the tests can't run as their user, what the mark says, what is done to the machine for that, and what the script says after CANT. */
const CANTS: [why: string, mark: string, spoil: (at: Machine["at"]) => void, says: (at: Machine["at"]) => string][] = [
  ["sudo refuses", "tester\n", (at) => writeFileSync(at("refuses"), ""), () => "sudo: a password is required"],
  ["the mark is empty", "", () => {}, (at) => `${at("mark")} doesn't have the name of a user`],
  ["the mark has no name in it", "-u root\n", () => {}, (at) => `${at("mark")} doesn't have the name of a user`],
  ["the folder of the runs is missing", "tester\n", (at) => rmSync(at("runs"), { recursive: true }), (at) => `there is no folder ${at("runs")} that this user can write`],
];

for (const [why, mark, spoil, says] of CANTS) {
  test(`a machine takes no runs, says why and never runs the tests as the worker's user when ${why}`, async (t) => {
    const { at, start } = machine(t, 'touch "$BOX/ran"', mark);
    spoil(at);
    for (const what of ["check", "run"]) {
      const run = start(what);
      assert.deepEqual([await run.ended, run.said()], [255, `${CANT}${says(at)}\n`]);
    }
    assert.equal(existsSync(at("ran")), false);
  });
}
