// Runs hive test for the tests, as a person or a card's step does, and the
// dispatcher that takes the runs.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { connect, createServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { lineNow } from "../herdr/mods/hive/tests.ts";
import type { Use } from "../src/runner/compute.ts";
import { dispatch } from "../src/runner/dispatcher.ts";
import type { Did, Entry } from "../src/card/log.ts";
import { hiveFolder, writeOwn } from "../src/files.ts";
import { ask } from "../src/runner/reach.ts";
import { standsHere } from "../src/runner/stands.ts";
import { git } from "../src/git/git.ts";
import { lockRun, saveRun } from "../src/card/run-file.ts";
import { readTests } from "../src/runner/tests-report.ts";
import { makeWorktree } from "../src/git/worktree.ts";
import { TAKES_AREAS, clonedRepo, commands, newRun, setEnv, until as untilIn } from "./fake-claude.ts";

export const CLI = path.join(import.meta.dirname, "../src/cli.ts");

/** How long a test can wait for a hive to end, in milliseconds. It is far more than any takes, also on a busy machine. */
export const LIMIT = 60_000;

/** Each test of the workers starts many processes, which takes long on a busy machine. */
export const until = (what: string, isSo: () => boolean | Promise<boolean>, seconds = 30) => untilIn(what, isSo, seconds);

/** A test that fails when it isn't done in time, as in dispatcher.test.ts. */
export const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: LIMIT }, work);

/** The variables that hold hive's keys, with those of two secrets for agents, whose names hive doesn't know. No shell can set the last one, but env can. */
export const KEY_NAMES = ["LINEAR_API_KEY", "HIVE_TELEGRAM_TOKEN", "ANTHROPIC_API_KEY", "HIVE_SECRET_MADE_UP", "HIVE_SECRET_my-token"];
/** A stand-in for just that says which of them it was started with. It looks in /proc where there is one, since the sh of a Linux computer, which is often dash, hands on no variable such as the last. */
export const SAYS_KEYS = `has=; for name in ${KEY_NAMES.join(" ")}; do ! { tr '\\0' '\\n' < /proc/$$/environ || env; } 2> /dev/null | grep "^$name=" > /dev/null || has="$has $name"; done; echo "keys:$has"`;

/** What hive test says first when no dispatcher runs. */
export const RUNS_HERE = "No dispatcher is running, so the tests run here.\n";

/** What it says when the dispatcher has no worker free for it. */
export const WAITS = "Waiting for this run's turn.\n";

/** What it says when the dispatcher stops before its run has ended, and once one runs again. */
export const LOST = "The dispatcher has stopped. Waiting for the dispatcher, since this run goes on once it is started again. Ctrl-C cancels the run.\n";
export const AGAIN = "The dispatcher runs again.\n";

/** What it says when its run was on the dispatcher's own computer then. */
export const RESTARTED = "The dispatcher was started again, and its own worker had stopped with it, so the run starts from the beginning.\n";

/** What it says when its run starts, on the dispatcher's own computer and on another one. */
export const HERE = "Running the tests here.\n";
export const runsOn = (name: string) => `Running the tests on ${name}.\n`;

/** What the dispatcher says once a worker called mini can do runs. */
export const TAKES = "mini: takes runs.\n";

export const logOf = (checkout: string) => {
  const file = path.join(checkout, ".git/hive-log.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Entry) : [];
};

/** The runs that hive has counted for this home folder. */
export const uses = () => {
  const file = path.join(process.env.HOME!, ".hive/compute.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Use) : [];
};

/** Writes hive's history of the runs that it has counted, in the home folder that the test has by then: one that passed as one and took that many seconds, or one for each of them, the newest first. Each was of `areas`, or of all the tests with none, left out `without`, when it is given any, and had that many tests. With `adds`, they go after the runs that the history has already, and otherwise in place of those. The repo is named as clonedRepo names its folder. */
export function countedBefore(seconds: number | number[], areas: string[] = [], without: string[] = [], tests = 500, { adds = false } = {}): void {
  const orNone = (names: string[]) => (names.length > 0 ? names : undefined);
  const lines = [seconds].flat().map((took, i) => JSON.stringify({ time: `2026-12-${20 - i}T10:00:00.000Z`, repo: "repo", seconds: took, cpu: 900, passed: true, tests, areas: orNone(areas), without: orNone(without) }));
  writeOwn(path.join(hiveFolder(), "compute.jsonl"), `${lines.reverse().join("\n")}\n`, adds ? "a" : "w"); // The oldest first, as hive adds them.
}

/** Whether the dispatcher says that its two machines are idle. */
export const bothIdle = async () => (await standsHere())!.machines.filter(({ state }) => state === "idle").length === 2;

/** A clone with a file in it, as there is in any repo with tests, and with a hive.yaml on origin that has `shards` as its test-shards, when it is given that, and that pins PINNED_AREA to that machine, when it is given one. */
export function repoWithFile(t: TestContext, shards?: number | boolean,machine?: string): { checkout: string } {
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("justfile");
  const says = `${shards === undefined ? "" : `test-shards: ${shards}\n`}${machine === undefined ? "" : `test-on:\n  ${PINNED_AREA}: ${machine}\n`}`;
  if (says !== "") commitToOrigin("hive.yaml", says);
  git(checkout, "pull", "--quiet");
  return { checkout };
}

/** A test area, and what hive test says of it when the repo's hive.yaml pins it to that machine. */
export const PINNED_AREA = "herdr/mod-check";
export const pinsTo = (machine: string) => `${PINNED_AREA} runs on ${machine}, where the repo's hive.yaml pins it.\n`;

/** A clone whose hive.yaml on origin pins PINNED_AREA to that machine, with a file that has `name`, which isn't committed. */
export function pinnedRepo(t: TestContext, machine: string, name = "pinned"): { checkout: string } {
  const { checkout } = repoWithFile(t, undefined, machine);
  writeFileSync(path.join(checkout, "name"), name);
  return { checkout };
}

/** What tests do that say which areas they are of and which they are to leave out, by TEST_WITHOUT, or none when they get none, in the file without in the home folder. */
export const SAYS_WITHOUT = 'shift; echo "${*:-all}: ${TEST_WITHOUT-none}" >> "$HOME/without"';

/** What the tests have said so on the computer with that home folder, in the order they began. */
export const withoutIn = (home: string) => (existsSync(path.join(home, "without")) ? readFileSync(path.join(home, "without"), "utf8").trim().split("\n") : []);

/** What tests do that say which shard they are, by TEST_SHARD, in the file shards in the home folder, or none when they are no shard. */
export const SAYS_SHARD = 'echo "${TEST_SHARD-none}" >> "$HOME/shards"';

/** The shards that the tests have said that they were on the computer with that home folder, in the order they began. */
export const shardsIn = (home: string) => (existsSync(path.join(home, "shards")) ? readFileSync(path.join(home, "shards"), "utf8").trim().split("\n") : []);

export const hiveTest = (checkout: string, ...areas: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "test", ...areas], { cwd: checkout, encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" }); // No test's own limit can end a wait that blocks its process.
  return { status, stdout, stderr };
};

export interface Started {
  process: ChildProcess;
  checkout: string;
  /** What it has printed so far. */
  said: () => string;
  /** What hive has noted that it does. */
  doing: () => string | undefined;
  ended: Promise<number | null>;
}

/** A run of hive test, in a repo of its own unless it is given a checkout, and of all the tests unless it is given areas. */
export function startTest(t: TestContext, checkout = repoWithFile(t).checkout, ...areas: string[]): Started {
  const running = spawn(process.execPath, [CLI, "test", ...areas], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"] });
  return { process: running, checkout, said: heard(running), doing: () => readTests(checkout)?.doing, ended: once(running, "close").then(([code]) => code as number | null) };
}

/** All that it prints, from now on. */
function heard({ stdout, stderr }: ChildProcess): () => string {
  let said = "";
  for (const output of [stdout!, stderr!]) output.on("data", (chunk: Buffer) => (said += chunk));
  return () => said;
}

/**
 * The mark of hive's sandbox, for an environment that a test makes from nothing
 * and in which hive may run worker.sh. A sandbox can't start inside hive's, which
 * the tests are in when a dispatcher runs them on a Mac, and worker.sh goes on in
 * that one only by its mark. Outside it, the mark changes nothing.
 */
export function sandboxMark(): NodeJS.ProcessEnv {
  const mark = process.env.HIVE_SANDBOX;
  return mark === undefined ? {} : { HIVE_SANDBOX: mark };
}

/** Gives the test a home folder of its own, and a login shell that leaves the PATH as the test has it. */
export function ownHome(t: TestContext, just: string): string {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  setEnv(t, "SHELL", path.join(commands(t, { just: TAKES_AREAS + just, shell: 'exec sh -c "$2"' }), "shell"));
  return home;
}

export interface Dispatching {
  process: ChildProcess;
  /** Its home folder, which the tests that it runs have too. */
  home: string;
  said: () => string;
  /** The process of its worker. */
  worker: () => number;
}

/** Starts hive dispatcher in a home folder of its own, where each run does `just`, and waits until it can take runs. It has a process group of its own, as in a terminal. */
export async function startDispatcher(t: TestContext, just: string): Promise<Dispatching> {
  return dispatcherIn(ownHome(t, just));
}

/** Starts hive dispatcher as startDispatcher does, in a home folder that may have had one before, on the port it had when it is given. With a `checkout` of hive, it is that hive's, by its path from there. */
export async function dispatcherIn(home: string, port?: number, checkout?: string): Promise<Dispatching> {
  const env = { ...process.env, ...(port === undefined ? {} : { HIVE_DISPATCHER_PORT: String(port) }) };
  const running = spawn(process.execPath, [checkout === undefined ? CLI : "src/cli.ts", "dispatcher"], { cwd: checkout ?? home, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const said = heard(running);
  await untilIn("the dispatcher can take runs", () => said().includes("Ctrl-C") || running.exitCode !== null);
  const worker = () => Number(spawnSync("pgrep", ["-P", String(running.pid)], { encoding: "utf8" }).stdout.trim());
  return { process: running, home, said, worker };
}

export interface Here {
  port: number;
  said: () => string;
  /** Stops it as Ctrl-C does, and waits until it has ended. */
  stop: () => Promise<void>;
}

/** Runs the dispatcher of this process's home folder in this process, with times so short that a test can wait for them. `looked` is told each time that it has looked whether to rent machines. */
export async function dispatchHere(t: TestContext, times: { hold?: number; lease?: number; alone?: number }, port = 0, looked: (leaving: string[]) => void = () => {}): Promise<Here> {
  const stopping = new AbortController();
  let [own, said] = [0, ""];
  const running = dispatch(port, { listening: (at) => (own = at), says: (text) => (said += `${text}\n`), looked }, stopping.signal, times);
  const stop = () => {
    stopping.abort();
    return running;
  };
  t.after(stop); // Or it would keep the test file's process going when the test fails.
  await untilIn("it can take runs", () => own > 0);
  return { port: own, said: () => said, stop };
}

/**
 * Tests that say in the home folder that they began, with a process that they
 * started, and go on until a file there lets them end. Each checkout has its name
 * in a file. That process has none of their output, which would stay open for as
 * long as it goes on, and they stop it when they end by themselves.
 */
export const NAMED = `n=$(cat name)
sleep 60 < /dev/null > /dev/null 2>&1 & started=$!
echo $started > "$HOME/$n.new"
mv "$HOME/$n.new" "$HOME/$n"
until [ -e "$HOME/go-$n" ]; do sleep 0.05; done
kill $started
echo "$n is done"`;

/** A card's worktree where a step is running, the test factory's first or else `start`, with a file that has `name`, which isn't committed, in a repo whose tests run in that many shards, when it is given a number, and that pins PINNED_AREA to that machine, when it is given one. The card is "A card" unless it is given another, which the Services tile then calls by its worktree, as a-card. */
export function cardAt(t: TestContext, name: string, shards?: number, card = "A card", start?: string, machine?: string): { repo: string; folder: string } {
  const { checkout: repo } = repoWithFile(t, shards, machine);
  const { folder } = makeWorktree(repo, card);
  saveRun({ ...newRun("A card", folder), ...(start === undefined ? {} : { start }) });
  t.after(lockRun(folder)!);
  writeFileSync(path.join(folder, "name"), name);
  return { repo, folder };
}

/** A step's run of hive test, whose tests are NAMED. */
export interface Named extends Started {
  name: string;
  repo: string;
}

export function startNamed(t: TestContext, name: string, ...areas: string[]): Named {
  const { repo, folder } = cardAt(t, name);
  return { name, repo, ...startTest(t, folder, ...areas) };
}

/** Starts a run for each name, one after another, with `start`. The first has begun by then, and the others wait. */
export async function startAll(t: TestContext, home: string, names: string[], start: (t: TestContext, name: string) => Named = startNamed): Promise<Named[]> {
  const runs: Named[] = [];
  for (const name of names) {
    const run = start(t, name);
    await until(`${name} ${runs.length === 0 ? "runs" : "waits"}`, () => (runs.length === 0 ? existsSync(path.join(home, name)) : run.said() === WAITS));
    runs.push(run);
  }
  return runs;
}

/** What it said without the lines on its turn. It may have had to wait, when the worker hadn't asked for a run yet. */
export const butTurns = (said: string) => said.replace(WAITS, "").replace(HERE, "");

export const isGoing = (pid: string | number) => spawnSync("kill", ["-0", String(pid)]).status === 0;

/** Whether the tests called `name` have begun on the computer with that home folder. */
export const hasBegun = (home: string, name: string) => existsSync(path.join(home, name));

/** The process that the tests called `name` have started. */
export const startedBy = (home: string, name: string) => readFileSync(path.join(home, name), "utf8").trim();

export const letEnd = (home: string, name: string) => writeFileSync(path.join(home, `go-${name}`), "");

/** Starts a run called "a" and waits until a worker has it, so that the next one is for another. With only the dispatcher's own there, that has it. */
export async function keepBusy(t: TestContext, ...homes: string[]): Promise<Named> {
  const a = startNamed(t, "a");
  await until("a runs", () => homes.some((home) => hasBegun(home, "a")));
  return a;
}

export async function finish({ name, ended, said }: Named, home: string): Promise<void> {
  letEnd(home, name);
  assert.equal(await ended, 0, said());
}

/** Opens the dispatcher's table in that home folder. The dispatcher may be writing to it just then, which locks it for a moment, so this waits as long as openQueue does. */
export function tableIn(home: string, readOnly: boolean): DatabaseSync {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  return new DatabaseSync(path.join(home, ".hive/dispatcher/runs.db"), { readOnly, timeout: 5000 });
}

/** Whether each of the dispatcher's runs is marked first, the oldest first. */
export function firstIn(home: string): boolean[] {
  const table = tableIn(home, true);
  try {
    return table.prepare("SELECT first FROM runs ORDER BY id").all().map(({ first }) => first === "yes");
  } finally {
    table.close();
  }
}

/** The dispatcher's rows, as the queue of each run and how it stands. */
export function rowsIn(home: string): string[][] {
  const table = tableIn(home, true);
  try {
    return table.prepare("SELECT agent_id, status FROM runs ORDER BY id").all().map(({ agent_id: agent, status }) => [String(agent), String(status)]);
  } finally {
    table.close();
  }
}

/** What the dispatcher of that home folder did, as Herdr's Services tile is told of it, in the order it did it. A card that cardAt makes is called a-card there. */
export const didIn = (home: string) => linesDid(home).map(asSaid);

/** Those lines that are marked as on a test run, which are all that the tile's pill Tests lists. */
export const markedIn = (home: string) => linesDid(home).filter(({ tests }) => tests === true).map(asSaid);

const asSaid = ({ name, text }: Did) => `${name}: ${text}`;

function linesDid(home: string): Did[] {
  const file = path.join(home, ".hive/dispatcher/did.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Did);
}

/** The lines of didIn that are about the card, the checkout or the machine called `name`. */
export const didFor = (home: string, name: string) => didIn(home).filter((line) => line.startsWith(`${name}: `));

export const statuses = (home: string) => rowsIn(home).map(([, status]) => status);

/** The names in the rows of the panel's tile Test runs. */
export const names = async () => (await lineNow()).rows.map(({ name }) => name);

/** The port that the dispatcher of that home folder listens on, its workers' token, and the token that is for its own computer alone. */
export const portOf = (home: string) => Number(readFileSync(path.join(home, ".hive/dispatcher/port"), "utf8"));
export const tokenOf = (home: string) => readFileSync(path.join(home, ".hive/dispatcher/token"), "utf8");
export const ownTokenOf = (home: string) => readFileSync(path.join(home, ".hive/dispatcher/own-token"), "utf8");

/** What a request with no token gets at that address, for a path that the dispatcher has: a status, or the code of the error. */
export async function answerAt(host: string, port: number): Promise<number | string | undefined> {
  const request = ask({ host, port, token: "" }, "GET", "/state", {}, AbortSignal.timeout(5000)).end();
  return once(request, "response").then(([{ statusCode }]) => statusCode as number, (error: NodeJS.ErrnoException) => error.code);
}

/** The addresses at which this computer reaches a server of its own that listens on every network. Those that only count together with a network, as fe80::1 does, are left out. So is one that no server here could answer itself on, as a Mac's own Tailscale IPv6 address can be. */
export async function ownAddresses(): Promise<string[]> {
  const all = new Set(Object.values(networkInterfaces()).flatMap((some) => some!.flatMap((one) => (one.family === "IPv6" && one.scopeid !== 0 ? [] : [one.address]))));
  const server = createHttpServer((_, to) => void to.writeHead(204).end());
  await once(server.listen(0), "listening");
  const { port } = server.address() as AddressInfo;
  const reached = await Promise.all([...all].map(async (host) => ((await answerAt(host, port)) === 204 ? [host] : [])));
  server.close();
  server.closeAllConnections();
  return reached.flat();
}

/** What another computer has of its own. */
export interface Computer {
  home: string;
  /** Puts a command first on its PATH. */
  put: (name: string, script: string) => void;
  env: NodeJS.ProcessEnv;
  /** The command line of the hive that it runs, when that isn't this one. */
  cli?: string;
}

/** Another computer, as far as hive can tell: a home folder of its own, with the token in it when there is one. */
export function otherComputer(t: TestContext, token?: string): Computer {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-other-")));
  t.after(() => rmSync(home, { recursive: true }));
  const bin = path.join(home, "bin");
  mkdirSync(bin);
  if (token !== undefined) {
    mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
    writeFileSync(path.join(home, ".hive/dispatcher/token"), `${token}\n`);
  }
  return {
    home,
    put: (name, script) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 }),
    env: { ...process.env, HOME: home, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
  };
}

/**
 * Has unsafeAddressOf, in each hive that this computer starts, find at once what a name leads to, so that a machine that stalls
 * can't use up its limit. `names` has the addresses of each name, or null for one that never gets an answer. localhost leads to
 * what the system says, which is looked up with no limit before hive starts. Any other name, and node's own connections, are looked up as ever.
 */
export function leadNames({ home, env }: Computer, names: Record<string, string[] | null> = {}): void {
  const module = path.join(home, "names.mjs");
  writeFileSync(module, `import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
const { lookup } = dns;
const names = new Map(Object.entries(${JSON.stringify(names)}).map(([name, those]) => [name, those?.map((address) => ({ address }))]));
names.set("localhost", await lookup("localhost", { all: true }));
dns.lookup = (host, options) => !names.has(host) ? lookup(host, options) : names.get(host) === undefined ? new Promise(() => {}) : Promise.resolve(names.get(host));
syncBuiltinESMExports();
`);
  env.NODE_OPTIONS = `--import=${pathToFileURL(module)}`;
}

export interface Working {
  process: ChildProcess;
  said: () => string;
  ended: Promise<number | null>;
}

/**
 * Starts a worker called mini, for the dispatcher in that home folder, at that
 * port, that is free when hive test asks, so that a run of all the tests goes as
 * 2 shards, but that can't start a run. So the shard that it is given goes back,
 * to wait for the dispatcher's own worker, as when another run takes a machine
 * between the question and the hand-in. `said` is what the dispatcher has said.
 */
export async function startUnfit(t: TestContext, home: string, port: number, said: () => string, name = "mini"): Promise<void> {
  const mini = otherComputer(t, tokenOf(home));
  writeFileSync(path.join(mini.home, "hive-tests"), "a file where its folder goes");
  startWorker(mini, port, name);
  await until(`${name} takes runs`, () => said().includes(`${name}: takes runs.\n`));
}

/** Runs hive worker on that computer, in a process group of its own, as in a terminal. `at` is the dispatcher's whole address, or only its port. */
export function startWorker({ home, env, cli = CLI }: Computer, at: number | string, ...name: string[]): Working {
  const running = spawn(process.execPath, [cli, "worker", typeof at === "number" ? `127.0.0.1:${at}` : at, ...name], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  return { process: running, said: heard(running), ended: once(running, "close").then(([code]) => code as number | null) };
}

/** A network between a worker and the dispatcher at `port`. While it is cut, what either sends doesn't arrive, and neither is told so. `change` has what the worker sends arrive as something else. */
export async function network(t: TestContext, port: number, change = (text: string) => text): Promise<{ port: number; cut: () => void; mend: () => void }> {
  const open = new Set<Socket>();
  let isCut = false;
  /** What each side is told once it is mended. */
  let later: (() => void)[] = [];
  const pass = (tell: () => void) => void (isCut ? later.push(tell) : tell()); // A paused socket still says that the other side closed it.
  const server = createServer((from) => {
    const to = connect(port, "127.0.0.1");
    from.on("data", (chunk: Buffer) => void to.write(change(chunk.toString("latin1")), "latin1"));
    to.on("data", (chunk: Buffer) => void from.write(chunk));
    for (const [one, other] of [[from, to], [to, from]] as const) {
      open.add(one);
      one.on("error", () => {});
      one.on("end", () => pass(() => other.end()));
      one.on("close", () => {
        open.delete(one);
        pass(() => other.destroy());
      });
      if (isCut) one.pause();
    }
  });
  t.after(() => {
    for (const one of open) one.destroy();
    server.close();
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  return {
    port: (server.address() as AddressInfo).port,
    cut: () => {
      isCut = true;
      for (const one of open) one.pause();
    },
    mend: () => {
      isCut = false;
      for (const one of open) one.resume();
      const told = later;
      later = [];
      setImmediate(() => told.forEach((tell) => tell())); // After what was sent before.
    },
  };
}
