import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders, RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { levelOf, memoryLevel } from "../herdr/mods/hive/cells.js";
import type { Reading as Load } from "../herdr/mods/hive/reading.ts";
import { webNow } from "../herdr/mods/hive/web.ts";
import type { Web } from "../herdr/mods/hive/web.ts";
import { EVERY, GIVE_UP, shown, start } from "../src/page.js";
import { DISPATCHING, HOST, OWN, dispatcherFile } from "../src/reach.ts";
import { showsOf } from "../src/shows.ts";
import type { Row, Section, Shows, Stands } from "../src/shows.ts";
import { fileOf, git, lock, lockRun, lockWatch, saveRun } from "../src/store.ts";
import { KEPT, WEB_PORT, keeping, keptReadings, latest, runningWeb } from "../src/web.ts";
import type { Reading, Workers } from "../src/web.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CLI, LIMIT, answerAt, otherComputer, ownAddresses, portOf, startDispatcher, startTest, startWorker, tokenOf } from "./dispatching.ts";
import { clonedHive, clonedRepo, commands, newRun, setEnv, until as untilIn } from "./fake-claude.ts";
import { fakeDispatcher } from "./fake-dispatcher.ts";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";
import { remember } from "./leftovers.ts";

process.env.HIVE_WEB_PORT = "0"; // Any that is free, since whoever runs the tests may have a hive web on the usual one.

/** A test that fails when it isn't done in time, as in dispatcher.test.ts. */
const test = (name: string, work: (t: TestContext) => void | Promise<void>, skip: string | false = false) => anyTest(name, { timeout: LIMIT, skip }, work);
const until = (what: string, isSo: () => boolean | Promise<boolean>) => untilIn(what, isSo, 30);

/** Each address that hive web has said its page is at. */
const addressesIn = (said: string) => [...said.matchAll(/^The page is at http:\/\/127\.0\.0\.1:(\d+)\b/gm)].map(([, port]) => Number(port));

/** Starts hive web in `cwd` with these folders, and waits until it says where its page is. */
async function startWeb(cwd: string, folders: string[] = [], cli = CLI) {
  const running = spawn(process.execPath, [cli, "web", ...folders], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const output of [running.stdout, running.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
  await until("hive web says where its page is", () => addressesIn(said).length > 0 || running.exitCode !== null);
  assert.equal(running.exitCode, null, said);
  return { process: running, port: addressesIn(said)[0]!, said: () => said };
}

/** What hive web answers to a request with that method and Host. */
async function asked(port: number, route: string, { method = "GET", host = `${HOST}:${port}` } = {}): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  const [answer] = await once(request({ host: HOST, port, path: route, method, headers: { host }, setHost: false, agent: false }).end(), "response");
  return { status: answer.statusCode, headers: answer.headers, body: await text(answer) };
}

const allOf = async (port: number) => (JSON.parse((await asked(port, "/page.json")).body) as Shows).sections;
/** All but the machines, which machinesOf gives. */
const sectionsOf = async (port: number) => (await allOf(port)).filter(({ heading }) => heading !== "Machines");
const machinesOf = async (port: number) => (await allOf(port)).filter(({ heading }) => heading === "Machines");

interface Piece {
  tag: string;
  className: string;
  children: (Piece | string)[];
  attributes?: Record<string, string>;
}
/** This piece and all that are in it. */
const piecesOf = (one: Piece | string): Piece[] => (typeof one === "string" ? [] : [one, ...one.children.flatMap(piecesOf)]);
const PAGE = readFileSync(path.join(import.meta.dirname, "../src/page.html"), "utf8");

/** The words of the page, with a line for each piece that has some. */
const wordsOf = (piece: Piece | string): string => (typeof piece === "string" ? piece : piece.children.map(wordsOf).filter((words) => words !== "").join("\n"));
/** The words of the page when it has these sections. */
const pageOf = (sections: Section[], now = Date.now()) => wordsOf(shown({ page: { note: "Last read just now", sections }, at: now }, false, now) as Piece);
/** The sections that hive web gives for these machines at `now`. A machine with no `history` has none kept. */
const ofMachines = (here: object, workers: unknown, now: number) => {
  const kept = (machines: object[]) => machines.map((machine) => ({ history: [], ...machine }));
  const others = workers !== null && typeof workers === "object" && "machines" in workers ? { ...workers, machines: kept(workers.machines as object[]) } : workers;
  return showsOf([{ kind: "machines", here: { name: OWN, history: [], ...here }, workers: others } as unknown as Reading], now).sections;
};

/** A row of one line, in no box. */
const line = (text: string, stands?: Stands): Row => ({ box: false, lines: [[{ text, ...(stands && { stands }) }]] });

/** What hive web has of the tests with no dispatcher, while none run here, and how the page says it. */
const NO_TESTS: Section = { heading: "Tests", rows: [line("No run waits"), { box: true, lines: [[{ text: "Idle", stands: "quiet", title: true }], [{ text: OWN, title: true }]] }] };
const SAYS_NO_TESTS = `Tests\nNo run waits\nIdle\n${OWN}\n`;

/** Where the lock of this computer's dispatcher goes, in a folder that goes after the test. */
function dispatcherLock(t: TestContext): string {
  const file = dispatcherFile("lock");
  mkdirSync(path.dirname(file), { recursive: true });
  t.after(() => rmSync(path.dirname(file), { recursive: true }));
  return file;
}

/** A card in a worktree of its own, at its first step, or waiting for an answer to what it `asks`. */
function cardAt(checkout: string, card: string, asks?: string): string {
  const { folder } = makeWorktree(checkout, card.split("\n")[0]!);
  saveRun({ ...newRun(card, folder), handoffs: asks === undefined ? [] : [{ step: "plan", text: asks, next: null, needsHuman: true, session: "main", answers: [] }] });
  return folder;
}

test("hive web answers on 127.0.0.1 alone", async (t) => {
  const { checkout } = clonedRepo(t);
  const all = await ownAddresses();
  for (const host of [HOST, "::1"]) assert.ok(all.includes(host), host);
  const { port } = await startWeb(checkout);
  const answers = await Promise.all(all.map(async (host) => [host, await answerAt(host, port, "/page.json")]));
  assert.deepEqual(answers, all.map((host) => [host, host === HOST ? 200 : "ECONNREFUSED"]));
});

/** Each row is the folders that it is given, where it runs, and the repos whose readings it has then. */
const FOLDERS: [what: string, given: (a: string, card: string, b: string) => string[], cwd: (a: string, card: string) => string, repos: (a: string, b: string) => string[]][] = [
  ["no folder", () => [], (a) => a, (a) => [a]],
  ["no folder, in a card's worktree", () => [], (_, card) => card, (a) => [a]],
  ["two folders of one repo", (a, card) => [card, path.join(a, ".")], () => tmpdir(), (a) => [a]],
  ["folders of two repos", (a, _, b) => [b, a], () => tmpdir(), (a, b) => [b, a]],
];
for (const [what, given, cwd, repos] of FOLDERS) {
  test(`given ${what}, hive web reads the dispatcher and each repo once, and says which`, async (t) => {
    const [a, b] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
    const card = cardAt(a, "A card");
    const { port, said } = await startWeb(cwd(a, card), given(a, card, b));
    assert.deepEqual((await allOf(port)).map(({ heading, folder }) => folder ?? heading), ["Dispatcher", "Machines", "Tests", ...repos(a, b)]);
    for (const repo of repos(a, b)) assert.ok(said().includes(`\n  ${repo}\n`), said());
  });
}

/** Each row is why hive web can't start, the folders it is given, what makes it so, where `nowhere` is in no checkout and is where it runs, and what it says. */
const NO_START: [why: string, folders: string[], set: (t: TestContext, taken: number) => void, says: (nowhere: string, taken: number) => string][] = [
  ["a folder is in no checkout", ["repo", "none"], () => {}, (nowhere) => `hive web can't start, since ${nowhere}/none is in no git checkout.\n`],
  ["it is given no folder and runs in no checkout", [], () => {}, (nowhere) => `hive web can't start, since ${nowhere} is in no git checkout.\n`],
  ["its port is no port", ["repo"], (t) => setEnv(t, "HIVE_WEB_PORT", "70000"), () => "HIVE_WEB_PORT is to be a port, from 0 to 65535, and not 70000.\n"],
  ["something else listens on its port", ["repo"], (t, taken) => setEnv(t, "HIVE_WEB_PORT", String(taken)), (_, taken) => `hive web can't listen on port ${taken}, since something else does. Set HIVE_WEB_PORT to another port.\n`],
];
for (const [why, folders, set, says] of NO_START) {
  test(`hive web says so and ends when ${why}`, async (t) => {
    const nowhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(nowhere, { recursive: true }));
    mkdirSync(path.join(nowhere, "none"));
    git(nowhere, "init", "--quiet", "repo");
    const other = createServer();
    await once(other.listen(0, HOST), "listening");
    t.after(() => void other.close());
    const { port: taken } = other.address() as AddressInfo;
    set(t, taken);
    const { status, stderr } = spawnSync(process.execPath, [CLI, "web", ...folders], { cwd: nowhere, encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
    assert.deepEqual([status, stderr], [1, says(nowhere, taken)]);
  });
}

test("hive web starts itself again with new code, on the same port and with the repo of a folder given from where it was started", async (t) => {
  const { checkout, commitToOrigin } = clonedHive(t);
  const { process: web, port, said } = await startWeb(checkout, ["."], "src/cli.ts");
  commitToOrigin("src/new.ts", "");
  git(checkout, "pull", "--quiet", "--ff-only");
  await until("it has started again", () => addressesIn(said()).length === 2 || web.exitCode !== null);
  assert.ok(said().includes("\nhive itself has changed, so hive web starts again.\n"), said());
  assert.deepEqual(addressesIn(said()), [port, port]);
  assert.deepEqual((await sectionsOf(port)).map(({ folder }) => folder), [undefined, undefined, checkout]);
  remember();
  const ended = once(web, "close");
  web.kill("SIGINT");
  assert.equal((await ended)[0], 130, said());
});

test("hive web gives how the watch, the dispatcher and each card stand, and nothing else of them, as they start and stop", async (t) => {
  const { checkout } = clonedRepo(t);
  const runs = cardAt(checkout, "LAB-12 Runs\n\nLink: https://linear.app/acme/issue/LAB-12");
  const asks = cardAt(checkout, "Asks", "Which one?\nMore that isn't for the page.");
  t.after(lockRun(runs)!);
  const since = Date.now() / 1000 - 240;
  for (const card of [runs, asks]) utimesSync(fileOf(card), since, since);
  const free = [lockWatch(checkout)!, lock(dispatcherLock(t), DISPATCHING)!];
  const { port } = await startWeb(checkout);

  const cards: Row[] = [
    { box: true, lines: [[{ text: "Asking", stands: "needs", title: true }, { text: "4m", stands: "quiet" }], [{ text: "Asks", title: true }], [{ text: "plan asks: Which one?", stands: "quiet" }]] },
    { box: true, lines: [[{ text: "Working", stands: "on", title: true }, { text: "LAB-12 · 4m", stands: "quiet" }], [{ text: "Runs", title: true }], [{ text: "plan", stands: "quiet" }]], link: "https://linear.app/acme/issue/LAB-12" },
  ];
  const sectionsWhen = (dispatcher: Row, watch: Row): Section[] => [{ heading: "Dispatcher", rows: [dispatcher] }, NO_TESTS, { heading: "repo", folder: checkout, rows: [watch, line("1 card runs"), ...cards] }];
  const up = await sectionsOf(port);
  const [on, watchOn] = [up[0]!.rows[0]!, up[2]!.rows[0]!].map((row) => row.lines[0]![0].text) as [string, string];
  assert.match(on, /^On for \d+s$/);
  assert.match(watchOn, /^Watch on for \d+s$/);
  assert.deepEqual(up, sectionsWhen(line(on, "on"), line(watchOn, "on"))); // It can't take a run yet, so there is only this computer.
  const page = pageOf(up);
  for (const words of ["Dispatcher\nOn for ", "repo\n", "Watch on for ", "1 card runs", "Asking\n4m\nAsks\nplan asks: Which one?", "Working\nLAB-12 · 4m\nRuns\nplan"]) assert.ok(page.includes(words), `${words} in ${page}`);

  for (const stop of free) stop();
  await until("both are off", async () => !/on for /i.test(pageOf(await sectionsOf(port))));
  const down = await sectionsOf(port);
  assert.deepEqual(down, sectionsWhen(line("Off", "stuck"), line("Watch off", "stuck")));
  for (const words of ["Dispatcher\nOff", SAYS_NO_TESTS, "Watch off", "1 card runs", "Asking"]) assert.ok(pageOf(down).includes(words), pageOf(down));
});

/** Each row is a reading that can't be taken, what makes it so once hive web runs, which of the dispatcher, the tests, the repo `bad` and the repo `good` it is, and why. */
const FAILS: [what: string, spoil: (t: TestContext, bad: string) => void, which: number, why: RegExp][] = [
  ["a repo whose folder has gone", (_, bad) => rmSync(bad, { recursive: true }), 2, /^it is no git checkout any more$/],
  ["a repo whose watch can't be told of", (_, bad) => mkdirSync(path.join(bad, ".git/hive-watch.lock")), 2, /^EISDIR: /],
  ["the dispatcher", (t) => mkdirSync(dispatcherLock(t)), 0, /^EISDIR: /],
];
for (const [what, spoil, which, why] of FAILS) {
  test(`${what}, when it can't be read, says why in its place and leaves the others`, async (t) => {
    const [bad, good] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
    const { port } = await startWeb(tmpdir(), [bad, good]);
    spoil(t, bad);
    const sections = await sectionsOf(port);
    const { text: says } = sections[which]!.rows[0]!.lines[0]![0];
    assert.ok(says.startsWith("Can't be read: "), says);
    const problem = says.slice("Can't be read: ".length);
    assert.match(problem, why);
    const none = [line("Watch off", "stuck"), line("No card runs"), line("There are no cards.", "quiet")];
    const fine = [{ heading: "Dispatcher", rows: [line("Off", "stuck")] }, NO_TESTS, { heading: "repo", folder: bad, rows: none }, { heading: "repo", folder: good, rows: none }];
    assert.deepEqual(sections, fine.map((one, i) => (i === which ? { ...one, rows: [line(says, "stuck")] } : one)));

    const page = pageOf(sections);
    assert.equal(page.split(`Can't be read: ${problem}`).length, 2, page);
    const repos = which === 0 ? 2 : 1;
    assert.equal(page.split("Watch off\nNo card runs\nThere are no cards.").length, repos + 1, page);
    assert.equal(page.includes("Dispatcher\nOff"), which !== 0, page);
    assert.ok(page.includes(SAYS_NO_TESTS), page);
  });
}

test("hive web gives what a machine runs, how far that is and how many runs wait, as they change", async (t) => {
  const { home } = await startDispatcher(t, `printf 'total 3\\npassed one\\nfailed two\\n' >> "$HIVE_TESTS_REPORT"
until [ -e "$HOME/more" ]; do sleep 0.05; done
echo passed three >> "$HIVE_TESTS_REPORT"
until [ -e "$HOME/go" ]; do sleep 0.05; done`);
  const { port } = await startWeb(clonedRepo(t).checkout);
  /** What the page says of the tests, once that has `words`. An age is of some seconds, and reads as `now`. */
  const testsOnce = async (what: string, words: string) => {
    let says = "";
    await until(what, async () => {
      says = pageOf((await sectionsOf(port)).filter(({ heading }) => heading === "Tests")).replace(/^\d+s$/gm, "now");
      return says.includes(words);
    });
    return says.slice(says.indexOf("\n") + 1);
  };
  const first = startTest(t);
  await testsOnce("two tests of the first run have ended", "\n2 of 3 ");
  const second = startTest(t);
  assert.equal(await testsOnce("the second run waits", "\n1 run waits"), `Tests\n1 run waits\nBusy\nnow\n${OWN}\nrepo\n2 of 3 tests ended, 1 failed`);

  writeFileSync(path.join(home, "more"), "");
  const later = await testsOnce("the third test has ended", "\n3 of 3 ");
  assert.ok(later.endsWith("\n3 of 3 tests ended, 1 failed"), later);
  writeFileSync(path.join(home, "go"), "");
  for (const { ended, said } of [first, second]) assert.equal(await ended, 0, said());
  assert.equal(await testsOnce("the machine is idle", "\nIdle\n"), `Tests\nNo run waits\nIdle\nnow\n${OWN}`);
});

/** Each row is how the dispatcher answers, given a checkout whose tests run and since when each machine stands so, 4 minutes ago, how the first words of each row of the tests then stand, and what the page says of them. */
const DISPATCHERS: [what: string, answer: (checkout: string, since: number) => { status: number; state?: unknown }, stands: (Stands | undefined)[], says: string][] = [
  [
    "can't say how its machines stand",
    () => ({ status: 401 }),
    ["stuck"],
    "Can't be read: The dispatcher didn't say how its machines stand. It answered with 401.",
  ],
  [
    "has machines in every state",
    (checkout, since) => ({
      status: 200,
      state: {
        workers: [
          { name: OWN, state: "idle", why: null, since, checkout: null },
          { name: "mini-1", state: "unreachable", why: "it has gone", since, checkout: null },
          { name: "mini-2", state: "busy", why: null, since, checkout, tests: { ended: 5, failed: 0, total: null } },
          { name: "mini-3", state: "busy", why: null, since, checkout: "/none/api" },
        ],
        waiting: ["/none/a", "/none/b"],
      },
    }),
    [undefined, "quiet", "stuck", "on", "on"],
    `2 runs wait\nIdle\n4m\n${OWN}\nUnreachable\n4m\nmini-1\ncan't run the tests: it has gone\nBusy\n4m\nmini-2\nrepo\n5 tests ended so far, none failed\nBusy\n4m\nmini-3\napi`,
  ],
];
for (const [what, answer, stands, says] of DISPATCHERS) {
  test(`hive web has the tests in their place, and still the rest, when the dispatcher ${what}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const { status, state } = answer(checkout, Date.now() - 240_000);
    await fakeDispatcher(t, (to) => to.writeHead(status).end(JSON.stringify(state)));
    const { port } = await startWeb(checkout);
    const sections = await sectionsOf(port);
    assert.deepEqual(sections[1]!.rows.map(({ lines }) => lines[0]![0].stands), stands);
    const page = pageOf(sections);
    assert.match(page, /\nDispatcher\nOn for /);
    assert.ok(page.endsWith(`\nTests\n${says}\nrepo\n${checkout}\nWatch off\nNo card runs\nThere are no cards.`), page);
  });
}

test("pages that ask at once share a reading, and it is kept for a while after it was taken", async (t) => {
  t.mock.method(performance, "now", () => now);
  let [now, taken] = [0, 0];
  let finish = (_: number) => {};
  const read = keeping(() => {
    taken++;
    return new Promise<number>((resolve) => (finish = resolve));
  }, 3000);
  const first = read();
  now = 60_000;
  const second = read();
  finish(1);
  assert.deepEqual([await first, await second, taken], [1, 1, 1]);
  now += 2999;
  assert.deepEqual([await read(), taken], [1, 1]);
  now += 1;
  const third = read();
  finish(2);
  assert.deepEqual([await third, taken], [2, 2]);
});

test("a reading that no one waits for is given as it last was while the next is under way, and not once it is too old", async (t) => {
  t.mock.method(performance, "now", () => now);
  let [now, taken] = [0, 0];
  let finish = (_: number) => {};
  const take = () => {
    taken++;
    return new Promise<number>((resolve) => (finish = resolve));
  };
  const read = latest(take, 5000, 60_000);
  assert.deepEqual([read(), read(), taken], [null, null, 1]);
  now = 30_000;
  finish(1);
  await setImmediate();
  now += 4999;
  assert.deepEqual([read(), taken], [1, 1]);
  now += 1;
  assert.deepEqual([read(), read(), taken], [1, 1, 2]);
  now += 54_999;
  assert.deepEqual([read(), taken], [1, 2]);
  now += 1;
  assert.deepEqual([read(), taken], [null, 2]);
  finish(2);
  await setImmediate();
  assert.deepEqual([read(), taken], [2, 2]);
});

/** What ssh prints of a machine with /proc whose processors are 40% in use, and its memory 75%. */
const SAYS = `echo "@@ linux
@@ stat
cpu 1000 0 500 9000
@@ stat
cpu 1300 0 600 9600
@@ meminfo
MemTotal: 1000 kB
MemAvailable: 250 kB"`;
const SAID: Load = { cpu: 40, memory: 75, pressure: null };

/** Starts a dispatcher with a worker of each name, and a hive web, where `ssh` is what an ssh does once $2 is the machine. Gives back the folder that this ssh is in too. */
async function startWithWorkers(t: TestContext, names: string[], ssh: string) {
  const { home, said } = await startDispatcher(t, "true");
  for (const name of names) startWorker(otherComputer(t, tokenOf(home)), portOf(home), name);
  await until("the workers take runs", () => names.every((name) => said().includes(`${name}: takes runs.\n`)));
  const folder = commands(t, { ssh: `while [ "$1" != -- ]; do shift; done; ${ssh}` });
  const { checkout } = clonedRepo(t);
  const { port, process: web } = await startWeb(checkout);
  return { checkout, folder, port, web };
}

/** What the page says of the machines, once the workers have been read, without the line that says why this computer can't be, which it has where this isn't a Mac. */
async function readMachines(port: number): Promise<string> {
  let page = "";
  await until("the workers are read", async () => !(page = pageOf(await machinesOf(port))).includes("still being read"));
  return page.replace(/\nThis computer can't be read: [^\n]*$/, "");
}

test("hive web gives how busy each worker's machine is, and one that SSH can't read is unreachable beside the others", async (t) => {
  const { port } = await startWithWorkers(t, ["deaf", "mini"], `[ "$2" != deaf ] || exit 255; ${SAYS}`);
  const page = await readMachines(port);
  assert.ok(page.includes("Machines\nthis Mac\n"), page);
  assert.ok(page.endsWith("\ndeaf\n–\nUnreachable\nmini\n40%\n75%"), page);
});

test("while workers are slow to answer, hive web says so and gives the rest as it is now, and asks each only once however many pages ask", async (t) => {
  const { checkout, folder, port } = await startWithWorkers(t, ["mini", "slow"], `cd "$(dirname "$0")"; echo "$2" >> calls; until [ -e go ]; do sleep 0.05; done; ${SAYS}`);
  const calls = () => (existsSync(path.join(folder, "calls")) ? readFileSync(path.join(folder, "calls"), "utf8").trim().split("\n").sort() : []);
  const waits = (page: string) => assert.ok(page.endsWith("\nThe workers are still being read."), page);
  waits(pageOf(await machinesOf(port)));
  await until("both are asked", () => calls().length >= 2);
  cardAt(checkout, "A new card");
  await until("the new card shows", async () => pageOf(await allOf(port)).includes("A new card"));
  for (const machines of await Promise.all(Array.from({ length: 20 }, () => machinesOf(port)))) waits(pageOf(machines));
  assert.deepEqual(calls(), ["mini", "slow"]);
  writeFileSync(path.join(folder, "go"), "");
  const page = await readMachines(port);
  assert.ok(page.endsWith("\nmini\n40%\n75%\nslow\n40%\n75%"), page);
});

test("a hive web that no page has asked yet gives several bars in its first answer", async (t) => {
  const { folder, port } = await startWithWorkers(t, ["mini"], `cd "$(dirname "$0")"; echo "$2" >> calls; ${SAYS}`);
  const calls = () => (existsSync(path.join(folder, "calls")) ? readFileSync(path.join(folder, "calls"), "utf8").trim().split("\n") : []);
  await until("the worker has been read three times", () => calls().length >= 3);
  const [machines] = await machinesOf(port);
  const mini = machines!.cells!.find(({ name }) => name.text === "mini");
  assert.ok(mini !== undefined && mini.bars.length >= 2, JSON.stringify(machines));
  assert.deepEqual(mini.bars, mini.bars.map(() => ({ share: 40 })));
});

test("hive web ends at once on Ctrl-C while the workers are being read", async (t) => {
  const { folder, web } = await startWithWorkers(t, ["mini"], `cd "$(dirname "$0")"; echo "$2" >> calls; until [ -e go ]; do sleep 0.05; done; ${SAYS}`);
  await until("the worker is asked", () => existsSync(path.join(folder, "calls")));
  remember();
  const ended = once(web, "close");
  const asked = Date.now();
  web.kill("SIGINT");
  await ended;
  const took = Date.now() - asked;
  writeFileSync(path.join(folder, "go"), ""); // So that the ssh that was asked ends too.
  assert.ok(took < 5000, `it took ${took} ms`);
});

test("with no dispatcher, hive web gives how busy this Mac is, and no other machine", async (t) => {
  const { port } = await startWeb(clonedRepo(t).checkout);
  const page = pageOf(await machinesOf(port));
  const [, cpu, memory] = /^[^\n]+\nMachines\nthis Mac\n(\d+)%\n(\d+)%$/.exec(page) ?? [];
  assert.ok(Number(cpu) <= 100 && Number(memory) > 0 && Number(memory) <= 100, page);
}, process.platform !== "darwin" && "it reads macOS's own tools");

test("this Mac, when it can't be read, has dashes, with why under the grid, and leaves the rest, and with no dispatcher no worker is waited for", async (t) => {
  const { checkout } = clonedHive(t);
  const script = path.join(checkout, "herdr/mods/hive/reading.ts");
  mkdirSync(path.dirname(script), { recursive: true });
  writeFileSync(script, 'throw new Error("macOS didn\'t say its memory pressure");\n');
  cpSync(path.join(import.meta.dirname, "../herdr/mods/hive/cards.ts"), path.join(path.dirname(script), "cards.ts")); // It says that no dispatcher runs.
  const { port } = await startWeb(checkout, [], "src/cli.ts");
  const alone = pageOf(await machinesOf(port));
  assert.ok(alone.endsWith("Machines\nthis Mac\n–\n–\nThis computer can't be read: macOS didn't say its memory pressure"), alone);
  const page = pageOf(ofMachines({ problem: "macOS didn't say its memory pressure" }, { at: 0, machines: [{ name: "you@mini", reading: SAID }] }, 40_000));
  assert.ok(page.endsWith("Machines\nthis Mac\n–\n–\nmini\n40%\n75%\nThis computer can't be read: macOS didn't say its memory pressure\nThe workers were read 40s ago."), page);
});

/** Each row is how the workers were read, and what the page says below the machines. */
const WORKERS: [what: string, workers: (now: number) => unknown, says: string][] = [
  ["a while ago", (now) => ({ at: now - 40_000, machines: [{ name: "mini", reading: null }] }), "mini\n–\nUnreachable\nThe workers were read 40s ago."],
  ["not at all", () => ({ problem: "The dispatcher gave no answer in 5 seconds." }), "The workers can't be read: The dispatcher gave no answer in 5 seconds."],
];
for (const [what, workers, says] of WORKERS) {
  test(`the page says so when the workers were read ${what}`, () => {
    const now = Date.now();
    const page = pageOf(ofMachines({ reading: SAID }, workers(now), now), now);
    assert.ok(page.endsWith(`\n40%\n75%\n${says}`), page);
  });
}

/** Each row is a reading, and what a screen reader says of its memory. */
const BUSY: [reading: Load, memory: string][] = [
  [{ cpu: 74, memory: 74, pressure: null }, "Memory 74%"],
  [{ cpu: 75, memory: 75, pressure: null }, "Memory 75%"],
  [{ cpu: 89, memory: 89, pressure: null }, "Memory 89%"],
  [{ cpu: 90, memory: 90, pressure: null }, "Memory 90%"],
  [{ cpu: 12.4, memory: 95.6, pressure: "normal" }, "Memory 96%"],
  [{ cpu: 100, memory: 50, pressure: "warning" }, "Memory 50%, pressure warning"],
  [{ cpu: 0, memory: 50, pressure: "critical" }, "Memory 50%, pressure critical"],
];
for (const [reading, memory] of BUSY) {
  test(`the page has the colours that the panel has for ${JSON.stringify(reading)}`, () => {
    const page = piecesOf(shown({ page: { note: "", sections: ofMachines({ reading, history: [reading] }, { at: 0, machines: [] }, 0) }, at: 0 }, false, 0) as Piece);
    const labelled = (label: string) => page.find(({ attributes }) => attributes?.role === "img" && attributes["aria-label"] === label);
    const colours = { normal: [], warning: ["needs"], critical: ["stuck"] };
    const [cpu, meter] = [labelled(`Processors ${Math.round(reading.cpu)}%`), labelled(memory)];
    assert.ok(cpu !== undefined && meter !== undefined, JSON.stringify(page[0]));
    const coloursOf = ({ className }: Piece) => className.split(" ").filter((name) => ["on", "quiet", "needs", "stuck"].includes(name));
    assert.deepEqual([wordsOf(cpu), coloursOf(cpu)], [`${Math.round(reading.cpu)}%`, colours[levelOf(reading.cpu)]]);
    const [, , fill, figure] = piecesOf(meter) as [Piece, Piece, Piece, Piece];
    const high = colours[memoryLevel(reading) as keyof typeof colours];
    assert.deepEqual([fill.attributes, coloursOf(fill)], [{ style: `width: ${reading.memory}%` }, high]);
    assert.deepEqual([wordsOf(figure), coloursOf(figure)], [`${Math.round(reading.memory)}%`, high]);
    const [bar, ...others] = page.find(({ className }) => className === "chart")!.children as Piece[];
    assert.deepEqual([others.length, bar!.attributes, coloursOf(bar!)], [0, { style: `height: ${reading.cpu}%` }, colours[levelOf(reading.cpu)]]);
  });
}

/** The chart of the first cell of the page with these sections: each bar as its height and its colours. */
function chartOf(sections: Section[]): [style: string, colours: string][] {
  const page = piecesOf(shown({ page: { note: "", sections }, at: 0 }, false, 0) as Piece);
  const chart = page.find(({ className }) => className === "chart")!;
  assert.deepEqual(chart.attributes, { "aria-hidden": "true" });
  return (chart.children as Piece[]).map(({ className, attributes }) => [attributes!.style!, className]);
}

test("a cell's chart has a bar for each reading, oldest first", () => {
  const history = [12, 80, 95].map(busy);
  assert.deepEqual(chartOf(ofMachines({ reading: history.at(-1), history }, { at: 0, machines: [] }, 0)), [["height: 12%", "bar"], ["height: 80%", "bar needs"], ["height: 95%", "bar stuck"]]);
});

test("a machine that can't be read keeps its chart: a worker greyed, with its last memory, and this computer as it was", () => {
  const history = [busy(95), SAID];
  const now = Date.now();
  const sections = ofMachines({ problem: "macOS didn't say its memory pressure", history }, { at: now, machines: [{ name: "mini", reading: null, history }] }, now);
  assert.ok(pageOf(sections, now).endsWith("this Mac\n–\n–\nmini\n–\n75%\nUnreachable\nThis computer can't be read: macOS didn't say its memory pressure"), pageOf(sections, now));
  assert.deepEqual(chartOf(sections), [["height: 95%", "bar stuck"], ["height: 40%", "bar"]]);
  const [, mini] = sections[0]!.cells!;
  assert.deepEqual(mini, {
    name: { text: "mini", title: true, stands: "quiet" },
    processors: { text: "–", title: true, stands: "quiet", label: "Processors unknown" },
    bars: [{ share: 95, stands: "quiet" }, { share: 40, stands: "quiet" }],
    memory: { text: "75%", stands: "quiet", label: "Memory 75% when last read", share: 75 },
    note: { text: "Unreachable", stands: "stuck" },
  });
});

/** A reading whose processors are `cpu` percent in use. */
const busy = (cpu: number): Load => ({ ...SAID, cpu });
const many = Array.from({ length: KEPT }, (_, i) => busy(i));
/** Each row is what was kept, how the workers were read, and what is kept then. */
const KEEPS: [what: string, before: [string, Load[]][], workers: Workers, after: [string, Load[]][]][] = [
  ["a reading is added", [["mini", [busy(1)]]], { at: 0, machines: [{ name: "mini", reading: busy(2) }, { name: "new", reading: busy(3) }] }, [["mini", [busy(1), busy(2)]], ["new", [busy(3)]]]],
  ["a machine that gave none keeps what it had", [["mini", [busy(1)]]], { at: 0, machines: [{ name: "mini", reading: null }, { name: "new", reading: null }] }, [["mini", [busy(1)]], ["new", []]]],
  ["a machine that is no longer there is gone", [["mini", [busy(1)]], ["gone", [busy(2)]]], { at: 0, machines: [{ name: "mini", reading: null }] }, [["mini", [busy(1)]]]],
  [`only the last ${KEPT} are kept`, [["mini", many]], { at: 0, machines: [{ name: "mini", reading: busy(99) }] }, [["mini", [...many.slice(1), busy(99)]]]],
  ["workers that couldn't be read keep all", [["mini", [busy(1)]], ["other", [busy(2)]]], { problem: "The dispatcher gave no answer in 5 seconds." }, [["mini", [busy(1)]], ["other", [busy(2)]]]],
];
for (const [what, before, workers, after] of KEEPS) {
  test(`what hive web keeps of the workers' readings when ${what}`, () => {
    assert.deepEqual([...keptReadings(new Map(before), workers)], after);
  });
}

test("the page's rules have two cells to a row at any width, cut a long name short, and take every colour from those at the top", () => {
  const [, style] = /<style>([^]+)<\/style>/.exec(PAGE)!;
  const rules = style!.replace(/:root \{[^}]+\}/, "").replace(/\/\*[^]*?\*\//g, "");
  const ruleOf = (selector: string) => rules.split("\n").find((rule) => rule.trim().startsWith(`${selector} {`)) ?? "";
  assert.match(ruleOf(".cells"), /display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.equal(rules.split("grid-template-columns").length, 2, "no other rule changes the columns");
  assert.doesNotMatch(rules, /@media|@container/);
  for (const part of ["min-width: 0;", "overflow: hidden;", "text-overflow: ellipsis;", "white-space: nowrap;"]) assert.ok(ruleOf(".cells .head > :first-child").includes(part), part);
  // The newest bar is at the right, and those that don't fit are cut off at the left, so that a cell grows no wider.
  for (const part of ["display: flex;", "justify-content: flex-end;", "align-items: flex-end;", "min-width: 0;", "overflow: hidden;"]) assert.ok(ruleOf(".chart").includes(part), part);
  assert.match(ruleOf(".bar"), /flex: none; width: 3px;/);
  const colours = [...rules.matchAll(/(?:color|background|border): ([^;]+);/g)].map(([, value]) => value!);
  assert.ok(colours.length > 10);
  for (const colour of colours) assert.match(colour, /^(?:(?:1px solid )?var\(--\w+\)|inherit|transparent)$/);
  for (const [, name] of rules.matchAll(/var\(--(\w+)\)/g)) assert.match(PAGE, new RegExp(`--${name}: light-dark\\(`));
});

/** Each row is a request, as its method and Host, and the status it gets. With no Host it is the one that hive web says. */
const REQUESTS: [method: string, host: string | undefined, status: number][] = [
  ["GET", undefined, 200],
  ...["127.0.0.1", "localhost", "localhost:4484", "LOCALHOST", "mac.tail1234.ts.net", "mac.tail1234.ts.net:443"].map((host): (typeof REQUESTS)[number] => ["GET", host, 200]),
  ...["evil.test", "evil.test:4484", "127.0.0.1.evil.test", "x.ts.net.evil.test", "evilts.net", ".ts.net", "evil.test/x.ts.net", "evil.test:80@x.ts.net", "192.168.1.2", "localhost:", ""].map((host): (typeof REQUESTS)[number] => ["GET", host, 403]),
  ...["HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].map((method): (typeof REQUESTS)[number] => [method, undefined, 405]),
];
test("hive web refuses any method but GET and any Host that isn't its own, and gives no reading then", async (t) => {
  const { port } = await startWeb(clonedRepo(t).checkout);
  const got = [];
  for (const [method, host] of REQUESTS) {
    for (const route of ["/page.json", "/", "/page.js"]) {
      const { status, body } = await asked(port, route, { method, ...(host === undefined ? {} : { host }) });
      got.push([method, host, route, status, body !== ""]);
    }
  }
  assert.deepEqual(got, REQUESTS.flatMap(([method, host, status]) => ["/page.json", "/", "/page.js"].map((route) => [method, host, route, status, status === 200])));
});

test("hive web serves the page and its script, which may reach nothing but hive web, and no other path", async (t) => {
  const { port } = await startWeb(clonedRepo(t).checkout);
  const [page, script, json, ...others] = await Promise.all(["/", "/page.js", "/page.json?now", "/src/cli.ts", "/state"].map((route) => asked(port, route))); // A page that was open before an update may still ask for /state, where the readings were.
  assert.deepEqual([page, script, json, ...others].map((one) => [one!.status, one!.headers["content-type"]]), [[200, "text/html; charset=utf-8"], [200, "text/javascript; charset=utf-8"], [200, "application/json; charset=utf-8"], [404, undefined], [404, undefined]]);
  assert.match(page!.body, /<script type="module" src="\/page\.js"><\/script>/);
  assert.match(page!.body, /<meta name="viewport" content="width=device-width, initial-scale=1/);
  assert.equal(page!.headers["content-security-policy"], "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  for (const { headers } of [page!, script!, json!]) assert.deepEqual([headers["cache-control"], headers["x-content-type-options"]], ["no-store", "nosniff"]);
});

/** What the Web view's script prints. */
function webSays(): Web {
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/web.ts")], { encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout) as Web;
}

const locksOfWeb = () => path.join(process.env.HOME!, ".hive");
const lockOfWeb = (port: number) => path.join(locksOfWeb(), `web-${port}.lock`);
/** Since when the hive web on that port runs, as the Web view's script gives it. */
const sinceOf = (port: number) => statSync(lockOfWeb(port)).mtime.getTime();
/** The command that the Web view's script gives for Start. */
const START_WEB = ["node", CLI, "web"];

/** Holds the lock of a hive web on that port, as this process, until the test is over. */
function holdWeb(t: TestContext, port: number): void {
  mkdirSync(locksOfWeb(), { recursive: true });
  t.after(lock(lockOfWeb(port), "a test holds it")!);
}

test("the Web view's script follows a hive web as it starts and stops, with its port and what its page shows, also one that was killed", async (t) => {
  const { checkout } = clonedRepo(t);
  rmSync(locksOfWeb(), { recursive: true, force: true });
  assert.deepEqual(webSays(), { state: "off", start: START_WEB });
  for (const signal of ["SIGINT", "SIGKILL"] as const) {
    const { process: web, port } = await startWeb(checkout);
    await until("it has its lock", () => existsSync(lockOfWeb(port)));
    const asksAt = Date.now();
    const says = webSays();
    assert.ok(says.state === "on" && says.at >= asksAt && says.at <= Date.now(), JSON.stringify(says));
    assert.deepEqual([says.port, says.pid, says.since, says.start, says.page.sections.map(({ heading }) => heading)], [port, web.pid, sinceOf(port), START_WEB, ["Dispatcher", "Machines", "Tests", "repo"]]);
    remember();
    const ended = once(web, "close");
    web.kill(signal);
    await ended;
    assert.equal(existsSync(lockOfWeb(port)), signal === "SIGKILL");
    assert.deepEqual(webSays(), { state: "off", start: START_WEB });
  }
});

test("a hive web that launchd started ends with 0 when it is interrupted, so that launchd leaves it off", async (t) => {
  const { checkout } = clonedRepo(t);
  setEnv(t, "HIVE_FROM_LAUNCHD", "1");
  const { process: web, said } = await startWeb(checkout, [checkout]);
  remember();
  const ended = once(web, "close");
  web.kill("SIGINT");
  assert.equal((await ended)[0], 0, said());
});

/** Serves on a free port with the lock of a hive web, and answers as `answer` does. */
async function fakeWeb(t: TestContext, answer: RequestListener): Promise<{ port: number; pid: number }> {
  const server = createServer(answer);
  await once(server.listen(0, HOST), "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  holdWeb(t, port);
  return { port, pid: process.pid };
}

/** Each row is how a hive web that runs gives no answer, what makes it so, which gives its port and its process, and why. */
const SILENT: [how: string, make: (t: TestContext) => Promise<{ port: number; pid: number }>, why: (port: number) => string][] = [
  ["is paused", async (t) => {
    const { process: web, port } = await startWeb(clonedRepo(t).checkout);
    await until("it has its lock", () => existsSync(lockOfWeb(port)));
    web.kill("SIGSTOP");
    return { port, pid: web.pid! };
  }, () => "it gave no answer in 0.5 seconds"],
  ["begins an answer and doesn't end it", (t) => fakeWeb(t, (_, to) => void to.writeHead(200).write("{")), () => "it gave no answer in 0.5 seconds"],
  ["answers with an error", (t) => fakeWeb(t, (_, to) => void to.writeHead(500).end()), () => "it answered with 500"],
  ["no longer listens", async (t) => {
    const other = createServer();
    await once(other.listen(0, HOST), "listening");
    const { port } = other.address() as AddressInfo;
    await once(other.close(), "close");
    holdWeb(t, port);
    return { port, pid: process.pid };
  }, (port) => `connect ECONNREFUSED ${HOST}:${port}`],
];
for (const [how, make, why] of SILENT) {
  test(`a hive web that ${how} runs but doesn't answer, and the Web view's script says why`, async (t) => {
    const { port, pid } = await make(t);
    assert.deepEqual(await webNow(500), { state: "silent", port, pid, since: sinceOf(port), why: why(port), start: START_WEB });
  });
}

test("a hive web that has no description to give is of an older hive, and the Web view's script says so", async (t) => {
  const { port, pid } = await fakeWeb(t, ({ url }, to) => void to.writeHead(url === "/state" ? 200 : 404).end());
  assert.deepEqual(await webNow(LIMIT), { state: "older", port, pid, since: sinceOf(port), start: START_WEB });
});

/** A description that no hive gives, such as one of a later hive, with a section, a row and a way to stand that this one doesn't have. */
const MADE = {
  note: "Last read at 01:02:03",
  sections: [
    { heading: "Weather", rows: [
      { box: false, lines: [[{ text: "It rains", stands: "needs" }]] },
      { box: true, lines: [[{ text: "Wet", title: true, stands: "stuck" }, { text: "9 mm", stands: "on" }], [{ text: "<b>The roof</b>", title: true }], [{ text: "leaks", stands: "constructor" }, { text: "a little", stands: "of a later hive" }]] },
      { box: true, lines: [[{ text: "Dry", stands: "quiet" }]] },
      { box: false, lines: [[{ text: "That is all" }]] },
    ] },
    { heading: "shed", folder: "/code/shed", rows: [] },
  ],
};

/** The name that the tab has for each colour of the page, by the page's own. */
const COLOURS = { text: "foreground", on: "accent", needs: "blocked", stuck: "ansi1", quiet: "muted" };

/** Machines in every state, and an odd number of them. */
const GRID: Section[] = ofMachines({ problem: "macOS didn't say its memory pressure", history: [12, 75].map(busy) }, { at: 0, machines: [
  { name: "you@mini-1", reading: { cpu: 12, memory: 40.5, pressure: null }, history: [50, 74, 12].map(busy) },
  { name: "mini-2", reading: { cpu: 80, memory: 50, pressure: "warning" }, history: [90, 80].map(busy) },
  { name: "mini-3", reading: { cpu: 95, memory: 93, pressure: null }, history: [95].map(busy) },
  { name: "mini-4", reading: null },
  { name: "mini-5", reading: null, history: [30, 95].map(busy) },
] }, 40_000);

/** What the Web view's script prints of a hive web that gives this. */
const printed = (page: unknown): Web => ({ state: "on", port: 4484, pid: 7, since: Date.now(), at: Date.now(), page: page as Shows, start: START_WEB });

/** Each row is a description, and how the Web view's script comes to print it. */
const DESCRIBED: [what: string, says: (t: TestContext) => Promise<Web>][] = [
  ["that no hive gives", async () => printed(MADE)],
  ["with machines in every state", async () => printed({ note: "Last read at 01:02:03", sections: GRID })],
  ["that hive web serves", async (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, "Asks", "Which one?");
    const { port } = await startWeb(checkout);
    await until("it has its lock", () => existsSync(lockOfWeb(port)));
    setEnv(t, "HIVE_WEB_PORT", String(port));
    return webSays();
  }],
];
for (const [what, says] of DESCRIBED) {
  test(`the page and the Web view have the same words in the same order and colours for a description ${what}`, async (t) => {
    const said = await says(t);
    assert.ok(said.state === "on", JSON.stringify(said));
    fakeHerdr();
    newWorld({ layout: { id: "right-body", active: "web", children: [] } });
    const { WebView }: any = await import("../herdr/mods/hive/web.js"); // TypeScript takes it for web.ts, which is beside it.
    const view = new WebView(context());
    const draw = () => read(view.draw(THEME, false, 800, 600, context())).texts;
    draw();
    world.reads.shift()({ code: 0, stdout: JSON.stringify(said), stderr: "" });
    await setImmediate();
    const [named, , stop, address, open, ...phone] = draw(); // The status row comes first.
    assert.deepEqual([named!.text, stop!.text, address!.text, open!.text], ["Web", "Stop", `http://127.0.0.1:${said.port}`, "Open in browser"]);

    const coloured = (one: Piece | string, color: string): { text: string; color: string }[] => {
      if (typeof one === "string") return [{ text: one, color }];
      const own = one.className.split(" ").map((name) => (name === "note" ? "quiet" : name)).find((name) => Object.hasOwn(COLOURS, name));
      return one.children.flatMap((child) => coloured(child, own === undefined ? color : COLOURS[own as keyof typeof COLOURS]));
    };
    const [, title] = /<h1>(.+)<\/h1>/.exec(PAGE)!;
    const whole = shown({ page: said.page, at: said.at }, false, said.at) as Piece;
    const page = coloured(whole, "foreground");
    assert.ok(page.length >= 12, "it has rows");
    assert.deepEqual(phone, [{ text: title, color: "foreground" }, ...page]);

    const elements = (one: any): any[] => (one === null || typeof one !== "object" ? [] : [one, ...one.kids.flatMap(elements)]);
    const drawn = elements(view.draw(THEME, false, 800, 600, context()));
    const cells = said.page.sections.flatMap((section) => section.cells ?? []);
    const meters = piecesOf(whole).filter(({ className }) => className.split(" ")[0] === "fill").map(({ className, attributes }) => {
      const own = className.split(" ").find((name) => Object.hasOwn(COLOURS, name)) ?? "on"; // As page.html has it for a fill.
      return { width: attributes!.style, color: COLOURS[own as keyof typeof COLOURS] };
    });
    assert.equal(meters.length, cells.filter(({ memory }) => "share" in memory).length);
    assert.deepEqual(drawn.filter(({ kids, wide }) => kids.length === 0 && /^[\d.]+%$/.test(String(wide))).map(({ wide, fill }) => ({ width: `width: ${wide}`, color: fill })), meters);
    const bars = piecesOf(whole).filter(({ className }) => className.split(" ")[0] === "bar").map(({ className, attributes }) => {
      const own = className.split(" ").find((name) => Object.hasOwn(COLOURS, name)) ?? "on"; // As page.html has it for a bar.
      return { height: attributes!.style, color: COLOURS[own as keyof typeof COLOURS] };
    });
    assert.equal(bars.length, cells.flatMap((cell) => cell.bars ?? []).length);
    assert.deepEqual(drawn.filter(({ kids, high }) => kids.length === 0 && /^[\d.]+%$/.test(String(high))).map(({ high, fill }) => ({ height: `height: ${high}`, color: fill })), bars);
    const inRows = drawn.map(({ kids }) => kids.filter((kid: any) => kid?.wide === 174).length).filter((count) => count > 0); // Half of the phone's screen, without its sides and the gap.
    assert.deepEqual(inRows, Array.from({ length: Math.ceil(cells.length / 2) }, (_, i) => Math.min(2, cells.length - 2 * i)));
  });
}

const PULL = "https://github.com/acme/api/pull/7";
const ISSUE = "https://linear.app/acme/issue/LAB-7";
/** Each row is a card by what it has: the link of its pull request, and of the issue that it came from. Its row links to what it ends with, or to nothing. */
const LINKED: [what: string, link: string | null, issue: string | null, opens: string | null][] = [
  ["a pull request and an issue", PULL, ISSUE, PULL],
  ["only an issue", null, ISSUE, ISSUE],
  ["neither", null, null, null],
  ["a pull request that isn't http, and no issue", "javascript:alert(1)", null, null],
  ["an issue that isn't http, and no pull request", null, "file:///x/LAB-7", null],
  ["a pull request that isn't http, and an issue", "javascript:alert(1)//", ISSUE, ISSUE],
  ["a pull request that is no address, and an issue that is http in another case", "see LAB-7", "HTTPS://linear.app/acme/issue/LAB-7", "https://linear.app/acme/issue/LAB-7"],
];
for (const [what, link, issue, opens] of LINKED) {
  test(`a card's row with ${what} opens ${opens ?? "nothing"}, on the page and in the Web view`, async (t) => {
    const card = { id: "LAB-7", title: "Export orders", status: "See PR", text: "ready to merge", since: 0, link, issue } as const;
    const page = showsOf([{ kind: "repo", name: "api", folder: "/code/api", watch: null, working: 0, cards: [card] }], Date.now());
    const row = page.sections[0]!.rows.at(-1)!;
    assert.deepEqual(row.link, opens ?? undefined);
    assert.equal("link" in row, opens !== null);

    const { pass, root } = browser(t, async () => ({ ok: true, json: async () => page }));
    await pass(0);
    const all = (one: Element | string): Element[] => (typeof one === "string" ? [] : [one, ...one.children.flatMap(all)]);
    const links = all(root).filter(({ tag }) => tag === "a");
    assert.deepEqual(links.map(({ attributes }) => attributes), opens === null ? [] : [{ href: opens, target: "_blank", rel: "noreferrer" }]);
    if (opens !== null) assert.match(wordsOf(links[0] as Piece), /^See PR\nLAB-7 · \d+\w\nExport orders\nready to merge$/); // All of the row's words are in the link.

    fakeHerdr();
    newWorld({ layout: { id: "right-body", active: "web", children: [] } });
    const { WebView }: any = await import("../herdr/mods/hive/web.js"); // TypeScript takes it for web.ts, which is beside it.
    const view = new WebView(context());
    view.draw(THEME, false, 800, 600, context());
    world.reads.shift()({ code: 0, stdout: JSON.stringify({ state: "on", port: 4484, at: Date.now(), page }), stderr: "" });
    await setImmediate();
    const clickable = (one: any): any[] => (one === null || typeof one !== "object" ? [] : [...(one.click === undefined ? [] : [one]), ...one.kids.flatMap(clickable)]);
    const opened: string[] = [];
    for (const one of clickable(view.draw(THEME, false, 800, 600, context()))) one.click({}, { ...context(), open_url: (url: string) => opened.push(url) });
    assert.deepEqual(opened, ["http://127.0.0.1:4484", ...(opens === null ? [] : [opens])]); // The first is Open in browser.
  });
}

test("the Web view's colours are the page's dark ones", () => {
  const { colors } = JSON.parse(readFileSync(path.join(import.meta.dirname, "../herdr/layouts/hive.json"), "utf8"));
  const names = { ...COLOURS, back: "background", raised: "chrome" };
  const dark = Object.keys(names).map((name) => [name, new RegExp(`--${name}: light-dark\\(#\\w+, (#\\w+)\\);`).exec(PAGE)?.[1]]);
  assert.deepEqual(dark, Object.entries(names).map(([name, theirs]) => [name, colors[theirs]]));
});

/** Each row is HIVE_WEB_PORT, the ports that a hive web holds, the one that started last at the end, and the port that counts. */
const CHOICES: [what: string, set: string | undefined, held: number[], port: number][] = [
  ["the one in HIVE_WEB_PORT", "5001", [5001, WEB_PORT, 5002], 5001],
  ["the usual one when HIVE_WEB_PORT isn't set", undefined, [WEB_PORT, 5001], WEB_PORT],
  ["the usual one when none runs on HIVE_WEB_PORT", "5003", [WEB_PORT, 5001], WEB_PORT],
  ["the one that started last when neither runs", "no port", [5002, 5001], 5001],
];
for (const [what, set, held, port] of CHOICES) {
  test(`with more than one hive web, the one that counts is ${what}`, (t) => {
    setEnv(t, "HIVE_WEB_PORT", set);
    for (const [i, each] of held.entries()) {
      holdWeb(t, each);
      utimesSync(lockOfWeb(each), 1000 + i, 1000 + i);
    }
    writeFileSync(`${lockOfWeb(5009)}.${process.pid}`, readFileSync(lockOfWeb(port))); // As while a hive web makes its lock.
    t.after(() => rmSync(`${lockOfWeb(5009)}.${process.pid}`));
    assert.deepEqual(runningWeb(), { port, pid: process.pid, since: new Date((1000 + held.indexOf(port)) * 1000) }, "since when its own lock says");
  });
}

/** An element as far as the page uses one, where `append` makes text of a string, as in a browser. */
class Element {
  tag: string;
  className = "";
  children: (Element | string)[] = [];
  attributes: Record<string, string> = {};
  constructor(tag: string) {
    this.tag = tag;
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = String(value);
  }
  append(...more: (Element | string)[]): void {
    this.children.push(...more);
  }
  replaceChildren(...more: (Element | string)[]): void {
    this.children = more;
  }
}

/** Runs the page's script in a stand-in for a browser, whose clock moves only with `pass`. `answer` is what each read gets. */
function browser(t: TestContext, answer: (signal: AbortSignal) => Promise<unknown>) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: new Date(2026, 11, 18, 14, 5, 10) });
  const root = new Element("main");
  let seen = () => {};
  const page = { visibilityState: "visible", createElement: (tag: string) => new Element(tag), getElementById: () => root, addEventListener: (_: string, told: () => void) => (seen = told) };
  const at = { answer, reads: 0 };
  const stand = { document: page, fetch: (route: string, { signal }: { signal: AbortSignal }) => {
    assert.equal(route, "/page.json");
    at.reads++;
    return at.answer(signal);
  } };
  for (const [name, value] of Object.entries(stand)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => (before === undefined ? Reflect.deleteProperty(globalThis, name) : Object.defineProperty(globalThis, name, before)));
  }
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    await setImmediate(); // What was waiting for that goes on.
  };
  const look = async (state: string) => {
    page.visibilityState = state;
    seen();
    await setImmediate();
  };
  start();
  return { at, root, pass, look, words: () => wordsOf(root as Piece) };
}

const good = (title = "A card") => async () => ({ ok: true, json: async () => showsOf([
  { kind: "dispatcher", running: null },
  { kind: "repo", name: "api", folder: "/code/api", watch: null, working: 0, cards: [{ id: null, title, status: "Stuck", text: "build failed", since: 0, link: null, issue: null }] },
], Date.now()) });

/** Each row is how a read fails, and how long that takes. */
const UNREACHED: [how: string, answer: (signal: AbortSignal) => Promise<unknown>, takes: number][] = [
  ["the connection is refused", () => Promise.reject(new TypeError("Failed to fetch")), 0],
  ["the answer is an error, as tailscale serve gives once hive web has stopped", async () => ({ ok: false, status: 502, json: async () => ({ note: "", sections: [] }) }), 0],
  ["no answer comes in time", (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))), GIVE_UP],
];
for (const [how, answer, takes] of UNREACHED) {
  test(`the page reads again by itself, and when ${how}, it keeps its figures and says since when they are old`, async (t) => {
    const { at, pass, words } = browser(t, good());
    await pass(0);
    assert.ok(words().startsWith("Last read at 14:05:10\n"), words());
    assert.ok(words().includes("\nA card\nbuild failed"), words());
    await pass(EVERY);
    assert.equal(at.reads, 2);
    assert.ok(words().startsWith("Last read at 14:05:15\n"), words());

    at.answer = answer;
    for (let times = 1; times <= 2; times++) {
      await pass(EVERY);
      assert.equal(at.reads, 2 + times);
      await pass(takes);
      assert.ok(words().startsWith("hive web can't be reached. These figures are from 14:05:15.\n"), words());
      assert.ok(words().includes("\nA card\nbuild failed"), words());
    }

    at.answer = good("Another card");
    await pass(EVERY);
    assert.match(words(), /^Last read at 14:0\d:\d\d\n[^]*\nAnother card\n/);
  });
}

test("the page reads at once when it comes back into view, and shows its figures as old until then", async (t) => {
  const { at, pass, look, words } = browser(t, good());
  await pass(0);
  at.answer = () => new Promise(() => {});
  t.mock.timers.setTime(new Date(2026, 11, 19, 8, 0, 0).getTime()); // The phone slept, and none of its timers went.
  await look("hidden");
  const { reads } = at;
  assert.equal(reads, 1);
  await look("visible");
  assert.equal(at.reads, 2);
  assert.ok(words().startsWith("These figures are from Dec 18 14:05:10.\n"), words());
});

test("a page that has read nothing yet says when it can't", async (t) => {
  const { pass, words } = browser(t, () => Promise.reject(new TypeError("Failed to fetch")));
  await pass(0);
  assert.equal(words(), "hive web can't be reached.");
});

test("the page puts a card's words in as text, whatever they hold", async (t) => {
  const title = "<img src=x onerror=alert(1)>";
  const { pass, root } = browser(t, good(title));
  await pass(0);
  const all = (one: Element | string): (Element | string)[] => (typeof one === "string" ? [one] : [one, ...one.children.flatMap(all)]);
  assert.ok(all(root).includes(title));
  assert.ok(!all(root).some((one) => one instanceof Element && one.tag === "img"));
});
