// Starts hive: dispatcher, worker, test
// The runs that the dispatcher's queues hand out: how a run goes and is kept, and
// in which order runs go. What a run leaves running is in the
// dispatcher-left*.test.ts files, and what the next run does about an earlier one
// in dispatcher-earlier-runs.test.ts.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { dispatch } from "../../src/runner/dispatcher.ts";
import { PACKAGES, asText } from "../../src/runner/reach.ts";
import { saveRun } from "../../src/card/run-file.ts";
import { git } from "../../src/git/git.ts";
import { CLI, HERE, LIMIT, NAMED, PINNED_AREA, WAITS, cardAt, countedBefore, didFor, didIn, dispatcherIn, finish, hasBegun, hiveTest, isGoing, keepBusy, letEnd, logOf, markedIn, otherComputer, ownHome, ownTokenOf, portOf, repoWithFile, rowsIn, runsOn, startDispatcher, startNamed, startTest, startWorker, startedBy, tokenOf, uses } from "../dispatching.ts";
import type { Named } from "../dispatching.ts";
import { KEY, clonedRepo, commands, commitAll, newRun, setEnv, until } from "../fake-claude.ts";
import { HEADING } from "../last-part.ts";
import { remember } from "../leftovers.ts";
import { butTurns, ofRoutine, standIn, startAll, test } from "./dispatcher-shared.ts";

test("with a dispatcher running, hive test has its worker run the tests in a fresh folder, on the checkout as it stands, and shows, counts and logs them as ever", async (t) => {
  setEnv(t, "LINEAR_API_KEY", KEY);
  const just = 'env > "$HOME/env"; git status --porcelain; git log --format=%s; ls; cat kept "a new file"; printf "\\377\\n"; echo "a warning" >&2; printf "passed\\nfailed a test\\n  test/a.test.ts:3\\n  it broke\\n" >> "$HIVE_TESTS_REPORT"; until [ -e "$HOME/go" ]; do sleep 0.05; done; exit 3';
  const { home, process: dispatcher, said } = await startDispatcher(t, just);
  const { repo, folder } = cardAt(t, "a");
  writeFileSync(path.join(folder, ".gitignore"), "ignored\n");
  for (const name of ["kept", "gone"]) writeFileSync(path.join(folder, name), "as committed\n");
  commitAll(folder);
  rmSync(path.join(folder, "gone"));
  for (const name of ["kept", "a new file", "ignored"]) writeFileSync(path.join(folder, name), `${name}, not committed\n`);

  const tests = spawn(process.execPath, [CLI, "test"], { cwd: folder, stdio: ["ignore", "pipe", "pipe"] });
  let [stdout, stderr] = ["", ""];
  tests.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("latin1")));
  tests.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
  const ended = once(tests, "close");
  await until("the output shows while the tests run", () => stdout.endsWith("\xff\n"));
  writeFileSync(path.join(home, "go"), "");
  assert.deepEqual(await ended, [3, null]);
  assert.equal(stdout, "The checkout as it stood\na new file\njustfile\nkept\nname\nkept, not committed\na new file, not committed\n\xff\n\nThe tests that failed:\n  a test\n    test/a.test.ts:3\n    it broke\n");
  assert.equal(stderr.replace(WAITS, ""), `${HERE}a warning\n`); // The worker may not have asked for a run yet.
  for (const folder of ["hive-tests", ".hive/test-runs"]) assert.deepEqual(readdirSync(path.join(home, folder)), [], `it leaves nothing in ${folder}`);
  assert.deepEqual(
    logOf(repo).map(({ step, event, on, tests: count, uncommitted, failedTests, waited, cpu }) => [step, event, on, count, uncommitted, failedTests, typeof waited, typeof cpu]),
    [
      ["plan/tests", "started", undefined, undefined, true, undefined, "undefined", "undefined"],
      ["plan/tests", "failed", undefined, 2, true, [{ name: "a test", file: "test/a.test.ts" }], "number", "number"],
    ],
  );
  const [use, ...more] = uses();
  assert.deepEqual([use!.on, use!.passed, use!.tests, use!.card, typeof use!.waited, typeof use!.cpu, more], [undefined, false, 2, { id: null, title: "A card" }, "number", "number", []]);

  for (const file of ["token", "own-token"]) assert.equal(statSync(path.join(home, ".hive/dispatcher", file)).mode & 0o777, 0o600, file);
  const environment = readFileSync(path.join(home, "env"), "utf8");
  for (const [what, text] of Object.entries({ "the dispatcher": said(), "hive test": stdout + stderr, "the tests' environment": environment })) {
    for (const token of [tokenOf(home), ownTokenOf(home)]) assert.ok(!text.includes(token), `${what} has no token`);
    assert.doesNotMatch(text, /Warning/);
  }
  // On a rented machine, sudo's SUDO_COMMAND has the name of the key, in the command that takes it out.
  assert.doesNotMatch(environment, /^LINEAR_API_KEY=/m, "nor a key that no agent is given");
  assert.ok(!environment.includes(KEY), "nor the key under another name");

  const second = spawnSync(process.execPath, [CLI, "dispatcher"], { cwd: home, encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  assert.equal(second.status, 1);
  assert.match(second.stderr, /^A dispatcher is running already on this computer/);
  assert.equal(dispatcher.exitCode, null);
});

/** Each row is what is so of the link d, where it leads from a folder outside the checkout, the .gitignore, if any, and what is packed for them besides the rest. */
const LINKED: [what: string, to: string, ignore: string | null, packed: string][] = [
  ["git lists the link", "open", null, "d"],
  ["git ignores the link", "open", "/d\n", ".gitignore"],
  ["the link leads to a folder that can't be entered", "shut", null, "d"],
  ["the link leads to itself", "loop", null, "d"],
  ["the link leads nowhere", "gone", null, "d"],
];
for (const [what, to, ignore, packed] of LINKED) {
  test(`a file whose folder was replaced by a link isn't packed for the dispatcher when ${what}, and links and all other files are`, async (t) => {
    await startDispatcher(t, "readlink to-kept; cat sub/deep/file"); // First, so that its worker has the real tar.
    const { checkout } = repoWithFile(t);
    const elsewhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    for (const name of ["open", "shut"]) {
      mkdirSync(path.join(elsewhere, name, "sub"), { recursive: true });
      for (const key of ["key", "sub/key"]) writeFileSync(path.join(elsewhere, name, key), "a key outside the checkout\n");
    }
    symlinkSync("loop", path.join(elsewhere, "loop"));
    chmodSync(path.join(elsewhere, "shut"), 0o000);
    t.after(() => {
      chmodSync(path.join(elsewhere, "shut"), 0o700);
      rmSync(elsewhere, { recursive: true });
    });
    const behind = ["d/key", "d/sub/key", "in/file", "sub/in/file"]; // The link is the file's own folder, one further up, or one below a real folder.
    for (const file of ["kept", "sub/deep/file", ...behind]) {
      mkdirSync(path.dirname(path.join(checkout, file)), { recursive: true });
      writeFileSync(path.join(checkout, file), `${file} of the checkout\n`);
    }
    symlinkSync("kept", path.join(checkout, "to-kept"));
    if (ignore !== null) writeFileSync(path.join(checkout, ".gitignore"), ignore);
    git(checkout, "add", "-f", ...behind);
    for (const [link, target] of [["d", path.join(elsewhere, to)], ["in", "sub/deep"], ["sub/in", "deep"]] as const) {
      rmSync(path.join(checkout, link), { recursive: true });
      symlinkSync(target, path.join(checkout, link));
    }
    symlinkSync(checkout, path.join(elsewhere, "checkout"));

    // By the list that tar gets, since a worker on this computer could follow a packed link itself.
    const folder = commands(t, { tar: `tee "$(dirname "$0")/list" | PATH="${process.env.PATH}" tar "$@"` });
    const { status, stdout, stderr } = hiveTest(path.join(elsewhere, "checkout"));
    assert.doesNotMatch(stderr, /couldn't be packed/);
    assert.deepEqual(readFileSync(path.join(folder, "list"), "utf8").split("\0").sort(), [packed, "in", "justfile", "kept", "sub/deep/file", "sub/in", "to-kept"]);
    assert.deepEqual([status, stdout], [0, "kept\nsub/deep/file of the checkout\n"]);
  });
}

test("each card has a queue, and each checkout where the human runs the tests", async (t) => {
  const { home } = await startDispatcher(t, "exit 0");
  const { repo, folder } = cardAt(t, "a");
  assert.equal(hiveTest(folder).status, 0);
  rmSync(path.join(repo, ".git/worktrees/a-card/hive-run.lock")); // No step runs there any more.
  assert.equal(hiveTest(folder).status, 0);
  assert.equal(hiveTest(repo).status, 0);
  const rows = rowsIn(home);
  assert.equal(new Set(rows.map(([queue]) => queue)).size, 3);
  assert.deepEqual(rows.map(([, status]) => status), ["passed", "passed", "passed"]);
});

test("what the dispatcher did is kept for the panel, when it has started again too, but only the newest 300 lines, each with the name of its card, checkout or machine", async (t) => {
  const home = ownHome(t, 'exit "$(cat name)"');
  const before = Array.from({ length: 300 }, (_, i) => ({ time: new Date(i).toISOString(), name: "mini", text: `${i}` }));
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  writeFileSync(path.join(home, ".hive/dispatcher/did.jsonl"), before.map((line) => `${JSON.stringify(line)}\n`).join(""));
  const { process: dispatcher, said } = await dispatcherIn(home);
  await until("its worker has looked", () => said().includes("this Mac: takes runs.\n"));
  const { folder } = cardAt(t, "0");
  saveRun(newRun("LAB-7 Export the orders\n\nLink: https://linear.app/acme/issue/LAB-7/export-the-orders", folder));
  assert.equal(hiveTest(folder).status, 0);
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), "3");
  assert.equal(hiveTest(checkout).status, 3);
  remember();
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  assert.equal((await ended)[0], 130);
  const did = ["this Mac: The dispatcher started", "this Mac: Takes runs", "LAB-7: Queued as one run", "LAB-7: Started on this Mac", "LAB-7: Passed on this Mac", "repo: Queued as one run", "repo: Started on this Mac", "repo: Failed on this Mac", "this Mac: The dispatcher stopped"];
  const kept = [...before.map(({ name, text }) => `${name}: ${text}`), ...did];
  assert.deepEqual(didIn(home), kept.slice(-300));
  assert.deepEqual(markedIn(home), did.slice(2, -1), "only those on a run have the mark of one");

  await dispatcherIn(home);
  await until("its worker has looked, as the file says", () => didIn(home).at(-1) === "this Mac: Takes runs"); // It says so before it writes it.
  assert.deepEqual(didIn(home), [...kept, ...did.slice(0, 2)].slice(-300));
});

test("a dispatcher that can't note what it did, as on a full disk, goes on with its runs all the same", async (t) => {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive/dispatcher/did.jsonl.new"), { recursive: true });
  const { process: dispatcher } = await dispatcherIn(home);
  assert.equal(hiveTest(repoWithFile(t).checkout).status, 0);
  remember();
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  assert.equal((await ended)[0], 130);
  assert.deepEqual([didIn(home), rowsIn(home).map(([, status]) => status)], [[], ["passed"]]);
});

test("runs that a routine starts at once from its one checkout go side by side on the free workers, and a card's run that comes meanwhile goes before those that still wait", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes("mini: takes runs.\n"));
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), "r");
  ofRoutine(home, checkout);
  const runs = [1, 2, 3].map(() => startTest(t, checkout));
  await until("both workers have a run, and the third is handed in too", () => hasBegun(home, "r") && hasBegun(mini.home, "r") && rowsIn(home).length === 3);
  const own = "routine flaky-tests";
  assert.deepEqual(rowsIn(home), [[own, "running"], [own, "running"], [own, "waiting"]]);

  const card = startNamed(t, "c");
  await until("the card's run waits", () => card.said() === WAITS);
  letEnd(mini.home, "r"); // Which frees the worker on mini, and the card's run is next.
  await until("the card's run is on mini, before the third of the routine's", () => hasBegun(mini.home, "c"));
  const [one, two, ...later] = rowsIn(home).map(([, status]) => status);
  assert.deepEqual([[one, two].sort(), later], [["passed", "running"], ["waiting", "running"]]); // Either of the first two can be the one on mini.
  assert.deepEqual(logOf(card.repo).map(({ event, on }) => [event, on]), [["started", undefined]]);
  letEnd(mini.home, "c");
  letEnd(home, "r");
  assert.equal(await card.ended, 0, card.said());
  assert.deepEqual(logOf(card.repo).map(({ event, on }) => [event, on]), [["started", undefined], ["passed", "mini"]]);
  await until("the third has its turn", () => rowsIn(home).every(([, status]) => status !== "waiting"));
  letEnd(mini.home, "r");
  for (const { ended, said } of runs) assert.equal(await ended, 0, said());
  for (const { said } of runs) assert.match(said(), /^Run [123] passed, in \d+ seconds?, on (mini|this Mac)\. All that it printed is in \.hive-runs\/run-[123]\.txt\.\n$/);
});

test("a run of the fast step stops none that is running, and goes out next, before one that waited already", async (t) => {
  const { home } = await startDispatcher(t, NAMED);
  const [a, b] = (await startAll(t, home, ["a", "b"])) as [Named, Named];
  const began = startedBy(home, "a");
  const urgent = startTest(t, cardAt(t, "urgent", undefined, undefined, "fast").folder);
  await until("the fast step's run is handed in", () => urgent.said() === WAITS);
  const statuses = () => rowsIn(home).map(([, status]) => status);
  assert.deepEqual(statuses(), ["running", "waiting", "waiting"]);
  assert.equal(startedBy(home, "a"), began);
  assert.ok(isGoing(began), "the tests that were running go on");

  letEnd(home, "a");
  assert.equal(await a.ended, 0, a.said());
  assert.equal(butTurns(a.said()), "a is done\n");
  assert.equal(startedBy(home, "a"), began, "its tests began only once");
  await until("the fast step's run has its turn", () => hasBegun(home, "urgent"));
  assert.ok(!hasBegun(home, "b"), "the one that waited already still waits");
  assert.deepEqual(statuses(), ["passed", "waiting", "running"]);
  letEnd(home, "urgent");
  assert.equal(await urgent.ended, 0, urgent.said());
  await until("the one that waited has its turn", () => hasBegun(home, "b"));
  letEnd(home, "b");
  assert.equal(await b.ended, 0, b.said());
});

test("while every machine is busy and a run waits, a long run still goes as shards, and another card's run that comes after it goes out before its second shard", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("both take runs", () => ["mini", "this Mac"].every((name) => said().includes(`${name}: takes runs.\n`)));
  const homes = [home, mini.home];
  const a = await keepBusy(t, ...homes);
  const b = startNamed(t, "b");
  await until("b runs on the other machine", () => homes.some((one) => hasBegun(one, "b")));
  const [ofA, ofB] = (hasBegun(home, "a") ? homes : homes.toReversed()) as [string, string]; // Each run from here on goes to the one that has a, since b goes on to the end.
  const handedIn = (count: number) => until(`${count} runs are handed in`, () => rowsIn(home).length === count);
  const w = startNamed(t, "w");
  await handedIn(3);
  countedBefore(600);
  const s = startTest(t, cardAt(t, "s", 32, "S card").folder);
  await handedIn(5);
  const d = startNamed(t, "d");
  await handedIn(6);
  const [first, second, third, ...shards] = rowsIn(home).slice(0, 5).map(([, status]) => status);
  assert.deepEqual([first, second, third, shards], ["running", "running", "waiting", ["waiting", "waiting"]]);
  assert.match(s.said(), /^The tests run as 2 shards, one for each machine that could take them, /);

  /** How the shards of s and the run of d stand. */
  const stand = () => {
    const [one, two, other] = rowsIn(home).slice(3).map(([, status]) => status);
    return [[one, two].sort(), other];
  };
  letEnd(ofA, "a");
  await until("w has its turn", () => hasBegun(ofA, "w"));
  assert.deepEqual(stand(), [["waiting", "waiting"], "waiting"]);
  letEnd(ofA, "w");
  await until("a shard has its turn", () => hasBegun(ofA, "s"));
  assert.deepEqual(stand(), [["running", "waiting"], "waiting"]);
  letEnd(ofA, "s");
  await until("d has its turn", () => hasBegun(ofA, "d"));
  assert.deepEqual(stand(), [["passed", "waiting"], "running"], "the second shard still waits");
  letEnd(ofA, "d");
  for (const { ended, said } of [a, w, d, s]) assert.equal(await ended, 0, said());
  assert.deepEqual(stand(), [["passed", "passed"], "passed"]);
  assert.equal(didFor(home, "s-card")[0], "s-card: Queued as 2 shards of 6 wanted: only 2 machines could take them");
  await finish(b, ofB);
});

test("a worker that was told that nothing waits yet asks again, and gets a run at once", async (t) => {
  const home = ownHome(t, "exit 0");
  const stop = new AbortController();
  let port = 0;
  t.after(() => stop.abort()); // Or it would keep this file's process going when the test fails.
  const running = dispatch(0, { listening: (own) => (port = own) }, stop.signal, { hold: 50 });
  await until("it can take runs", () => port > 0);
  await setTimeout(1500); // It has asked many times.
  const { said, ended } = startTest(t);
  assert.equal(await ended, 0, said());
  const [rows, { waited }] = [rowsIn(home), uses().at(-1)!];
  stop.abort();
  await running;
  assert.deepEqual([rows.map(([, status]) => status), waited], [["passed"], 0]);
});

test("two failed runs that a routine has at once from its one checkout each end with their own failed test", async (t) => {
  const { home, said } = await startDispatcher(t, `${NAMED}; printf "failed on %s\\n  a.test.ts:1\\n" "$(basename "$HOME")" >> "$HIVE_TESTS_REPORT"; exit 1`);
  const mini = otherComputer(t, tokenOf(home));
  startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes("mini: takes runs.\n"));
  const { checkout } = repoWithFile(t);
  writeFileSync(path.join(checkout, "name"), "r");
  ofRoutine(home, checkout);
  setEnv(t, "HIVE_FOR_AGENT", "yes"); // As a routine's agent has it.
  const runs = [1, 2].map(() => startTest(t, checkout));
  const homes = [home, mini.home];
  await until("both workers have a run", () => homes.every((one) => hasBegun(one, "r")));
  for (const one of homes) letEnd(one, "r");
  for (const { ended, said } of runs) assert.equal(await ended, 1, said());
  const printed = [1, 2].map((n) => readFileSync(path.join(home, `kept/run-${n}.txt`), "utf8").replace(WAITS, ""));
  const expected = [HERE, runsOn("mini")].map((on, i) => `${on}r is done\n${HEADING}  on ${path.basename(homes[i]!)}\n    a.test.ts:1\n`);
  assert.deepEqual(printed.sort(), expected.sort());
});

test("a routine's run goes as one with the repo's packages, with no shard and no area pinned, where a card's would be split and pinned", async (t) => {
  setEnv(t, "GIT_CONFIG_GLOBAL", "/dev/null"); // As in dispatcher-packages.test.ts.
  const handedIn: unknown[] = [];
  const answers = (answer: ServerResponse, { method, url, headers }: IncomingMessage) => {
    if (method === "POST") {
      const query = new URL(url!, "http://dispatcher").searchParams;
      handedIn.push([headers[PACKAGES], ["areas", "shard", "pinned", "without"].filter((name) => query.has(name))]);
    }
    answer.end();
  };
  await standIn(t, `${asText({ running: true })}${asText({ code: 0 })}`, answers, () => ({ "x-run": "7", "x-areas": "yes", "x-shards": "yes", "x-pinned": "yes", "x-without": "yes", [PACKAGES]: "yes" }));
  countedBefore(600); // Which would have the tests split when only the pins are passed over.
  countedBefore(600, [], [PINNED_AREA], 500, { adds: true }); // And this when they aren't.
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("justfile");
  commitToOrigin("hive.yaml", `test-shards: 2\ntest-packages: [zip, g++]\ntest-on:\n  ${PINNED_AREA}: mini\n`);
  git(checkout, "pull", "--quiet");
  ofRoutine(process.env.HOME!, checkout);
  const { said, ended } = startTest(t, checkout);
  assert.equal(await ended, 0, said());
  assert.deepEqual(handedIn, [["zip g++", []]]);
});

test("tests that exit with 255, with which the worker's script says that it couldn't run them, have failed, and run only once", async (t) => {
  const { home } = await startDispatcher(t, 'echo run >> "$HOME/runs"; exit 255');
  const { status, stdout, stderr } = hiveTest(repoWithFile(t).checkout);
  assert.deepEqual([status, stdout, butTurns(stderr)], [1, "", ""]);
  assert.equal(readFileSync(path.join(home, "runs"), "utf8"), "run\n");
  assert.deepEqual(rowsIn(home).map(([, how]) => how), ["failed"]);
});

test("a run whose checkout can't be kept, as on a full disk, fails with why, which the dispatcher notes as on a test run", async (t) => {
  const { home } = await startDispatcher(t, "exit 0");
  const runs = path.join(home, ".hive/dispatcher/runs");
  mkdirSync(runs, { recursive: true });
  chmodSync(runs, 0o500);
  const { status, stderr } = hiveTest(repoWithFile(t).checkout);
  assert.equal(status, 1);
  assert.match(stderr, /The checkout couldn't be kept: EACCES/);
  const marked = markedIn(home);
  assert.equal(marked.length, 1, marked.join("\n"));
  assert.match(marked[0]!, /^repo: Failed: The checkout couldn't be kept: EACCES/);
});

test("a run whose output can't be kept, as on a full disk, fails with why, and the dispatcher goes on", async (t) => {
  const { home } = await startDispatcher(t, `${NAMED}; echo more`);
  const [a, b] = (await startAll(t, home, ["a", "b"])) as [Named, Named];
  chmodSync(path.join(home, ".hive/dispatcher/runs/1/log"), 0o400);
  letEnd(home, "a");
  assert.equal(await a.ended, 1);
  assert.match(butTurns(a.said()), /^What the tests print couldn't be kept: EACCES.*\n$/);
  await until("the next one runs", () => existsSync(path.join(home, "b")));
  letEnd(home, "b");
  assert.equal(await b.ended, 0, b.said());
  assert.deepEqual(rowsIn(home).map(([, status]) => status), ["failed", "passed"]);
});
