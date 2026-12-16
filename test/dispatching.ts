// Runs hive test for the tests, as a person or a card's step does, and the
// dispatcher that takes the runs.

import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import type { ClientRequest, IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import type { Use } from "../src/compute.ts";
import type { Entry } from "../src/log.ts";
import { asText, ask, dispatcherHere } from "../src/reach.ts";
import { git, readTests } from "../src/store.ts";
import { clonedRepo, commands, setEnv, until } from "./fake-claude.ts";

export const CLI = path.join(import.meta.dirname, "../src/cli.ts");

/** How long a test can wait for a hive to end, in milliseconds. It is far more than any takes, also on a busy machine. */
export const LIMIT = 60_000;

/** What hive test says first when no dispatcher runs, with no other machine in HIVE_TESTS_ON, and with one. */
export const RUNS_HERE = "No dispatcher is running, so the tests run here.\n";
export const NONE_RUNS = "No dispatcher is running.\n";

/** What it says when the dispatcher has no worker free for it. */
export const WAITS = "Waiting for this run's turn.\n";

export const logOf = (checkout: string) => {
  const file = path.join(checkout, ".git/hive-log.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Entry) : [];
};

/** The runs that hive has counted for this home folder. */
export const uses = () => {
  const file = path.join(process.env.HOME!, ".hive/compute.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Use) : [];
};

/** A clone with a file in it, as there is in any repo with tests. */
export function repoWithFile(t: TestContext): { checkout: string } {
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("justfile");
  git(checkout, "pull", "--quiet");
  return { checkout };
}

export const hiveTest = (checkout: string) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "test"], { cwd: checkout, encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" }); // No test's own limit can end a wait that blocks its process.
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

/** A run of hive test, in a repo of its own unless it is given a checkout. */
export function startTest(t: TestContext, checkout = repoWithFile(t).checkout): Started {
  const running = spawn(process.execPath, [CLI, "test"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"] });
  return { process: running, checkout, said: heard(running), doing: () => readTests(checkout)?.doing, ended: once(running, "close").then(([code]) => code as number | null) };
}

/** All that it prints, from now on. */
function heard({ stdout, stderr }: ChildProcess): () => string {
  let said = "";
  for (const output of [stdout!, stderr!]) output.on("data", (chunk: Buffer) => (said += chunk));
  return () => said;
}

/** Gives the test a home folder of its own, and a login shell that leaves the PATH as the test has it. */
export function ownHome(t: TestContext, just: string): string {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  setEnv(t, "SHELL", path.join(commands(t, { just, shell: 'exec sh -c "$2"' }), "shell"));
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
  const home = ownHome(t, just);
  const running = spawn(process.execPath, [CLI, "dispatcher"], { cwd: home, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const said = heard(running);
  await until("the dispatcher can take runs", () => said().includes("Ctrl-C") || running.exitCode !== null);
  const worker = () => Number(spawnSync("pgrep", ["-P", String(running.pid)], { encoding: "utf8" }).stdout.trim());
  return { process: running, home, said, worker };
}

/** The dispatcher's rows, as the queue of each run and how it stands. */
export function rowsIn(home: string): string[][] {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const table = new DatabaseSync(path.join(home, ".hive/dispatcher/runs.db"), { readOnly: true });
  try {
    return table.prepare("SELECT agent_id, status FROM runs ORDER BY id").all().map(({ agent_id: agent, status }) => [String(agent), String(status)]);
  } finally {
    table.close();
  }
}

/** A run that a stand-in for a worker has. */
export interface Taken {
  /** The checkout that it is of. */
  checkout: string;
  /** Ends it as passed, once it has printed `out` and `tests` tests have passed. */
  pass: (out: string, tests: number) => Promise<void>;
}

/** Stands in for a worker on the machine called `machine`. The function it gives asks for a run until there is one. */
export function workerOn(t: TestContext, machine: string): () => Promise<Taken> {
  const stop = new AbortController();
  t.after(() => stop.abort());
  const worker = { worker: `stand-in on ${machine}` };
  const answerOf = async (request: ClientRequest) => ((await once(request, "response")) as [IncomingMessage])[0];
  return async () => {
    for (;;) {
      const request = ask(dispatcherHere()!, "GET", "/work", { ...worker, machine }, stop.signal);
      request.end();
      const answer = await answerOf(request);
      await answer.toArray();
      if (answer.statusCode === 204) continue;
      const { "x-run": id, "x-checkout": checkout } = answer.headers;
      const pass = async (out: string, tests: number) => {
        const output = ask(dispatcherHere()!, "POST", `/runs/${String(id)}/output`, worker, stop.signal);
        const printed = `${out}\x1e${tests} 0 ${tests}\x1e\x1e0m1.00s 0m0.50s\x1e`; // With the marks that take-tests.sh puts there.
        output.end(asText({ out: Buffer.from(printed).toString("base64") }) + asText({ code: 0 }));
        (await answerOf(output)).resume();
      };
      return { checkout: decodeURIComponent(String(checkout)), pass };
    }
  };
}
